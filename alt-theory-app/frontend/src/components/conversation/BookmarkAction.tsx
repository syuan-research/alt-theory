import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadAnnotations, setBookmark, useSessionAnnotations } from "@/lib/annotations";
import { useConversationContext } from "@/context/ConversationContext";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { NoteCard, noteCardAt } from "@/components/conversation/NoteCard";
import { t } from "@/i18n";
import { copyText } from "@/lib/clipboard";
import { conversationLink, hasConversationLink } from "@/lib/native";
import { conversationAddress } from "@/lib/sessionDrag";
import { openPromptQuickSave } from "@/lib/promptQuickSave";

function BookmarkGlyph({ marked }: { marked: boolean }) {
  return (
    <svg className={`bookmark-glyph${marked ? " is-bookmarked" : ""}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 3h12v18l-6-4-6 4z" fill={marked ? "currentColor" : "none"} stroke={marked ? "none" : "currentColor"} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

/** Both entry points open this one note card; saved nodes also get a corner marker. */
export function BookmarkAction({ row }: { row: string }) {
  const { sessionId, notify } = useConversationContext();
  const { bookmarks, marks } = useSessionAnnotations(sessionId);
  const bookmark = bookmarks.find((item) => item.row === row);
  const marked = Boolean(bookmark);
  const knownTags = Array.from(new Set([
    ...bookmarks.flatMap((item) => item.tags ?? []),
    ...marks.flatMap((item) => item.tags ?? []),
  ])).sort((a, b) => a.localeCompare(b));
  const menu = useContextMenu();
  const [editor, setEditor] = useState<{ left: number; top: number } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bubble, setBubble] = useState<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const corner = useRef<HTMLButtonElement>(null);
  const anchor = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (marked) setBubble(trigger.current?.closest(".msg")?.querySelector<HTMLElement>(".bubble") ?? null);
  }, [marked]);

  const report = (reason: unknown) => {
    notify({ kind: "text", text: reason instanceof Error ? reason.message : String(reason), icon: "warning" });
  };

  const close = () => {
    const restoreFocus = document.activeElement?.closest(".bookmark-popover");
    setEditor(null);
    if (restoreFocus) (anchor.current?.isConnected ? anchor.current : trigger.current)?.focus();
  };

  const openEditor = async (source: HTMLButtonElement) => {
    if (!sessionId) return;
    setBusy(true);
    try {
      const bookmark = (await loadAnnotations(sessionId)).bookmarks.find((item) => item.row === row);
      if (!bookmark) await setBookmark(sessionId, row, "");
      setNote(bookmark?.note ?? "");
      setError("");
      anchor.current = source;
      setEditor(noteCardAt(source.getBoundingClientRect()));
    } catch (reason) {
      report(reason);
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    if (!sessionId) return;
    setBusy(true);
    setError("");
    void setBookmark(sessionId, row, marked ? null : note)
      .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setBusy(false));
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={t("More message actions")}
        aria-haspopup="menu"
        data-tip={t("More message actions")}
        disabled={busy || !sessionId}
        onClick={async () => {
          if (editor) { close(); return; }
          const source = trigger.current;
          if (!sessionId || !source) return;
          setBusy(true);
          try {
            const bookmark = (await loadAnnotations(sessionId)).bookmarks.find((item) => item.row === row);
            const selected = window.getSelection()?.toString().trim() ?? "";
            const bubbleEl = source.closest(".msg")?.querySelector<HTMLElement>(".bubble");
            const bubbleText = bubbleEl?.innerText?.trim() ?? "";
            const promptText = selected && bubbleText.includes(selected) ? selected : bubbleText;
            menu.openFor(source, [
              { label: t("Bookmark"), icon: "ph-bookmark-simple", onSelect: () => void openEditor(source) },
              ...(bookmark ? [{
                label: t("Remove bookmark"),
                icon: "ph-bookmark",
                onSelect: () => {
                  setBusy(true);
                  void setBookmark(sessionId, row, null).catch(report).finally(() => setBusy(false));
                },
              }] : []),
              ...(promptText ? [{
                label: t("Save as prompt"),
                icon: "ph-chat-centered-text",
                onSelect: () => openPromptQuickSave({ body: promptText, fromChat: true, pinByDefault: true }),
              }] : []),
              // The model reads this back in one call (read_conversation).
              { label: t("Copy reference"), icon: "ph-link-simple", onSelect: () => void copyText(conversationAddress(sessionId, row)) },
              ...(hasConversationLink() ? [{
                label: t("Copy link"),
                icon: "ph-link",
                onSelect: () => void conversationLink(sessionId, row)
                  .then((url) => { if (url) return copyText(url); return false; })
                  .catch(report),
              }] : []),
            ], "left");
          } catch (reason) {
            report(reason);
          } finally {
            setBusy(false);
          }
        }}
      >
        <i className="ph ph-dots-three" aria-hidden="true" />
      </button>
      {marked && bubble ? createPortal(
        <button
          ref={corner}
          className="bookmark-corner"
          type="button"
          aria-label={t("Open bookmark note")}
          data-tip={t("Bookmark note")}
          aria-haspopup="dialog"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            if (editor) close();
            else void openEditor(event.currentTarget);
          }}
        >
          <BookmarkGlyph marked />
        </button>,
        bubble,
      ) : null}
      {menu.element}
      {editor && sessionId ? (
        <NoteCard
          key={`${sessionId}:${row}`}
          at={editor}
          label={t("Bookmark note")}
          anchor={anchor.current}
          inside={(target) => Boolean(trigger.current?.contains(target) || corner.current?.contains(target))}
          value={note}
          onChange={setNote}
          canSave={marked}
          onSave={async (next) => {
            await setBookmark(sessionId, row, next);
          }}
          tags={bookmark?.tags ?? []}
          knownTags={knownTags}
          onTagsChange={(nextTags) => {
            void setBookmark(sessionId, row, note, { tags: nextTags }).catch(report);
          }}
          flagged={Boolean(bookmark?.flagged)}
          onFlaggedChange={(nextFlagged) => {
            void setBookmark(sessionId, row, note, { flagged: nextFlagged }).catch(report);
          }}
          onClose={close}
          error={error}
          onError={report}
          head={
            <button
              type="button"
              className="flat bookmark-toggle"
              aria-pressed={marked}
              aria-label={marked ? t("Remove bookmark") : t("Bookmark")}
              data-tip={marked ? t("Remove bookmark") : t("Bookmark")}
              disabled={busy}
              onClick={toggle}
            >
              <BookmarkGlyph marked={marked} />
            </button>
          }
        />
      ) : null}
    </>
  );
}
