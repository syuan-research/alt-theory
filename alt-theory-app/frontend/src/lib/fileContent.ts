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
  /** Has a rendered form (.md, .html); everything else is source only. */
  renderable: boolean;
  /** The write route accepts it; false only for files over the edit cap. */
  editable: boolean;
  size: number | null;
  /** Server-side path in FileRef form (differs after a conflict copy). */
  path: string;
  /** Working root only: the folder's resolved path at load time. */
  folderPath: string | null;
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
  const data = local && absolutePath ? await local.read(absolutePath, edit)
    : edit ? await getSessionFileContent(edit.owner, edit.root, edit.path) : null;
  const path = ref?.path ?? absolutePath;
  if (!data || !path) throw new Error("The current file is not available.");
  return {
    content: data.content,
    updatedAt: data.updatedAt,
    renderable: isRenderable(path),
    editable: data.editable !== false && isEditable(ref) && data.size <= MAX_TEXT_EDIT_BYTES,
    size: data.size,
    path: "path" in data ? data.path : path,
    folderPath: data.folderPath ?? null,
  };
}

export async function saveFileContent(
  owner: FileOwner,
  ref: FileRef,
  content: string,
  options: SaveFileOptions = {}
): Promise<FileContent> {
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
    renderable: isRenderable(ref.path),
    editable: isEditable(ref) && (data.size ?? 0) <= MAX_TEXT_EDIT_BYTES,
    size: data.size ?? null,
    path: data.path ?? ref.path,
    folderPath: data.folderPath ?? null,
  };
}
