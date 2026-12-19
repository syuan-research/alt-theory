import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as yieldTurn } from "node:timers/promises";
import type { TranscriptMessage } from "./websocket-protocol.js";
import {
  buildTranscriptFromEntries, readHistoryEntry, readToolInputText, readToolResultText,
  readVisibleTranscript, type SessionSummary,
} from "./session-store.js";
import { readBookmarks, readMarks, type NodeBookmark, type TextMark } from "./session-marks.js";
import { getSessionDirs } from "../core/data-dir.js";
import {
  clipText, rowKind, selectRows, viewToLines,
  type ViewKind, type ViewSelection,
} from "../frontend/src/lib/sessionView.js";

/** The light read: the words people wrote, one line per tool call, a glimpse of its result, no thinking. */
export const HISTORY_READ: ViewSelection = {
  kinds: ["user", "assistant", "tool", "toolResult", "mail", "system"],
  maxChars: { user: 4000, assistant: 2000, toolResult: 200, mail: 1000, system: 1000 },
};
/** The export: the whole conversation's words and tool calls, uncut, without thinking or tool output. */
export const HISTORY_EXPORT: ViewSelection = { kinds: ["user", "assistant", "tool", "mail", "system"] };

function marksOf(dataDir: string, sessionId: string): { bookmarks: NodeBookmark[]; marks: TextMark[] } {
  const dirs = getSessionDirs(dataDir, sessionId);
  if (!dirs) return { bookmarks: [], marks: [] };
  let bookmarks: NodeBookmark[] = [];
  try {
    bookmarks = readBookmarks(dirs.recordsDir);
  } catch {
    // A damaged marks file hides the notes, not the conversation.
  }
  return { bookmarks, marks: readMarks(dirs.recordsDir) };
}

/** One bookmark or mark as the user's collection shows it (owner 2026-11-26). */
export interface MarkedItem {
  /** Stable identifier (`bookmark:<row>` for bookmarks, `mark.id` for reader marks). */
  id?: string;
  sessionId: string;
  /** The node's row id; a mark in thinking keeps its "#thinking" row in `markRow`. */
  row: string;
  /** Position in the conversation; -1 = not on the current branch. */
  order: number;
  timestamp: string | null;
  role: ViewKind | null;
  kind: "bookmark" | TextMark["kind"];
  /** A bookmark: the node's text. A mark: its quote. */
  text: string;
  note?: string;
  thinking?: boolean;
  createdAt?: string;
  /** A bookmark: the latest message when it was made. */
  at?: { row: string; text: string };
  tags?: string[];
  flagged?: boolean;
}

const ITEM_TEXT = 20000;
const MARKED_CACHE_MAX = 500;
const markedSessionCache = new Map<string, { stamp: string; items: MarkedItem[] }>();

function sessionMarkedStamp(dataDir: string, sessionId: string): string | null {
  const dirs = getSessionDirs(dataDir, sessionId);
  if (!dirs) return null;
  const marksPath = join(dirs.recordsDir, "marks.json");
  if (!existsSync(marksPath)) return "";
  try {
    const marksStat = statSync(marksPath);
    let historyMtime = 0;
    if (existsSync(dirs.piSessionDir)) {
      for (const name of readdirSync(dirs.piSessionDir)) {
        if (!name.endsWith(".jsonl")) continue;
        try {
          const ms = statSync(join(dirs.piSessionDir, name)).mtimeMs;
          if (ms > historyMtime) historyMtime = ms;
        } catch {
          /* skip unreadable file */
        }
      }
    }
    return `${marksStat.mtimeMs}:${marksStat.size}:${historyMtime}`;
  } catch {
    return null;
  }
}

/** The collection of the given conversations: their bookmarks and marks with the text they point at. */
export function markedItems(dataDir: string, ids: string[], visible?: ReadonlyMap<string, TranscriptMessage[]>): MarkedItem[] {
  const items: MarkedItem[] = [];
  for (const sessionId of ids) {
    const cacheKey = `${dataDir}\0${sessionId}`;
    const suppliedRows = visible?.get(sessionId);
    const stamp = suppliedRows ? null : sessionMarkedStamp(dataDir, sessionId);
    if (stamp === "") {
      markedSessionCache.delete(cacheKey);
      continue;
    }
    if (stamp !== null) {
      const cached = markedSessionCache.get(cacheKey);
      if (cached && cached.stamp === stamp) {
        items.push(...cached.items);
        continue;
      }
    }
    const notes = marksOf(dataDir, sessionId);
    if (!notes.bookmarks.length && !notes.marks.length) {
      if (stamp !== null) markedSessionCache.set(cacheKey, { stamp, items: [] });
      continue;
    }
    let transcript: TranscriptMessage[] = [];
    try {
      transcript = suppliedRows ?? readVisibleTranscript(dataDir, sessionId);
    } catch {
      // An unreadable history still lists its notes.
    }
    const index = new Map(transcript.map((row, order) => [row.rowId, order]));
    const node = (rowId: string) => {
      const order = index.get(rowId) ?? -1;
      const row = order >= 0 ? transcript[order] : undefined;
      return { order, timestamp: row?.timestamp ?? null, role: row ? rowKind(row) : null, row };
    };
    const sessionItems: MarkedItem[] = [];
    for (const bookmark of notes.bookmarks) {
      const { row, ...where } = node(bookmark.row);
      sessionItems.push({
        id: `bookmark:${bookmark.row}`,
        sessionId, row: bookmark.row, ...where, kind: "bookmark",
        text: clipText(row?.text ?? "", ITEM_TEXT).text,
        note: bookmark.note, createdAt: bookmark.createdAt,
        ...(bookmark.at ? { at: bookmark.at } : {}),
        ...(bookmark.tags?.length ? { tags: bookmark.tags } : {}),
        ...(bookmark.flagged ? { flagged: true } : {}),
      });
    }
    for (const mark of notes.marks) {
      const rowId = mark.row.replace(/#thinking$/, "");
      const { row: _row, ...where } = node(rowId);
      sessionItems.push({
        id: mark.id,
        sessionId, row: rowId, ...where, kind: mark.kind, text: mark.quote,
        ...(mark.note ? { note: mark.note } : {}),
        ...(rowId !== mark.row ? { thinking: true } : {}),
        ...(mark.tags?.length ? { tags: mark.tags } : {}),
        ...(mark.flagged ? { flagged: true } : {}),
      });
    }
    if (stamp !== null) {
      if (markedSessionCache.size >= MARKED_CACHE_MAX) {
        const oldest = markedSessionCache.keys().next().value;
        if (oldest !== undefined) markedSessionCache.delete(oldest);
      }
      markedSessionCache.set(cacheKey, { stamp, items: sessionItems });
    }
    items.push(...sessionItems);
  }
  return items;
}

/** The latest message of a conversation, as a bookmark's context (owner 2026-11-26). */
export function latestMessage(dataDir: string, sessionId: string): { row: string; text: string } | undefined {
  const rows = readVisibleTranscript(dataDir, sessionId);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const kind = rowKind(rows[i]);
    if ((kind === "user" || kind === "assistant" || kind === "mail") && rows[i].rowId && rows[i].text.trim()) {
      return { row: rows[i].rowId!, text: clipText(rows[i].text.replace(/\s+/g, " ").trim(), 300).text };
    }
  }
  return undefined;
}

export function titleOf(summary: SessionSummary | undefined) {
  return summary?.alias?.trim() || summary?.snippet?.trim() || "(untitled)";
}

export interface ReadOptions {
  row?: string;
  before?: string;
  part?: "start" | "end";
  count?: number;
  full?: boolean;
  all?: boolean;
  thinking?: boolean;
  export?: boolean;
}

export function readConversationRows(
  dataDir: string, sessionId: string, options: ReadOptions, transcript = readVisibleTranscript(dataDir, sessionId),
) {
  const notes = markedItems(dataDir, [sessionId], new Map([[sessionId, transcript]]));
  const anchor = options.row?.replace(/#thinking$/, "");
  const count = options.count ?? 20;
  const keepEmptyAssistant = new Set(notes.map((note) => note.row));
  for (const row of transcript) {
    if (row.rowId && (row.stopReason === "length" || row.rowId === anchor)) keepEmptyAssistant.add(row.rowId);
  }
  const selection = options.export ? HISTORY_EXPORT : HISTORY_READ;
  const view = selectRows(transcript, {
    ...selection, keepEmptyAssistant,
    ...(options.thinking ? { kinds: [...selection.kinds!, "thinking"] as const } : {}),
  });
  const index = (id: string) => view.rows.findIndex((row) => row.rowId === id);
  let start = 0;
  let end = view.total;
  let missing: string | undefined;
  if (anchor) {
    const at = index(anchor);
    if (at < 0) missing = anchor;
    else {
      start = Math.max(0, at - count);
      end = Math.min(end, at + count + 1);
    }
  } else if (options.before) {
    end = index(options.before);
    if (end < 0) missing = options.before;
    start = Math.max(0, end - count);
  } else if (!options.all && !options.export) {
    if (options.part === "start") end = Math.min(end, count);
    else start = Math.max(0, end - count);
  }
  const rows = missing ? [] : view.rows.slice(start, end).map((row) =>
    row.role === "tool" ? { ...row, text: row.text.replace(/\s+/g, " ") } : row);
  if (anchor && options.full && !missing) {
    const original = transcript.find((row) => row.rowId === anchor)!;
    const expanded = { ...original };
    if (original.role === "tool" && original.toolCallId) {
      if (original.success !== undefined) {
        expanded.text = readToolResultText(dataDir, sessionId, original.toolCallId, original.entryId ?? undefined) ?? expanded.text;
      }
      if (original.entryId) {
        expanded.toolInput = readToolInputText(dataDir, sessionId, original.toolCallId, original.entryId) ?? expanded.toolInput;
        const entry = readHistoryEntry(dataDir, sessionId, original.entryId);
        const ownerRows = entry ? buildTranscriptFromEntries([entry]) : [];
        const visibleThinking = new Set(rows.filter((row) => row.thinking).map((row) => row.rowId));
        expanded.thinking = ownerRows.filter((row) => !visibleThinking.has(row.rowId))
          .map((row) => row.thinking).filter(Boolean).join("\n") || undefined;
      }
    }
    rows[index(anchor) - start] = expanded;
  }
  return { ...view, rows, start, missing, marks: notes, previous: start > 0 ? rows[0]?.rowId : undefined };
}

export function conversationLines(rows: readonly TranscriptMessage[]): string[] {
  return rows.flatMap((row) => {
    const lines = viewToLines([row], { rowIds: true });
    if (row.role === "tool" && row.thinking) lines.push(`[${row.rowId}] thinking: ${row.thinking}`);
    if (row.role === "assistant" && !row.text.trim() && !row.thinking) {
      lines.push(`[${row.rowId}] ${row.stopReason === "length" ? "Output limit reached during thinking" : "Thinking"} (read the row in full to expand)`);
    }
    return lines;
  });
}

export function queryTerms(query: string): string[] {
  return query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
}

export function matchesTerms(value: string, terms: string[]) {
  const lower = value.toLocaleLowerCase();
  return terms.every((term) => lower.includes(term));
}

function excerpt(value: string, term: string) {
  const flat = value.replace(/\s+/g, " ");
  const at = Math.max(0, flat.toLocaleLowerCase().indexOf(term));
  const start = Math.max(0, at - 80);
  return (start ? "…" : "") + flat.slice(start, at + 120) + (at + 120 < flat.length ? "…" : "");
}

export async function searchConversationRows(dataDir: string, summaries: SessionSummary[], query: string, limit: number) {
  const terms = queryTerms(query);
  const hits: Array<{ sessionId: string; row?: string; kind: string; excerpt: string }> = [];
  let unreadable = 0;
  for (const summary of summaries) {
    const sessionId = summary.sessionId;
    const add = (kind: string, value: string, row?: string) => {
      if (hits.length <= limit && matchesTerms(value, terms)) hits.push({ sessionId, row, kind, excerpt: excerpt(value, terms[0] ?? "") });
    };
    add("title", titleOf(summary));
    try {
      const rows = readVisibleTranscript(dataDir, sessionId);
      for (const row of rows) {
        const kind = rowKind(row);
        if (kind === "user" || kind === "assistant" || kind === "mail") add(kind, row.text, row.rowId);
      }
      for (const note of markedItems(dataDir, [sessionId], new Map([[sessionId, rows]]))) {
        add(note.kind, [note.note, note.kind === "bookmark" ? undefined : note.text, ...(note.tags ?? [])].filter(Boolean).join(" "), note.row);
      }
    } catch {
      unreadable++;
    }
    if (hits.length > limit) break;
    await yieldTurn();
  }
  return { hits: hits.slice(0, limit), more: hits.length > limit, unreadable };
}
