import { useMemo } from "react";
import { isImagePath, isHtmlPath, isExternalOnlyPath } from "../../../../shared/artifact-types";
import { getSessionFileContent, listWorkingFolders } from "@/api/session-files";
import { useShellActions } from "@/context/ShellContext";
import { useMainView } from "@/context/MainView";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { contentLink, resolveFileLink } from "@/lib/contentLinks";
import type { FileRef } from "@/lib/fileContent";
import { copyText } from "@/lib/clipboard";
import { fileMenuItems } from "@/lib/fileMenu";
import { desktopFiles, openExternal, openPath } from "@/lib/native";
import { t } from "@/i18n";

export function useContentLinks(
  sessionId: string | null,
  base?: FileRef,
  baseFolderPath?: string | null,
  draftPrimaryDir?: string | null,
  onOpenLocalFile?: (absolutePath: string) => void,
) {
  const owner = useMemo(() => sessionId ?? (draftPrimaryDir !== undefined ? { primaryDir: draftPrimaryDir } : null),
    [sessionId, draftPrimaryDir]);
  const shell = useShellActions();
  const main = useMainView();
  const menu = useContextMenu();
  const report = (error: unknown) => window.alert(error instanceof Error ? error.message : String(error));
  const baseRoot = base?.root;
  const basePath = base?.path;
  const resolve = useMemo(() => {
    const baseFile = baseRoot && basePath !== undefined ? { root: baseRoot, path: basePath } : undefined;
    let imageFolders: ReturnType<typeof listWorkingFolders> | undefined;
    return async (href: string, inline = false) => {
      const link = contentLink(href);
      if (!link || link.kind !== "file") return { link, ref: null };
      const local = desktopFiles();
      const response = owner !== null ? await (
        inline ? (imageFolders ??= listWorkingFolders(owner)) : listWorkingFolders(owner)
      ).catch((error) => {
        if (!local) throw error;
        return null;
      }) : null;
      const folders = [...(response?.folders ?? [])];
      if (response?.workspacePath && !folders.some((folder) => folder.managed)) {
        folders.push({ id: "managed", path: response.workspacePath, role: "secondary", managed: true, available: true });
      }
      let file = resolveFileLink(link.address, folders, baseFile, baseFolderPath);
      const workspacePath = folders.find((folder) => folder.managed)?.path;
      if (local && workspacePath && !baseFile && !baseFolderPath && !/^(?:[a-z]:[\\/]|\/)/i.test(link.address)) {
        const fallback = resolveFileLink(link.address, folders, undefined, workspacePath);
        if (fallback.address !== file.address && await local.locate([file.address, fallback.address]) === fallback.address) {
          file = fallback;
        }
      }
      return { link: { ...link, address: file.address }, ref: file.ref };
    };
  }, [owner, baseRoot, basePath, baseFolderPath]);
  const open = async (href: string, externally = false, image = false) => {
    const { link, ref } = await resolve(href);
    if (!link || link.kind === "anchor") return;
    if (link.kind === "conversation") {
      shell.openApp();
      main.openCatalogSession(link.sessionId, { row: link.row });
      return;
    }
    if (link.kind === "app") {
      if (!(await openExternal(link.address))) window.open(link.address, "_blank", "noopener,noreferrer");
      return;
    }
    if (image && (link.kind === "web" || link.kind === "page") && !externally) {
      shell.openTarget({ kind: "page", sessionId, url: link.address, image: true }); return;
    }
    if (link.kind === "file") {
      if (!externally && desktopFiles() && /^(?:[a-z]:[\\/]|\/)/i.test(link.address)) {
        if (isExternalOnlyPath(link.address)) {
          await openPath(link.address);
          return;
        }
        if (onOpenLocalFile) {
          onOpenLocalFile(link.address);
          return;
        }
        if (sessionId && ref) {
          shell.openTarget({ kind: "file", sessionId, root: ref.root, path: ref.path, absolutePath: link.address });
        } else if (ref?.root === "working" && draftPrimaryDir !== undefined) {
          shell.openTarget({ kind: "file", sessionId: null, draftPrimaryDir, root: "working", path: ref.path, absolutePath: link.address });
        } else {
          shell.openTarget({ kind: "file", sessionId, draftPrimaryDir, root: "local", path: link.address });
        }
        return;
      }
      if (!externally && owner !== null && ref) {
        try {
          const media = isImagePath(ref.path) || isHtmlPath(ref.path);
          const file = media ? { content: "" } : await getSessionFileContent(owner, ref.root, ref.path);
          if (!file.content.includes("\0")) {
            // The address is absolute whenever the file is in a folder: it is what makes the
            // file one open file with the one Files and Changes open.
            if (sessionId) {
              shell.openTarget({ kind: "file", sessionId, root: ref.root, path: ref.path, absolutePath: link.address });
              return;
            }
            if (ref.root === "working" && draftPrimaryDir !== undefined) {
              shell.openTarget({ kind: "file", sessionId: null, draftPrimaryDir, root: "working", path: ref.path, absolutePath: link.address });
              return;
            }
          }
        } catch { /* A file without an internal preview opens in its default app. */ }
      }
      if (!(await openPath(link.address))) throw new Error(t("Opening local files requires the desktop app."));
    } else if (link.kind === "page" && !externally) {
      shell.openTarget({ kind: "page", sessionId, url: link.address });
    } else if (!(await openExternal(link.address))) {
      window.open(link.address, "_blank", "noopener,noreferrer");
    }
  };
  const context = (event: React.MouseEvent, href: string) => {
    event.preventDefault();
    const { clientX, clientY } = event;
    const anchor = event.target as Node;
    void resolve(href).then(({ link, ref }) => {
      if (!link || link.kind === "anchor" || !anchor.isConnected) return;
      if (link.kind === "file") {
        const items = fileMenuItems(
          link.address,
          ref ? () => shell.revealWorkspacePath(link.address) : undefined,
          {
            extraTop: [{ label: t("Copy link"), icon: "ph-link", onSelect: () => void copyText(href) }],
            openWithDefault: () => void open(href, true).catch(report),
          },
        );
        menu.openAt(clientX, clientY, items, anchor);
        return;
      }
      const items: ContextMenuItem[] = [
        { label: t("Copy link"), icon: "ph-link", onSelect: () => void copyText(href) },
        ...(link.kind === "conversation" ? [] : [{ label: t("Open with default app"), icon: "ph-arrow-square-out", onSelect: () => void open(href, true).catch(report) }]),
      ];
      menu.openAt(clientX, clientY, items, anchor);
    }).catch(report);
  };
  return {
    open: (href: string) => void open(href).catch(report),
    openImage: (href: string) => void open(href, false, true).catch(report),
    openDefault: (href: string) => void open(href, true).catch(report),
    context, menu: menu.element, owner, resolve,
  };
}
