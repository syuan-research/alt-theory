import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  expandAllFeature,
  hotkeysCoreFeature,
  syncDataLoaderFeature,
} from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import type { WorkingFolderDescriptor, WorkingTreeEntry, WorkspaceFileEntry } from "@/api/types";
import {
  listWorkingDirectory,
  listRecentWorkingFiles,
  listWorkingFolders,
  listWorkspaceFiles,
  renameFile,
  searchWorkingDirectory,
  type FileOwner,
} from "@/api/session-files";
import { currentLang, t } from "@/i18n";
import { useConversationContext } from "@/context/ConversationContext";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { FolderHead, ListTools, NameForm } from "@/components/inspector/FolderList";
import type { FileTarget } from "@/lib/viewTarget";
import { fileNameDate, fmtTime } from "@/lib/format";
import { buildFileTreeModel, getFileTreeNode, treeExpansion, withFolderEntries, type FileTreeNode } from "@/lib/fileTree";
import { usePaneMemory } from "@/lib/paneMemory";
import { useFindTarget } from "@/lib/find";
import { copyText } from "@/lib/clipboard";
import { confirmTrash, createAndOpenNote, draggableWorkspacePath, fileMenuItems } from "@/lib/fileMenu";
import { isExternalOnlyPath } from "../../../../shared/artifact-types";
import { desktopFiles, openPath } from "@/lib/native";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { parseFileQuery, relativePathQueryScore } from "../../../../shared/quick-find";

type ManagedTreeEntry = WorkspaceFileEntry | { path: string; isDirectory: true };
type DeleteTreeEntry = (path: string, fullPath: string, isFolder: boolean) => void;

export function WorkspaceTree() {
  const app = useApp();
  const conv = useConversationContext();
  const shell = useShell();
  const [attachments, setAttachments] = useState<{ sessionId: string; entries: WorkspaceFileEntry[]; directories: string[] } | null>(null);
  const [working, setWorking] = useState<{ scope: string; folders: WorkingFolderDescriptor[]; workspacePath?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandSignal, setExpandSignal] = useState(0);
  const [collapseSignal, setCollapseSignal] = useState(0);
  // Ctrl+F on the tree focuses the existing filter (an open file registers
  // its own preview instead).
  const filterRef = useRef<HTMLDivElement>(null);
  useFindTarget(filterRef, {
    focus: () => {
      const input = filterRef.current?.querySelector("input");
      input?.focus();
      input?.select();
    },
  });

  const sessionId = conv.sessionId;
  // A run or the user's own new note / rename re-reads the lists.
  const [ownChanges, setOwnChanges] = useState(0);
  const runCount = conv.runSettledCount + ownChanges;
  // The name being typed: a new note's (from null) or a rename's.
  const [naming, setNaming] = useState<{ from: FileTarget | null; name: string } | null>(null);
  const primaryDir = conv.workspacePrimaryDir;
  const fileOwner = useMemo<FileOwner>(() => sessionId ?? { primaryDir }, [sessionId, primaryDir]);
  const scopeKey = sessionId ?? `draft:${primaryDir}`;
  const folderScope = JSON.stringify([sessionId, primaryDir]);
  const workingFolders = working?.scope === folderScope ? working.folders : [];
  const workspacePath = working?.scope === folderScope ? working.workspacePath ?? "" : "";
  const entries = !sessionId ? [] : attachments?.sessionId === sessionId ? attachments.entries : null;
  const directories = attachments?.sessionId === sessionId ? attachments.directories : undefined;
  // View state that outlives the pane (the tree unmounts on every collapse
  // or rail switch) lives in pane memory. A file opened here becomes an open
  // file (OpenFilesPanel), so the tree is never replaced by a preview.
  const [query, setQuery] = usePaneMemory(`${scopeKey}:files:query`, "");
  // Name = the folder trees; recent = each folder's files flat, newest first.
  const [order, setOrder] = usePaneMemory<"name" | "recent">(`${scopeKey}:files:order`, "name");
  const [toolsOpen, setToolsOpen] = usePaneMemory("files:toolsOpen", true);
  const recent = order === "recent";
  const [browsing, setBrowsing] = usePaneMemory<{ folderId: string; path: string } | null>(`${scopeKey}:files:browsing`, null);
  const resultScroll = useRef({ outer: 0, inner: 0, folderId: "" });
  const [closedFolders, setClosedFolders] = usePaneMemory<string[]>(`${scopeKey}:files:closedFolders`, []);
  const folderClosed = (id: string) => (!query.trim() || browsing !== null) && closedFolders.includes(id);
  const toggleFolder = (id: string) =>
    setClosedFolders((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));

  const folders = workingFolders;

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void listWorkingFolders(fileOwner).then((working) => {
      if (cancelled) return;
      setWorking({ scope: folderScope, ...working });
    }).catch((e) => !cancelled && setError(e?.message ?? "Failed to load files"));
    if (sessionId) {
      void listWorkspaceFiles(sessionId).then((res) => {
        if (!cancelled) setAttachments({ sessionId, entries: res.entries ?? res.files, directories: res.directories ?? [] });
      }).catch((e) => !cancelled && setError(e?.message ?? "Failed to load files"));
    }
    return () => { cancelled = true; };
  }, [fileOwner, folderScope, sessionId, runCount, app.projects, app.globalFolders]);

  useEffect(() => {
    const target = shell.workspaceRevealPath;
    if (!target) return;
    setQuery(target.split(/[\\/]/).filter(Boolean).at(-1) ?? target);
    shell.clearWorkspaceRevealPath();
  }, [shell.workspaceRevealPath, shell.clearWorkspaceRevealPath, setQuery]);

  const normalizedQuery = browsing ? "" : query.trim();
  const orderControl = (
    <div className="files-view-toggle" role="tablist" aria-label={t("Sort order")}>
      <button
        type="button"
        role="tab"
        aria-selected={!recent}
        className={`flat${!recent ? " on" : ""}`}
        data-tip={t("Browse as folder tree")}
        onClick={() => { setBrowsing(null); setOrder("name"); }}
      >
        <i className="ph ph-tree-structure" aria-hidden="true" />
        <span>{t("Tree")}</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={recent}
        className={`flat${recent ? " on" : ""}`}
        data-tip={t("Sort by most recently modified")}
        onClick={() => { setBrowsing(null); setOrder("recent"); }}
      >
        <i className="ph ph-clock" aria-hidden="true" />
        <span>{t("Recent")}</span>
      </button>
    </div>
  );
  const fileQuery = parseFileQuery(normalizedQuery);
  const managedFolderPath = workspacePath || workingFolders.find((folder) => folder.managed)?.path || "";
  const filterEntries = (items: ManagedTreeEntry[]): ManagedTreeEntry[] =>
    normalizedQuery
      ? withFolderEntries(items).map((entry) => ({ entry, score: relativePathQueryScore(
          fileQuery,
          entry.path.split(/[\\/]/).at(-1) ?? "",
          entry.path,
          managedFolderPath ? `${managedFolderPath}/${entry.path}` : undefined,
        ) }))
          .filter(({ score }) => score > 0)
          .sort((a, b) => b.score - a.score || a.entry.path.localeCompare(b.entry.path))
          .map(({ entry }) => entry)
      : items;
  const visibleWorkingFolders = folders.filter((folder) => !folder.managed || folder.role === "primary");
  const expandedWorkingCount = visibleWorkingFolders.filter(
    (folder) => folder.available && !folder.managed && !folderClosed(folder.id),
  ).length;
  const unboundedWorkingTree = expandedWorkingCount === 1;


  const referenceEntries = useMemo(
    () => filterEntries((entries ?? []).filter((entry) => /^(uploads|extracted)\//.test(entry.path))),
    [entries, normalizedQuery, managedFolderPath]
  );
  const conversationFolderEntries = useMemo(
    () => filterEntries([
      ...(entries ?? []).filter((entry) => !/^(uploads|extracted)\//.test(entry.path)),
      ...(directories ?? []).filter((path) => !/^(uploads|extracted)(\/|$)/.test(path)).map((path) => ({ path, isDirectory: true as const })),
    ]),
    [entries, directories, normalizedQuery, managedFolderPath]
  );
  const openFolderResult = (folderId: string, path: string) => {
    const group = [...(filterRef.current?.closest(".body")?.querySelectorAll<HTMLElement>("[data-folder-id]") ?? [])]
      .find((element) => element.dataset.folderId === folderId);
    resultScroll.current = {
      outer: filterRef.current?.closest(".body")?.scrollTop ?? 0,
      inner: group?.querySelector<HTMLElement>(".working-tree")?.scrollTop ?? 0,
      folderId,
    };
    setClosedFolders((current) => current.filter((id) => id !== folderId));
    setBrowsing({ folderId, path });
  };
  const backToResults = () => {
    setBrowsing(null);
    requestAnimationFrame(() => {
      const body = filterRef.current?.closest(".body");
      filterRef.current?.querySelector("input")?.focus({ preventScroll: true });
      if (body) body.scrollTop = resultScroll.current.outer;
      const group = [...(body?.querySelectorAll<HTMLElement>("[data-folder-id]") ?? [])]
        .find((element) => element.dataset.folderId === resultScroll.current.folderId);
      const tree = group?.querySelector<HTMLElement>(".working-tree");
      if (tree) tree.scrollTop = resultScroll.current.inner;
    });
  };
  const clearSearch = () => { setQuery(""); setBrowsing(null); };

  const workspaceTarget = (entry: ManagedTreeEntry): FileTarget | null => {
    if (("isDirectory" in entry && entry.isDirectory) || !sessionId || !("kind" in entry)) return null;
    const absolutePath = managedFolderPath ? `${managedFolderPath}/${entry.path}` : undefined;
    return { kind: "file", sessionId, root: "workspace", path: entry.path, absolutePath };
  };
  const workingTarget = (path: string, absolutePath?: string): FileTarget => sessionId
    ? { kind: "file", sessionId, root: "working", path, absolutePath }
    : { kind: "file", sessionId: null, draftPrimaryDir: primaryDir, root: "working", path, absolutePath };
  const workingEntryTarget = (entry: WorkingTreeEntry): FileTarget => {
    const folder = workingFolders.find(item => item.id === entry.folderId);
    return workingTarget(`${entry.folderId}/${entry.path}`, folder ? `${folder.path}/${entry.path}` : undefined);
  };
  const openFileTarget = (target: FileTarget | null) => {
    if (!target) return;
    const abs = target.root === "local" ? target.path : target.absolutePath;
    if (desktopFiles() && abs && isExternalOnlyPath(abs)) {
      void openPath(abs).catch((error) => window.alert(String(error)));
      return;
    }
    shell.openTarget(target);
  };
  const openFile = (entry: ManagedTreeEntry) => openFileTarget(workspaceTarget(entry));
  const openWorkingFile = (entry: WorkingTreeEntry) => openFileTarget(workingEntryTarget(entry));
  const deleteEntry = (root: "working" | "workspace", path: string, fullPath: string, isFolder: boolean) => {
    confirmTrash(app.requestConfirm, { owner: fileOwner, root, path, fullPath, isFolder }, () => setOwnChanges((value) => value + 1));
  };
  const deleteManaged: DeleteTreeEntry = (path, fullPath, isFolder) => deleteEntry("workspace", path, fullPath, isFolder);
  const startRename = (target: FileTarget | null) => {
    if (target) setNaming({ from: target, name: target.path.split("/").at(-1) ?? target.path });
  };
  // Notes land in the main folder, which is the conversation folder without a project.
  const noteFolder = workingFolders.find((folder) => folder.role === "primary" && folder.available);
  const submitName = async (name: string): Promise<boolean> => {
    try {
      const from = naming?.from;
      if (!from) {
        await createAndOpenNote({
          sessionId,
          draftPrimaryDir: conv.workspacePrimaryDir,
          openTarget: shell.openTarget,
          name,
          mode: "edit",
        });
      } else if (from.root === "working" || from.root === "workspace") {
        const moved = await renameFile(fileOwner, from.root, from.path, name);
        shell.renameFile(from, { ...from, path: moved.path, absolutePath: moved.absolutePath });
      }
      setOwnChanges((value) => value + 1);
      setNaming(null);
      return true;
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  return (
    <div onKeyDown={(event) => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing || !query.trim()) return;
      event.preventDefault();
      event.stopPropagation();
      if (browsing) backToResults(); else clearSearch();
    }}>
      <ListTools
        filterRef={filterRef}
        query={query}
        onQuery={(value) => { setBrowsing(null); setQuery(value); }}
        onEscape={browsing ? backToResults : clearSearch}
        onBack={browsing ? backToResults : undefined}
        onClear={clearSearch}
        placeholder={t("Filter files")}
        controls={orderControl}
        toolsOpen={toolsOpen}
        onToggleTools={() => setToolsOpen((open) => !open)}
        rowActions={noteFolder ? (
          <button
            type="button"
            className="files-tools-toggle"
            aria-label={t("New note")}
            data-tip={t("New note")}
            onClick={() => setNaming({ from: null, name: `${t("Untitled {date}", { date: fileNameDate(new Date(), currentLang()) })}.md` })}
          >
            <i className="ph ph-note-pencil" aria-hidden="true" />
          </button>
        ) : null}
        {...(!recent && (workingFolders.some((folder) => folder.available && !folder.managed) || (entries?.length ?? 0) > 0)
          ? {
              onExpandAll: () => {
                setClosedFolders([]);
                setExpandSignal((value) => value + 1);
              },
              onCollapseAll: () => {
                setClosedFolders(folders.map((folder) => folder.id));
                setCollapseSignal((value) => value + 1);
              },
            }
          : {})}
      />
      {naming ? (
        <NameForm
          key={naming.from ? `${naming.from.root}:${naming.from.path}` : "new"}
          initial={naming.name}
          onSubmit={submitName}
          onCancel={() => setNaming(null)}
        />
      ) : null}
      {visibleWorkingFolders.length > 0 ? (
        <div className="working-folders">
          {visibleWorkingFolders.map((folder) => (
            <div className="working-folder-group" key={folder.id} data-folder-id={folder.id}>
              <FolderHead
                path={folder.path}
                role={`${folder.role === "primary"
                  ? t("Main folder")
                  : folder.role === "global"
                    ? t("Global folder")
                    : t("Companion folder")}${folder.managed ? ` · ${t("conversation folder")}` : ""}`}
                available={folder.available}
                closed={folderClosed(folder.id)}
                onToggle={folder.available && !folder.managed ? () => toggleFolder(folder.id) : undefined}
              />
              {!folder.available ? (
                <div className="working-folder-missing">{t("Folder is not available on this device.")}</div>
              ) : null}
              {folder.available && !folder.managed && recent && !normalizedQuery && !browsing ? (
                <div hidden={folderClosed(folder.id)}>
                  <RecentWorkingFiles
                    key={`${scopeKey}:${folder.id}`}
                    owner={fileOwner}
                    folderId={folder.id}
                    basePath={folder.path}
                    refreshSignal={runCount}
                    unbounded={unboundedWorkingTree}
                    onOpenFile={openWorkingFile}
                    onRename={(entry) => startRename(workingEntryTarget(entry))}
                    onDelete={(path, fullPath) => deleteEntry("working", `${folder.id}/${path}`, fullPath, false)}
                  />
                </div>
              ) : folder.available && !folder.managed ? (
                // Folded with `hidden`, not unmounted: the loaded levels and
                // expansion stay. A filter searches the full folder even in Recent view.
                <div hidden={folderClosed(folder.id)}>
                <WorkingTree
                  key={`${scopeKey}:${folder.id}`}
                  owner={fileOwner}
                  folderId={folder.id}
                  onOpenFile={openWorkingFile}
                  basePath={folder.path}
                  refreshSignal={runCount}
                  expandSignal={expandSignal}
                  collapseSignal={collapseSignal}
                  query={query}
                  browseMode={browsing !== null}
                  browsePath={browsing?.folderId === folder.id ? browsing.path : undefined}
                  unbounded={unboundedWorkingTree}
                  onOpenFolder={(path) => openFolderResult(folder.id, path)}
                  onRename={(entry) => startRename(workingEntryTarget(entry))}
                  onDelete={(path, fullPath, isFolder) => deleteEntry("working", `${folder.id}/${path}`, fullPath, isFolder)}
                  memoryKey={`${scopeKey}:files:${folder.id}`}
                />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {error ? (
        <div className="rp-empty">{error}</div>
      ) : !entries ? (
        <div className="rp-empty">{t("Loading…")}</div>
      ) : entries.length === 0 && !directories?.length ? null : (
        <>
          {recent && !normalizedQuery && !browsing ? (
            <RecentList
              entries={[...referenceEntries, ...conversationFolderEntries]
                .filter((entry): entry is WorkspaceFileEntry => "kind" in entry)
                .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))}
              basePath={managedFolderPath}
              dragPath={(entry) => entry.path}
              onOpen={openFile}
              onRename={(entry) => {
                if (/^(uploads|extracted)\//.test(entry.path)) return;
                startRename(workspaceTarget(entry));
              }}
              canRename={(entry) => !/^(uploads|extracted)\//.test(entry.path)}
              onDelete={(path, fullPath) => deleteManaged(path, fullPath, false)}
            />
          ) : null}
          {(!recent || normalizedQuery || browsing) && referenceEntries.length > 0 ? (
            <>
              <div className="files-section-title">{t("Attachments")}</div>
              <div className="tree">
                <FileTree
                  entries={referenceEntries}
                  onOpenFile={openFile}
                  basePath={managedFolderPath}
                  dragPath={(path) => path}
                  expandSignal={expandSignal}
                  collapseSignal={collapseSignal}
                  label={t("Attachments")}
                  onDelete={deleteManaged}
                  filterActive={Boolean(normalizedQuery)}
                  onOpenFolder={(entry) => openFolderResult("references", entry.path)}
                  revealPath={browsing?.folderId === "references" ? browsing.path : undefined}
                  memoryKey={`${sessionId}:files:references`}
                />
              </div>
            </>
          ) : null}
          {(!recent || normalizedQuery || browsing) && conversationFolderEntries.length > 0 ? (
            <>
              <div className="files-section-title">{t("Conversation folder")}</div>
              <div className="tree">
                <FileTree
                  entries={conversationFolderEntries}
                  onOpenFile={openFile}
                  basePath={managedFolderPath}
                  dragPath={(path) => path}
                  expandSignal={expandSignal}
                  collapseSignal={collapseSignal}
                  label={t("Conversation folder")}
                  filterActive={Boolean(normalizedQuery)}
                  onOpenFolder={(entry) => openFolderResult("conversation", entry.path)}
                  onRename={(entry) => startRename(workspaceTarget(entry))}
                  onDelete={deleteManaged}
                  revealPath={browsing?.folderId === "conversation" ? browsing.path : undefined}
                  memoryKey={`${sessionId}:files:conversation`}
                />
              </div>
            </>
          ) : null}
        </>
      )}
      <button
        type="button"
        className="rp-note rp-note-action"
        onClick={() => shell.openSettings("folders")}
      >
        {t("Folders can be configured in Settings.")}
      </button>
    </div>
  );
}

function splitDisplayPath(relPath: string): { name: string; dir: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx < 0 ? { name: normalized, dir: "" } : { name: normalized.slice(idx + 1), dir: normalized.slice(0, idx) };
}

/** Flat newest-first rows (Files' "Recently modified" order), filename-first so narrow panes stay readable. */
function RecentList<T extends { path: string; updatedAt: string | null }>({
  entries,
  basePath,
  dragPath,
  onOpen,
  onRename,
  canRename,
  onDelete,
}: {
  entries: T[];
  basePath?: string;
  dragPath?: (entry: T) => string;
  onOpen: (entry: T) => void;
  onRename?: (entry: T) => void;
  canRename?: (entry: T) => boolean;
  onDelete?: (path: string, fullPath: string) => void;
}) {
  const menu = useContextMenu();
  const fullPathOf = (entry: T) => (basePath ? `${basePath}/${entry.path}` : entry.path);
  return (
    <>
      {entries.map((entry) => {
        const fullPath = fullPathOf(entry);
        const allowRename = Boolean(onRename && (!canRename || canRename(entry)));
        const { name, dir } = splitDisplayPath(entry.path);
        return (
          <button
            key={entry.path}
            className={`file-item${dir ? " two-line" : ""}`}
            data-tip={fullPath}
            {...draggableWorkspacePath(dragPath ? dragPath(entry) : fullPath)}
            {...menu.bind(() =>
              fileMenuItems(fullPath, undefined, {
                onRename: allowRename ? () => onRename!(entry) : undefined,
                onDelete: onDelete ? () => onDelete(entry.path, fullPath) : undefined,
              }),
            )}
            onClick={() => onOpen(entry)}
          >
            <i className="ph ph-file-text" />
            <span className="file-row-main">
              <span className="file-row-name">{name}</span>
              {dir ? <span className="file-row-dir">{dir}</span> : null}
            </span>
            <span className="delta">{entry.updatedAt ? fmtTime(entry.updatedAt) : ""}</span>
          </button>
        );
      })}
      {menu.element}
    </>
  );
}

/** Flat relevance-ordered search hits: filename-first with quiet relative parent path. */
function SearchResultsList({
  entries,
  basePath,
  onOpenFile,
  onOpenFolder,
  onRename,
  onDelete,
}: {
  entries: WorkingTreeEntry[];
  basePath: string;
  onOpenFile: (entry: WorkingTreeEntry) => void;
  onOpenFolder: (path: string) => void;
  onRename?: (entry: WorkingTreeEntry) => void;
  onDelete: DeleteTreeEntry;
}) {
  const menu = useContextMenu();
  const fullPathOf = (relPath: string) => `${basePath.replace(/[\\/]+$/, "")}/${relPath}`;
  return (
    <>
      {entries.map((entry) => {
        const fullPath = fullPathOf(entry.path);
        const { name, dir } = splitDisplayPath(entry.path);
        return (
          <button
            key={`${entry.isDirectory ? "d" : "f"}:${entry.path}`}
            type="button"
            className={`file-item${dir ? " two-line" : ""}`}
            data-tip={fullPath}
            {...draggableWorkspacePath(fullPath)}
            {...menu.bind(() =>
              fileMenuItems(fullPath, undefined, {
                onRename: onRename && !entry.isDirectory ? () => onRename(entry) : undefined,
                onDelete: () => onDelete(entry.path, fullPath, entry.isDirectory),
              }),
            )}
            onClick={() => (entry.isDirectory ? onOpenFolder(entry.path) : onOpenFile(entry))}
          >
            <i className={`ph ${entry.isDirectory ? "ph-folder" : "ph-file-text"}`} />
            <span className="file-row-main">
              <span className="file-row-name">{name}</span>
              {dir ? <span className="file-row-dir">{dir}</span> : null}
            </span>
            {entry.updatedAt ? <span className="delta">{fmtTime(entry.updatedAt)}</span> : null}
          </button>
        );
      })}
      {menu.element}
    </>
  );
}

function RecentWorkingFiles({
  owner,
  folderId,
  basePath,
  refreshSignal,
  unbounded,
  onOpenFile,
  onRename,
  onDelete,
}: {
  owner: FileOwner;
  folderId: string;
  basePath: string;
  refreshSignal: number;
  unbounded?: boolean;
  onOpenFile: (entry: WorkingTreeEntry) => void;
  onRename?: (entry: WorkingTreeEntry) => void;
  onDelete?: (path: string, fullPath: string) => void;
}) {
  const [result, setResult] = useState<{ entries: WorkingTreeEntry[]; truncated: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    listRecentWorkingFiles(owner, folderId)
      .then((response) => !cancelled && setResult({ entries: response.entries, truncated: Boolean(response.truncated) }))
      .catch(() => !cancelled && setResult({ entries: [], truncated: false }));
    return () => { cancelled = true; };
  }, [owner, folderId, refreshSignal]);
  if (!result) return <div className="rp-note">{t("Loading…")}</div>;
  if (result.entries.length === 0) return <div className="rp-note">{t("No matching files.")}</div>;
  return (
    <div className={`working-tree${unbounded ? " unbounded" : ""}`}>
      <RecentList
        entries={result.entries}
        basePath={basePath}
        onOpen={onOpenFile}
        onRename={onRename}
        onDelete={onDelete}
      />
      {result.truncated ? <div className="rp-note">{t("Showing the 200 most recently modified files.")}</div> : null}
    </div>
  );
}

function WorkingTree({
  owner,
  folderId,
  onOpenFile,
  basePath,
  refreshSignal,
  expandSignal,
  collapseSignal,
  query,
  browseMode,
  browsePath,
  unbounded,
  onOpenFolder,
  onRename,
  onDelete,
  memoryKey,
}: {
  owner: FileOwner;
  folderId: string;
  onOpenFile: (entry: WorkingTreeEntry) => void;
  basePath: string;
  refreshSignal: number;
  expandSignal: number;
  collapseSignal: number;
  query: string;
  browseMode: boolean;
  browsePath?: string;
  unbounded?: boolean;
  onOpenFolder: (path: string) => void;
  onRename?: (entry: WorkingTreeEntry) => void;
  onDelete: DeleteTreeEntry;
  memoryKey: string;
}) {
  const [childrenByPath, setChildrenByPath] = useState(
    () => new Map<string, WorkingTreeEntry[]>(),
  );
  const [resolvedExpandSignal, setResolvedExpandSignal] = useState(0);
  const [searchResult, setSearchResult] = useState<{ query: string; entries: WorkingTreeEntry[]; truncated: boolean } | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const searchToken = useRef<{ refresh: number; token: string } | null>(null);
  const childrenRef = useRef(childrenByPath);
  const loadingPaths = useRef(new Set<string>());
  const previousRefreshSignal = useRef(refreshSignal);
  const previousExpandSignal = useRef(expandSignal);
  childrenRef.current = childrenByPath;

  const loadDirectory = useCallback(async (path: string, force = false) => {
    const existing = childrenRef.current.get(path);
    if (!force && existing) return existing;
    if (loadingPaths.current.has(path)) return existing ?? [];
    loadingPaths.current.add(path);
    setBrowseError(null);
    try {
      const response = await listWorkingDirectory(owner, folderId, path);
      setChildrenByPath((current) => {
        const next = new Map(current);
        const survivingDirectories = new Set(
          response.entries
            .filter((entry) => entry.isDirectory)
            .map((entry) => entry.path),
        );
        for (const oldEntry of current.get(path) ?? []) {
          if (!oldEntry.isDirectory || survivingDirectories.has(oldEntry.path)) continue;
          for (const cachedPath of next.keys()) {
            if (
              cachedPath === oldEntry.path ||
              cachedPath.startsWith(`${oldEntry.path}/`)
            ) {
              next.delete(cachedPath);
            }
          }
        }
        next.set(path, response.entries);
        return next;
      });
      return response.entries;
    } catch (error) {
      setBrowseError(error instanceof Error ? error.message : String(error));
      return existing ?? [];
    } finally {
      loadingPaths.current.delete(path);
    }
  }, [folderId, owner]);

  useEffect(() => {
    setChildrenByPath(new Map());
    loadingPaths.current.clear();
    void loadDirectory("", true);
  }, [loadDirectory]);

  useEffect(() => {
    const search = query.trim();
    if (!search) {
      setSearchResult(null);
      searchToken.current = null;
      return;
    }
    if (browseMode) return;
    // One token per search: refining the query reuses the server's walk.
    if (searchToken.current?.refresh !== refreshSignal) {
      searchToken.current = { refresh: refreshSignal, token: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    }
    const { token } = searchToken.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchWorkingDirectory(owner, folderId, search, {
        searchToken: token,
        signal: controller.signal,
      }).then((response) => {
        setSearchResult({ query: search, entries: response.entries, truncated: Boolean(response.truncated) });
      }).catch(() => {
        if (!controller.signal.aborted) setSearchResult({ query: search, entries: [], truncated: false });
      });
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [browseMode, folderId, query, owner, refreshSignal]);

  useEffect(() => {
    if (browsePath === undefined) return;
    let cancelled = false;
    const reveal = async () => {
      const parts = browsePath.split("/").filter(Boolean);
      for (let i = 0; i < parts.length && !cancelled; i += 1) {
        await loadDirectory(parts.slice(0, i).join("/"));
      }
    };
    void reveal();
    return () => { cancelled = true; };
  }, [browsePath, loadDirectory]);

  useEffect(() => {
    if (refreshSignal === previousRefreshSignal.current) return;
    previousRefreshSignal.current = refreshSignal;
    const loadedPaths = new Set(childrenRef.current.keys());
    // Refresh a directory only if its parent still lists it after the change.
    const refresh = async (path: string): Promise<void> => {
      const entries = await loadDirectory(path, true);
      await Promise.all(entries.filter((entry) => entry.isDirectory && loadedPaths.has(entry.path)).map((entry) => refresh(entry.path)));
    };
    void refresh("");
  }, [loadDirectory, refreshSignal]);

  useEffect(() => {
    if (expandSignal === previousExpandSignal.current) return;
    previousExpandSignal.current = expandSignal;
    let cancelled = false;
    const loadAll = async (path: string): Promise<void> => {
      const children = await loadDirectory(path);
      for (const child of children) {
        if (cancelled) return;
        if (child.isDirectory && !child.isSymbolicLink) await loadAll(child.path);
      }
    };
    void loadAll("").then(() => {
      if (!cancelled) setResolvedExpandSignal((value) => value + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [expandSignal, loadDirectory]);

  const searching = Boolean(query.trim() && !browseMode);
  const activeResult = searchResult?.query === query.trim() ? searchResult : null;
  const entries = useMemo(
    () => searching ? (activeResult?.entries ?? []) : [...childrenByPath.values()].flat(),
    [childrenByPath, searching, activeResult],
  );
  if (searching && activeResult === null) {
    return <div className="rp-note">{t("Searching files…")}</div>;
  }
  if (entries.length === 0 && !browseError) return searching
    ? <div className="rp-note">{t("No matching files.")}</div>
    : null;
  return (
    <div className={`working-tree${unbounded ? " unbounded" : ""}`}>
      {browseError && !searching && <div className="rp-note">{browseError}</div>}
      {searching ? (
        <SearchResultsList
          entries={entries}
          basePath={basePath}
          onOpenFile={onOpenFile}
          onOpenFolder={onOpenFolder}
          onRename={onRename}
          onDelete={onDelete}
        />
      ) : (
        <FileTree
          entries={entries}
          onOpenFile={onOpenFile}
          canOpen={(entry) => !entry.isDirectory}
          onExpandFolder={(entry) => void loadDirectory(entry.path)}
          initiallyExpanded={false}
          expandNewFolders={false}
          basePath={basePath}
          dragPath={(path) => `${basePath.replace(/[\\/]+$/, "")}/${path}`}
          expandSignal={resolvedExpandSignal}
          collapseSignal={collapseSignal}
          label={basePath}
          filterActive={false}
          onOpenFolder={(entry) => onOpenFolder(entry.path)}
          onRename={onRename}
          onDelete={onDelete}
          revealPath={browsePath}
          memoryKey={memoryKey}
        />
      )}
      {searching && activeResult?.truncated ? <div className="rp-note">{t("Showing the most relevant matches. Refine your search for more.")}</div> : null}
    </div>
  );
}

function FileTree<T extends { path: string; isDirectory?: boolean }>({
  entries,
  onOpenFile,
  basePath,
  canOpen = () => true,
  onExpandFolder,
  onOpenFolder,
  initiallyExpanded = true,
  expandNewFolders = true,
  dragPath,
  expandSignal,
  collapseSignal,
  label,
  filterActive = false,
  revealPath,
  memoryKey,
  onRename,
  onDelete,
}: {
  entries: T[];
  onOpenFile: (entry: T) => void;
  basePath: string;
  canOpen?: (entry: T) => boolean;
  onExpandFolder?: (entry: T) => void;
  onOpenFolder?: (entry: T) => void;
  initiallyExpanded?: boolean;
  expandNewFolders?: boolean;
  dragPath?: (treePath: string) => string;
  expandSignal: number;
  collapseSignal: number;
  label: string;
  filterActive?: boolean;
  revealPath?: string;
  /** Pane-memory key: which folders were open survives a remount. */
  memoryKey: string;
  /** Offered on a file's menu where the user may rename it. */
  onRename?: (entry: T) => void;
  onDelete: DeleteTreeEntry;
}) {
  const menu = useContextMenu();
  const model = useMemo(() => buildFileTreeModel(entries, basePath, filterActive), [basePath, entries, filterActive]);
  const [browseExpanded, setBrowseExpanded] = usePaneMemory<string[]>(
    `${memoryKey}:expanded`,
    () => (initiallyExpanded && !filterActive ? model.folderIds : []),
  );
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const seenFolderIds = useRef(new Set(filterActive ? [] : model.folderIds));
  const previousExpandSignal = useRef(expandSignal);
  const previousCollapseSignal = useRef(collapseSignal);
  const requestedFolderIds = useRef(new Set<string>());
  const [searchExpansion, setSearchExpansion] = useState<{ model: typeof model; items: string[] }>();
  const searchItems = searchExpansion?.model === model ? searchExpansion.items : model.folderIds;
  const [expandedItems, setExpandedItems] = treeExpansion(filterActive, [browseExpanded, setBrowseExpanded], [searchItems, (change) => {
    setSearchExpansion((previous) => {
      const items = previous?.model === model ? previous.items : model.folderIds;
      return { model, items: typeof change === "function" ? change(items) : change };
    });
  }]);
  const copyResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastReveal = useRef("");
  const tree = useTree<FileTreeNode<T>>({
    rootItemId: model.rootId,
    state: { expandedItems },
    setExpandedItems,
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().isFolder,
    dataLoader: {
      getItem: (itemId) => model.nodes.get(itemId)!,
      getChildren: (itemId) => model.nodes.get(itemId)?.children ?? [],
    },
    onPrimaryAction: (item) => {
      const entry = item.getItemData().entry;
      if (!entry) return;
      if (filterActive && entry.isDirectory && onOpenFolder) onOpenFolder(entry);
      else if (!entry.isDirectory && canOpen(entry)) onOpenFile(entry);
    },
    features: [syncDataLoaderFeature, hotkeysCoreFeature, expandAllFeature],
  });

  useEffect(() => {
    tree.rebuildTree();
    if (filterActive) return;
    const nextFolderIds = new Set(model.folderIds);
    setBrowseExpanded((current) => [
      ...current.filter((id) => nextFolderIds.has(id)),
      ...(expandNewFolders
        ? model.folderIds.filter((id) => !seenFolderIds.current.has(id))
        : []),
    ]);
    seenFolderIds.current = nextFolderIds;
  }, [expandNewFolders, filterActive, model, setBrowseExpanded, tree]);

  useEffect(() => {
    if (filterActive || !onExpandFolder) return;
    for (const id of expandedItems) {
      if (requestedFolderIds.current.has(id)) continue;
      const entry = model.nodes.get(id)?.entry;
      if (entry?.isDirectory) {
        requestedFolderIds.current.add(id);
        onExpandFolder(entry);
      }
    }
  }, [expandedItems, filterActive, model, onExpandFolder]);

  useEffect(() => {
    if (expandSignal === previousExpandSignal.current) return;
    previousExpandSignal.current = expandSignal;
    void tree.expandAll();
  }, [expandSignal, tree]);

  useEffect(() => {
    if (collapseSignal === previousCollapseSignal.current) return;
    previousCollapseSignal.current = collapseSignal;
    tree.collapseAll();
  }, [collapseSignal, tree]);

  useEffect(() => {
    if (!revealPath) { lastReveal.current = ""; return; }
    const target = model.nodes.get(`node:${revealPath}`);
    if (!target || lastReveal.current === revealPath) return;
    lastReveal.current = revealPath;
    const parts = revealPath.split("/");
    setExpandedItems((current) => [...new Set([
      ...current,
      ...parts.map((_, index) => `node:${parts.slice(0, index + 1).join("/")}`),
    ])]);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const row = [...(containerRef.current?.querySelectorAll<HTMLElement>("[data-tree-path]") ?? [])]
        .find((element) => element.dataset.treePath === revealPath);
      row?.scrollIntoView({ block: "nearest" });
      row?.focus({ preventScroll: true });
    }));
  }, [model, revealPath, setExpandedItems]);

  useEffect(() => () => {
    if (copyResetTimer.current) clearTimeout(copyResetTimer.current);
  }, []);

  return (
    <div ref={containerRef}><div {...tree.getContainerProps(label)}>
      {tree.getItems().map((item) => {
        const node = getFileTreeNode(model, item.getId());
        if (!node) return null;
        const isFolder = item.isFolder();
        const canOpenItem = node.isFolder || !node.entry || canOpen(node.entry);
        const pathWasCopied = copiedPath === node.fullPath;
        const copyLabel = t(pathWasCopied ? "Path copied" : "Copy path");
        const entry = node.entry;
        const menuBind = menu.bind(() =>
          fileMenuItems(node.fullPath, undefined, {
            onRename: onRename && entry && !node.isFolder ? () => onRename(entry) : undefined,
            onDelete: () => onDelete(node.path, node.fullPath, isFolder),
          }),
        );
        return (
          <div
            {...item.getProps()}
            key={item.getKey()}
            className="ti"
            data-tree-path={node.path}
            onClickCapture={filterActive && node.entry?.isDirectory && onOpenFolder ? (event) => {
              if ((event.target as HTMLElement).closest("button")) return;
              event.preventDefault();
              event.stopPropagation();
              onOpenFolder(node.entry!);
            } : undefined}
            style={{ paddingLeft: 8 + item.getItemMeta().level * 20 }}
            aria-disabled={!canOpenItem || undefined}
            data-tip={!canOpenItem ? "Too large to preview" : node.fullPath}
            {...draggableWorkspacePath(dragPath ? dragPath(node.path) : null)}
            {...menuBind}
          >
            {isFolder ? (
              <i className={`ph ph-caret-down tree-caret${item.isExpanded() ? "" : " closed"}`} />
            ) : (
              <i className="tree-caret-placeholder" />
            )}
            <i className={isFolder
              ? `ph ${item.isExpanded() ? "ph-folder-open" : "ph-folder"}`
              : "ph ph-file-text"}
            />
            <span>{node.name}</span>
            <button
              className={`tree-copy${pathWasCopied ? " copied" : ""}`}
              data-tip={copyLabel}
              aria-label={`${copyLabel}: ${node.fullPath}`}
              onClick={(event) => {
                event.stopPropagation();
                void copyText(node.fullPath).then((copied) => {
                  if (!copied) return;
                  setCopiedPath(node.fullPath);
                  if (copyResetTimer.current) clearTimeout(copyResetTimer.current);
                  copyResetTimer.current = setTimeout(() => setCopiedPath(null), 1800);
                });
              }}
            >
              <i className="ph ph-copy" aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {menu.element}
    </div></div>
  );
}
