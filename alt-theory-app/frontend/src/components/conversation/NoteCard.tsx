import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { scrollAffectsAnchor } from "@/components/shell/ContextMenu";
import { normalizeTag } from "@/lib/markAnchoring";
import { t } from "@/i18n";

/** Where a note card opens: under `rect`, kept on screen. */
export function noteCardAt(rect: { left: number; bottom: number }) {
  return {
    left: Math.max(8, Math.min(rect.left, window.innerWidth - 320)),
    top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 280)),
  };
}

const AUTOSAVE_MS = 650;

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], details.help-menu[open], .steer-drawer';

function hasOtherOpenOverlay(self: HTMLElement | null): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)) {
    if (el !== self && !self?.contains(el)) return true;
  }
  return false;
}

/**
 * The one card for a reader's note (owner 2026-11-26): a bookmark's note and
 * a mark's note open the same card, so tags and the Important flag work
 * identically for both.
 *
 * When `onSave` is supplied, NoteCard itself owns debounced autosave (650ms),
 * flush-on-close, flush-on-unmount, and inline error feedback.
 */
export function NoteCard({
  at,
  head,
  label,
  value,
  onChange,
  onSave,
  canSave = true,
  tags,
  onTagsChange,
  knownTags,
  flagged,
  onFlaggedChange,
  onClose,
  error: externalError,
  onError,
  anchor,
  inside,
}: {
  at: { left: number; top: number };
  /** Leading part of the head: what this note belongs to. */
  head: ReactNode;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Persist a note value when autosaving, closing, or unmounting. */
  onSave?: (value: string) => Promise<void>;
  /** When false (e.g., bookmark toggled off while card stays open), skip autosave. */
  canSave?: boolean;
  tags?: readonly string[];
  onTagsChange?: (tags: string[]) => void;
  knownTags?: readonly string[];
  flagged?: boolean;
  onFlaggedChange?: (flagged: boolean) => void;
  onClose: () => void;
  error?: string;
  onError?: (reason: unknown) => void;
  anchor: HTMLElement | null;
  /** Clicks on these do not count as outside (e.g. the control that opened the card). */
  inside?: (target: Node) => boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [saveError, setSaveError] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [acOpen, setAcOpen] = useState(false);
  const draftRef = useRef(value);
  draftRef.current = value;
  const savedRef = useRef(value);
  const canSaveRef = useRef(canSave);
  canSaveRef.current = canSave;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const writesRef = useRef(Promise.resolve());
  const mountedRef = useRef(true);

  const flush = () => {
    const save = onSaveRef.current;
    if (!save) return Promise.resolve();
    const next = writesRef.current
      .catch(() => undefined)
      .then(async () => {
        if (!canSaveRef.current) return;
        const target = draftRef.current;
        if (target === savedRef.current) return;
        await save(target);
        savedRef.current = target;
        if (mountedRef.current) setSaveError("");
      });
    writesRef.current = next;
    return next;
  };

  const requestClose = useRef<() => void>(() => {});
  requestClose.current = () => {
    if (!onSaveRef.current) {
      onClose();
      return;
    }
    void flush()
      .then(() => {
        if (canSaveRef.current && draftRef.current !== savedRef.current) {
          requestClose.current();
          return;
        }
        if (mountedRef.current) onClose();
      })
      .catch((reason) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        if (mountedRef.current) setSaveError(message);
        onErrorRef.current?.(reason);
      });
  };

  const within = useRef(inside);
  within.current = inside;

  useEffect(() => {
    if (!onSave || !canSave) return;
    if (value === savedRef.current) return;
    const timer = window.setTimeout(() => {
      void flush().catch((reason) => {
        const message = reason instanceof Error ? reason.message : String(reason);
        if (mountedRef.current) setSaveError(message);
        onErrorRef.current?.(reason);
      });
    }, AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [value, canSave, onSave]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void flush().catch((reason) => onErrorRef.current?.(reason));
    };
  }, []);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !within.current?.(target)) requestClose.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (hasOtherOpenOverlay(panel.current)) return;
      event.preventDefault();
      requestClose.current();
    };
    const scroll = (event: Event) => {
      if (scrollAffectsAnchor(anchor, event.target)) requestClose.current();
    };
    const resize = () => requestClose.current();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", resize);
    };
  }, [anchor]);

  const currentTags = tags ?? [];
  const suggestions = useMemo(() => {
    if (!onTagsChange) return [];
    const q = tagDraft.trim().toLowerCase().replace(/^#+/, "");
    const pool = (knownTags ?? []).filter((tag) => !currentTags.includes(tag));
    return (q ? pool.filter((tag) => tag.toLowerCase().includes(q)) : pool).slice(0, 6);
  }, [knownTags, currentTags, tagDraft, onTagsChange]);

  const normalizedDraft = normalizeTag(tagDraft);
  const canCreateDraft = Boolean(
    normalizedDraft &&
    !currentTags.some((tag) => tag.toLowerCase() === normalizedDraft.toLowerCase()) &&
    !suggestions.some((tag) => tag.toLowerCase() === normalizedDraft.toLowerCase()),
  );

  const commitTag = (raw: string) => {
    if (!onTagsChange) return;
    const clean = normalizeTag(raw);
    if (!clean) return;
    if (!currentTags.includes(clean)) onTagsChange([...currentTags, clean]);
    setTagDraft("");
    setAcOpen(false);
  };

  const removeTag = (target: string) => {
    if (!onTagsChange) return;
    onTagsChange(currentTags.filter((tag) => tag !== target));
  };

  const errorText = externalError || saveError;
  return createPortal(
    <div ref={panel} className="bookmark-popover" style={at} role="dialog" aria-label={label}>
      <div className="bookmark-popover-head">
        <div className="bookmark-popover-title">{head}</div>
        <div className="bookmark-popover-head-actions">
          {onFlaggedChange ? (
            <button
              type="button"
              className={`flat note-flag-btn${flagged ? " on" : ""}`}
              aria-pressed={Boolean(flagged)}
              aria-label={flagged ? t("Unmark important") : t("Mark important")}
              data-tip={flagged ? t("Unmark important") : t("Mark important")}
              onClick={() => onFlaggedChange(!flagged)}
            >
              <i className="ph ph-flag" aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className="flat" onClick={() => requestClose.current()} aria-label={t("Close")}>
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>
      </div>
      <textarea
        autoFocus
        className="ui-field"
        rows={4}
        maxLength={20000}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          if (!onSaveRef.current) return;
          void flush().catch((reason) => {
            const message = reason instanceof Error ? reason.message : String(reason);
            if (mountedRef.current) setSaveError(message);
            onErrorRef.current?.(reason);
          });
        }}
        placeholder={t("Note…")}
      />
      {onTagsChange ? (
        <div className="note-tags-wrap">
          <div className="note-tag-box">
            {currentTags.map((tag) => (
              <span key={tag} className="mk-tag-chip">
                <span className="hash">#</span>
                {tag}
                <button
                  type="button"
                  className="mk-tag-rm"
                  aria-label={t("Remove tag")}
                  onClick={() => removeTag(tag)}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              type="text"
              className="note-tag-input"
              value={tagDraft}
              placeholder={currentTags.length ? t("Add tag…") : t("Add tags (Enter)…")}
              onFocus={() => setAcOpen(true)}
              onBlur={() => window.setTimeout(() => setAcOpen(false), 120)}
              onChange={(event) => { setTagDraft(event.target.value); setAcOpen(true); }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && acOpen && (suggestions.length > 0 || canCreateDraft) && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  setAcOpen(false);
                } else if (event.key === "Enter" || event.key === ",") {
                  event.preventDefault();
                  commitTag(tagDraft);
                } else if (event.key === "Backspace" && !tagDraft && currentTags.length) {
                  removeTag(currentTags[currentTags.length - 1]);
                }
              }}
            />
          </div>
          {acOpen && (suggestions.length > 0 || canCreateDraft) ? (
            <div className="note-tag-ac">
              {suggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="note-tag-ac-item"
                  onMouseDown={(event) => { event.preventDefault(); commitTag(tag); }}
                >
                  #{tag}
                </button>
              ))}
              {canCreateDraft ? (
                <button
                  type="button"
                  className="note-tag-ac-item create"
                  onMouseDown={(event) => { event.preventDefault(); commitTag(normalizedDraft); }}
                >
                  + #{normalizedDraft}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {errorText ? <p role="alert">{errorText}</p> : null}
    </div>,
    document.body,
  );
}
