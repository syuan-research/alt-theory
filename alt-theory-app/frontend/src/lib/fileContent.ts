import { ApiError } from "@/api/http";
import { getSessionFileContent, putSessionFileContent, type FileOwner } from "@/api/session-files";
import { desktopFiles } from "@/lib/native";
import { isImagePath } from "../../../shared/artifact-types";

/** Mirrors web-server/text-file-policy.ts — the edit cap of the unified
 *  size scheme (5 MB view / 1 MiB edit, owner ruling 2026-09-15). */
export const MAX_TEXT_EDIT_BYTES = 1024 * 1024;

/** One address for a file the right pane can show (card 7). */
export interface FileRef {
  root: "workspace" | "working" | "records";
  path: string;
}

export interface FileContent {
  content: string;
  updatedAt: string | null;
  /** The write route accepts this file and its encoding and size allow edits. */
  editable: boolean;
  readOnlyReason?: "encoding" | "too_large";
  size: number | null;
  /** Server-side path in FileRef form (differs after a conflict copy). */
  path: string;
  /** Working root only: the folder's resolved path at load time. */
  folderPath: string | null;
  /** True when the agent's sensitive-path guard hides this file from AI tools. */
  agentHidden?: boolean;
}

export type PreviewMode = "diff" | "rendered" | "source" | "edit";

export function isTabularDataPath(path: string): boolean {
  return /\.(csv|tsv|psv)$/i.test(path);
}

export function isRenderable(path: string): boolean {
  return /\.(md|html?)$/i.test(path) || isTabularDataPath(path);
}

/** Every root is user-editable now, working folders included (owner ruling
 *  2026-09-15 — the Settings "editable" tick governs the agent, not the
 *  user's own edits). */
export function isEditable(ref: FileRef | null | undefined): boolean {
  return ref?.root === "records" || ref?.root === "workspace" || ref?.root === "working";
}

export function fileReadOnlyMessage(file: FileContent | undefined, ref: FileRef | null, hasDesktopPath = false) {
  if (file?.readOnlyReason === "encoding") return "This file is view-only because it is not UTF-8.";
  if (file?.readOnlyReason === "too_large" || (file?.size != null && (isEditable(ref) || hasDesktopPath) && file.size > MAX_TEXT_EDIT_BYTES)) {
    return "Files over 1 MiB are view-only.";
  }
  return null;
}

export interface SaveFileOptions {
  expectedUpdatedAt?: string;
  expectedFolderPath?: string;
  force?: boolean;
  conflictCopy?: boolean;
}

/**
 * The control follows the file, not what the backend happened to send.
 * Renderable files open with Rendered first; Changes places Diff beside it.
 * Other files have no rendered form, so Diff or Source is first.
 */
export function previewModes(path: string, options: { hasDiff?: boolean; hasFile?: boolean; editable?: boolean } = {}): PreviewMode[] {
  const modes: PreviewMode[] = [];
  const image = isImagePath(path);
  if ((options.hasFile ?? true) && (image || isRenderable(path))) modes.push("rendered");
  if (options.hasDiff) modes.push("diff");
  if ((options.hasFile ?? true) && !image) {
    modes.push("source");
    if (options.editable) modes.push("edit");
  }
  return modes;
}

export async function loadFileContent(owner: FileOwner | null, ref: FileRef | null, absolutePath?: string): Promise<FileContent> {
  const local = desktopFiles();
  const edit = owner !== null && ref ? { owner, ...ref } : undefined;
  const canReadLocal = Boolean(local && absolutePath && /^(?:[A-Za-z]:[\\/]|\/)/.test(absolutePath));
  const data = canReadLocal ? await local!.read(absolutePath!, edit)
    : edit ? await getSessionFileContent(edit.owner, edit.root, edit.path) : null;
  const path = ref?.path ?? absolutePath;
  if (!data || !path) throw new Error("The current file is not available.");
  const desktopDirect = canReadLocal;
  return {
    content: data.content,
    updatedAt: data.updatedAt,
    readOnlyReason: data.readOnlyReason,
    editable: data.editable !== false && (desktopDirect || isEditable(ref)) && data.size <= MAX_TEXT_EDIT_BYTES,
    size: data.size,
    path: "path" in data ? data.path : path,
    folderPath: data.folderPath ?? null,
    agentHidden: data.agentHidden,
  };
}

export async function saveFileContent(
  owner: FileOwner | null,
  ref: FileRef | null,
  content: string,
  options: SaveFileOptions = {},
  absolutePath?: string,
): Promise<FileContent> {
  if (owner !== null && ref) {
    const data = await putSessionFileContent(owner, {
      root: ref.root,
      path: ref.path,
      content,
      ...(options.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: options.expectedUpdatedAt } : {}),
      ...(options.expectedFolderPath !== undefined ? { expectedFolderPath: options.expectedFolderPath } : {}),
      ...(options.force ? { force: true } : {}),
      ...(options.conflictCopy ? { conflictCopy: true } : {}),
    });
    return {
      content: data.content ?? content,
      updatedAt: data.updatedAt ?? null,
      editable: isEditable(ref) && (data.size ?? 0) <= MAX_TEXT_EDIT_BYTES,
      size: data.size ?? null,
      path: data.path ?? ref.path,
      folderPath: data.folderPath ?? null,
      agentHidden: data.agentHidden,
    };
  }
  const local = desktopFiles();
  if (!local || !absolutePath) throw new Error("This file cannot be saved here.");
  const res = await local.write(absolutePath, content, {
    ...(options.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: options.expectedUpdatedAt } : {}),
    ...(options.force ? { force: true } : {}),
    ...(options.conflictCopy ? { conflictCopy: true } : {}),
  });
  if (res.conflict) throw new ApiError(res.error, 409);
  return {
    content: res.content,
    updatedAt: res.updatedAt,
    readOnlyReason: res.readOnlyReason,
    editable: res.editable && res.size <= MAX_TEXT_EDIT_BYTES,
    size: res.size,
    path: res.path,
    folderPath: res.folderPath,
    agentHidden: res.agentHidden,
  };
}
