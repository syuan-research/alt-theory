import type { TextMark } from "@/api/sessions";

/**
 * Pure text-quote anchoring, line-box merging, and scrub-rail projection for
 * reader marks and bookmarks. Zero DOM or network dependencies.
 */

export type { TextMark };
export type MarkKind = TextMark["kind"];
export const COLOR_KINDS = ["hl-1", "hl-2", "hl-3", "hl-4", "hl-5"] as const;
export const COLOR_SIGN: Record<(typeof COLOR_KINDS)[number], string> = {
  "hl-1": "🟨",
  "hl-2": "🟩",
  "hl-3": "🟧",
  "hl-4": "🟦",
  "hl-5": "🟥",
};
export const isColorMark = (kind: MarkKind) => (COLOR_KINDS as readonly string[]).includes(kind);
/** Colors replace each other; underline and strikethrough stack on them. */
export const markGroup = (kind: MarkKind) => (isColorMark(kind) ? "color" : kind);

export type TextAnchor = Pick<TextMark, "quote" | "prefix" | "suffix">;
const CONTEXT = 32;

/** Generate a unique client-side mark id before persisting. */
export function createMarkId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `mk_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  return `mk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** The quote for [start, end) of `text`, whitespace-trimmed; null if blank. */
export function anchorAt(text: string, start: number, end: number): TextAnchor | null {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  if (start >= end) return null;
  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
  };
}

/** Where the quote sits in `text`: the occurrence whose surroundings match
 *  the stored context best. */
export function locate(text: string, anchor: TextAnchor): [number, number] | null {
  let best = -1;
  let bestScore = -1;
  const full = anchor.prefix.length + anchor.suffix.length;
  for (let i = text.indexOf(anchor.quote); i >= 0; i = text.indexOf(anchor.quote, i + 1)) {
    let before = 0;
    while (before < anchor.prefix.length && text[i - 1 - before] === anchor.prefix[anchor.prefix.length - 1 - before]) before++;
    const after0 = i + anchor.quote.length;
    let after = 0;
    while (after < anchor.suffix.length && text[after0 + after] === anchor.suffix[after]) after++;
    if (before + after > bestScore) {
      best = i;
      bestScore = before + after;
      if (bestScore === full) break;
    }
  }
  return best < 0 ? null : [best, best + anchor.quote.length];
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** One box per line: pieces that share a line merge, empty ones drop. */
export function lineBoxes(rects: readonly Box[]): Box[] {
  const lines: Box[] = [];
  for (const r of rects) {
    if (r.right - r.left < 0.5 || r.bottom - r.top < 0.5) continue;
    const line = lines.find((l) => Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) > 0.5 * Math.min(l.bottom - l.top, r.bottom - r.top));
    if (!line) lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    else Object.assign(line, { left: Math.min(line.left, r.left), top: Math.min(line.top, r.top), right: Math.max(line.right, r.right), bottom: Math.max(line.bottom, r.bottom) });
  }
  return lines;
}

/** Normalize user-typed tag text (strip leading #, collapse whitespace). */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, "").replace(/\s+/g, "-").slice(0, 40);
}

/** The mark with its note set; a blank note removes it. */
export function withNote(mark: TextMark, note: string): TextMark {
  const { note: _old, ...rest } = mark;
  return note.trim() ? { ...rest, note } : rest;
}

/** Update any subset of a mark's annotation metadata (note, tags, flagged). */
export function withMarkMeta(
  mark: TextMark,
  patch: { note?: string; tags?: string[]; flagged?: boolean },
): TextMark {
  let next: TextMark = { ...mark };
  if (patch.note !== undefined) next = withNote(next, patch.note);
  if (patch.tags !== undefined) {
    const clean = [...new Set(patch.tags.map(normalizeTag).filter(Boolean))].slice(0, 32);
    const { tags: _oldTags, ...rest } = next;
    next = clean.length ? { ...rest, tags: clean } : rest;
  }
  if (patch.flagged !== undefined) {
    const { flagged: _oldFlag, ...rest } = next;
    next = patch.flagged ? { ...rest, flagged: true } : rest;
  }
  return next;
}

/** What the scrub rail shows for one turn (owner 2026-11-26): a dot when
 *  something in it is bookmarked, and its marks' colors along the tick
 *  (underline and strikethrough as one neutral color). */
export interface RailMark {
  bookmark: boolean;
  colors: string[];
}

export function railMarksOf(
  turns: readonly { rowId: string; replies?: string[] }[],
  bookmarkRows: readonly string[],
  marks: readonly Pick<TextMark, "row" | "kind">[],
): Map<string, RailMark> {
  const turnOf = new Map<string, string>();
  for (const turn of turns) {
    turnOf.set(turn.rowId, turn.rowId);
    for (const row of turn.replies ?? []) turnOf.set(row, turn.rowId);
  }
  const out = new Map<string, RailMark>();
  const at = (row: string) => {
    const turn = turnOf.get(row.replace(/#thinking$/, ""));
    if (!turn) return null;
    if (!out.has(turn)) out.set(turn, { bookmark: false, colors: [] });
    return out.get(turn)!;
  };
  for (const row of bookmarkRows) {
    const mark = at(row);
    if (mark) mark.bookmark = true;
  }
  for (const mark of marks) {
    const rail = at(mark.row);
    const color = isColorMark(mark.kind) ? `var(--${mark.kind})` : "var(--text-3)";
    if (rail && !rail.colors.includes(color)) rail.colors.push(color);
  }
  return out;
}
