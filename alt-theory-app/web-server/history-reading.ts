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
import type { SourceReadParts } from "./source-history-rows.js";
import {
  clipText, rowKind, selectRows, viewToLines,
  type ViewKind, type ViewSelection,
} from "../frontend/src/lib/sessionView.js";

const HISTORY_PREVIEW: ViewSelection["maxChars"] = { user: 4000, assistant: 2000, mail: 1000, system: 1000 };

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
  after?: string;
  from?: string;
  to?: string;
  part?: "start" | "end";
  count?: number;
  full?: boolean;
  all?: boolean;
  thinking?: boolean;
  tools?: boolean;
  toolInput?: boolean;
  toolOutput?: boolean;
  export?: boolean;
}

export function sourceReadParts(options: ReadOptions): SourceReadParts {
  return {
    thinking: options.thinking || options.full,
    toolInput: options.toolInput || options.full,
    toolOutput: options.toolOutput || options.full,
  };
}

export function readConversationRows(
  dataDir: string, sessionId: string, options: ReadOptions, transcript = readVisibleTranscript(dataDir, sessionId),
  sourceNotes?: MarkedItem[],
) {
  const notes = sourceNotes ?? markedItems(dataDir, [sessionId], new Map([[sessionId, transcript]]));
  const anchor = options.row?.replace(/#thinking$/, "");
  const count = options.count ?? 20;
  const keepEmptyAssistant = new Set(notes.map((note) => note.row));
  for (const row of transcript) {
    if (row.rowId && (row.stopReason === "length" || row.rowId === anchor)) keepEmptyAssistant.add(row.rowId);
  }
  const toolRows = options.tools || options.toolInput || options.toolOutput;
  const anchors = new Set([anchor, options.before, options.after, options.from, options.to].filter(Boolean));
  const candidates = toolRows ? transcript : transcript.filter((row) =>
    row.role !== "tool" || row.subagentAction || anchors.has(row.rowId));
  const kinds: ViewKind[] = ["user", "assistant", "tool", "mail", "system"];
  if (options.thinking) kinds.push("thinking");
  if (options.toolOutput) kinds.push("toolResult");
  const view = selectRows(candidates, {
    kinds, keepEmptyAssistant,
    maxChars: options.export || options.all || options.from || options.to ? undefined : HISTORY_PREVIEW,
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
  } else if (options.before || options.after) {
    const at = index((options.before || options.after)!);
    if (at < 0) missing = options.before ?? options.after;
    else if (options.before) {
      end = at;
      start = Math.max(0, end - count);
    } else {
      start = at + 1;
      end = Math.min(end, start + count);
    }
  } else if (options.from || options.to) {
    start = options.from ? index(options.from) : 0;
    end = options.to ? index(options.to) + 1 : end;
    if (start < 0 || end === 0) missing = start < 0 ? options.from : options.to;
    else if (start >= end) throw new Error("The start row comes after the end row.");
  } else if (!options.all && !options.export) {
    if (options.part === "start") end = Math.min(end, count);
    else start = Math.max(0, end - count);
  }
  const expandedTools = !sourceNotes && (options.toolInput || options.toolOutput)
    ? new Map(readVisibleTranscript(dataDir, sessionId, sourceReadParts(options)).filter((row) => row.role === "tool")
      .map((row) => [row.rowId, row]))
    : undefined;
  const rows = missing ? [] : view.rows.slice(start, end).map((row) => {
    if (row.role !== "tool") return row;
    const out = { ...row };
    const stored = expandedTools?.get(row.rowId);
    if (!options.toolInput) delete out.toolInput;
    else if (stored?.toolInput) out.toolInput = stored.toolInput;
    if (options.toolOutput && stored?.success !== undefined) out.text = stored.text;
    return out;
  });
  if (anchor && options.full && !missing) {
    const original = transcript.find((row) => row.rowId === anchor)!;
    const expanded = { ...original };
    if (!sourceNotes && original.role === "tool" && original.toolCallId) {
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
  return {
    ...view, rows, start, missing, marks: notes,
    previous: start > 0 ? rows[0]?.rowId : undefined,
    next: end < view.total ? rows.at(-1)?.rowId : undefined,
  };
}

export function conversationLines(rows: readonly TranscriptMessage[]): string[] {
  return rows.flatMap((row) => {
    const lines = viewToLines([row], { rowIds: true });
    if (row.role === "tool" && row.toolInput) lines.push(`[${row.rowId}] tool input: ${row.toolInput}`);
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
