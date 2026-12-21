import { useEffect, useState } from "react";
import type { ChangeGroup, FileChange } from "@/api/types";
import { renameFile } from "@/api/session-files";
import { NameForm } from "@/components/inspector/FolderList";
import { t } from "@/i18n";
import { useConversationContext } from "@/context/ConversationContext";
import { useApp, type ConfirmRequest } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { FilePreview } from "@/components/inspector/FilePreview";
import { TabStrip } from "@/components/shell/TabStrip";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import {
  confirmTrash,
  createAndOpenNote,
  draggableWorkspacePath,
  fileMenuItems,
  fileTargetAbsolutePath,
  openFileAddress,
  openFileDisplayPath,
  openFileName,
  renamableFileTarget,
} from "@/lib/fileMenu";
import { NEW_DRAFT, stageInDraft, unstageInDraft, useDraft } from "@/lib/draft";
import { paneMemory, usePaneMemory } from "@/lib/paneMemory";
import { changesMemoryKey, refreshSessionChanges } from "@/lib/sessionChanges";
import { useMainView } from "@/context/MainView";
import { PaneActions } from "@/components/shell/PaneActions";
import type { ChangeTarget, FileTarget, OpenFile } from "@/lib/viewTarget";
import { ROLE_FILE_SNAPSHOT_NAME } from "../../../../shared/role-file";

const isAbsolutePath = (path: string): boolean => /^(?:[A-Za-z]:[\\/]|\/)/.test(path);

const normalizePathMatch = (path: string): string => {
  const slashes = path.replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(slashes) ? slashes.toLowerCase() : slashes;
};

const findChange = (groups: ChangeGroup[] | null | undefined, path: string): FileChange | null => {
  const needle = normalizePathMatch(path);
  return (
    groups
      ?.flatMap((group) => group.files)
      .find((file) => normalizePathMatch(file.resolvedPath) === needle || normalizePathMatch(file.path) === needle) ??
    null
  );
};

/** The change an open file was opened from Changes with: its diff, and how the
 *  content route reaches the current file. Reads from the shared reactive
 *  pane-memory entry populated by `refreshSessionChanges` (single coalesced
 *  fetch per session even when multiple changed-file tabs are mounted). */
function useChangeEntry(sessionId: string | null, path: string | undefined): FileChange | null {
  const runCount = useConversationContext().runSettledCount;
  const [groups] = usePaneMemory<ChangeGroup[] | null>(changesMemoryKey(sessionId), null);
  useEffect(() => {
    if (!sessionId || !path) return;
    void refreshSessionChanges(sessionId).catch(() => undefined);
  }, [sessionId, path, runCount]);
  return path ? findChange(groups, path) : null;
}

/**
 * The open files (owner 2026-11-25): one tab per file at the top, the file on
 * show below. The files opened from Changes and Files, and from links in a
 * conversation, come here, so an entry goes on showing its list. A file that
 * is not on show stays mounted: its scroll, its zoom and its open editor are
 * as they were when it comes back.
 */
export function OpenFilesPanel() {
  const { requestConfirm } = useApp();
  const shell = useShell();
  const { sessionId, workspacePrimaryDir } = useConversationContext();
  const menu = useContextMenu();
  const files = shell.openedFiles;
  const activeKey = shell.activeFile;
  const activeFile = files.find((file) => file.key === activeKey) ?? null;
  const main = useMainView();
  const [renaming, setRenaming] = useState<FileTarget | null>(null);
  const [creatingNote, setCreatingNote] = useState(false);

  const newNote = async () => {
    setCreatingNote(true);
    try {
      await createAndOpenNote({
        sessionId,
        draftPrimaryDir: workspacePrimaryDir,
        openTarget: shell.openTarget,
      });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    } finally {
      setCreatingNote(false);
    }
  };

  const rename = async (name: string): Promise<boolean> => {
    if (!renaming || renaming.root === "local" || renaming.root === "records") return false;
    try {
      const owner = renaming.sessionId ?? { primaryDir: renaming.draftPrimaryDir ?? null };
      const moved = await renameFile(owner, renaming.root, renaming.path, name);
      shell.renameFile(renaming, { ...renaming, path: moved.path, absolutePath: moved.absolutePath });
      setRenaming(null);
      return true;
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  const showList = files.length > 0 && activeFile === null;

  return (
    <div className="open-files">
      {!showList ? (
        <TabStrip
          className="child-switch open-file-tabs"
          role="tablist"
          aria-label={t("Open files")}
          activeKey={activeKey}
          onFocusKey={shell.activateFile}
        >
          {files.map((file) => (
            <OpenFileTab
              key={file.key}
              file={file}
              active={file.key === activeKey}
              menu={menu}
              onRename={setRenaming}
            />
          ))}
        </TabStrip>
      ) : null}
      {renaming ? (
        <NameForm
          key={`${renaming.root}:${renaming.path}`}
          initial={renaming.path.split("/").at(-1) ?? renaming.path}
          onSubmit={rename}
          onCancel={() => setRenaming(null)}
        />
      ) : null}
      {showList ? (
        <div className="open-file-list" role="list" aria-label={t("Open files")}>
          <div className="open-file-list-head">
            {sessionId || workspacePrimaryDir ? (
              <button type="button" className="flat" disabled={creatingNote} onClick={() => void newNote()}>
                <i className="ph ph-file-plus" aria-hidden="true" /> {t("New note")}
              </button>
            ) : <span />}
            {files.length > 1 ? (
              <button type="button" className="flat" onClick={() => shell.closeFiles(null)}>
                {t("Close all files")}
              </button>
            ) : null}
          </div>
          {files.map((file) => {
            const name = openFileName(file);
            const displayPath = openFileDisplayPath(file);
            const subPath = displayPath !== name ? displayPath : null;
            return (
              <div
                key={file.key}
                role="listitem"
                className="open-file-row"
                onClick={() => shell.activateFile(file.key)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  menu.openAt(event.clientX, event.clientY, openFileItems(file, shell, requestConfirm, setRenaming, true));
                }}
              >
                <i className="ph ph-file-text open-file-row-icon" aria-hidden="true" />
                <div className="open-file-row-text">
                  <div className="open-file-row-name" title={name}>{name}</div>
                  {subPath ? <div className="open-file-row-path" title={subPath}>{subPath}</div> : null}
                </div>
                <span className="open-file-row-actions" onClick={(event) => event.stopPropagation()}>
                  <button
                    type="button"
                    className="open-file-row-btn"
                    aria-label={t("More actions")}
                    data-tip={t("More actions")}
                    onClick={(event) =>
                      menu.openFor(event.currentTarget, openFileItems(file, shell, requestConfirm, setRenaming, true), "right")
                    }
                  >
                    <i className="ph ph-dots-three" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="open-file-row-btn"
                    aria-label={t("Close")}
                    data-tip={t("Close")}
                    onClick={() => shell.closeFile(file.key)}
                  >
                    <i className="ph ph-x" aria-hidden="true" />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
      {files.map((file) => (
        <OpenFileReader key={file.key} file={file} active={file.key === activeKey} />
      ))}
      {files.length === 0 ? (
        <div className="rp-empty">
          {sessionId || workspacePrimaryDir ? (
            <button type="button" className="flat" disabled={creatingNote} onClick={() => void newNote()}>
              {t("New note")}
            </button>
          ) : t("No open files.")}
        </div>
      ) : null}
      {activeFile ? (
        <PaneActions
          onToCenter={() => main.toCenter({ kind: "file", file: activeFile })}
          menuItems={() => openFileItems(activeFile, shell, requestConfirm, setRenaming, false)}
        />
      ) : null}
      {menu.element}
    </div>
  );
}

/** Shared open-file menu for both the tab strip and the right-pane header ⋯. */
function openFileItems(
  file: OpenFile,
  shell: ReturnType<typeof useShell>,
  requestConfirm: (request: ConfirmRequest) => void,
  onRename: (target: FileTarget) => void,
  includeTabClose: boolean,
): ContextMenuItem[] {
  const change = file.change;
  const address = openFileAddress(file);
  const entry = change
    ? findChange(paneMemory.get<ChangeGroup[] | null>(changesMemoryKey(change.sessionId)), change.path)
    : null;
  const root = file.file?.root;
  const inTree = file.file ? root === "working" || root === "workspace" : Boolean(entry?.contentRef);
  const renamable = renamableFileTarget(file.file);
  const trashTarget = file.file && (root === "working" || root === "workspace")
    ? { ...file.file, root }
    : entry?.contentRef && change
      ? { ...entry.contentRef, sessionId: entry.contentRef.sessionId ?? change.sessionId }
      : null;
  const fullPath = entry?.resolvedPath ?? (file.file ? fileTargetAbsolutePath(file.file) : undefined);

  return fileMenuItems(address, inTree ? () => shell.revealWorkspacePath(address) : undefined, {
    onRename: renamable ? () => onRename(renamable) : undefined,
    onDelete: trashTarget && fullPath
      ? () => {
          const owner = trashTarget.sessionId ?? {
            primaryDir: "draftPrimaryDir" in trashTarget ? trashTarget.draftPrimaryDir : null,
          };
          confirmTrash(requestConfirm, { owner, root: trashTarget.root, path: trashTarget.path, fullPath }, () => shell.closeFile(file.key));
        }
      : undefined,
    deleteDisabled: !trashTarget || !fullPath,
    extraBottom: includeTabClose
      ? [
          { label: t("Close"), icon: "ph-x", separator: true, onSelect: () => shell.closeFile(file.key) },
          { label: t("Close other files"), disabled: shell.openedFiles.length < 2, onSelect: () => shell.closeFiles(file.key) },
          { label: t("Close all files"), onSelect: () => shell.closeFiles(null) },
        ]
      : undefined,
  });
}

/** One tab: the Related chip, with room for a file name and a close over its
 *  right end. It opens the panel's one context menu. */
function OpenFileTab({ file, active, menu, onRename }: {
  file: OpenFile;
  active: boolean;
  menu: ReturnType<typeof useContextMenu>;
  onRename: (target: FileTarget) => void;
}) {
  const { requestConfirm } = useApp();
  const shell = useShell();
  const name = openFileName(file);
  // The stem ellipsizes when the tab is narrow; its extension never does.
  const dot = name.lastIndexOf(".");
  const change = file.change;
  const address = openFileAddress(file);
  const resolvedDragPath = () => {
    const entry = change
      ? findChange(paneMemory.get<ChangeGroup[] | null>(changesMemoryKey(change.sessionId)), change.path)
      : null;
    return entry?.resolvedPath ?? address;
  };
  const menuBind = menu.bind(() => openFileItems(file, shell, requestConfirm, onRename, true));

  return (
    <div className={`open-file-tab${active ? " on" : ""}`} role="presentation">
      <button
        type="button"
        role="tab"
        aria-selected={active}
        data-tab-key={file.key}
        data-tip={address}
        className={active ? "on" : ""}
        {...draggableWorkspacePath(resolvedDragPath())}
        onClick={() => shell.activateFile(file.key)}
        {...menuBind}
      >
        <i className={`ph ${change ? "ph-pencil-simple-line" : "ph-file-text"}`} />
        <span className="file-name">
          <span className="file-stem">{dot > 0 ? name.slice(0, dot) : name}</span>
          {dot > 0 ? <span className="file-ext">{name.slice(dot)}</span> : null}
        </span>
      </button>
      <button type="button" className="tab-close" aria-label={`${t("Close")} ${name}`} onClick={() => shell.closeFile(file.key)}>
        <i className="ph ph-x" />
      </button>
    </div>
  );
}

/** One open file's reader. It stays mounted while another file is on show.
 *  The center shows the same reader with its own view (`onViewChange`). */
export function OpenFileReader({ file, active, onViewChange }: {
  file: OpenFile;
  active: boolean;
  onViewChange?: (view: OpenFile["view"]) => void;
}) {
  const app = useApp();
  const shell = useShell();
  const target = file.file;
  const change: ChangeTarget | null = file.change;
  const entry = useChangeEntry(change?.sessionId ?? null, change?.path);
  // How the content route reaches the current file: the file's own address, else the change's.
  const fileRef = target && target.root !== "local"
    ? { root: target.root, path: target.path }
    : entry?.contentRef ? { root: entry.contentRef.root, path: entry.contentRef.path } : null;
  const candidateAbsolute =
    target?.root === "local"
      ? target.path
      : (target && fileTargetAbsolutePath(target)) ?? entry?.resolvedPath ?? change?.path;
  const absolutePath = candidateAbsolute && isAbsolutePath(candidateAbsolute) ? candidateAbsolute : undefined;
  // Attaching goes to the message of the conversation the file belongs to.
  const attachments = useDraft(target?.sessionId ?? NEW_DRAFT).draft.attachments;
  const staged = target?.root === "workspace" && attachments.includes(target.path);
  return (
    <div className="open-file-reader" hidden={!active}>
      <FilePreview
        sessionId={entry?.contentRef?.sessionId ?? target?.sessionId ?? null}
        draftPrimaryDir={target?.sessionId === null ? target.draftPrimaryDir : undefined}
        path={openFileDisplayPath(file)}
        fileRef={fileRef}
        absolutePath={absolutePath}
        diff={change ? entry?.diff : undefined}
        readOnly={target?.root === "records" && target.path === ROLE_FILE_SNAPSHOT_NAME}
        mode={file.view}
        onModeChange={(view) => (onViewChange ? onViewChange(view) : shell.setFileView(file.key, view))}
        onSaved={(saved) => {
          const savedAbs = (absolutePath ?? saved.path ?? "").toLowerCase();
          if (
            savedAbs &&
            ((app.discovery?.prompts ?? []).some((p) => p.path.toLowerCase() === savedAbs) ||
              (app.discovery?.skills ?? []).some((s) => (s.path ?? "").toLowerCase() === savedAbs))
          ) {
            void app.refreshDiscovery();
          }
          // A conflict copy saved to a sibling: follow it there.
          if (!target || target.root === "local" || saved.path === target.path) return;
          const name = saved.path.split("/").at(-1) ?? saved.path;
          shell.openTarget({ ...target, path: saved.path, absolutePath: target.absolutePath?.replace(/[^\\/]+$/, () => name) });
        }}
        footer={target?.root === "workspace" ? (
          <button
            className="attach-open-file"
            onClick={() => staged ? unstageInDraft(target.sessionId, [target.path]) : stageInDraft(target.sessionId, [target.path])}
          >
            {staged ? t("Remove from message") : t("Attach to message")}
          </button>
        ) : null}
        revision={file.revision}
        visible={active}
      />
    </div>
  );
}
