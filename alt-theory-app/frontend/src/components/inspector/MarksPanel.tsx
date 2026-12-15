import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { fetchMarkedItems, type MarkedItem, type MarkedScope } from "@/api/sessions";
import { setBookmark, useAnnotationsCommitted } from "@/lib/annotations";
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
import { Grab } from "@/components/ui/Grab";
import { NoteCard, noteCardAt } from "@/components/conversation/NoteCard";
import { currentLang, t } from "@/i18n";
import { openPromptQuickSave } from "@/lib/promptQuickSave";

function itemKey(item: MarkedItem): string {
  return `${item.sessionId}:${item.id ?? `${item.kind}:${item.row}`}`;
}

function dragPayloadForItem(item: MarkedItem): string {
  const reference = conversationAddress(item.sessionId, item.row);
  const text = formatMarkedText(item.text);
  const tags = item.tags?.length ? item.tags.map((tag) => `#${tag}`).join(" ") : "";
  const header = [reference, item.flagged ? "[Important]" : "", tags].filter(Boolean).join(" ");
  return [
    header,
    item.kind === "bookmark" ? "" : `> ${text.replace(/\n/g, "\n> ")}`,
    item.note?.trim() ?? "",
  ].filter(Boolean).join("\n");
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
 */
export function MarksPanel() {
  const conv = useConversationContext();
  const sessionId = conv.sessionId;
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const [writing, setWriting] = useState(false);
  const [scope, setScope] = useState<MarkedScope>(sessionId ? "this" : "all");
  // null = default for the scope: by time in one conversation, by source once extended.
  const [chosen, setChosen] = useState<MarkedArrangement | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(() => new Set());
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [tagFilterQuery, setTagFilterQuery] = useState("");
  const [tagsOverflow, setTagsOverflow] = useState(false);
  const [items, setItems] = useState<MarkedItem[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{
    item: MarkedItem;
    at: { left: number; top: number };
    anchor: HTMLElement | null;
    note: string;
    tags: string[];
    flagged: boolean;
  } | null>(null);

  const filterRowRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tagScrollRef = useRef<HTMLDivElement>(null);

  // Reset scope cleanly when entering/switching conversations or clearing to idle.
  useEffect(() => {
    setScope(sessionId ? "this" : "all");
    setChosen(null);
    setSelectedTags(new Set());
    setOnlyFlagged(false);
    setTagsExpanded(false);
    setTagFilterQuery("");
  }, [sessionId]);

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
  const effectiveScope: MarkedScope = sessionId ? scope : "all";

  useEffect(() => {
    let live = true;
    fetchMarkedItems(sessionId, effectiveScope)
      .then((next) => { if (live) { setItems(next); setError(""); } })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [sessionId, effectiveScope, committed]);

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
      sessionId ?? "",
      query,
      (id) => summaries.get(id)?.updatedAt ?? "",
      { onlyFlagged, tags: selectedTags },
    ),
    [allItems, arrangement, sessionId, query, summaries, onlyFlagged, selectedTags],
  );

  // Detect horizontal overflow on the 1-line tag strip for a subtle right-edge fade.
  useLayoutEffect(() => {
    const el = tagScrollRef.current;
    if (!el || tagsExpanded) { setTagsOverflow(false); return; }
    const check = () => setTagsOverflow(el.scrollWidth > el.clientWidth + 2);
    check();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [tagCounts, tagsExpanded]);

  const jump = (target: string, row: string) => {
    shell.openApp();
    main.openCatalogSession(target, { row });
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const hasActiveFilter = onlyFlagged || selectedTags.size > 0 || Boolean(query.trim());
  const clearFilters = () => {
    setOnlyFlagged(false);
    setSelectedTags(new Set());
    setQuery("");
    setTagFilterQuery("");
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

  const openEditor = (item: MarkedItem, anchorEl: HTMLElement) => {
    setEditing({
      item,
      at: noteCardAt(anchorEl.getBoundingClientRect()),
      anchor: anchorEl,
      note: item.note ?? "",
      tags: [...(item.tags ?? [])],
      flagged: Boolean(item.flagged),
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
    if (!sessionId || writing) return;
    setWriting(true);
    try {
      const date = fileNameDate(new Date(), currentLang());
      const labelOf = (id: string) => {
        const names = app.sessionDisplayNames[id];
        return conversationLabel(names?.alias ?? null, names?.snippet ?? titleOf(id), id);
      };
      const content = markedNote(groups, { date, scope: effectiveScope, arrangement, labelOf });
      await createAndOpenNote({
        sessionId,
        draftPrimaryDir: null,
        openTarget: shell.openTarget,
        name: `${t("Bookmarks {date}", { date })}.md`,
        mode: "rendered",
        writeContent: (note) =>
          putSessionFileContent(sessionId, {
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

  const hasProject = Boolean(sessionId && summaries.get(sessionId)?.workspacePrimaryDir);
  const total = groups.reduce((n, group) => n + group.items.length, 0);
  const scopeOptions: [MarkedScope, string][] = sessionId
    ? [
        ["this", t("This")],
        ["family", t("Family")],
        ...(hasProject ? ([["project", t("Project")]] as [MarkedScope, string][]) : []),
        ["all", t("All")],
      ]
    : [["all", t("All conversations")]];

  const filteredTagCounts = useMemo(() => {
    const q = tagFilterQuery.trim().toLowerCase();
    return q ? tagCounts.filter(([tag]) => tag.toLowerCase().includes(q)) : tagCounts;
  }, [tagCounts, tagFilterQuery]);

  return (
    <div className="marks-panel">
      <div className="marks-filter" ref={filterRowRef}>
        {/* Row 0: Sort + utility actions */}
        <div className="marks-row">
          <span className="marks-lead" data-tip={t("Sort")} aria-label={t("Sort")}>
            <i className="ph ph-arrows-down-up" aria-hidden="true" />
          </span>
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
          <span className="fspacer" />
          {hasActiveFilter ? (
            <button type="button" className="marks-clear" onClick={clearFilters}>
              {t("Clear")}
            </button>
          ) : null}
          {sessionId ? (
            <button
              type="button"
              className="fsearch-btn"
              data-tip={t("Make a note from these")}
              aria-label={t("Make a note from these")}
              disabled={writing || total === 0}
              onClick={() => void makeNote()}
            >
              <i className="ph ph-note-pencil" />
            </button>
          ) : null}
          <button
            type="button"
            className={`fsearch-btn${searchOpen || query ? " on" : ""}`}
            data-tip={t("Search within these")}
            aria-label={t("Search within these")}
            onClick={() => { if (searchOpen) { setSearchOpen(false); setQuery(""); } else setSearchOpen(true); }}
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
              onKeyDown={(event) => {
                if (event.key === "Escape") { event.stopPropagation(); setSearchOpen(false); setQuery(""); }
              }}
            />
          </div>
        ) : null}

        {/* Row 1: Scope + Important flag filter */}
        <div className="marks-row">
          <span className="marks-lead" data-tip={t("Scope")} aria-label={t("Scope")}>
            <i className="ph ph-stack" aria-hidden="true" />
          </span>
          <div className="marks-opts">
            {scopeOptions.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`fcard${effectiveScope === key ? " on" : ""}`}
                aria-pressed={effectiveScope === key}
                onClick={() => {
                  if (!sessionId) return;
                  setScope(key);
                  setChosen(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="fspacer" />
          <button
            type="button"
            className={`fcard marks-flag-filter${onlyFlagged ? " on" : ""}`}
            aria-pressed={onlyFlagged}
            data-tip={t("Only important")}
            aria-label={t("Only important")}
            onClick={() => setOnlyFlagged((prev) => !prev)}
          >
            <i className={`ph ${onlyFlagged ? "ph-flag-fill" : "ph-flag"}`} aria-hidden="true" />
            {flaggedCount > 0 ? <span className="n">{flaggedCount}</span> : null}
          </button>
        </div>

        {/* Row 2: Tags (auto-hidden when current scope has no tags) */}
        {tagCounts.length > 0 ? (
          <>
            <div className={`marks-row marks-tags-row${tagsExpanded ? " is-expanded" : ""}`}>
              <span className="marks-lead" data-tip={t("Tags")} aria-label={t("Tags")}>
                <i className="ph ph-tag" aria-hidden="true" />
              </span>
              {!tagsExpanded ? (
                <div className={`marks-tags-wrap${tagsOverflow ? " has-overflow" : ""}`}>
                  <div
                    ref={tagScrollRef}
                    className="marks-tags-scroll"
                    onWheel={(event) => {
                      const el = event.currentTarget;
                      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && el.scrollWidth > el.clientWidth) {
                        el.scrollLeft += event.deltaY;
                        event.preventDefault();
                      }
                    }}
                  >
                    {tagCounts.map(([tag, count]) => (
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
                    ))}
                  </div>
                </div>
              ) : (
                <div className="marks-tags-expanded">
                  <div className="marks-tags-grid-wrap">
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
              )}
            </div>
            {tagsOverflow || tagsExpanded ? (
              <Grab
                className={`marks-grab${tagsExpanded ? " expanded" : ""}`}
                folded={!tagsExpanded}
                unfoldLabel={t("Expand to view all tags")}
                foldLabel={t("Collapse tags")}
                onFold={(folded) => {
                  setTagsExpanded(!folded);
                  if (folded) setTagFilterQuery("");
                }}
                toward="up"
              />
            ) : null}
          </>
        ) : null}
      </div>

      {error ? <div className="rp-empty">{error}</div> : null}
      {!error && items && total === 0 ? (
        <div className="rp-empty">
          {hasActiveFilter
            ? t("Nothing matches.")
            : t("No bookmarks or marks yet. Bookmark a message from its ⋯ menu; mark text by selecting it and right-clicking.")}
        </div>
      ) : null}

      {groups.map((group) => (
        <div key={group.tag !== undefined ? `tag:${group.tag ?? "__untagged"}` : (group.sessionId ?? "all")}>
          {group.sessionId ? (
            <button
              type="button"
              className="sect-head marks-source"
              data-tip={t("Open conversation")}
              onClick={() => group.sessionId !== sessionId && main.openCatalogSession(group.sessionId!)}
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
            />
          ))}
        </div>
      ))}

      {editing ? (
        <NoteCard
          key={itemKey(editing.item)}
          at={editing.at}
          label={editing.item.kind === "bookmark" ? t("Bookmark note") : t("Note")}
          anchor={editing.anchor}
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
    </div>
  );
}

const roleLabel = (role: MarkedItem["role"]) => role === "user" ? t("You") : role === "assistant" ? t("Alt") : t("Message");

function MarkedCard({
  item,
  source,
  selectedTags,
  onJump,
  onToggleFlag,
  onEdit,
  onToggleTag,
  onTagDrag,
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
}) {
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
  const dragText = dragPayloadForItem(item);
  const icon = item.kind === "bookmark" ? "ph-bookmark-simple" : item.kind === "under" ? "ph-text-underline" : item.kind === "strike" ? "ph-text-strikethrough" : null;
  const expandable = long || open;
  const toggleExpand = (event: React.MouseEvent) => {
    if (!window.getSelection()?.isCollapsed) return;
    event.stopPropagation();
    setOpen((value) => !value);
  };

  return (
    <div
      className={`mk-item${reachable ? "" : " gone"}${item.flagged ? " flagged" : ""}${noteText ? " has-note" : ""}`}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", dragText);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onClick={(event) => {
        if (!window.getSelection()?.isCollapsed || (event.target as HTMLElement).closest("button")) return;
        if (expandable && (event.target as HTMLElement).closest(".mk-text, .mk-note")) return;
        if (reachable) onJump(item.sessionId, item.row);
      }}
      data-tip={reachable ? undefined : t("Not on this conversation's current branch")}
    >
      <div className="mk-meta">
        {icon ? <i className={`ph ${icon}`} aria-hidden="true" /> : <span className="mk-swatch" style={{ background: `var(--${item.kind})` }} aria-hidden="true" />}
        <span className="mk-role">{roleLabel(item.role)}{item.thinking ? ` · ${t("Thinking")}` : ""}</span>
        {source ? <span className="mk-source" title={source}>{source}</span> : null}
        <span className="mk-actions">
          {reachable ? (
            <button
              type="button"
              className="mk-act-btn hover-only"
              data-tip={t("Jump to message")}
              aria-label={t("Jump to message")}
              onClick={(event) => { event.stopPropagation(); onJump(item.sessionId, item.row); }}
            >
              <i className="ph ph-arrow-up-right" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className="mk-act-btn hover-only"
            data-tip={t("Save as prompt")}
            aria-label={t("Save as prompt")}
            onClick={(event) => {
              event.stopPropagation();
              openPromptQuickSave({
                name: item.note?.trim() || undefined,
                body: item.text?.trim() || item.note?.trim() || "",
                fromChat: false,
                pinByDefault: true,
              });
            }}
          >
            <i className="ph ph-note-pencil" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mk-act-btn hover-only"
            data-tip={t("Edit note")}
            aria-label={t("Edit note")}
            onClick={(event) => { event.stopPropagation(); onEdit(item, event.currentTarget); }}
          >
            <i className="ph ph-pencil-simple" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`mk-flag-btn${item.flagged ? " on" : ""}`}
            aria-pressed={Boolean(item.flagged)}
            data-tip={item.flagged ? t("Unmark important") : t("Mark important")}
            aria-label={item.flagged ? t("Unmark important") : t("Mark important")}
            onClick={(event) => { event.stopPropagation(); onToggleFlag(item); }}
          >
            <i className={`ph ${item.flagged ? "ph-flag-fill" : "ph-flag"}`} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div
        ref={textRef}
        className={`mk-text mk-${item.kind}${open ? " open" : ""}${expandable ? " expandable" : ""}`}
        title={expandable ? t("Click to expand or collapse") : undefined}
        onClick={expandable ? toggleExpand : undefined}
      >
        {item.kind === "bookmark" ? displayText || t("(no text)") : <span>{displayText}</span>}
      </div>
      {noteText ? (
        <div
          ref={noteRef}
          className={`mk-note${open ? " open" : ""}${expandable ? " expandable" : ""}`}
          title={expandable ? t("Click to expand or collapse") : undefined}
          onClick={expandable ? toggleExpand : undefined}
        >
          {noteText}
        </div>
      ) : null}
      {item.tags?.length ? (
        <div className="mk-tags">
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
        </div>
      ) : null}
    </div>
  );
}
