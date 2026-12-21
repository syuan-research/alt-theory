import { useEffect, useMemo, useRef, useState, useLayoutEffect } from "react";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { fetchMarkedItems, type MarkedItem, type MarkedScope } from "@/api/sessions";
import { mutateMarks, setBookmark, useAnnotationsCommitted } from "@/lib/annotations";
import { updateMarkMeta } from "@/lib/markPainter";
import { sessionTitle } from "@/lib/sessionList";
import {
  arrangeMarked,
  formatMarkedText,
  tagCountsOf,
  type MarkedArrangement,
} from "@/lib/markedItems";
import { putSessionFileContent } from "@/api/session-files";
import { createAndOpenNote } from "@/lib/fileMenu";
import { conversationAddress } from "@/lib/sessionDrag";
import { useShell } from "@/context/ShellContext";
import { useFindTarget } from "@/lib/find";
import { conversationLabel, markedNote } from "@/lib/markedNote";
import { fileNameDate } from "@/lib/format";
import { NoteCard, noteCardAt } from "@/components/conversation/NoteCard";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { currentLang, t } from "@/i18n";
import { openPromptQuickSave } from "@/lib/promptQuickSave";
import { copyText } from "@/lib/clipboard";
import { appendDraft } from "@/lib/draft";
import {
  markAgentPointer,
  markDateLabel,
  markHumanReference,
  markQuoteText,
  markSourceId,
} from "@/lib/markClipboard";

function itemKey(item: MarkedItem): string {
  return `${item.sessionId}:${item.id ?? `${item.kind}:${item.row}`}`;
}

function dragPayloadForTag(tag: string, items: readonly MarkedItem[]): string {
  const lines = [`### #${tag} (${items.length})`];
  for (const item of items) {
    const reference = conversationAddress(item.sessionId, item.row);
    const flag = item.flagged ? " [Important]" : "";
    const otherTags = (item.tags ?? []).map((entry) => `#${entry}`).join(" ");
    lines.push(`- ${reference}${flag}${otherTags ? ` ${otherTags}` : ""}`);
    const text = formatMarkedText(item.text);
    if (text) {
      const clipped = text.length > 260 ? `${text.slice(0, 260).trimEnd()}…` : text;
      lines.push(`  > ${clipped.replace(/\n/g, "\n  > ")}`);
    }
    if (item.note?.trim()) lines.push(`  ${t("Note: {note}", { note: item.note.trim() })}`);
  }
  return lines.join("\n");
}

/**
 * The collection (owner 2026-11-26; Batch 4 F2 flush filter header + tags &
 * Important flag): lists bookmarks and reader marks.
 *
 * - Works even when no conversation is open (`sessionId === null` defaults to
 *   all accessible conversations via `GET /api/marked`).
 * - Switching to a specific conversation resets scope to `"this"` so each
 *   conversation opens predictably on its own annotations (widening scope is
 *   one click in place without leaving the conversation).
 * - Jumping to another conversation from the panel pins the list to the
 *   conversation it started from until the reader follows the current one
 *   (owner 2026-12-17), so an open note editor is not torn down by a jump.
 */
export function MarksPanel() {
  const conv = useConversationContext();
  const sessionId = conv.sessionId;
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const [writing, setWriting] = useState(false);
  const [scope, setScope] = useState<MarkedScope>(sessionId ? "this" : "all");
  // Set when a jump leaves the conversation the list was showing.
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  // null = default for the scope: by time in one conversation, by source once extended.
  const [chosen, setChosen] = useState<MarkedArrangement | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [tagFilterQuery, setTagFilterQuery] = useState("");
  const [items, setItems] = useState<MarkedItem[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{
    item: MarkedItem;
    listSessionId: string | null;
    at: { left: number; top: number };
    anchor: HTMLElement | null;
    note: string;
    tags: string[];
    flagged: boolean;
  } | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const filterRowRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const filterBtnRef = useRef<HTMLButtonElement>(null);
  const filterPopRef = useRef<HTMLDivElement>(null);
  const pendingScopeRef = useRef<MarkedScope | null>(null);
  const menu = useContextMenu();

  // While the note/tag editor is open, keep the list anchored to the
  // conversation it started from so clicking another conversation on the left
  // does not tear down the list or reset filters mid-edit.
  const panelSessionId = pinnedId ?? (editing ? editing.listSessionId : sessionId);

  // Reset cleanly when entering/switching the conversation the list follows,
  // or when following resumes after a pin (keeping the requested scope).
  useEffect(() => {
    const pending = pendingScopeRef.current;
    pendingScopeRef.current = null;
    setScope(pending ?? (panelSessionId ? "this" : "all"));
    setChosen(null);
    if (!pending) {
      setSelectedTags(new Set());
      setOnlyFlagged(false);
      setTagFilterQuery("");
      setQuery("");
      setSearchOpen(false);
    }
    setFilterOpen(false);
  }, [panelSessionId]);

  // If the user switches conversations on the left while editing, pin the
  // list so the viewing banner appears and stays predictable after closing.
  useEffect(() => {
    if (editing?.listSessionId && sessionId && editing.listSessionId !== sessionId && !pinnedId) {
      setPinnedId(editing.listSessionId);
    }
  }, [editing, sessionId, pinnedId]);

  // Once the current conversation is the pinned one, there is nothing to follow.
  useEffect(() => {
    if (pinnedId && pinnedId === sessionId) setPinnedId(null);
  }, [pinnedId, sessionId]);

  useFindTarget(filterRowRef, {
    focus: () => {
      setSearchOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 0);
    },
  });

  // Refreshes only after server writes commit (eliminates optimistic PUT-vs-GET races).
  const committed = useAnnotationsCommitted();
  const effectiveScope: MarkedScope = panelSessionId ? scope : "all";

  useEffect(() => {
    let live = true;
    fetchMarkedItems(panelSessionId, effectiveScope)
      .then((next) => { if (live) { setItems(next); setError(""); } })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [panelSessionId, effectiveScope, committed]);

  useEffect(() => {
    if (!filterOpen) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (filterPopRef.current?.contains(target) || filterBtnRef.current?.contains(target)) return;
      setFilterOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setFilterOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [filterOpen]);

  const arrangement: MarkedArrangement = chosen ?? (effectiveScope === "this" ? "time" : "source");
  const summaries = app.sessionIndex.byId;
  const titleOf = (id: string) => {
    const summary = summaries.get(id);
    return summary ? sessionTitle(summary, app.sessionDisplayNames, app.sessions) : id;
  };

  const allItems = items ?? [];
  const tagCounts = useMemo(() => tagCountsOf(allItems, selectedTags), [allItems, selectedTags]);
  const knownTags = useMemo(() => tagCounts.map(([tag]) => tag), [tagCounts]);
  const flaggedCount = useMemo(() => allItems.filter((item) => item.flagged).length, [allItems]);

  const groups = useMemo(
    () => arrangeMarked(
      allItems,
      arrangement,
      panelSessionId ?? "",
      query,
      (id) => summaries.get(id)?.updatedAt ?? "",
      { onlyFlagged, tags: selectedTags },
    ),
    [allItems, arrangement, panelSessionId, query, summaries, onlyFlagged, selectedTags],
  );

  const jump = (target: string, row: string) => {
    setEditing(null);
    if (panelSessionId && panelSessionId !== target) setPinnedId(panelSessionId);
    shell.openApp();
    main.openCatalogSession(target, { row });
  };

  const openConversation = (target: string) => {
    if (target === sessionId) return;
    setEditing(null);
    if (panelSessionId && panelSessionId !== target) setPinnedId(panelSessionId);
    shell.openApp();
    main.openCatalogSession(target);
  };

  const changeScope = (key: MarkedScope) => {
    if (!panelSessionId) return;
    if (pinnedId && pinnedId !== sessionId) {
      pendingScopeRef.current = key;
      setScope(key);
      setPinnedId(null);
    } else {
      setScope(key);
    }
    setChosen(null);
  };

  const followCurrent = () => {
    setPinnedId(null);
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const hasActiveFilter = onlyFlagged || selectedTags.size > 0 || Boolean(query.trim()) || effectiveScope === "family";
  const activeFilterCount =
    (onlyFlagged ? 1 : 0) +
    selectedTags.size +
    (query.trim() ? 1 : 0) +
    (effectiveScope === "family" ? 1 : 0);

  const clearFilters = () => {
    setOnlyFlagged(false);
    setSelectedTags(new Set());
    setQuery("");
    setTagFilterQuery("");
    setSearchOpen(false);
    if (effectiveScope === "family") {
      setScope("this");
      setChosen(null);
    }
  };

  const patchLocalItem = (target: MarkedItem, patch: Partial<MarkedItem>) => {
    const key = itemKey(target);
    setItems((prev) => prev?.map((entry) => (itemKey(entry) === key ? { ...entry, ...patch } : entry)) ?? prev);
  };

  const toggleFlagged = (item: MarkedItem) => {
    const nextFlagged = !item.flagged;
    patchLocalItem(item, { flagged: nextFlagged || undefined });
    const req = item.kind === "bookmark"
      ? setBookmark(item.sessionId, item.row, item.note ?? "", { flagged: nextFlagged })
      : item.id
        ? updateMarkMeta(item.sessionId, item.id, { flagged: nextFlagged })
        : Promise.resolve();
    void req.catch((reason) => {
      patchLocalItem(item, { flagged: item.flagged });
      setError(reason instanceof Error ? reason.message : String(reason));
    });
  };

  const removeItem = async (item: MarkedItem) => {
    try {
      if (item.kind === "bookmark") {
        await setBookmark(item.sessionId, item.row, null);
      } else if (item.id) {
        await mutateMarks(item.sessionId, { removeIds: [item.id] });
      }
      const key = itemKey(item);
      setItems((prev) => prev?.filter((entry) => itemKey(entry) !== key) ?? prev);
      setEditing((prev) => (prev && itemKey(prev.item) === key ? null : prev));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openEditor = (item: MarkedItem, anchorEl: HTMLElement) => {
    setEditing({
      item,
      listSessionId: panelSessionId,
      at: noteCardAt(anchorEl.getBoundingClientRect()),
      anchor: anchorEl,
      note: item.note ?? "",
      tags: [...(item.tags ?? [])],
      flagged: Boolean(item.flagged),
    });
  };

  const saveAsPrompt = (item: MarkedItem) => {
    openPromptQuickSave({
      name: item.note?.trim() || undefined,
      body: item.text?.trim() || item.note?.trim() || "",
      fromChat: false,
      pinByDefault: true,
    });
  };

  const startTagDrag = (event: React.DragEvent, tag: string) => {
    const matching = allItems.filter((item) => item.tags?.includes(tag));
    if (!matching.length) return;
    event.dataTransfer.setData("text/plain", dragPayloadForTag(tag, matching));
    event.dataTransfer.effectAllowed = "copy";
  };

  // Zotero's "note from annotations": the list as shown, written once to a new note.
  const makeNote = async () => {
    if (!panelSessionId || writing) return;
    setWriting(true);
    try {
      const date = fileNameDate(new Date(), currentLang());
      const labelOf = (id: string) => {
        const names = app.sessionDisplayNames[id];
        return conversationLabel(names?.alias ?? null, names?.snippet ?? titleOf(id), id);
      };
      const content = markedNote(groups, { date, scope: effectiveScope, arrangement, labelOf });
      await createAndOpenNote({
        sessionId: panelSessionId,
        draftPrimaryDir: null,
        openTarget: shell.openTarget,
        name: `${t("Bookmarks {date}", { date })}.md`,
        mode: "rendered",
        writeContent: (note) =>
          putSessionFileContent(panelSessionId, {
            root: "working",
            path: note.path,
            content,
            expectedUpdatedAt: note.updatedAt ?? undefined,
            expectedFolderPath: note.folderPath,
          }),
      });
    } catch (reason) {
      window.alert(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setWriting(false);
    }
  };

  const hasProject = Boolean(panelSessionId && summaries.get(panelSessionId)?.workspacePrimaryDir);
  const total = groups.reduce((n, group) => n + group.items.length, 0);
  const scopeOptions: [MarkedScope, string][] = panelSessionId
    ? [
        ["this", t("This")],
        ...(hasProject ? ([["project", t("Project")]] as [MarkedScope, string][]) : []),
        ["all", t("All")],
      ]
    : [["all", t("All conversations")]];

  const filteredTagCounts = useMemo(() => {
    const q = tagFilterQuery.trim().toLowerCase();
    return q ? tagCounts.filter(([tag]) => tag.toLowerCase().includes(q)) : tagCounts;
  }, [tagCounts, tagFilterQuery]);

  const cardMenuItems = (item: MarkedItem, cardEl: HTMLElement): ContextMenuItem[] => {
    const reachable = item.order >= 0;
    const quoted = markQuoteText(item);
    return [
      {
        label: t("Jump to original message"),
        icon: "ph-arrow-up-right",
        disabled: !reachable,
        onSelect: () => jump(item.sessionId, item.row),
      },
      {
        label: t("Insert into composer"),
        icon: "ph-cursor-text",
        onSelect: () => conv.setDraftText((current) => appendDraft(current, markAgentPointer(item))),
      },
      {
        label: t("Copy original text"),
        icon: "ph-copy",
        disabled: !quoted,
        onSelect: () => void copyText(quoted),
      },
      {
        label: t("Copy quote"),
        icon: "ph-quotes",
        onSelect: () => void copyText(markHumanReference(item, {
          title: titleOf(item.sessionId),
          date: markDateLabel(item.timestamp ?? item.createdAt),
        })),
      },
      {
        label: t("Copy source ID"),
        icon: "ph-link-simple",
        onSelect: () => void copyText(markSourceId(item)),
      },
      {
        label: t("Edit note & tags"),
        icon: "ph-pencil-simple",
        separator: true,
        onSelect: () => openEditor(item, cardEl),
      },
      {
        label: item.flagged ? t("Unmark important") : t("Mark important"),
        icon: "ph-flag",
        onSelect: () => toggleFlagged(item),
      },
      {
        label: t("Save as prompt"),
        icon: "ph-chat-centered-text",
        onSelect: () => saveAsPrompt(item),
      },
      {
        label: item.kind === "bookmark" ? t("Remove bookmark") : t("Remove mark"),
        icon: item.kind === "bookmark" ? "ph-trash" : "ph-eraser",
        danger: true,
        separator: true,
        onSelect: () => void removeItem(item),
      },
    ];
  };

  const openCardMenu = (event: React.MouseEvent, item: MarkedItem) => {
    const cardEl = (event.currentTarget as HTMLElement).closest<HTMLElement>(".mk-item");
    if (!cardEl) return;
    menu.open(event, cardMenuItems(item, cardEl));
  };

  const openCardMenuFromButton = (button: HTMLElement, item: MarkedItem) => {
    const cardEl = button.closest<HTMLElement>(".mk-item") ?? button;
    menu.openFor(button, cardMenuItems(item, cardEl), "right", 230);
  };

  const openPanelMenu = (button: HTMLElement) => {
    menu.openFor(button, [
      {
        label: t("Export as note…"),
        icon: "ph-note",
        disabled: !panelSessionId || writing || total === 0,
        onSelect: () => void makeNote(),
      },
    ], "right", 200);
  };

  return (
    <div className="marks-panel" ref={panelRef}>
      <div className="marks-filter" ref={filterRowRef}>
        <div className="marks-row marks-top-row">
          <div className="marks-opts">
            {scopeOptions.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`fcard${effectiveScope === key ? " on" : ""}`}
                aria-pressed={effectiveScope === key}
                onClick={() => changeScope(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="fspacer" />
          <button
            type="button"
            className={`fsearch-btn${searchOpen || query ? " on" : ""}`}
            data-tip={t("Search within these")}
            aria-label={t("Search within these")}
            onClick={() => { if (searchOpen) { setSearchOpen(false); setQuery(""); } else setSearchOpen(true); }}
          >
            <i className="ph ph-magnifying-glass" />
          </button>
          <button
            ref={filterBtnRef}
            type="button"
            className={`fsearch-btn marks-filter-btn${filterOpen || activeFilterCount ? " on" : ""}`}
            data-tip={t("Filter")}
            aria-label={t("Filter")}
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <i className="ph ph-funnel" />
            {activeFilterCount ? <span className="marks-badge">{activeFilterCount}</span> : null}
          </button>
          <button
            type="button"
            className="fsearch-btn marks-more-btn"
            data-tip={t("More")}
            aria-label={t("More")}
            aria-haspopup="menu"
            onClick={(event) => openPanelMenu(event.currentTarget)}
          >
            <i className="ph ph-dots-three" />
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
              onKeyDown={(event) => {
                if (event.key === "Escape") { event.stopPropagation(); setSearchOpen(false); setQuery(""); }
              }}
            />
          </div>
        ) : null}

        {hasActiveFilter ? (
          <div className="marks-chips">
            {query.trim() ? (
              <span className="marks-chip">
                <i className="ph ph-magnifying-glass" aria-hidden="true" />
                <span className="marks-chip-label">{query.trim()}</span>
                <button type="button" aria-label={t("Remove")} onClick={() => { setQuery(""); setSearchOpen(false); }}>×</button>
              </span>
            ) : null}
            {onlyFlagged ? (
              <span className="marks-chip">
                <i className="ph ph-flag" aria-hidden="true" />
                <span className="marks-chip-label">{t("Only important")}</span>
                <button type="button" aria-label={t("Remove")} onClick={() => setOnlyFlagged(false)}>×</button>
              </span>
            ) : null}
            {effectiveScope === "family" ? (
              <span className="marks-chip">
                <i className="ph ph-users-three" aria-hidden="true" />
                <span className="marks-chip-label">{t("Family")}</span>
                <button type="button" aria-label={t("Remove")} onClick={() => { setScope("this"); setChosen(null); }}>×</button>
              </span>
            ) : null}
            {[...selectedTags].map((tag) => (
              <span key={tag} className="marks-chip">
                <span className="marks-chip-label"><span className="hash">#</span>{tag}</span>
                <button type="button" aria-label={t("Remove")} onClick={() => toggleTag(tag)}>×</button>
              </span>
            ))}
            <button type="button" className="marks-clear" onClick={clearFilters}>
              {t("Clear")}
            </button>
          </div>
        ) : null}

        {filterOpen ? (
          <div className="marks-filter-pop" ref={filterPopRef} role="dialog" aria-label={t("Filter")}>
            <div className="marks-pop-section">
              <div className="marks-pop-label">{t("Sort")}</div>
              <div className="marks-opts">
                {([["time", t("By time")], ["source", t("By source")], ["tag", t("By tag")]] as [MarkedArrangement, string][]).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`fcard${arrangement === key ? " on" : ""}`}
                    aria-pressed={arrangement === key}
                    onClick={() => setChosen(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="marks-pop-section">
              <label className="marks-pop-check">
                <input type="checkbox" checked={onlyFlagged} onChange={(event) => setOnlyFlagged(event.target.checked)} />
                <span>{t("Only important")}</span>
                {flaggedCount > 0 ? <span className="n">{flaggedCount}</span> : null}
              </label>
              {panelSessionId ? (
                <label className="marks-pop-check">
                  <input
                    type="checkbox"
                    checked={effectiveScope === "family"}
                    onChange={(event) => changeScope(event.target.checked ? "family" : "this")}
                  />
                  <span>{t("Family")}</span>
                </label>
              ) : null}
            </div>
            {tagCounts.length > 0 ? (
              <div className="marks-pop-section">
                <div className="marks-pop-label">{t("Tags")}</div>
                <div className="marks-tags-grid">
                  {filteredTagCounts.length === 0 ? (
                    <span className="marks-tags-empty">{t("No matching tags")}</span>
                  ) : (
                    filteredTagCounts.map(([tag, count]) => (
                      <button
                        key={tag}
                        type="button"
                        className={`mk-tag-chip interactive${selectedTags.has(tag) ? " on" : ""}`}
                        aria-pressed={selectedTags.has(tag)}
                        draggable
                        onDragStart={(event) => startTagDrag(event, tag)}
                        onClick={() => toggleTag(tag)}
                      >
                        <span className="hash">#</span>
                        {tag}
                        <span className="cnt">{count}</span>
                      </button>
                    ))
                  )}
                </div>
                {tagCounts.length > 6 ? (
                  <div className="marks-tag-search-row">
                    <i className="ph ph-magnifying-glass" aria-hidden="true" />
                    <input
                      type="text"
                      className="marks-tag-search"
                      value={tagFilterQuery}
                      placeholder={t("Filter tags…")}
                      onChange={(event) => setTagFilterQuery(event.target.value)}
                    />
                    <span className="marks-tag-total">{filteredTagCounts.length}/{tagCounts.length}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {pinnedId && pinnedId !== sessionId ? (
        <div className="marks-pin">
          <span className="marks-pin-text">{t("Viewing: {name}", { name: titleOf(pinnedId) })}</span>
          <button type="button" className="marks-pin-follow" onClick={followCurrent}>
            {t("Follow current")}
          </button>
        </div>
      ) : null}

      {error ? <div className="rp-empty">{error}</div> : null}
      {!error && items && total === 0 ? (
        <div className="rp-empty">
          {hasActiveFilter
            ? t("Nothing matches.")
            : t("No bookmarks or marks yet. Bookmark a message from its ⋯ menu; mark text by selecting it and right-clicking.")}
        </div>
      ) : null}

      <div className="marks-list">
        {groups.map((group) => (
          <div className="marks-group" key={group.tag !== undefined ? `tag:${group.tag ?? "__untagged"}` : (group.sessionId ?? "all")}>
            {group.sessionId ? (
              <button
                type="button"
                className="sect-head marks-source"
                data-tip={t("Open conversation")}
                onClick={() => openConversation(group.sessionId!)}
              >
                <i className="ph ph-chat-text" />
                <span className="marks-source-title">{titleOf(group.sessionId)}</span>
                {group.sessionId === sessionId ? <span className="marks-here">{t("This conversation")}</span> : null}
                <span className="n">{group.items.length}</span>
              </button>
            ) : group.tag !== undefined ? (
              <div
                className={`sect-head marks-tag-head${group.tag ? " draggable" : ""}`}
                draggable={Boolean(group.tag)}
                data-tip={group.tag ? t("Drag tag group to composer") : undefined}
                onDragStart={group.tag ? (event) => startTagDrag(event, group.tag!) : undefined}
              >
                <i className="ph ph-tag" aria-hidden="true" />
                <span className="marks-source-title">{group.tag ? `#${group.tag}` : t("Untagged")}</span>
                <span className="n">{group.items.length}</span>
              </div>
            ) : null}

            {group.items.map((item, index) => (
              <MarkedCard
                key={`${itemKey(item)}:${index}`}
                item={item}
                source={!group.sessionId && effectiveScope !== "this" ? titleOf(item.sessionId) : null}
                selectedTags={selectedTags}
                onJump={jump}
                onToggleFlag={toggleFlagged}
                onEdit={openEditor}
                onToggleTag={toggleTag}
                onTagDrag={startTagDrag}
                onMenu={openCardMenu}
                onMore={openCardMenuFromButton}
              />
            ))}
          </div>
        ))}
      </div>

      {editing ? (
        <NoteCard
          key={itemKey(editing.item)}
          at={editing.at}
          label={editing.item.kind === "bookmark" ? t("Bookmark note") : t("Note")}
          anchor={editing.anchor}
          inside={(target) => {
            // Only clicks inside the right inspector (outside the popover) dismiss it;
            // interacting with the left rail or center conversation keeps editing open.
            const rightPane = panelRef.current?.closest("aside.right");
            return Boolean(rightPane && !rightPane.contains(target));
          }}
          value={editing.note}
          onChange={(next) => setEditing((prev) => (prev ? { ...prev, note: next } : prev))}
          onSave={async (nextNote) => {
            patchLocalItem(editing.item, { note: nextNote });
            if (editing.item.kind === "bookmark") {
              await setBookmark(editing.item.sessionId, editing.item.row, nextNote);
            } else if (editing.item.id) {
              await updateMarkMeta(editing.item.sessionId, editing.item.id, { note: nextNote });
            }
          }}
          tags={editing.tags}
          knownTags={knownTags}
          onTagsChange={(nextTags) => {
            setEditing((prev) => (prev ? { ...prev, tags: nextTags } : prev));
            patchLocalItem(editing.item, { tags: nextTags.length ? nextTags : undefined });
            const req = editing.item.kind === "bookmark"
              ? setBookmark(editing.item.sessionId, editing.item.row, editing.note, { tags: nextTags })
              : editing.item.id
                ? updateMarkMeta(editing.item.sessionId, editing.item.id, { tags: nextTags })
                : Promise.resolve();
            void req.catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
          }}
          flagged={editing.flagged}
          onFlaggedChange={(nextFlagged) => {
            setEditing((prev) => (prev ? { ...prev, flagged: nextFlagged } : prev));
            patchLocalItem(editing.item, { flagged: nextFlagged || undefined });
            const req = editing.item.kind === "bookmark"
              ? setBookmark(editing.item.sessionId, editing.item.row, editing.note, { flagged: nextFlagged })
              : editing.item.id
                ? updateMarkMeta(editing.item.sessionId, editing.item.id, { flagged: nextFlagged })
                : Promise.resolve();
            void req.catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
          }}
          onError={(reason) => setError(reason instanceof Error ? reason.message : String(reason))}
          onClose={() => setEditing(null)}
          head={
            <>
              {editing.item.kind === "bookmark" ? (
                <i className="ph ph-bookmark-simple" aria-hidden="true" />
              ) : editing.item.kind === "under" ? (
                <i className="ph ph-text-underline" aria-hidden="true" />
              ) : editing.item.kind === "strike" ? (
                <i className="ph ph-text-strikethrough" aria-hidden="true" />
              ) : (
                <span className="note-swatch" style={{ background: `var(--${editing.item.kind})` }} aria-hidden="true" />
              )}
              <span>{editing.item.kind === "bookmark" ? t("Bookmark note") : t("Note")}</span>
            </>
          }
        />
      ) : null}
      {menu.element}
    </div>
  );
}

function MarkedCard({
  item,
  source,
  selectedTags,
  onJump,
  onToggleFlag,
  onEdit,
  onToggleTag,
  onTagDrag,
  onMenu,
  onMore,
}: {
  item: MarkedItem;
  /** The conversation's title only when the list mixes conversations. */
  source: string | null;
  selectedTags: ReadonlySet<string>;
  onJump: (sessionId: string, row: string) => void;
  onToggleFlag: (item: MarkedItem) => void;
  onEdit: (item: MarkedItem, anchor: HTMLElement) => void;
  onToggleTag: (tag: string) => void;
  onTagDrag: (event: React.DragEvent, tag: string) => void;
  onMenu: (event: React.MouseEvent, item: MarkedItem) => void;
  onMore: (button: HTMLElement, item: MarkedItem) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  const displayText = useMemo(() => formatMarkedText(item.text), [item.text]);
  const noteText = item.note?.trim() ?? "";

  useLayoutEffect(() => {
    if (open) return;
    const textEl = textRef.current;
    const noteEl = noteRef.current;
    const textLong = Boolean(textEl && textEl.scrollHeight > textEl.clientHeight + 1);
    const noteLong = Boolean(noteEl && noteEl.scrollHeight > noteEl.clientHeight + 1);
    setLong(textLong || noteLong);
  }, [displayText, noteText, open]);

  const reachable = item.order >= 0;
  const dragText = markAgentPointer(item);
  const icon = item.kind === "bookmark" ? "ph-bookmark-simple" : item.kind === "under" ? "ph-text-underline" : item.kind === "strike" ? "ph-text-strikethrough" : null;
  const expandable = long || open;

  const openNoteEditor = (event: React.MouseEvent<HTMLElement>) => {
    if (!window.getSelection()?.isCollapsed) return;
    event.stopPropagation();
    onEdit(item, cardRef.current ?? event.currentTarget);
  };

  return (
    <div
      ref={cardRef}
      className={`mk-item${reachable ? "" : " gone"}${item.flagged ? " flagged" : ""}${noteText ? " has-note" : ""}${expandable ? " expandable" : ""}`}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", dragText);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onContextMenu={(event) => onMenu(event, item)}
      onClick={(event) => {
        if (!window.getSelection()?.isCollapsed) return;
        if ((event.target as HTMLElement).closest("button, a, input")) return;
        if (!expandable) return;
        setOpen((value) => !value);
      }}
      data-tip={reachable ? undefined : t("Not on this conversation's current branch")}
    >
      <div
        ref={textRef}
        className={`mk-text mk-${item.kind}${open ? " open" : ""}${expandable ? " expandable" : ""}`}
        title={expandable ? t("Click to expand or collapse") : undefined}
      >
        {item.kind === "bookmark" ? displayText || t("(no text)") : <span>{displayText}</span>}
      </div>
      {noteText ? (
        <div
          ref={noteRef}
          className={`mk-note${open ? " open" : ""}${expandable ? " expandable" : ""}`}
          title={t("Edit note")}
          onClick={openNoteEditor}
        >
          {noteText}
        </div>
      ) : null}
      <div className="mk-foot">
        <span className="mk-kind">
          {icon ? <i className={`ph ${icon}`} aria-hidden="true" /> : <span className="mk-swatch" style={{ background: `var(--${item.kind})` }} aria-hidden="true" />}
        </span>
        {item.thinking ? <span className="mk-thinking">{t("Thinking")}</span> : null}
        {item.tags?.length ? (
          <span className="mk-tags">
            {item.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`mk-tag-chip interactive${selectedTags.has(tag) ? " on" : ""}`}
                aria-pressed={selectedTags.has(tag)}
                draggable
                onDragStart={(event) => { event.stopPropagation(); onTagDrag(event, tag); }}
                onClick={(event) => { event.stopPropagation(); onToggleTag(tag); }}
              >
                <span className="hash">#</span>
                {tag}
              </button>
            ))}
          </span>
        ) : null}
        {(() => {
          const orderLabel = reachable ? `#${item.order + 1}` : null;
          const jumpLabel = source
            ? (orderLabel ? `${source} · ${orderLabel}` : source)
            : orderLabel;
          if (!jumpLabel) return null;
          return reachable ? (
            <button
              type="button"
              className="mk-source-link"
              data-tip={t("Jump to original message")}
              onClick={(event) => { event.stopPropagation(); onJump(item.sessionId, item.row); }}
            >
              {jumpLabel}
            </button>
          ) : (
            <span className="mk-source-link gone" data-tip={t("Not on this conversation's current branch")}>
              {jumpLabel}
            </span>
          );
        })()}
        <span className="mk-foot-end">
          <button
            type="button"
            className={`mk-flag-btn${item.flagged ? " on" : ""}`}
            aria-pressed={Boolean(item.flagged)}
            data-tip={item.flagged ? t("Unmark important") : t("Mark important")}
            aria-label={item.flagged ? t("Unmark important") : t("Mark important")}
            onClick={(event) => { event.stopPropagation(); onToggleFlag(item); }}
          >
            <i className="ph ph-flag" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mk-more-btn"
            data-tip={t("More")}
            aria-label={t("More")}
            aria-haspopup="menu"
            onClick={(event) => { event.stopPropagation(); onMore(event.currentTarget, item); }}
          >
            <i className="ph ph-dots-three" aria-hidden="true" />
          </button>
        </span>
      </div>
    </div>
  );
}
