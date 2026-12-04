/**
 * Reader marks on conversation text (highlight / underline / strikethrough)
 * and per-node bookmarks.
 *
 * One rewritable file per session at recordsDir/marks.json, beside the Pi
 * history rather than in it: the history is append-only and is what the
 * model's context is built from, so marks there would need tombstones to
 * remove and would reach the model. A mark anchors to a transcript row id
 * plus the quoted text and a little context on each side (the W3C
 * TextQuoteSelector shape); the client re-finds the quote when it paints.
 */

import { createHash } from "crypto";
import { copyFileSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import { writeJsonAtomic } from "../core/data-dir.js";

export const MARK_KINDS = ["hl-1", "hl-2", "hl-3", "hl-4", "hl-5", "under", "strike"] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

export interface TextMark {
  /** Stable identifier for item-level patches, tags, and collections. */
  id: string;
  /** Transcript row id; a thinking block's row id ends in "#thinking". */
  row: string;
  kind: MarkKind;
  quote: string;
  prefix: string;
  suffix: string;
  /** The reader's note on the marked text (owner 2026-11-26); the same note as a bookmark's. */
  note?: string;
  /** Reserved for annotation-level tags (Zotero/Obsidian style). */
  tags?: string[];
  /** Reserved for the Important flag. */
  flagged?: boolean;
}

const FILE = "marks.json";
const MAX_MARKS = 5000;
const MAX_QUOTE = 20000;
const MAX_TAGS = 32;
const MAX_TAG_LENGTH = 64;
const MAX_ID_LENGTH = 128;

export interface NodeBookmark {
  row: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  /** The latest message when the bookmark was made (owner 2026-11-26). */
  at?: { row: string; text: string };
  /** Reserved for annotation-level tags. */
  tags?: string[];
  /** Reserved for the Important flag. */
  flagged?: boolean;
}

export interface SessionAnnotations {
  bookmarks: NodeBookmark[];
  marks: TextMark[];
}

export function stableMarkId(
  mark: Pick<TextMark, "row" | "kind" | "quote" | "prefix" | "suffix">,
  occurrence = 0,
): string {
  const digest = createHash("sha256")
    .update(`${mark.row}\0${mark.kind}\0${mark.quote}\0${mark.prefix}\0${mark.suffix}\0${occurrence}`)
    .digest("hex")
    .slice(0, 12);
  return `mk_${digest}`;
}

export function normalizeTags(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().slice(0, MAX_TAG_LENGTH);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out.length ? out : undefined;
}

function readDocument(recordsDir: string): Record<string, unknown> {
  const path = join(recordsDir, FILE);
  if (!existsSync(path)) return {};
  const value = JSON.parse(readFileSync(path, "utf-8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid marks file");
  return value;
}

export function readBookmarks(recordsDir: string): NodeBookmark[] {
  const value = readDocument(recordsDir).bookmarks;
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => !item ||
    typeof item.row !== "string" || !item.row ||
    typeof item.note !== "string" ||
    typeof item.createdAt !== "string" || typeof item.updatedAt !== "string" ||
    (item.at !== undefined && (typeof item.at?.row !== "string" || typeof item.at?.text !== "string")))) {
    throw new Error("Invalid bookmarks");
  }
  return value.map((item) => {
    const tags = normalizeTags(item.tags);
    const flagged = item.flagged === true ? true : undefined;
    return {
      row: item.row,
      note: item.note,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      ...(item.at ? { at: item.at } : {}),
      ...(tags ? { tags } : {}),
      ...(flagged ? { flagged } : {}),
    };
  });
}

export interface BookmarkPatch {
  tags?: unknown;
  flagged?: unknown;
}

/** Update one node so saves from different panes do not replace each other's bookmarks. */
export function writeBookmark(
  recordsDir: string,
  row: unknown,
  note: unknown,
  latest?: () => NodeBookmark["at"],
  patch?: BookmarkPatch,
): NodeBookmark[] {
  if (typeof row !== "string" || !row || row.length > 200) throw new Error("Invalid bookmark row");
  if (note !== null && (typeof note !== "string" || note.length > MAX_QUOTE)) throw new Error("Invalid bookmark note");
  const document = readDocument(recordsDir);
  const bookmarks = readBookmarks(recordsDir);
  const previous = bookmarks.find((item) => item.row === row);
  const next = bookmarks.filter((item) => item.row !== row);
  if (note !== null) {
    if (next.length >= MAX_MARKS) throw new Error(`at most ${MAX_MARKS} bookmarks`);
    const now = new Date().toISOString();
    const at = previous ? previous.at : latest?.();
    const tags = patch && "tags" in patch && patch.tags !== undefined ? normalizeTags(patch.tags) : previous?.tags;
    const flagged = patch && "flagged" in patch && patch.flagged !== undefined
      ? (patch.flagged === true ? true : undefined)
      : previous?.flagged;
    next.push({
      row,
      note: note as string,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      ...(at ? { at } : {}),
      ...(tags ? { tags } : {}),
      ...(flagged ? { flagged } : {}),
    });
  }
  writeJsonAtomic(join(recordsDir, FILE), { ...document, bookmarks: next });
  return next;
}

export function readMarks(recordsDir: string): TextMark[] {
  const path = join(recordsDir, FILE);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8")).marks;
    return raw === undefined ? [] : parseMarks(raw);
  } catch {
    return [];
  }
}

export function readSessionAnnotations(recordsDir: string): SessionAnnotations {
  let bookmarks: NodeBookmark[] = [];
  try {
    bookmarks = readBookmarks(recordsDir);
  } catch {
    bookmarks = [];
  }
  return { bookmarks, marks: readMarks(recordsDir) };
}

export function writeMarks(recordsDir: string, input: unknown): TextMark[] {
  const marks = parseMarks(input);
  writeJsonAtomic(join(recordsDir, FILE), { ...readDocument(recordsDir), marks });
  return marks;
}

/** Item-level upsert and removal on `marks.json` so concurrent panes never clobber each other. */
export function patchMarks(
  recordsDir: string,
  ops: { upsert?: unknown; removeIds?: unknown },
): TextMark[] {
  const document = readDocument(recordsDir);
  const existing = Array.isArray(document.marks) ? parseMarks(document.marks) : [];
  const removeIds = new Set<string>(
    Array.isArray(ops.removeIds)
      ? ops.removeIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [],
  );
  const upserts = ops.upsert !== undefined ? parseMarks(ops.upsert) : [];
  const byId = new Map<string, TextMark>();
  for (const mark of existing) {
    if (!removeIds.has(mark.id)) byId.set(mark.id, mark);
  }
  for (const mark of upserts) {
    if (!removeIds.has(mark.id)) byId.set(mark.id, mark);
  }
  const marks = [...byId.values()];
  if (marks.length > MAX_MARKS) throw new Error(`at most ${MAX_MARKS} marks`);
  writeJsonAtomic(join(recordsDir, FILE), { ...document, marks });
  return marks;
}

/** A fork keeps the parent's entry ids, so its marks carry over as they are;
 *  rows the child does not have simply never paint. */
export function copyMarks(fromRecordsDir: string, toRecordsDir: string): void {
  const path = join(fromRecordsDir, FILE);
  if (existsSync(path)) copyFileSync(path, join(toRecordsDir, FILE));
}

/** Drops anything malformed instead of failing the whole save. Backfills stable
 *  deterministic IDs for legacy marks saved before `id` existed. */
export function parseMarks(input: unknown): TextMark[] {
  if (!Array.isArray(input)) throw new Error("marks must be an array");
  if (input.length > MAX_MARKS) throw new Error(`at most ${MAX_MARKS} marks`);
  const marks: TextMark[] = [];
  const usedIds = new Set<string>();
  const keyCounts = new Map<string, number>();
  for (const value of input) {
    const m = value as Partial<Record<keyof TextMark, unknown>> | null;
    if (
      !m ||
      typeof m.row !== "string" || !m.row || m.row.length > 200 ||
      !MARK_KINDS.includes(m.kind as MarkKind) ||
      typeof m.quote !== "string" || !m.quote || m.quote.length > MAX_QUOTE ||
      typeof m.prefix !== "string" || m.prefix.length > 200 ||
      typeof m.suffix !== "string" || m.suffix.length > 200
    ) continue;
    const base = { row: m.row, kind: m.kind as MarkKind, quote: m.quote, prefix: m.prefix, suffix: m.suffix };
    const sig = `${base.row}\0${base.kind}\0${base.quote}\0${base.prefix}\0${base.suffix}`;
    const occurrence = keyCounts.get(sig) ?? 0;
    keyCounts.set(sig, occurrence + 1);
    let id =
      typeof m.id === "string" && m.id.trim().length > 0 && m.id.length <= MAX_ID_LENGTH
        ? m.id.trim()
        : stableMarkId(base, occurrence);
    let bump = occurrence;
    while (usedIds.has(id)) {
      bump += 1;
      id = stableMarkId(base, bump);
    }
    usedIds.add(id);
    const note = typeof m.note === "string" && m.note.trim() && m.note.length <= MAX_QUOTE ? m.note : undefined;
    const tags = normalizeTags(m.tags);
    const flagged = m.flagged === true ? true : undefined;
    marks.push({
      id,
      ...base,
      ...(note ? { note } : {}),
      ...(tags ? { tags } : {}),
      ...(flagged ? { flagged } : {}),
    });
  }
  return marks;
}
