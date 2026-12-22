import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/context/AppProvider";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { ChildConversation } from "@/components/conversation/ChildConversation";
import { ConversationState } from "@/components/conversation/ConversationState";
import { MenuButton, NameForm } from "@/components/inspector/FolderList";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { PaneActions } from "@/components/shell/PaneActions";
import { isSessionRunning, useSessionActions } from "@/components/shell/sessionActions";
import { TabStrip } from "@/components/shell/TabStrip";
import { t } from "@/i18n";
import { useFindTarget } from "@/lib/find";
import { conversationState } from "@/lib/listActivity";
import { usePaneMemory } from "@/lib/paneMemory";
import { draggableSession } from "@/lib/sessionDrag";
import {
  RELATED_KINDS,
  filterRelatedRows,
  folderLabel,
  isListMember,
  relatedKindLabel,
  relatedRowsFor,
  sessionTitle,
  sortRelatedRows,
  type RelatedKind,
  type RelatedRow,
  type RelatedScope,
  type RelatedSort,
} from "@/lib/sessionList";

// Kept above the pane so the collapsed entry and open list share filters and rows.
export function useRelatedList() {
  const app = useApp();
  const conv = useConversationContext();
  const memoryKey = `${conv.sessionId}:related`;
  const [scope, setScope] = usePaneMemory<RelatedScope>(`${memoryKey}:scope`, "conversation");
  const [kinds, setKinds] = usePaneMemory<Set<RelatedKind>>(`${memoryKey}:kinds`, () => new Set(RELATED_KINDS));
  const [query, setQuery] = usePaneMemory(`${memoryKey}:query`, "");
  const [sort, setSort] = usePaneMemory<RelatedSort>(`${memoryKey}:sort`, "activity");
  const [onlyRunning, setOnlyRunning] = usePaneMemory(`${memoryKey}:running`, false);
  const rows = useMemo(
    () => (conv.sessionId ? relatedRowsFor(conv.sessionId, app.sessions, scope) : []),
    [app.sessions, conv.sessionId, scope],
  );
  const visible = useMemo(() => {
    const title = (s: (typeof app.sessions)[number]) => sessionTitle(s, app.sessionDisplayNames, app.sessions);
    const matched = filterRelatedRows(rows, { kinds, query, titleOf: title }).filter((row) =>
      !onlyRunning || row.kind === null || row.runStatus === "running" || row.runStatus === "awaiting-approval");
    return query.trim() ? matched : sortRelatedRows(matched, sort, title);
  }, [rows, kinds, query, sort, onlyRunning, app.sessionDisplayNames, app.sessions]);
  return { rows, visible, scope, setScope, kinds, setKinds, query, setQuery, sort, setSort, onlyRunning, setOnlyRunning };
}

export function RelatedConversationsPanel({ list }: { list: ReturnType<typeof useRelatedList> }) {
  const app = useApp();
  const conv = useConversationContext();
  const main = useMainView();
  const shell = useShell();
  const menu = useContextMenu();
  const activeChildId = shell.openConversationId;
  useEffect(() => {
    if (activeChildId) main.markSessionRead(activeChildId);
  }, [activeChildId, main.sessionAlerts, main.markSessionRead]);
  const [controlsOpen, setControlsOpen] = useState(false);
  // Renamed in place: the desktop app has no window.prompt.
  const [renaming, setRenaming] = useState<{ sessionId: string; name: string } | null>(null);

  // Filter state outlives the pane (proto E; pane memory per conversation).
  const memoryKey = `${conv.sessionId}:related`;
  const { rows, visible, scope, setScope, kinds, setKinds, query, setQuery, sort, setSort, onlyRunning, setOnlyRunning } = list;
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = usePaneMemory(`${memoryKey}:searchOpen`, false);
  const [closedKinds, setClosedKinds] = usePaneMemory<Set<RelatedKind>>(`${memoryKey}:closed`, () => new Set());
  const filterRowRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useFindTarget(filterRowRef, {
    focus: () => {
      setSearchOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 0);
    },
  });

  const titleOf = (s: (typeof app.sessions)[number]) =>
    sessionTitle(s, app.sessionDisplayNames, app.sessions);
  const sortLabels: Record<RelatedSort, string> = {
    activity: t("Activity"), created: t("Created"), name: t("Name"),
  };
  const sortMenuLabels: Record<RelatedSort, string> = {
    activity: t("Recent activity"), created: t("Creation order"), name: t("Name"),
  };
  const sortTips: Record<RelatedSort, string> = {
    activity: t("Sort by recent activity"),
    created: t("Sort by creation order"),
    name: t("Sort by name"),
  };
  const countOf = (kind: RelatedKind) => rows.filter((row) => row.kind === kind).length;
  const presentKinds = RELATED_KINDS.filter((kind) => countOf(kind) > 0);
  const chain = visible.filter((row) => row.kind === null);
  const ownFolder = (conv.sessionId ? app.sessionIndex.byId.get(conv.sessionId)?.workspacePrimaryDir : null) ?? null;

  const toggleKind = (kind: RelatedKind) =>
    setKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  const toggleSection = (kind: RelatedKind) =>
    setClosedKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
  };
  const filterSummary =
    presentKinds.every((kind) => kinds.has(kind))
      ? t("Type")
      : presentKinds.filter((kind) => kinds.has(kind)).map(relatedKindLabel).join(" · ") || t("No types");

  // parentRow ("Where this branch started — go back anytime") is intentionally
  // gone. Branch/edit comparisons open the child in this Related rail via
  // branch_created (not center compare). Center session is chosen only from
  // the left list.
  const openRow = (row: RelatedRow) => {
    shell.openApp();
    shell.openTarget({ kind: "conversation", sessionId: row.session.sessionId });
  };

  const sessionActions = useSessionActions();
  const sessionMenuItems = (child: RelatedRow["session"]) =>
    sessionActions.buildMenu(child, {
      surface: "related",
      onRename: (target, name) => setRenaming({ sessionId: target.sessionId, name }),
    });

  const activeChild = activeChildId ? app.sessionIndex.byId.get(activeChildId) : undefined;
  // Adding a subagent to the list lives in its menu now; say so the first
  // time one that is not in the list is on show (owner 2026-11-27).
  useEffect(() => {
    if (!activeChild || isListMember(activeChild)) return;
    try {
      if (window.localStorage.getItem("alt-hint-list-add")) return;
      window.localStorage.setItem("alt-hint-list-add", "1");
    } catch { return; }
    conv.notify({ kind: "text", text: t("This conversation is not in your list. Add it from ⋯ at the top right.") });
  }, [activeChild?.sessionId]);
  const childActions = activeChild ? (
    <PaneActions
      onToCenter={() => main.toCenter({ kind: "conversation", sessionId: activeChild.sessionId })}
      menuItems={() => sessionMenuItems(activeChild)}
    />
  ) : null;

  const stopCurrentButton = (row: RelatedRow) => {
    if (!isSessionRunning(row)) return null;
    const label = `${t("Stop this agent")} · ${titleOf(row.session)}`;
    return (
      <button
        type="button"
        className="related-stop"
        aria-label={label}
        data-tip={label}
        onClick={() => sessionActions.stopCurrent(row.session.sessionId)}
      >
        <i className="ph ph-square" aria-hidden="true" />
      </button>
    );
  };
  const showFamilyStop = Boolean(conv.sessionId && sessionActions.canStopFamily(conv.sessionId));
  const switcher =
    visible.length > 0 || activeChildId ? (
      <div className="child-switch-row">
      {showFamilyStop && conv.sessionId && (
        <button
          type="button"
          className="related-stop-family"
          aria-label={t("Stop all subagents in this family")}
          data-tip={t("Stop all subagents in this family")}
          onClick={() => sessionActions.stopFamily(conv.sessionId!)}
        >
          <i className="ph ph-square" aria-hidden="true" />
        </button>
      )}
      <TabStrip className="child-switch" activeKey={activeChildId}>
        {visible.map((row) => (
          <div className="child-tab" key={row.session.sessionId}>
            <button
              data-tab-key={row.session.sessionId}
              {...draggableSession(row.session.sessionId, titleOf(row.session))}
              className={row.session.sessionId === activeChildId ? "on" : ""}
              data-tip={row.kind ? `${t({ subagent: "Subagent", fork: "Branch", side: "BTW", advisor: "Agent Designer" }[row.kind])} · ${titleOf(row.session)}` : titleOf(row.session)}
              {...menu.bind(() => sessionMenuItems(row.session))}
              onClick={() => {
                shell.openApp();
                if (row.session.sessionId === activeChildId) shell.closeTarget();
                else openRow(row);
              }}
            >
              <i className={`ph ${row.icon}`} />
              <span className={conversationState(row.runStatus) === "running" ? "activity-shimmer" : undefined}>
                {titleOf(row.session)}</span>
              <ConversationState state={conversationState(row.runStatus, main.sessionAlerts[row.session.sessionId])} />
            </button>
            {stopCurrentButton(row)}
          </div>
        ))}
      </TabStrip>
      {activeChildId ? <button type="button" className="flat" aria-label={t("Sort and filter")}
        data-tip={t("Sort and filter")} aria-expanded={controlsOpen}
        onClick={() => setControlsOpen((open) => !open)}>
        <i className={`ph ph-caret-${controlsOpen ? "up" : "down"}`} aria-hidden="true" />
      </button> : null}
      </div>
    ) : null;

  if (rows.length === 0 && !activeChildId) {
    return (
      <div className="rp-empty">
        <div>{t("No related conversations.")}</div>
        <div className="related-empty-actions">
          {conv.sessionId ? (
            <>
              <button onClick={() => main.forkCurrentSession("fork")}>
                {t("Create branch")}
              </button>
              <button onClick={() => main.forkCurrentSession("side")}>
                {t("Start BTW")}
              </button>
            </>
          ) : null}
          <button onClick={() => main.askAboutAlt()}>
            {t("Ask Alt")}
          </button>
        </div>
      </div>
    );
  }

  const detailOf = (row: RelatedRow) => {
    const count = row.session.messageCount ?? 0;
    switch (row.relation) {
      case "origin":
        return t("Origin conversation · {count} messages", { count });
      case "parent":
        return t("Parent · {count} messages", { count });
      case "ancestor":
        return t("Ancestor · {count} messages", { count });
      case "subagent":
        return row.role
          ? t("Subagent · {role} · {count} messages", { role: row.role, count })
          : t("Subagent · {count} messages", { count });
      case "fork":
        return t("Branch · {count} messages", { count });
      case "advisor":
        return t("Agent Designer · {count} messages", { count });
      default:
        return t("Side conversation · {count} messages", { count });
    }
  };

  const item = (row: RelatedRow) => (
    <div className="sc-item" key={row.session.sessionId}>
      <button
        type="button"
        className="sc-item-open"
        {...draggableSession(row.session.sessionId, titleOf(row.session))}
        {...menu.bind(() => sessionMenuItems(row.session))}
        onClick={() => openRow(row)}
      >
        <div className="t">
          <i className={`ph ${row.icon}`} />
          <span className={conversationState(row.runStatus) === "running" ? "activity-shimmer" : undefined}>
            {titleOf(row.session)}</span>
          <ConversationState state={conversationState(row.runStatus, main.sessionAlerts[row.session.sessionId])} />
        </div>
        <div className="d">{detailOf(row)}</div>
        {row.session.workspacePrimaryDir && row.session.workspacePrimaryDir !== ownFolder ? (
          <div className="d fline">
            <i className="ph ph-folder" /> {t("In {folder}", { folder: folderLabel(row.session.workspacePrimaryDir) })}
          </div>
        ) : null}
      </button>
      {stopCurrentButton(row)}
    </div>
  );

  return (
    <div
      className={activeChildId ? "related-open" : undefined}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest(".child-conv")) return;
        if (target?.closest("input, textarea, select") && !target.closest(".fsearch")) return;
        if (!searchOpen && !(activeChildId && controlsOpen && target?.closest(".child-switch-row, .frow, .fsearch"))) return;
        event.preventDefault();
        event.stopPropagation();
        if (searchOpen) closeSearch();
        else setControlsOpen(false);
      }}
    >
      {switcher}
      {renaming ? (
        <NameForm
          key={renaming.sessionId}
          label={t("Conversation name")}
          initial={renaming.name}
          onSubmit={(name) => main.renameSession(renaming.sessionId, name).then((saved) => {
            if (saved) setRenaming(null);
            return saved;
          })}
          onCancel={() => setRenaming(null)}
        />
      ) : null}
      {!activeChildId || controlsOpen ? <>
      <div className="frow" ref={filterRowRef}>
        <MenuButton
          icon="ph-sort-ascending"
          label={sortLabels[sort]}
          tip={sortTips[sort]}
          choices={(Object.keys(sortLabels) as RelatedSort[]).map((key) => ({
            label: sortMenuLabels[key], on: sort === key, onSelect: () => setSort(key),
          }))}
        />
        <span className="flabel">{t("Filter")}</span>
        <span
          className={`fexp${filterOpen ? " open" : ""}`}
          onMouseLeave={() => setFilterOpen(false)}
        >
          {/* The card expands on hover; the click path is for trackpad and keyboard users. */}
          <button
            type="button"
            className="fcard fsummary"
            aria-expanded={filterOpen}
            data-tip={t("Filter by type")}
            onClick={() => setFilterOpen((open) => !open)}
          >
            {filterSummary}
          </button>
          <span className="fopts">
            {presentKinds.map((kind) => (
              <button
                type="button"
                key={kind}
                className={`fcard${kinds.has(kind) ? " on" : ""}`}
                aria-pressed={kinds.has(kind)}
                onClick={() => toggleKind(kind)}
              >
                {kinds.has(kind) ? <i className="ph ph-check" /> : null}
                {relatedKindLabel(kind)}
                <span className="n">{countOf(kind)}</span>
              </button>
            ))}
          </span>
        </span>
        <button
          type="button"
          className={`fcard${scope === "family" ? " on" : ""}`}
          aria-pressed={scope === "family"}
          data-tip={t("Include the whole conversation family")}
          onClick={() => setScope((prev) => (prev === "family" ? "conversation" : "family"))}
        >
          {scope === "family" ? <i className="ph ph-check" /> : null}
          {t("Family")}
        </button>
        <button
          type="button"
          className={`fcard${onlyRunning ? " on" : ""}`}
          aria-pressed={onlyRunning}
          data-tip={t("Show only running conversations")}
          onClick={() => setOnlyRunning((prev) => !prev)}
        >
          {onlyRunning ? <i className="ph ph-check" /> : null}
          {t("Running")}
        </button>
        <span className="fspacer" />
        <button
          type="button"
          className={`fsearch-btn${searchOpen || query ? " on" : ""}`}
          data-tip={t("Search within these")}
          aria-label={t("Search within these")}
          onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
        >
          <i className="ph ph-magnifying-glass" />
        </button>
      </div>
      {searchOpen ? (
        <div className="fsearch">
          <input
            ref={searchInputRef}
            autoFocus
            placeholder={t("Search…")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      ) : null}
      </> : null}
      {childActions}
      {activeChildId ? <ChildConversation key={activeChildId} sessionId={activeChildId} /> : <>
      {chain.map(item)}
      {presentKinds
        .filter((kind) => kinds.has(kind))
        .map((kind) => {
          const members = visible.filter((row) => row.kind === kind);
          if (members.length === 0) return null;
          const closed = closedKinds.has(kind);
          return (
            <div key={kind}>
              <button type="button" className="sect-head" onClick={() => toggleSection(kind)}>
                <i className={`ph ph-caret-${closed ? "right" : "down"}`} />
                {relatedKindLabel(kind)}
                <span className="n">{members.length}</span>
              </button>
              {closed ? null : members.map(item)}
            </div>
          );
        })}
      {visible.length === 0 ? (
        <div className="rp-empty">{t("No matching related conversations.")}</div>
      ) : null}
      {visible.length > 0 ? (
        <button
          type="button"
          className="rp-note rp-note-action"
          onClick={() => shell.openSettings("agents")}
        >
          {t("Subagents can be configured in Settings.")}
        </button>
      ) : null}
      </>}
      {menu.element}
    </div>
  );
}
