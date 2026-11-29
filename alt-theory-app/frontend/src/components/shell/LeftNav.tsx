import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { SlideMark } from "@/components/ui/SlideMark";
import { Grab } from "@/components/ui/Grab";
import type { SessionSummary } from "@/api/types";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { t } from "@/i18n";
import { relativeTimeLabel } from "@/lib/format";
import {
  buildWorkspaceTree,
  canTakeMainline,
  contentRailMatchIds,
  familyMembersOf,
  folderLabel,
  isFamilyHead,
  isListMember,
  listedOriginLabel,
  nearestAncestor,
  purposeIcon,
  railMatchIds,
  sessionTitle,
  type WorkspaceTree,
} from "@/lib/sessionList";
import { Workbench } from "@/components/shell/Workbench";
import { SessionImportDialog } from "@/components/shell/SessionImportDialog";
import { HelpMenu } from "@/components/shell/HelpMenu";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";

/** The left pane's own containers: a double-click there folds the pane. */
const LEFT_BLANK = ".left, .left .full, .left-head, .user-nav, .sessions, .workspaces, .left-foot, .left-foot-tools, .set-rail";
import { VersionsEntry } from "@/components/shell/VersionsDialog";
import { scrollAffectsAnchor, useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { DesksBlock, useDeskPlaces } from "@/components/shell/Desks";
import { promoteToMainline as promoteToMainlineRequest, searchSessionContent } from "@/api/sessions";
import { getWorkingFolders, saveWorkingFolders, type ProjectFolder } from "@/api/config";
import {
  pickDirectory,
  revealPath,
} from "@/lib/native";
import { fetchSessionDetail } from "@/api/sessions";
import {
  getSessionListSort,
  saveSessionListSort,
  type SessionListSort,
} from "@/api/config";
import { BrandMark } from "@/components/shell/BrandMark";
import {
  downloadMarkdown,
  markdownFileName,
  sessionTranscriptToMarkdown,
} from "@/lib/sessionMarkdown";
import { copyText } from "@/lib/clipboard";
import { NEW_DRAFT, readDraft } from "@/lib/draft";
import { useFindTarget } from "@/lib/find";
import { conversationState } from "@/lib/listActivity";
import { ConversationState } from "@/components/conversation/ConversationState";
import { usePaneMemory } from "@/lib/paneMemory";
import { CONTEXT_DIM_DELAY_MS } from "@/lib/pane-layout";
import { clearLocate, showInList, useListLocate } from "@/lib/listLocate";
import { draggableSession, draggedSession } from "@/lib/sessionDrag";
import { isPathQuery, quickFindScore, quickFindTerms } from "../../../../shared/quick-find";

/** Hover text saying where a listed child came from (alpha.6). */
function originTitle(session: SessionSummary): string | undefined {
  const label = listedOriginLabel(session);
  if (!label) return undefined;
  return {
    Branch: t("Branch of another conversation"),
    "From subagent": t("Came from a subagent"),
    "From BTW": t("Came from a BTW side conversation"),
  }[label];
}

/** A <details> menu never closes itself when an item is clicked — close it here. */
function closeMenu(e: { currentTarget: HTMLElement }) {
  e.currentTarget.closest("details")?.removeAttribute("open");
}

/**
 * Position a `position: fixed` `.list-menu` from the summary it belongs to.
 * With top:auto the browser uses the menu's static spot, which for rows deep
 * in a scrolled list lands far below the row or off-screen. Anchor to the
 * clicked row and flip above when the bottom overflows the viewport. Then add
 * `.anchored` so CSS reveals it (kept opacity:0 until now, so the first paint
 * after `open` never shows the wrong spot). Shared by the session-row and
 * folder-group kebab menus (same `.list-menu`).
 */
function anchorMenuToSummary(details: HTMLDetailsElement) {
  const menu = details.querySelector<HTMLElement>(".list-menu");
  const summary = details.querySelector<HTMLElement>("summary");
  if (!menu || !summary) return;
  const rect = summary.getBoundingClientRect();
  menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
  const below = rect.bottom + 4;
  menu.style.top =
    below + menu.offsetHeight > window.innerHeight - 8
      ? `${Math.max(8, rect.top - 4 - menu.offsetHeight)}px`
      : `${below}px`;
  menu.classList.add("anchored");
}

/** Clear JS positioning + reveal so the next open starts from a clean state. */
function unanchorMenu(details: HTMLDetailsElement) {
  details
    .querySelector(".list-menu")
    ?.classList.remove("anchored");
}

export function LeftNav({ hidden = false }: { hidden?: boolean }) {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const runningCount = app.sessions.filter((session) =>
    session.runStatus === "running" || session.runStatus === "awaiting-approval").length;
  const railRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const closeOpenMenus = (event: PointerEvent) => {
      railRef.current?.querySelectorAll<HTMLDetailsElement>(
        "details.list-more[open], details.help-menu[open]",
      ).forEach((details) => {
        if (!details.contains(event.target as Node)) details.open = false;
      });
    };
    const closeAllMenus = (event: Event) => {
      railRef.current?.querySelectorAll<HTMLDetailsElement>("details.list-more[open]").forEach((details) => {
        if (scrollAffectsAnchor(details, event.target)) details.open = false;
      });
    };
    const closeTopMenu = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const open = railRef.current?.querySelectorAll<HTMLDetailsElement>(
        "details.list-more[open], details.help-menu[open]",
      );
      const details = open?.[open.length - 1];
      if (!details) return;
      event.preventDefault();
      details.open = false;
      details.querySelector<HTMLElement>("summary")?.focus();
    };
    document.addEventListener("pointerdown", closeOpenMenus);
    document.addEventListener("scroll", closeAllMenus, { capture: true });
    document.addEventListener("keydown", closeTopMenu);
    return () => {
      document.removeEventListener("pointerdown", closeOpenMenus);
      document.removeEventListener("scroll", closeAllMenus, { capture: true });
      document.removeEventListener("keydown", closeTopMenu);
    };
  }, []);

  const foldOnDoubleClick = useFoldOnBlankDoubleClick(!shell.leftCollapsed, () => shell.setLeftCollapsed(true), LEFT_BLANK);
  // Settings surface: same persistent rail instance, content swapped for the
  // settings nav (foot is only "Back to app"; collapsed strip is logo + ←).
  if (shell.surface === "settings") {
    return <SettingsRail hidden={hidden} runningCount={runningCount} />;
  }

  return (
    <aside ref={railRef} className="left" hidden={hidden} {...foldOnDoubleClick}>
      <div
        className="mini"
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest("button, details")) shell.setLeftCollapsed(false);
        }}
      >
        <div className="left-head">
          <button
            className="brand-btn"
            data-tip={t("Expand")}
            onClick={() => shell.setLeftCollapsed(false)}
          >
            <BrandMark count={runningCount} />
          </button>
        </div>
        <button
          className="mini-new"
          data-tip={t("New conversation")}
          onClick={() => {
            shell.openApp();
            main.startNewSession();
          }}
        >
          <i className="ph ph-note-pencil" />
        </button>
        <button
          className="mini-search"
          data-tip={t("Search")}
          onClick={() => {
            shell.setLeftCollapsed(false);
            shell.setSearchOpen(true);
          }}
        >
          <i className="ph ph-magnifying-glass" />
        </button>
        <button
          className={`mini-search${shell.surface === "files" ? " on" : ""}`}
          data-tip={t("Conversation files")}
          onClick={() => shell.openFiles()}
        >
          <i className="ph ph-files" />
        </button>
        <button
          className="mini-search"
          data-tip={t("Conversation list")}
          onClick={() => {
            shell.setLeftCollapsed(false);
            requestAnimationFrame(() =>
              document.querySelector(".sessions .sess.active")?.scrollIntoView({ block: "center" }),
            );
          }}
        >
          <i className="ph ph-chat" />
        </button>
        <div style={{ flex: 1 }} />
        {/* Collapsed, only the gear stays (owner 2026-11-27); Versions comes back when an update is waiting. */}
        {shell.versions.status?.newer ? <VersionsEntry /> : null}
        <button
          className="mini-gear"
          data-tip={t("Settings")}
          onClick={() => shell.openSettings()}
        >
          <i className="ph ph-gear" />
        </button>
      </div>

      <div
        className="full"
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, }}
      >
        <div className="left-head">
          <span className="brand-lockup">
            <BrandMark count={runningCount} />
            <span className="wordmark">{t("Alt Theory")}</span>
          </span>
          <div className="icons">
            <button
              className="icon-btn"
              data-tip={t("Collapse")}
              onClick={() => shell.setLeftCollapsed(true)}
            >
              <i className="ph ph-sidebar-simple" />
            </button>
          </div>
        </div>

        <UserNav onImport={() => shell.setImportOpen(true)} />
        <Workbench />

        <div className="left-foot">
          <button className="gear" data-tip={t("Settings")} aria-label={t("Settings")} onClick={() => shell.openSettings()}>
            <i className="ph ph-gear" />
          </button>
          <div className="left-foot-tools">
            <VersionsEntry />
            <HelpMenu />
          </div>
        </div>
      </div>
      <SessionImportDialog
        open={shell.importOpen}
        onClose={() => shell.setImportOpen(false)}
      />
    </aside>
  );
}

/**
 * The settings surface's view of the shared left rail. Expanded: brand head,
 * the settings nav (same .set-item rows the old set-nav rendered), and a foot
 * with only "Back to app". Collapsed: the logo (expands) and ← (back to app),
 * nothing else.
 */
function SettingsRail({ hidden, runningCount }: { hidden?: boolean; runningCount: number }) {
  const shell = useShell();

  const setRailRef = useRef<HTMLElement>(null);
  const foldOnDoubleClick = useFoldOnBlankDoubleClick(!shell.leftCollapsed, () => shell.setLeftCollapsed(true), LEFT_BLANK);
  const items = [
    { key: "general", label: t("General"), icon: "ph-gear" },
    { key: "models", label: t("Models"), icon: "ph-cpu" },
    { key: "agents", label: t("Subagents"), icon: "ph-arrow-elbow-down-right" },
    { key: "folders", label: t("Projects & folders"), icon: "ph-folders" },
    { key: "rolekb", label: t("Role & knowledge"), icon: "ph-book-open" },
    { key: "skills", label: t("Skills"), icon: "ph-magic-wand" },
    { key: "features", label: t("Help center"), icon: "ph-lifebuoy" },
    { key: "trash", label: t("Trash"), icon: "ph-trash" },
    { key: "about", label: t("About"), icon: "ph-info" },
  ];

  if (shell.leftCollapsed) {
    // The expanded markup stays and only the ink is hidden: the logo, the nav
    // icons and the back arrow keep their expanded positions by construction,
    // with no hand-tuned offsets left to drift when type or padding changes.
    return (
      <aside className="left" hidden={hidden} {...foldOnDoubleClick} onClick={(event) => {
        if (!(event.target as HTMLElement).closest("button")) shell.setLeftCollapsed(false);
      }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
          <div className="left-head">
            <button
              className="brand-btn"
              data-tip={t("Expand")}
              onClick={() => shell.setLeftCollapsed(false)}
            >
              <BrandMark count={runningCount} />
            </button>
          </div>
          <nav className="set-rail" ref={setRailRef}>
            {items.map((item) => (
              <button
                key={item.key}
                className={`set-item${shell.settingsPanel === item.key ? " on" : ""}`}
                data-tip={item.label}
                onClick={() => shell.setSettingsPanel(item.key)}
              >
                <i className={`ph ${item.icon}`} />
                <span className="lbl">{item.label}</span>
              </button>
            ))}
            <SlideMark within={setRailRef} at={shell.settingsPanel} />
          </nav>
          <div className="left-foot">
            <button className="gear" data-tip={t("Back to app")} onClick={() => shell.openApp()}>
              <i className="ph ph-arrow-left" />
              <span className="lbl">{t("Back to app")}</span>
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="left" hidden={hidden} {...foldOnDoubleClick}>
      <div
        className="full"
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <div className="left-head">
          <span className="brand-lockup">
            <BrandMark count={runningCount} />
            <span className="wordmark">{t("Alt Theory")}</span>
          </span>
          <div className="icons">
            <button
              className="icon-btn"
              data-tip={t("Collapse")}
              onClick={() => shell.setLeftCollapsed(true)}
            >
              <i className="ph ph-sidebar-simple" />
            </button>
          </div>
        </div>
        <nav className="set-rail" ref={setRailRef}>
          {items.map((item) => (
            <button
              key={item.key}
              className={`set-item${shell.settingsPanel === item.key ? " on" : ""}`}
              onClick={() => shell.setSettingsPanel(item.key)}
            >
              <i className={`ph ${item.icon}`} />
              <span className="lbl">{item.label}</span>
            </button>
          ))}
          <SlideMark within={setRailRef} at={shell.settingsPanel} />
        </nav>
        <div className="left-foot">
          <button className="gear" onClick={() => shell.openApp()}>
            <i className="ph ph-arrow-left" />
            <span className="lbl">{t("Back to app")}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}

const CONVERSATION_PREVIEW_COUNT = 5;

function familyPreview(
  rootId: string,
  childrenByParent: WorkspaceTree["childrenByParent"],
  foldedFamilies: Set<string>,
  activeId: string | null,
) {
  const parents = new Map<string, string>();
  const collect = (id: string) => {
    if (foldedFamilies.has(id)) return;
    for (const child of childrenByParent.get(id) ?? []) {
      parents.set(child.sessionId, id);
      collect(child.sessionId);
    }
  };
  collect(rootId);
  if (parents.size <= CONVERSATION_PREVIEW_COUNT) return null;

  // Reserve the active branch's path, then fill in the existing display order.
  const ids = new Set<string>();
  for (let id = activeId; id && parents.has(id); id = parents.get(id) ?? null) {
    ids.add(id);
  }
  for (const id of parents.keys()) {
    if (ids.size >= CONVERSATION_PREVIEW_COUNT) break;
    ids.add(id);
  }
  return ids.size < parents.size ? { ids, count: parents.size } : null;
}

function projectPreviewCount(roots: SessionSummary[], childrenByParent: WorkspaceTree["childrenByParent"]): number {
  const rowCount = (root: SessionSummary): number =>
    1 + (childrenByParent.get(root.sessionId) ?? []).reduce((sum, child) => sum + rowCount(child), 0);
  let rows = 0;
  for (const [index, root] of roots.entries()) {
    const next = rows + rowCount(root);
    if (next > 5) return index + (rows < 3 ? 1 : 0);
    rows = next;
  }
  return roots.length;
}

function SessionRootList({
  roots,
  tree,
  folderHit,
  visibleIds,
  expanded,
  onToggleExpanded,
  foldedFamilies,
  onToggleFamily,
  onOpen,
  draggable,
  cap,
  emptyLabel = t("No conversations"),
}: {
  roots: SessionSummary[];
  tree: WorkspaceTree;
  folderHit: boolean;
  visibleIds: Set<string> | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  foldedFamilies: Set<string>;
  onToggleFamily: (id: string) => void;
  /** `newWorkspace`: Cmd/Ctrl+click or the menu's Open on a new desk. */
  onOpen: (id: string, newWorkspace?: boolean) => void;
  draggable: boolean;
  cap?: number;
  emptyLabel?: string;
}) {
  const { selectedCatalogSessionId } = useMainView();
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(new Set());
  const previewCount = cap ?? projectPreviewCount(roots, tree.childrenByParent);
  const shown = expanded || visibleIds !== null ? roots : roots.slice(0, previewCount);
  return (
    <>
      {roots.length === 0 ? (
        <div className="rp-empty ws-empty">{emptyLabel}</div>
      ) : null}
      {shown.map((root) => {
        const id = root.sessionId;
        const preview = visibleIds === null
          ? familyPreview(id, tree.childrenByParent, foldedFamilies, selectedCatalogSessionId)
          : null;
        const showAll = expandedFamilies.has(id);
        return (
          <Fragment key={id}>
            <SessionNode
              session={root}
              childrenByParent={tree.childrenByParent}
              indent={0}
              onOpen={onOpen}
              draggable={draggable}
              foldedFamilies={foldedFamilies}
              onToggleFamily={onToggleFamily}
              visibleIds={folderHit ? null : visibleIds}
              previewIds={showAll ? undefined : preview?.ids}
            />
            {preview ? (
              <button
                type="button"
                className="group-more family-more"
                aria-expanded={showAll}
                onClick={() => setExpandedFamilies((current) => {
                  const next = new Set(current);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })}
              >
                {showAll ? t("Show less") : t("Show all ({count})", { count: preview.count })}
              </button>
            ) : null}
          </Fragment>
        );
      })}
      {visibleIds === null && roots.length > previewCount ? (
        <button className="group-more" onClick={onToggleExpanded}>
          {expanded ? t("Show less") : t("Show all ({count})", { count: roots.length })}
        </button>
      ) : null}
    </>
  );
}

type HistorySection = "standalone" | "projects";
const SECTION_DRAG_START = 18;
const SECTION_DROP_DISTANCE = 36;
const SECTION_ORDER_KEY = "alt-history-projects-first";

function UserNav({ onImport }: { onImport: () => void }) {
  const app = useApp();
  const conv = useConversationContext();
  const main = useMainView();
  const shell = useShell();
  const [historyHovered, setHistoryHovered] = useState(false);
  const [historyDimmed, setHistoryDimmed] = useState(false);
  const canDimHistory = shell.surface === "app" && !shell.searchOpen;

  useEffect(() => {
    if (!canDimHistory) return;
    const timer = window.setTimeout(() => setHistoryDimmed(!historyHovered), historyHovered ? 300 : CONTEXT_DIM_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [canDimHistory, historyHovered]);
  const navRef = useRef<HTMLDivElement>(null);
  const deskPlaces = useDeskPlaces();
  // Ctrl+F with the list last touched opens and focuses this filter.
  useFindTarget(navRef, {
    focus: () => {
      shell.setSearchOpen(true);
      window.setTimeout(() => {
        const input = navRef.current?.querySelector<HTMLInputElement>(".inline-search input");
        input?.focus();
        input?.select();
      }, 0);
    },
  });
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const [projectsCollapsed, setProjectsCollapsed] = useState(false);
  const [looseCollapsed, setLooseCollapsed] = useState(false);
  const [projectsFirst, setProjectsFirst] = useState(() => {
    try { return localStorage.getItem(SECTION_ORDER_KEY) === "1"; } catch { return false; }
  });
  const sectionPress = useRef<{ y: number; pointerId: number; dragging: boolean } | null>(null);
  const [sectionDrag, setSectionDrag] = useState<{ source: HistorySection; ready: boolean; top: number; left: number } | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [foldedFamilies, setFoldedFamilies] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [listSort, setListSort] = useState<SessionListSort>({
    folders: "name",
    conversations: "modified",
  });
  // In-place filter (proto E): the magnifier reveals a borderless field;
  // typing narrows folders and conversations right here.
  // Pane memory, not useState: Settings swaps this nav out (SettingsRail),
  // and the open search box (ShellContext) came back without its text.
  const [railQuery, setRailQuery] = usePaneMemory("rail:search:query", "");
  const locate = useListLocate();
  const [searchScope, setSearchScope] = usePaneMemory<"names" | "content">("rail:search:scope", "names");
  const [contentResult, setContentResult] = useState<{ query: string; ids: string[] } | null>(null);
  const [contentSearchError, setContentSearchError] = useState("");
  const [pendingRelated, setPendingRelated] = useState<{ centerId: string; childId: string } | null>(null);
  const openRelated = (childId: string) => shell.openTarget({ kind: "conversation", sessionId: childId });
  useEffect(() => {
    if (!shell.searchOpen) setRailQuery("");
  }, [shell.searchOpen]);

  useEffect(() => {
    const query = railQuery.trim();
    if (searchScope !== "content" || !query || !shell.searchOpen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchSessionContent(query, controller.signal)
        .then((ids) => setContentResult({ query, ids }))
        .catch((error) => {
          if (controller.signal.aborted) return;
          setContentSearchError(error instanceof Error ? error.message : String(error));
        });
    }, 240);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [railQuery, searchScope, shell.searchOpen]);

  useEffect(() => {
    if (!pendingRelated) return;
    if (conv.sessionId === pendingRelated.centerId) {
      openRelated(pendingRelated.childId);
      setPendingRelated(null);
    } else if (main.selectedCatalogSessionId !== pendingRelated.centerId) {
      // The user opened something else: never pop this child in later.
      // ponytail: a server-refused open keeps it until the next selection.
      setPendingRelated(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.sessionId, main.selectedCatalogSessionId, pendingRelated]);

  useEffect(() => {
    void getSessionListSort().then(setListSort);
  }, []);

  const tree = useMemo(
    () =>
      buildWorkspaceTree(
        app.sessions,
        app.knownWorkspaces,
        listSort,
        app.sessionDisplayNames,
        searchScope === "names" ? railQuery.trim() : "",
        locate?.id,
      ),
    [app.sessions, app.knownWorkspaces, app.sessionDisplayNames, listSort, railQuery, searchScope, locate],
  );

  // Projects (v1.5.1): the group's label is the project's name (defaults to
  // the main folder's). Companions left the rail (WP-C, 2026-09-08) — the
  // label's tooltip lists main / companion folders and the name.
  const projectByDir = useMemo(
    () => new Map(app.projects.map((project) => [project.primaryDir, project])),
    [app.projects],
  );
  const groups = useMemo(
    () =>
      tree.groups.map((group) => {
        const project = projectByDir.get(group.dir);
        if (project?.name) return { ...group, label: project.name };
        return group;
      }),
    [tree, projectByDir],
  );
  const projectGroups = useMemo(
    () => groups.filter((group) => group.dir),
    [groups],
  );
  const looseGroup = useMemo(
    () => groups.find((group) => !group.dir),
    [groups],
  );

  const contentIds = searchScope === "content" && contentResult?.query === railQuery.trim()
    ? new Set(contentResult.ids) : null;
  const visibleIds = useMemo(() =>
    searchScope === "content" && railQuery.trim()
      ? contentRailMatchIds(app.sessions, contentIds ?? new Set())
      : railMatchIds(app.sessions, railQuery, app.sessionDisplayNames, locate?.id),
    [app.sessions, railQuery, app.sessionDisplayNames, searchScope, contentResult, locate],
  );
  const countConversations = (roots: SessionSummary[]): number => roots.reduce(
    (count, session) => count + 1 + countConversations(tree.childrenByParent.get(session.sessionId) ?? []),
    0,
  );
  const sectionIsFirst = (section: HistorySection) => section === "projects" ? projectsFirst : !projectsFirst;
  const canDropSection = (section: HistorySection, delta: number) => (sectionIsFirst(section) ? delta : -delta) >= SECTION_DROP_DISTANCE;
  const sectionTitleEvents = (section: HistorySection, toggle: () => void) => ({
    onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      sectionPress.current = null;
      if (visibleIds !== null) return;
      sectionPress.current = { y: event.clientY, pointerId: event.pointerId, dragging: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
      const press = sectionPress.current;
      if (!press || press.pointerId !== event.pointerId) return;
      const delta = event.clientY - press.y;
      if (!press.dragging && Math.abs(delta) < SECTION_DRAG_START) return;
      press.dragging = true;
      const { left } = event.currentTarget.getBoundingClientRect();
      setSectionDrag({ source: section, ready: canDropSection(section, delta), left, top: Math.min(event.clientY + 12, window.innerHeight - 36) });
    },
    onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
      const press = sectionPress.current;
      if (!press || press.pointerId !== event.pointerId) return;
      setSectionDrag(null);
      if (!press.dragging || !canDropSection(section, event.clientY - press.y)) return;
      const next = !projectsFirst;
      const title = event.currentTarget;
      setProjectsFirst(next);
      try { localStorage.setItem(SECTION_ORDER_KEY, next ? "1" : "0"); } catch { /* applies for this view */ }
      requestAnimationFrame(() => title.scrollIntoView({ block: "nearest" }));
    },
    onPointerCancel() { sectionPress.current = null; setSectionDrag(null); },
    onDragStart(event: ReactDragEvent<HTMLButtonElement>) { event.preventDefault(); },
    onClick(event: ReactMouseEvent<HTMLButtonElement>) {
      const dragged = sectionPress.current?.dragging;
      sectionPress.current = null;
      if (event.detail === 0 || !dragged) toggle();
    },
  });
  const sectionTarget = sectionDrag?.ready ? (sectionDrag.source === "projects" ? "standalone" : "projects") : null;
  // "Find in list" is the list's own search with one hit: the conversation and its family.
  // Typing anything else ends it, as it ends any search.
  const locateApplied = useRef({ nonce: 0, query: "" });
  useEffect(() => {
    if (!locate) return;
    locateApplied.current = { nonce: locate.nonce, query: railQuery };
    setSearchScope("names");
    setRailQuery(locate.id);
    const undo = showInList(locate.id);
    const timer = undo ? window.setTimeout(() => undo(false), 2500) : undefined;
    return () => { if (timer) window.clearTimeout(timer); };
  }, [locate]);
  useEffect(() => {
    // The query is still the one from before the search was typed in, until it is.
    const { nonce, query } = locateApplied.current;
    if (locate && nonce === locate.nonce && railQuery !== locate.id && railQuery !== query) clearLocate();
  }, [locate, railQuery]);
  const unlistedHits = contentIds
    ? app.sessions.filter((session) => contentIds.has(session.sessionId) && !isListMember(session) && !session.deletedAt)
    : [];
  const sessionsById = new Map(app.sessions.map((session) => [session.sessionId, session]));

  const chooseSort = (next: SessionListSort) => {
    setListSort(next);
    void saveSessionListSort(next).catch((error) =>
      window.alert(error instanceof Error ? error.message : String(error)),
    );
  };

  const workspaceDirs = useMemo(() => {
    const dirs = new Set(app.knownWorkspaces);
    for (const session of app.sessions) {
      if (session.workspacePrimaryDir) dirs.add(session.workspacePrimaryDir);
    }
    return [...dirs].sort((a, b) =>
      folderLabel(a).localeCompare(folderLabel(b)),
    );
  }, [app.knownWorkspaces, app.sessions]);

  const toggleGroup = (id: string) =>
    setClosedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleFamily = (id: string) =>
    setFoldedFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // A plain click follows the auto-workspace setting; newWorkspace always opens one.
  const openSession = (id: string, newWorkspace = false) => {
    shell.openApp();
    main.openCatalogSession(id, { newWorkspace });
  };

  const openContentHit = (session: SessionSummary) => {
    if (session.forkedFrom?.purpose === "ab-arm") {
      openSession(session.sessionId);
      return;
    }
    const ancestor = nearestAncestor(session, sessionsById, (item) =>
      isListMember(item) && item.hasSessionFile && !item.deletedAt);
    if (!ancestor) {
      openSession(session.sessionId);
      return;
    }
    shell.openApp();
    if (conv.sessionId === ancestor.sessionId) openRelated(session.sessionId);
    else if (main.openCatalogSession(ancestor.sessionId)) {
      setPendingRelated({ centerId: ancestor.sessionId, childId: session.sessionId });
    }
  };

  const startConversationIn = (dir: string | null) => {
    conv.setDraftWorkspace(dir);
    shell.openApp();
    main.startNewSession();
  };

  // Header folder selector. With a conversation open this must MOVE that
  // conversation (server re-point: permissions + file tree rebuild in the new
  // folder) — a draft-only change would leave the UI claiming a workspace the
  // session never got. Without a session it stays the draft picker for the
  // next conversation.
  const chooseFolder = (dir: string | null) => {
    if (!conv.sessionId) {
      conv.setDraftWorkspace(dir);
      return;
    }
    if ((dir ?? "") === (conv.workspacePrimaryDir ?? "")) return;
    const label = dir ? folderLabel(dir) : t("Standalone conversations");
    app.requestConfirm({
      message: t("Move this conversation to work in \"{label}\"?", { label }),
      details: [
        t("Its whole family moves with it — branches and attached conversations always share one main folder."),
        t("Alt will ask for permissions again in the new folder."),
        t("Files already on disk are not moved."),
      ],
      confirmLabel: t("Move"),
      onConfirm: () => {
        void app
          .repointSession(conv.sessionId as string, dir)
          .catch((error) =>
            window.alert(error instanceof Error ? error.message : String(error)),
          );
      },
    });
  };

  const addFolder = async () => {
    const path = await pickDirectory(t("Full path of the project to add:"));
    if (!path) return;
    try {
      await app.addKnownWorkspace(path);
      // A new project is added to work in it: start its first conversation there (owner 2026-11-26).
      startConversationIn(path);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };

  /** Add a companion folder to the project this rail group belongs to (v1.5.1). */
  const addProjectFolder = async (project: ProjectFolder) => {
    const path = await pickDirectory(t("Full path of the folder to add to this project:"));
    if (!path || project.secondaryDirs.includes(path)) return;
    try {
      const current = await getWorkingFolders();
      await saveWorkingFolders({
        projects: current.projects.map((entry) =>
          entry.id === project.id
            ? { ...entry, secondaryDirs: [...entry.secondaryDirs, path] }
            : entry,
        ),
      });
      await app.refreshWorkingFolders();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };

  const removeFolder = (dir: string, sessionIds: string[]) => {
    const finish = async () => {
      // The new-conversation draft no longer goes to a folder that is removed.
      if (readDraft(NEW_DRAFT).settings?.workspacePrimaryDir === dir) conv.setDraftWorkspace(null);
      await app.removeKnownWorkspace(dir);
    };
    const run = async () => {
      await Promise.all(sessionIds.map((id) => app.repointSession(id, null)));
      await finish();
    };
    if (sessionIds.length === 0) {
      void finish().catch((error) =>
        window.alert(error instanceof Error ? error.message : String(error)),
      );
      return;
    }
    const project = projectByDir.get(dir);
    app.requestConfirm({
      message:
        t("Move this project's conversations to Standalone conversations, then remove the project from the list? Conversations and files are not deleted."),
      ...(project?.secondaryDirs.length
        ? {
            details: [
              t("The project's companion folders are removed from the list with it."),
            ],
          }
        : {}),
      confirmLabel: t("Move conversations and remove project"),
      cancelLabel: t("Keep this project"),
      onConfirm: () => {
        void run().catch((error) =>
          window.alert(error instanceof Error ? error.message : String(error)),
        );
      },
    });
  };

  const dropSession = (dir: string, event: React.DragEvent) => {
    event.preventDefault();
    setDropTarget(null);
    const sessionId = draggedSession(event);
    if (!sessionId) return;
    const target = dir || null;
    const dragged = app.sessions.find((s) => s.sessionId === sessionId);
    const sourceDir = dragged?.workspacePrimaryDir || "";
    if ((target ?? "") === sourceDir) return; // dropped back on its own folder
    const label = target ? folderLabel(target) : t("Standalone conversations");

    // Whole-folder migration (item 4): when the dragged conversation's current
    // folder holds other conversations too (the "renamed/merged folder" case),
    // offer to move all of them in one go. Default-checked, red, so the user
    // opts in explicitly. Only roots are moved; branches follow their root.
    const siblings = sourceDir
      ? (tree.groups.find((g) => g.dir === sourceDir)?.roots ?? []).filter(
          (s) => s.sessionId !== sessionId,
        )
      : [];
    const canMigrateFolder = siblings.length > 0;

    const repointAll = (ids: string[]) => {
      void Promise.all(
        ids.map((id) => app.repointSession(id, target))
      ).catch((error) => {
        window.alert(error instanceof Error ? error.message : String(error));
      },);
    };

    app.requestConfirm({
      message: t("Move this conversation to work in \"{label}\"?", { label }),
      details: [
        t("Its whole family moves with it — branches and attached conversations always share one main folder."),
        t("Alt will ask for permissions again in the new folder."),
        t("Files already on disk are not moved."),
      ],
      confirmLabel: t("Move"),
      checkbox: canMigrateFolder
        ? {
            label: t("Also move all {count} conversations in \"{folder}\"", { count: siblings.length + 1, folder: folderLabel(sourceDir) }),
            // Moving unrelated folder-mates is opt-in (owner 2026-08-06);
            // the fork FAMILY still always moves together.
            defaultChecked: false,
            danger: true,
          }
        : undefined,
      onConfirm: (result) => {
        const ids =
          canMigrateFolder && result?.checkboxChecked
            ? [sessionId, ...siblings.map((s) => s.sessionId)]
            : [sessionId];
        repointAll(ids);
      },
    });
  };

  return (
    <div
      ref={navRef}
      className={`user-nav${main.workspaces.length > 0 && deskPlaces.includes("left") ? ` joined${visibleIds === null ? " desks-in" : ""}` : ""}`}
      style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, }}
      onKeyDown={(event) => {
        // Escape closes the rail search from anywhere in the rail — the
        // clear button and the scope select take the click focus, so the
        // input's own handler is not enough.
        if (!shell.searchOpen || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        if (navRef.current?.querySelector("details.list-more[open], details.help-menu[open]")) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest("input, textarea, select") && !target.closest(".inline-search")) return;
        event.preventDefault();
        event.stopPropagation();
        shell.setSearchOpen(false);
      }}
    >
      <div className="pad">
        <div className="new-row">
          <div className="split-new">
            <details className="list-more ws-pick">
              <summary
                data-tip={conv.workspacePrimaryDir ?? t("Standalone conversations")}
              >
                <i className={`ph ${conv.workspacePrimaryDir ? "ph-stack" : "ph-note"}`} />
                <span className="ws-label">
                  {conv.workspacePrimaryDir
                    ? folderLabel(conv.workspacePrimaryDir)
                    : t("Standalone conversations")}
                </span>
                <i className="ph ph-caret-down caret" />
              </summary>
              <div className="list-menu">
                <button
                  onClick={(e) => {
                    closeMenu(e);
                    onImport();
                  }}
                >
                  <i className="ph ph-download-simple" />
                  {t("Import conversations…")}
                </button>
                <button
                  onClick={(e) => {
                    closeMenu(e);
                    void addFolder();
                  }}
                >
                  <i className="ph ph-folder-plus" />
                  {t("Add project…")}
                </button>
                <div className="sep" />
                <button
                  onClick={(e) => {
                    e.currentTarget.closest("details")?.removeAttribute("open");
                    chooseFolder(null);
                  }}
                >
                  <i className="ph ph-note" />
                  {t("Standalone conversations")}
                  {!conv.workspacePrimaryDir ? (
                    <i className="ph ph-check check" />
                  ) : null}
                </button>
                {workspaceDirs.map((dir) => (
                  <button
                    key={dir}
                    data-tip={dir}
                    onClick={(e) => {
                      e.currentTarget
                        .closest("details")
                        ?.removeAttribute("open");
                      chooseFolder(dir);
                    }}
                  >
                    <i className="ph ph-stack" />
                    {folderLabel(dir)}
                    {conv.workspacePrimaryDir === dir ? (
                      <i className="ph ph-check check" />
                    ) : null}
                  </button>
                ))}
              </div>
            </details>
            {/* One row for the pane's own tools (owner 2026-11-26): conversation
                files joined search and new. */}
            <button
              type="button"
              className={`btn-new split-search split-files${shell.surface === "files" ? " on" : ""}`}
              aria-label={t("Conversation files")}
              data-tip={t("Conversation files")}
              aria-current={shell.surface === "files" || undefined}
              onClick={() => shell.openFiles()}
            >
              <i className="ph ph-files" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`btn-new split-search${shell.searchOpen ? " on" : ""}`}
              aria-label={t("Search")}
              data-tip={t("Search")}
              aria-expanded={shell.searchOpen}
              onClick={() => shell.setSearchOpen(!shell.searchOpen)}
            >
              <i className="ph ph-magnifying-glass" aria-hidden="true" />
            </button>
            <button
              className="btn-new split-plus"
              data-tip={t("New conversation")}
              aria-label={t("New conversation")}
              onClick={() =>
                startConversationIn(conv.workspacePrimaryDir || null)
              }
            >
              <i className="ph ph-note-pencil" />
            </button>
          </div>
        </div>
        {shell.searchOpen ? (
          <div className="inline-search">
            {/* The same field as the Files search (owner: one search look everywhere). */}
            <label className="files-search">
            <i className="ph ph-magnifying-glass" aria-hidden="true" />
            <input
              autoFocus
              placeholder={searchScope === "content" ? t("Search conversation text…") : t("Filter folders and conversations…")}
              value={railQuery}
              onChange={(event) => { setRailQuery(event.target.value); setContentResult(null); setContentSearchError(""); }}
              onKeyDown={(event) => {
                if (event.key === "Escape") shell.setSearchOpen(false);
              }}
            />
            {railQuery ? (
              <button type="button" className="clear" aria-label={t("Clear")} onClick={() => { setRailQuery(""); setContentResult(null); }}>
                <i className="ph ph-x" aria-hidden="true" />
              </button>
            ) : null}
            </label>
            <select aria-label={t("Search in")} value={searchScope} onChange={(event) => { setSearchScope(event.target.value as "names" | "content"); setContentResult(null); setContentSearchError(""); }}>
              <option value="names">{t("Names")}</option>
              <option value="content">{t("Content")}</option>
            </select>
          </div>
        ) : null}
        {/* Desks sit above the scrolling list (owner 2026-11-27): always in
            view, and the list's scrollbar starts below them. */}
        {visibleIds === null && main.workspaces.length > 0 && deskPlaces.includes("left") ? <DesksBlock /> : null}
      </div>
      <div
        className={`sessions${canDimHistory && historyDimmed ? " history-dimmed" : ""}`}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setHistoryHovered(true); }}
        onPointerLeave={() => setHistoryHovered(false)}
      >
        {app.sessionsLoading && app.sessions.length === 0 ? (
          <div className="rp-empty">{t("Loading conversations…")}</div>
        ) : app.sessionsError && app.sessions.length === 0 ? (
          <div className="rp-empty">{app.sessionsError}</div>
        ) : (
          <>
            {/* Pins once there is one, not while the list is filtered (the
                desks are above the scrolling list, in the tool card). */}
            {(() => {
              if (visibleIds !== null) return null;
              const pins = app.pinnedSessions
                .map((id) => sessionsById.get(id))
                .filter((item): item is SessionSummary => Boolean(item && !item.deletedAt));
              if (!pins.length) return null;
              return (
                <div>
                  <div className="workspace-list-head"><span className="workspace-list-title"><i className="ph ph-push-pin section-icon" aria-hidden="true" /><span className="lbl">{t("Pinned")}</span></span></div>
                  {pins.map((pin) => (
                    <SessionNode
                      key={pin.sessionId}
                      session={pin}
                      draggable
                      childrenByParent={NO_CHILDREN}
                      indent={0}
                      onOpen={openSession}
                      foldedFamilies={foldedFamilies}
                      onToggleFamily={toggleFamily}
                    />
                  ))}
                </div>
              );
            })()}
            {(() => {
              const standalone = (() => {
              const looseLabel = t("Standalone conversations");
              const folderHit = searchScope === "names" && visibleIds !== null &&
                quickFindScore(quickFindTerms(railQuery), [{ text: looseLabel, weight: 10 }]) > 0;
              const looseRoots = looseGroup?.roots ?? [];
              const roots =
                visibleIds === null || folderHit
                  ? looseRoots
                  : looseRoots.filter((root) => visibleIds.has(root.sessionId));
              if (visibleIds !== null && roots.length === 0) return null;
              return (
                <div
                  key="independent"
                  className={`history-section${dropTarget === "" ? " drop-target" : ""}${sectionTarget === "standalone" ? " section-reorder-target" : ""}`}
                  onDragOver={
                    (e) => {
                          e.preventDefault();
                          setDropTarget("");
                        }
                  }
                  onDragLeave={
                    () =>
                          setDropTarget((prev) => (prev === "" ? null : prev))
                  }
                  onDrop={(e) => dropSession("", e)}
                >
                  <div className="workspace-list-head">
                    <button
                      type="button"
                      className={`workspace-list-title${looseCollapsed ? " closed" : ""}`}
                      aria-expanded={!looseCollapsed}
                      aria-label={looseLabel}
                      data-tip={sectionDrag ? undefined : looseLabel}
                      {...sectionTitleEvents("standalone", () => setLooseCollapsed((value) => !value))}
                    >
                      <i className="ph ph-chat section-icon" aria-hidden="true" />
                      <span className="lbl">{t("Standalone")}</span>
                      <i className="ph ph-caret-down tw" aria-hidden="true" />
                    </button>
                    <div className="workspace-list-actions">
                      <button
                        type="button"
                        data-tip={t("New conversation")}
                        aria-label={t("New conversation")}
                        onClick={() => startConversationIn(null)}
                      >
                        <i className="ph ph-note-pencil" aria-hidden="true" />
                      </button>
                    </div>
                    {looseCollapsed && visibleIds === null ? (
                      <span className="history-section-count">{countConversations(roots)}</span>
                    ) : null}
                  </div>
                  {looseCollapsed && visibleIds === null ? null : (
                  <SessionRootList
                    roots={roots}
                    tree={tree}
                    folderHit={folderHit}
                    visibleIds={visibleIds}
                    expanded={expandedGroups.has("")}
                    onToggleExpanded={() =>
                      setExpandedGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has("")) next.delete("");
                        else next.add("");
                        return next;
                      })
                    }
                    foldedFamilies={foldedFamilies}
                    onToggleFamily={toggleFamily}
                    onOpen={openSession}
                    draggable
                    cap={CONVERSATION_PREVIEW_COUNT}
                    emptyLabel={t("No standalone conversations")}
                  />
                  )}
                  {visibleIds === null && !looseCollapsed && looseRoots.length > 0 ? (
                    <Grab className="history-section-grab" folded={false} onFold={setLooseCollapsed} toward="up" fullEdge />
                  ) : null}
                </div>
              );
              })();
              const projects = (
                <div key="projects" className={`history-projects${sectionTarget === "projects" ? " section-reorder-target" : ""}`}>
            <div className="workspace-list-head history-projects-head">
              <button
                type="button"
                className={`workspace-list-title${projectsCollapsed ? " closed" : ""}`}
                aria-expanded={!projectsCollapsed}
                aria-label={t("Projects")}
                data-tip={sectionDrag ? undefined : t("Projects")}
                {...sectionTitleEvents("projects", () => setProjectsCollapsed((value) => !value))}
              >
                <i className="ph ph-stack section-icon" aria-hidden="true" />
                <span className="lbl">{t("Projects")}</span>
                <i className="ph ph-caret-down tw" aria-hidden="true" />
              </button>
              <div className="workspace-list-actions">
                <button
                  type="button"
                  className="collapse-all-projects"
                  data-tip={t("Collapse all projects")}
                  aria-label={t("Collapse all projects")}
                  onClick={() => setClosedGroups(new Set(projectGroups.map((group) => group.dir)))}
                >
                  <i className="ph ph-arrows-in-line-vertical" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="expand-all-projects"
                  data-tip={t("Expand all projects")}
                  aria-label={t("Expand all projects")}
                  onClick={() => setClosedGroups(new Set())}
                >
                  <i className="ph ph-arrows-out-line-vertical" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-tip={t("Add project…")}
                  aria-label={t("Add project…")}
                  onClick={() => void addFolder()}
                >
                  <i className="ph ph-folder-plus" aria-hidden="true" />
                </button>
                <details
                  className="list-more list-sort"
                  onToggle={(event) => {
                    const details = event.currentTarget;
                    if (details.open) anchorMenuToSummary(details);
                    else unanchorMenu(details);
                  }}
                >
                  <summary data-tip={t("Sort conversations")}>
                    <i className="ph ph-sort-ascending" />
                  </summary>
                  <div className="list-menu">
                    <div className="list-menu-label">{t("Folders")}</div>
                    {(["name", "modified"] as const).map((value) => (
                      <button
                        key={`folder-${value}`}
                        onClick={(event) => {
                          closeMenu(event);
                          chooseSort({ ...listSort, folders: value });
                        }}
                      >
                        {t(value === "name" ? "Name" : "Modified")}
                        {listSort.folders === value ? <i className="ph ph-check check" /> : null}
                      </button>
                    ))}
                    <div className="sep" />
                    <div className="list-menu-label">{t("Conversations")}</div>
                    {(["name", "modified"] as const).map((value) => (
                      <button
                        key={`conversation-${value}`}
                        onClick={(event) => {
                          closeMenu(event);
                          chooseSort({ ...listSort, conversations: value });
                        }}
                      >
                        {t(value === "name" ? "Name" : "Modified")}
                        {listSort.conversations === value ? <i className="ph ph-check check" /> : null}
                      </button>
                    ))}
                  </div>
                </details>
              </div>
              {projectsCollapsed && visibleIds === null ? (
                <span className="history-section-count">{projectGroups.reduce((count, group) => count + countConversations(group.roots), 0)}</span>
              ) : null}
            </div>
            {!projectsCollapsed && visibleIds === null && projectGroups.length === 0 ?
              <div className="rp-empty ws-empty">{t("No projects")}</div> : null}
            {(!projectsCollapsed || visibleIds !== null) && projectGroups.map((group) => {
            const closed = closedGroups.has(group.dir) && visibleIds === null;
            const project = projectByDir.get(group.dir);
            const companions = project?.secondaryDirs ?? [];
            const folderTip = [
                  `[[${t("Main folder")}]]`,
                  group.dir,
                  ...(companions.length
                    ? [`[[${t("Companion folders")}]]`, ...companions]
                    : []),
                  ...(project?.name
                    ? [`[[${t("Project name")}]]`, project.name]
                    : []),
                ].join("\n");
            // Full paths only for a path-like query: parent folders the rail
            // never shows would otherwise match whole projects.
            const pathQuery = isPathQuery(railQuery);
            const folderHit = searchScope === "names" && visibleIds !== null &&
              quickFindScore(quickFindTerms(railQuery), [
                { text: group.label, weight: 10 },
                { text: pathQuery ? group.dir : null, weight: 3 },
                { text: (pathQuery ? companions : companions.map(folderLabel)).join(" "), weight: 2 },
              ]) > 0;
            const roots =
              visibleIds === null || folderHit
                ? group.roots
                : group.roots.filter((root) => visibleIds.has(root.sessionId));
            if (visibleIds !== null && roots.length === 0) return null;
            return (
              <div
                key={group.dir}
                className={`history-section${dropTarget === group.dir ? " drop-target" : ""}`}
                onDragOver={
                  (e) => {
                        e.preventDefault();
                        setDropTarget(group.dir);
                      }
                }
                onDragLeave={
                  () =>
                        setDropTarget((prev) =>
                          prev === group.dir ? null : prev,
                        )
                }
                onDrop={(e) => dropSession(group.dir, e)}
              >
                <div className="group-row reveal-row">
                  <button
                    className={`group-label ws${closed ? " closed" : ""}`}
                    data-tip={folderTip}
                    onClick={() => toggleGroup(group.dir)}
                  >
                    <i className="ph ph-stack" />
                    <span className="group-name">{group.label}</span>
                  </button>
                  <div className="reveal-layer -fade">
                      <details
                        className="list-more group-folder-more"
                        onToggle={(event) => {
                          const details = event.currentTarget;
                          if (details.open) anchorMenuToSummary(details);
                          else unanchorMenu(details);
                        }}
                      >
                        <summary data-tip={t("Project actions")}>
                          <i className="ph ph-dots-three" />
                        </summary>
                        <div className="list-menu">
                          <button
                            onClick={(event) => {
                              closeMenu(event);
                              void revealPath(group.dir);
                            }}
                          >
                            <i className="ph ph-folder-open" />
                            {t("Show in file manager")}
                          </button>
                          <button
                            onClick={(event) => {
                              closeMenu(event);
                              void navigator.clipboard?.writeText(group.dir);
                            }}
                          >
                            <i className="ph ph-copy" />
                            {t("Copy folder path")}
                          </button>
                          <div className="sep" />
                          {project ? (
                            <button
                              onClick={(event) => {
                                closeMenu(event);
                                void addProjectFolder(project);
                              }}
                            >
                              <i className="ph ph-folder-plus" />
                              {t("Add a folder to this project")}
                            </button>
                          ) : null}
                          {project ? (
                            <button
                              onClick={(event) => {
                                closeMenu(event);
                                shell.openSettings("folders");
                              }}
                            >
                              <i className="ph ph-folders" />
                              {t("Manage folders in this project")}
                            </button>
                          ) : null}
                          <button
                            onClick={(event) => {
                              closeMenu(event);
                              removeFolder(
                                group.dir,
                                group.roots.map((root) => root.sessionId),
                              );
                            }}
                          >
                            <i className="ph ph-minus-circle" />
                            {t("Remove this project from the list")}
                          </button>
                        </div>
                      </details>
                    <button
                      className="group-add"
                      data-tip={t("New conversation in {label}", { label: group.label })}
                      onClick={() => startConversationIn(group.dir)}
                    >
                      <i className="ph ph-note-pencil" />
                    </button>
                  </div>
                </div>
                {!closed ? (
                  <SessionRootList
                    roots={roots}
                    tree={tree}
                    folderHit={folderHit}
                    visibleIds={visibleIds}
                    expanded={expandedGroups.has(group.dir)}
                    onToggleExpanded={() =>
                      setExpandedGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(group.dir)) next.delete(group.dir);
                        else next.add(group.dir);
                        return next;
                      })
                    }
                    foldedFamilies={foldedFamilies}
                    onToggleFamily={toggleFamily}
                    onOpen={openSession}
                    draggable
                  />
                ) : null}
              </div>
            );
          })}
            {visibleIds === null && !projectsCollapsed && projectGroups.length > 0 ? (
              <Grab className="history-section-grab" folded={false} onFold={setProjectsCollapsed} toward="up" fullEdge />
            ) : null}
                </div>
              );
              return projectsFirst ? [projects, standalone] : [standalone, projects];
            })()}
            {sectionDrag ? (
              <div className="history-reorder-tip" role="status" style={{ top: sectionDrag.top, left: sectionDrag.left }}>
                {sectionDrag.ready ? t(sectionIsFirst(sectionDrag.source) ? "Place after {section}" : "Place before {section}", {
                  section: t(sectionTarget === "projects" ? "Projects" : "Standalone"),
                }) : t("Drag to change section order")}
              </div>
            ) : null}
            {unlistedHits.length ? (
              <div className="search-related-hits">
                <div className="files-section-title">{t("Related matches")}</div>
                {unlistedHits.map((session) => {
                  const ancestor = nearestAncestor(session, sessionsById);
                  return (
                    <button key={session.sessionId} type="button" className="sess search-related-hit" data-find-attention="center" onClick={() => openContentHit(session)} {...draggableSession(session.sessionId, sessionTitle(session, app.sessionDisplayNames, app.sessions))}>
                      <i className={`ph ${purposeIcon(session)}`} aria-hidden="true" />
                      <span><span className="s-title">{sessionTitle(session, app.sessionDisplayNames, app.sessions)}</span>
                        {ancestor ? <small>{t("From {title}", { title: sessionTitle(ancestor, app.sessionDisplayNames, app.sessions) })}</small> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {searchScope === "content" && railQuery.trim() && !contentIds && !contentSearchError ? <div className="rp-empty">{t("Searching conversations…")}</div> : null}
            {contentSearchError ? <div className="rp-empty">{contentSearchError}</div> : null}
            {visibleIds !== null && visibleIds.size === 0 && unlistedHits.length === 0 && (searchScope !== "content" || contentIds) && !contentSearchError ? <div className="rp-empty">{t("No matching conversations.")}</div> : null}
          </>
        )}
      </div>
    </div>
  );
}

const NO_CHILDREN = new Map<string, SessionSummary[]>();

function SessionNode({
  session,
  childrenByParent,
  indent,
  onOpen,
  draggable,
  foldedFamilies,
  onToggleFamily,
  visibleIds = null,
  previewIds,
}: {
  session: SessionSummary;
  childrenByParent: Map<string, SessionSummary[]>;
  indent: number;
  /** `newWorkspace`: Cmd/Ctrl+click or the menu's Open on a new desk. */
  onOpen: (id: string, newWorkspace?: boolean) => void;
  /** Rail filter result; null shows everything. */
  visibleIds?: Set<string> | null;
  previewIds?: Set<string>;
  draggable?: boolean;
  foldedFamilies: Set<string>;
  onToggleFamily: (id: string) => void;
}) {
  const app = useApp();
  const main = useMainView();
  const menu = useContextMenu();
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const active = main.selectedCatalogSessionId === session.sessionId;
  const children = (childrenByParent.get(session.sessionId) ?? []).filter(
    (child) => visibleIds === null || visibleIds.has(child.sessionId),
  );
  // One source for every row, the open one included: the pushed activity.
  const state = conversationState(session.runStatus, main.sessionAlerts[session.sessionId]);
  // The badge outranks the resident time label; idle rows carry the label.
  const editedLabel = state ? null : relativeTimeLabel(session.updatedAt);
  const title = sessionTitle(session, app.sessionDisplayNames, app.sessions);
  const folded = visibleIds === null && foldedFamilies.has(session.sessionId);
  const familyCount = familyMembersOf(session, app.sessions).filter(
    (member) => !member.deletedAt,
  ).length;

  const exportMarkdown = async () => {
    try {
      const detail = await fetchSessionDetail(session.sessionId);
      downloadMarkdown(
        markdownFileName(title),
        sessionTranscriptToMarkdown(title, detail.transcript ?? []),
      );
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    }
  };

  const getSessionRoot = async () => {
    const detail = await fetchSessionDetail(session.sessionId);
    if (!detail.sessionRoot) throw new Error(t("Session folder is available in the desktop app."));
    return detail.sessionRoot;
  };
  const rename = () => {
    setRenameValue(app.sessionDisplayNames[session.sessionId]?.alias || title);
    setRenaming(true);
  };
  const promote = () => {
    void promoteToMainlineRequest(session.sessionId)
      .then(() => app.refreshSessions())
      .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
  };
  const copySessionFolder = () => {
    void getSessionRoot()
      .then(copyText)
      .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
  };
  const openSessionFolder = () => {
    void getSessionRoot()
      .then(revealPath)
      .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
  };
  const remove = () => app.requestConfirm({
    message: t("Delete this conversation?"),
    confirmLabel: t("Delete"),
    onConfirm: () => main.deleteSession(session.sessionId),
  });
  const removeFamily = () => app.requestConfirm({
    message: t("Delete all {count} conversations in this family?", {
      count: String(familyCount),
    }),
    confirmLabel: t("Delete entire family"),
    onConfirm: () => main.deleteSessionFamily(session.sessionId),
  });
  const pinned = app.pinnedSessions.includes(session.sessionId);
  const contextItems = (): ContextMenuItem[] => [
    { label: t("Open on a new desk"), icon: "ph-squares-four", onSelect: () => onOpen(session.sessionId, true) },
    { label: pinned ? t("Unpin") : t("Pin"), icon: pinned ? "ph-push-pin-slash" : "ph-push-pin", onSelect: () => app.togglePin(session.sessionId) },
    ...(session.forkedFrom && session.forkedFrom.purpose !== "fork" && isListMember(session) ? [{
      label: t("Hide from conversation list"), icon: "ph-list-minus", onSelect: () => void main.setRelatedSessionListed(session.sessionId, false),
    }] : []),
    ...(canTakeMainline(session, app.sessions) ? [{
      label: t("Make this the main conversation"), icon: "ph-crown-simple", onSelect: promote,
    }] : []),
    { label: t("Rename"), icon: "ph-pencil-simple", onSelect: rename },
    { label: t("Duplicate"), icon: "ph-copy", onSelect: () => main.duplicateSession(session.sessionId) },
    { label: t("Delete"), icon: "ph-trash", danger: true, onSelect: remove },
    { label: t("Delete entire family"), icon: "ph-tree-structure", danger: true, onSelect: removeFamily },
    { label: t("Export Markdown"), icon: "ph-download-simple", separator: true, onSelect: () => void exportMarkdown() },
    { label: t("Copy Session ID"), icon: "ph-identification-card", onSelect: () => void copyText(session.sessionId) },
    { label: t("Copy session folder path"), icon: "ph-copy", onSelect: copySessionFolder },
    { label: t("Open session folder"), icon: "ph-folder-open", onSelect: openSessionFolder },
  ];

  return (
    <>
      <div className="session-row reveal-row">
        {!renaming && children.length ? (
          <button
            type="button"
            className={`family-fold${folded ? " folded" : ""}`}
            style={{ left: 8 + indent * 16 }}
            aria-label={folded ? t("Expand conversation family") : t("Collapse conversation family")}
            onClick={() => onToggleFamily(session.sessionId)}
          >
            <i className="ph ph-caret-down" aria-hidden="true" />
          </button>
        ) : null}
        {renaming ? (
          <form
            className="session-rename-inline"
            style={indent ? { marginLeft: 10 + indent * 16 } : undefined}
            onSubmit={(event) => {
              event.preventDefault();
              void main.renameSession(session.sessionId, renameValue).then((saved) =>
                saved && setRenaming(false),
              );
            }}
          >
            <input
              autoFocus
              aria-label={t("Conversation name")}
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setRenaming(false);
              }}
            />
            <button type="button" data-tip={t("Cancel")} onClick={() => setRenaming(false)}>
              <i className="ph ph-x" />
            </button>
            <button type="submit" data-tip={t("Save")}>
              <i className="ph ph-check" />
            </button>
          </form>
        ) : (
          <button
            className={`sess${active ? " active" : ""}`}
            data-session-id={session.sessionId}
            data-find-attention="center"
            style={{ paddingLeft: 28 + indent * 16 }}
            onClick={(event) => onOpen(session.sessionId, event.metaKey || event.ctrlKey)}
            onContextMenu={(event) => menu.open(event, contextItems())}
            onKeyDown={(event) => {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              menu.openAt(rect.left + 18, rect.bottom, contextItems(), event.currentTarget);
            }}
            data-tip={title}
            {...draggableSession(draggable ? session.sessionId : undefined, title)}
          >
            {session.forkedFrom ? (
              !isFamilyHead(session, app.sessions) ? (
              <i
                className={`ph ${purposeIcon(session)} s-fork`}
                aria-hidden
                data-tip={originTitle(session)}
              />
              ) : null
            ) : session.delisted ? (
              <i
                className="ph ph-arrows-split s-fork"
                aria-hidden
                data-tip={t("Former main conversation — demoted when a branch was promoted")}
              />
            ) : null}
            <span className={`s-title${state === "running" ? " activity-shimmer" : ""}`}
              data-tip={state === "running" ? t("Working right now") : undefined}>{title}</span>
            <ConversationState state={state} />
          </button>
        )}
        {/* Resident last-edited label: the default state's right edge. Yields
            to everything the old default state yielded to — the run badge
            replaces it (rendered only when state is null), and hover/focus
            fades it out for the reveal layer. */}
        {!renaming && editedLabel ? (
          <span className="s-time">{editedLabel}</span>
        ) : null}
        {!renaming ? (
        <details
          className="list-more session-more reveal-layer -fade"
          onToggle={(event) => {
            const details = event.currentTarget;
            if (!details.open) {
              unanchorMenu(details);
              return;
            }
            anchorMenuToSummary(details);
          }}
        >
          <summary data-tip={t("Conversation actions")}>
            <i className="ph ph-dots-three" />
          </summary>
          <div className="list-menu">
            {/* The same items as the right-click menu: one list, two ways in. */}
            {contextItems().map((item) => (
              <Fragment key={item.label}>
                {item.separator ? <div className="sep" /> : null}
                <button onClick={(event) => { closeMenu(event); item.onSelect(); }}>
                  {item.icon ? <i className={`ph ${item.icon}`} /> : null}
                  {item.label}
                </button>
              </Fragment>
            ))}
          </div>
        </details>
        ) : null}
      </div>
      {menu.element}
      {!folded && children.filter((child) => !previewIds || previewIds.has(child.sessionId)).map((child) => (
        <SessionNode
          key={child.sessionId}
          session={child}
          childrenByParent={childrenByParent}
          indent={indent + 1}
          onOpen={onOpen}
          draggable={draggable}
          foldedFamilies={foldedFamilies}
          onToggleFamily={onToggleFamily}
          visibleIds={visibleIds}
          previewIds={previewIds}
        />
      ))}
    </>
  );
}
