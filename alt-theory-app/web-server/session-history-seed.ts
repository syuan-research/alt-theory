/**
 * Native Pi session history seeding for real conversation forks (same-profile
 * or cross-profile) and edited derived contexts.
 *
 * General session capability: builds or extracts valid Pi v3 JSONL history
 * entries so a newly created session starts with true multi-turn message
 * history instead of concatenating prior turns into a user prompt.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { clampPromptCacheKey } from "../core/prompt-cache-continuity.js";
import { getSessionDirs } from "../core/data-dir.js";
import { readSessionDetail, readVisibleTranscript } from "./session-store.js";
import type { LabBoundaryEvent, LabDerivedMessage } from "./lab-types.js";

export interface SessionSeedHistory {
  /** Ordered Pi JSONL entries (excluding the `session` header), re-chained on write. */
  entries: Array<Record<string, unknown>>;
  /** Optional prompt cache family id inherited from the source session. */
  promptCacheFamilyId?: string;
}

export interface ExtractedForkHistory {
  seedHistory: SessionSeedHistory;
  /** Default triggering prompt (for `before_user`, the original user message text). */
  defaultPrompt: string;
  /** Resolved Pi entry id corresponding to the requested rowId. */
  resolvedEntryId: string | null;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string") {
        return (block as { text: string }).text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function cloneEntriesWithFreshChain(
  rawEntries: Array<Record<string, unknown>>,
): { entries: Array<Record<string, unknown>>; leafId: string | null } {
  const entries: Array<Record<string, unknown>> = [];
  let parentId: string | null = null;
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.type === "session" || raw.type === "label") continue;
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : randomUUID();
    const copy: Record<string, unknown> = { ...raw, id, parentId };
    if (copy.type === "compaction" && !copy.firstKeptEntryId) {
      copy.firstKeptEntryId = id;
    }
    entries.push(copy);
    parentId = id;
  }
  return { entries, leafId: parentId };
}

/**
 * Extract the exact Pi branch history from a persisted session on disk
 * (works identically for same-profile and cross-profile forks).
 *
 * - `before_user`: keeps everything strictly before the target user entry, and
 *   returns that user entry's text as `defaultPrompt`.
 * - `after_row`: keeps everything through and including the target entry.
 */
export function extractForkSeedHistory(args: {
  sourceDataDir: string;
  sourceSessionId: string;
  rowId: string;
  mode: "before_user" | "after_row";
}): ExtractedForkHistory | null {
  const { sourceDataDir, sourceSessionId, rowId, mode } = args;
  const detail = readSessionDetail(sourceDataDir, sourceSessionId);
  const piSessionFile = detail?.pi.sessionFile;
  if (!piSessionFile || !existsSync(piSessionFile)) return null;

  const visible = readVisibleTranscript(sourceDataDir, sourceSessionId);
  const matchedRow = visible.find((row) => row.rowId === rowId || row.entryId === rowId);
  const targetEntryId = matchedRow?.entryId ?? rowId;

  const manager = SessionManager.open(piSessionFile);
  const branch = manager.getBranch();
  const targetIndex = branch.findIndex((entry) => entry.id === targetEntryId);
  if (targetIndex < 0) return null;

  const targetEntry = branch[targetIndex] as {
    id?: string;
    type?: string;
    message?: { role?: string; content?: unknown };
  };
  const header = manager.getHeader() as { id?: string; promptCacheFamilyId?: unknown } | undefined;
  const promptCacheFamilyId =
    typeof header?.promptCacheFamilyId === "string"
      ? clampPromptCacheKey(header.promptCacheFamilyId)
      : typeof header?.id === "string"
        ? clampPromptCacheKey(header.id)
        : undefined;

  let sliceEnd = targetIndex;
  let defaultPrompt = "";

  if (mode === "before_user") {
    sliceEnd = targetIndex - 1;
    defaultPrompt = matchedRow?.text || messageText(targetEntry.message?.content);
  } else {
    // after_row: if the anchor is a user message, advance to the end of its
    // turn only if the caller didn't explicitly target an assistant row; wait —
    // keep strictly through targetIndex so selecting a user or assistant row
    // ends right after that exact row.
    sliceEnd = targetIndex;
  }

  const retainedRaw = sliceEnd >= 0 ? (branch.slice(0, sliceEnd + 1) as unknown as Array<Record<string, unknown>>) : [];
  const { entries } = cloneEntriesWithFreshChain(retainedRaw);

  return {
    seedHistory: {
      entries,
      ...(promptCacheFamilyId ? { promptCacheFamilyId } : {}),
    },
    defaultPrompt,
    resolvedEntryId: targetEntryId,
  };
}

/**
 * Build a clean, provider-valid Pi JSONL history from user/agent-edited
 * derived messages (`priorMessages`).
 *
 * When a message references an unedited `sourceRowId` from a source session,
 * its original Pi message payload is reused when available; edited or synthetic
 * messages become clean native Pi `message` entries. `tool_result` items are
 * always paired with a matching assistant `toolCall` so provider APIs and
 * turn-continuity never reject orphaned tool results.
 */
export function buildEditedContextSeedHistory(args: {
  priorMessages: LabDerivedMessage[];
  sourceDataDir?: string;
  sourceSessionId?: string;
}): SessionSeedHistory {
  const { priorMessages, sourceDataDir, sourceSessionId } = args;

  const sourceEntriesByRowId = new Map<string, Record<string, unknown>>();
  let promptCacheFamilyId: string | undefined;

  if (sourceDataDir && sourceSessionId) {
    const detail = readSessionDetail(sourceDataDir, sourceSessionId);
    const piFile = detail?.pi.sessionFile;
    if (piFile && existsSync(piFile)) {
      try {
        const manager = SessionManager.open(piFile);
        const header = manager.getHeader() as { id?: string; promptCacheFamilyId?: unknown } | undefined;
        if (typeof header?.promptCacheFamilyId === "string") {
          promptCacheFamilyId = clampPromptCacheKey(header.promptCacheFamilyId);
        } else if (typeof header?.id === "string") {
          promptCacheFamilyId = clampPromptCacheKey(header.id);
        }
        const visible = readVisibleTranscript(sourceDataDir, sourceSessionId);
        const entryById = new Map(manager.getBranch().map((e) => [e.id, e as unknown as Record<string, unknown>]));
        for (const row of visible) {
          if (row.entryId && entryById.has(row.entryId)) {
            sourceEntriesByRowId.set(row.rowId, entryById.get(row.entryId)!);
          }
        }
      } catch {
        // Fall back to constructing clean entries from priorMessages text.
      }
    }
  }

  const entries: Array<Record<string, unknown>> = [];
  let parentId: string | null = null;
  let baseMs = Date.now() - Math.max(1, priorMessages.length) * 1000;

  const pushEntry = (entry: Record<string, unknown>) => {
    const id = randomUUID();
    const ts = new Date(baseMs).toISOString();
    baseMs += 500;
    entries.push({ ...entry, id, parentId, timestamp: ts });
    parentId = id;
  };

  for (const msg of priorMessages) {
    const text = (msg.content ?? "").trim();
    if (!text) continue;

    // Reuse exact original Pi entry when unedited and available
    if (msg.sourceRowId && !msg.edited && sourceEntriesByRowId.has(msg.sourceRowId)) {
      const original = sourceEntriesByRowId.get(msg.sourceRowId)!;
      if (original.type === "message") {
        pushEntry({ type: "message", message: original.message });
        continue;
      }
    }

    if (msg.role === "user") {
      pushEntry({
        type: "message",
        message: {
          role: "user",
          content: [{ type: "text", text }],
          timestamp: baseMs,
        },
      });
    } else if (msg.role === "assistant") {
      pushEntry({
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "text", text }],
          stopReason: "stop",
          timestamp: baseMs,
        },
      });
    } else if (msg.role === "tool_result") {
      const toolCallId = `call_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const toolName = (msg.toolName || "read").trim() || "read";
      pushEntry({
        type: "message",
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id: toolCallId, name: toolName, arguments: {} }],
          stopReason: "toolUse",
          timestamp: baseMs,
        },
      });
      pushEntry({
        type: "message",
        message: {
          role: "toolResult",
          toolCallId,
          toolName,
          content: [{ type: "text", text }],
          isError: false,
          timestamp: baseMs,
        },
      });
    }
  }

  return {
    entries,
    ...(promptCacheFamilyId ? { promptCacheFamilyId } : {}),
  };
}

/**
 * Materialize a `SessionSeedHistory` into a new Pi v3 `.jsonl` file inside
 * `piSessionDir` and return the file path + active leaf entry ID.
 */
export function writeSeededPiSessionFile(args: {
  piSessionDir: string;
  cwd: string;
  seedHistory: SessionSeedHistory;
}): { sessionFile: string; leafId: string | null } {
  const { piSessionDir, cwd, seedHistory } = args;
  mkdirSync(piSessionDir, { recursive: true });
  const timestamp = new Date().toISOString();
  const piId = randomUUID();
  const header: Record<string, unknown> = {
    type: "session",
    version: CURRENT_SESSION_VERSION,
    id: piId,
    timestamp,
    cwd,
    ...(seedHistory.promptCacheFamilyId
      ? { promptCacheFamilyId: clampPromptCacheKey(seedHistory.promptCacheFamilyId) }
      : {}),
  };
  const { entries, leafId } = cloneEntriesWithFreshChain(seedHistory.entries);
  const sessionFile = join(piSessionDir, `${timestamp.replace(/[:.]/g, "-")}_${piId}.jsonl`);
  const lines = [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
  writeFileSync(sessionFile, lines, "utf-8");
  return { sessionFile, leafId };
}

/**
 * Read quiet scoped-auto boundary events from a session's general security
 * audit log (`security-audit.jsonl`).
 */
export function readSessionBoundaryEvents(dataDir: string, sessionId: string): LabBoundaryEvent[] {
  const dirs = getSessionDirs(dataDir, sessionId);
  if (!dirs) return [];
  const auditPath = join(dirs.recordsDir, "security-audit.jsonl");
  if (!existsSync(auditPath)) return [];
  const events: LabBoundaryEvent[] = [];
  for (const line of readFileSync(auditPath, "utf-8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as {
        timestamp?: string;
        toolName?: string;
        action?: string;
        rule?: string;
        detail?: string;
      };
      if (
        (parsed.action === "denied" || parsed.action === "reviewer-allowed" || parsed.action === "reviewer-denied") &&
        typeof parsed.rule === "string" &&
        parsed.rule.includes("scoped-auto")
      ) {
        events.push({
          timestamp: typeof parsed.timestamp === "string" ? parsed.timestamp : "",
          toolName: typeof parsed.toolName === "string" ? parsed.toolName : "unknown",
          action: parsed.action,
          rule: parsed.rule,
          detail: typeof parsed.detail === "string" ? parsed.detail : "",
        });
      }
    } catch {
      // Skip malformed lines.
    }
  }
  return events;
}
