import type { ContextMenuItem } from "@/components/shell/ContextMenu";
import type { ConfirmRequest } from "@/context/AppProvider";
import type { FileOwner } from "@/api/session-files";
import { copyText } from "@/lib/clipboard";
import { desktopFiles, openPath, revealPath } from "@/lib/native";
import { t } from "@/i18n";

/** File tree, Changes and transcript file rows offer the same file actions. */
export function fileMenuItems(path: string, showInTree?: () => void): ContextMenuItem[] {
  return [
    { label: t("Copy path"), icon: "ph-copy", onSelect: () => void copyText(path) },
    ...(showInTree ? [{ label: t("Show in file tree"), icon: "ph-tree-structure", onSelect: showInTree }] : []),
    { label: t("Open with default app"), icon: "ph-arrow-square-out", onSelect: () => void openPath(path).catch(error => window.alert(String(error))) },
    { label: t("Show in file manager"), icon: "ph-folder-open", onSelect: () => void revealPath(path) },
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
      void trash(target.owner, target.root, target.path, target.fullPath).then(onTrashed)
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
    },
  });
}
