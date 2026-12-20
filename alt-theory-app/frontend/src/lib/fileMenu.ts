import type { DragEvent } from "react";
import type { ContextMenuItem } from "@/components/shell/ContextMenu";
import type { ConfirmRequest } from "@/context/AppProvider";
import { createNoteFile, type FileOwner } from "@/api/session-files";
import { copyText } from "@/lib/clipboard";
import { fileNameDate } from "@/lib/format";
import { desktopFiles, openPath, revealPath } from "@/lib/native";
import { targetTitle, type FileTarget, type OpenFile, type ViewTarget } from "@/lib/viewTarget";
import type { PreviewMode } from "@/lib/fileContent";
import { WORKSPACE_PATH_MIME } from "@/lib/workspace";
import { openPromptQuickSave } from "@/lib/promptQuickSave";
import { currentLang, t } from "@/i18n";

/** The display path of an open file: the file's, else the change's. */
export function openFileDisplayPath(file: OpenFile): string {
  return file.file ? targetTitle(file.file) ?? file.file.path : file.change?.title ?? "";
}

/** The basename of an open file (shared by OpenFilesPanel, Desks, ConversationPanel). */
export function openFileName(file: OpenFile): string {
  const path = openFileDisplayPath(file);
  return path.split(/[\\/]/).at(-1) ?? path;
}

export function fileTargetAbsolutePath(target: FileTarget): string | undefined {
  return "absolutePath" in target ? target.absolutePath : undefined;
}

/** The address every file action uses: the absolute path when known. */
export function openFileAddress(file: OpenFile): string {
  return (
    (file.file && (file.file.root === "local" ? file.file.path : fileTargetAbsolutePath(file.file))) ??
    file.change?.path ??
    openFileDisplayPath(file)
  );
}

/** The user's own files rename here; attachments keep the names messages point at. */
export function renamableFileTarget(file: FileTarget | null | undefined): FileTarget | null {
  if (!file || file.root === "local" || file.root === "records") return null;
  if (file.root === "workspace" && /^(uploads|extracted)\//.test(file.path)) return null;
  return file;
}

/** Dragging any workspace or working-folder file path into the composer. */
export function draggableWorkspacePath(path: string | null | undefined) {
  return path
    ? {
        draggable: true,
        onDragStart: (event: DragEvent<HTMLElement>) => {
          event.dataTransfer.setData(WORKSPACE_PATH_MIME, path);
          event.dataTransfer.effectAllowed = "copy";
        },
      }
    : { draggable: false };
}

/** File tree, Changes, Open files, Conversation files, and transcript rows share one menu builder. */
export function fileMenuItems(
  path: string,
  showInTree?: () => void,
  options?: {
    onRename?: () => void;
    onDelete?: () => void;
    deleteDisabled?: boolean;
    extraTop?: ContextMenuItem[];
    extraBottom?: ContextMenuItem[];
    openWithDefault?: () => void;
  },
): ContextMenuItem[] {
  const openDefault = options?.openWithDefault ?? (() =>
    void openPath(path).catch((error) => window.alert(String(error))));
  const isPromptTextFile = /\.(md|txt)$/i.test(path);
  const saveFileAsPrompt = () => {
    const fileName = (path.split(/[\\/]/).at(-1) ?? "").replace(/\.(md|txt)$/i, "");
    const local = desktopFiles();
    if (local) {
      void local.read(path)
        .then((res) => openPromptQuickSave({ name: fileName, body: res.content, fromChat: false, pinByDefault: true }))
        .catch(() => openPromptQuickSave({ name: fileName, body: "", fromChat: false, pinByDefault: true }));
    } else {
      openPromptQuickSave({ name: fileName, body: "", fromChat: false, pinByDefault: true });
    }
  };
  return [
    ...(options?.extraTop ?? []),
    ...(isPromptTextFile ? [{ label: t("Save as prompt"), icon: "ph-chat-centered-text", onSelect: saveFileAsPrompt }] : []),
    { label: t("Copy path"), icon: "ph-copy", onSelect: () => void copyText(path) },
    ...(showInTree ? [{ label: t("Show in file tree"), icon: "ph-tree-view", onSelect: showInTree }] : []),
    { label: t("Open with default app"), icon: "ph-arrow-square-out", onSelect: openDefault },
    { label: t("Show in file manager"), icon: "ph-folder-open", onSelect: () => void revealPath(path) },
    ...(options?.onRename ? [{ label: t("Rename"), icon: "ph-pencil-simple", onSelect: options.onRename }] : []),
    ...(options?.onDelete || options?.deleteDisabled
      ? [{
          label: t("Delete"),
          icon: "ph-trash",
          danger: true,
          separator: true,
          disabled: Boolean(options.deleteDisabled) || !options.onDelete,
          onSelect: () => options.onDelete?.(),
        }]
      : []),
    ...(options?.extraBottom ?? []),
  ];
}

export function confirmTrash(
  requestConfirm: (request: ConfirmRequest) => void,
  target: { owner: FileOwner; root: "working" | "workspace"; path: string; fullPath: string; isFolder?: boolean },
  onTrashed: () => void,
) {
  const trash = desktopFiles()?.trash;
  if (!trash) {
    window.alert(t("Use the desktop app to move files to the system Trash."));
    return;
  }
  requestConfirm({
    message: t(target.isFolder ? "Move this folder and its contents to the system Trash?" : "Move this file to the system Trash?"),
    details: [target.fullPath],
    confirmLabel: t("Delete"),
    onConfirm: () => {
      void trash(target.owner, target.root, target.path, target.fullPath)
        .then(onTrashed)
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
    },
  });
}

/** Create a Markdown note in the main/conversation folder and open it in the right pane. */
export async function createAndOpenNote(params: {
  sessionId: string | null;
  draftPrimaryDir: string | null;
  openTarget: (target: ViewTarget, view?: PreviewMode) => void;
  name?: string;
  mode?: PreviewMode;
  writeContent?: (note: { path: string; folderPath: string; updatedAt: string | null }) => Promise<unknown>;
}): Promise<{ path: string; folderPath: string; absolutePath: string }> {
  const owner: FileOwner = params.sessionId ?? { primaryDir: params.draftPrimaryDir };
  const date = fileNameDate(new Date(), currentLang());
  const fileName = params.name ?? `${t("Untitled {date}", { date })}.md`;
  const note = await createNoteFile(owner, fileName);
  if (params.writeContent) await params.writeContent(note);
  const rel = note.path.slice(note.path.indexOf("/") + 1);
  const absolutePath = `${note.folderPath}/${rel}`;
  params.openTarget(
    params.sessionId
      ? { kind: "file", root: "working", sessionId: params.sessionId, path: note.path, absolutePath }
      : { kind: "file", root: "working", sessionId: null, draftPrimaryDir: params.draftPrimaryDir, path: note.path, absolutePath },
    params.mode ?? "edit",
  );
  return { path: note.path, folderPath: note.folderPath, absolutePath };
}
