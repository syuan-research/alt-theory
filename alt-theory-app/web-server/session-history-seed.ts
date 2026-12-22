/**
 * General native Pi session history extraction, non-destructive editing,
 * attachment/image trigger preservation, and JSONL seeding.
 *
 * Zero Lab-specific dependencies: reusable by Lab, ordinary conversation
 * branching, CLI, and external evaluation workflows.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { clampPromptCacheKey } from "../core/prompt-cache-continuity.js";
import { readSessionDetail, readVisibleTranscript } from "./session-store.js";

export interface SessionSeedHistory {
  /** Ordered Pi JSONL entries (excluding the `session` header), re-chained on write. */
  entries: Array<Record<string, unknown>>;
  /** Optional prompt cache family id inherited from the source session. */
  promptCacheFamilyId?: string;
}

export interface InlineImageBlock {
  mimeType: string;
  data: string;
}

export interface SeedTriggerPayload {
  /** User prompt text (without the trailing `(Attachments: ...)` line when attachments were extracted). */
  text: string;
  /** Original raw text including any `(Attachments: ...)` line. */
  rawText: string;
  /** Local file paths referenced in the user's `(Attachments: ...)` line. */
  attachmentPaths: string[];
  /** Inline base64 image blocks present in the original user message. */
  inlineImages: InlineImageBlock[];
}

export type NativeHistoryEntryKind =
  | "user"
  | "assistant"
  | "tool_call"
  | "tool_result"
  | "compaction"
  | "other";

export interface NativeHistoryItem {
  entryId: string;
  kind: NativeHistoryEntryKind;
  role: string;
  text: string;
  toolName?: string;
  toolNames?: string[];
  hasAttachments: boolean;
  attachmentPaths: string[];
  imageCount: number;
  editable: boolean;
}

export type NativeHistoryEditOp =
  | { entryId: string; op: "replace_text"; text: string }
  | { entryId: string; op: "delete" };

export interface ScratchHistoryMessage {
  role: "user" | "assistant" | "tool_result";
  content: string;
  toolName?: string;
}

export interface ExtractedForkHistory {
  seedHistory: SessionSeedHistory;
  /** Full triggering user payload (text + file attachments + inline images) for `before_user`. */
  trigger: SeedTriggerPayload;
  /** Resolved Pi entry id corresponding to the requested rowId. */
  resolvedEntryId: string;
}

export interface InspectedNativeHistory {
  entries: NativeHistoryItem[];
  trigger: SeedTriggerPayload | null;
  resolvedEntryId: string | null;
}

const ATTACHMENT_LINE_RE = /\n?\n?\(Attachments:\s*([^)]+)\)\s*$/;

export function extractAttachmentPathsFromText(rawText: string): {
  cleanText: string;
  attachmentPaths: string[];
} {
  const match = ATTACHMENT_LINE_RE.exec(rawText);
  if (!match) {
    return { cleanText: rawText, attachmentPaths: [] };
  }
  const paths = match[1]
    .split(/,\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const cleanText = rawText.slice(0, match.index).trimEnd();
  return { cleanText, attachmentPaths: paths };
}

function extractTextAndImages(content: unknown): {
  rawText: string;
  inlineImages: InlineImageBlock[];
  toolCalls: string[];
} {
  if (typeof content === "string") {
    return { rawText: content, inlineImages: [], toolCalls: [] };
  }
  if (!Array.isArray(content)) {
    return { rawText: "", inlineImages: [], toolCalls: [] };
  }
  const textParts: string[] = [];
  const inlineImages: InlineImageBlock[] = [];
  const toolCalls: string[] = [];
  for (const block of content) {
    if (typeof block === "string") {
      if (block) textParts.push(block);
      continue;
    }
    if (!block || typeof block !== "object") continue;
    const rec = block as Record<string, unknown>;
    if (rec.type === "text" && typeof rec.text === "string") {
      textParts.push(rec.text);
    } else if (rec.type === "image" && typeof rec.data === "string" && typeof rec.mimeType === "string") {
      inlineImages.push({ mimeType: rec.mimeType, data: rec.data });
    } else if (rec.type === "toolCall" && typeof rec.name === "string") {
      toolCalls.push(rec.name);
    }
  }
  return { rawText: textParts.join("\n"), inlineImages, toolCalls };
}

function buildTriggerPayload(content: unknown, fallbackText = ""): SeedTriggerPayload {
  const { rawText: extractedText, inlineImages } = extractTextAndImages(content);
  const rawText = extractedText || fallbackText;
  const { cleanText, attachmentPaths } = extractAttachmentPathsFromText(rawText);
  return {
    text: cleanText,
    rawText,
    attachmentPaths,
    inlineImages,
  };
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

function loadSourceBranch(args: {
  sourceDataDir: string;
  sourceSessionId: string;
  rowId?: string;
  mode?: "before_user" | "after_row";
}): {
  retainedRaw: Array<Record<string, unknown>>;
  trigger: SeedTriggerPayload | null;
  resolvedEntryId: string | null;
  promptCacheFamilyId?: string;
} {
  const { sourceDataDir, sourceSessionId, rowId, mode = "after_row" } = args;
  const detail = readSessionDetail(sourceDataDir, sourceSessionId);
  const piSessionFile = detail?.pi.sessionFile;
  if (!piSessionFile || !existsSync(piSessionFile)) {
    throw new Error(`Source session history not found for "${sourceSessionId}".`);
  }

  const manager = SessionManager.open(piSessionFile);
  const branch = manager.getBranch() as unknown as Array<Record<string, unknown>>;
  const header = manager.getHeader() as { id?: string; promptCacheFamilyId?: unknown } | undefined;
  const promptCacheFamilyId =
    typeof header?.promptCacheFamilyId === "string"
      ? clampPromptCacheKey(header.promptCacheFamilyId)
      : typeof header?.id === "string"
        ? clampPromptCacheKey(header.id)
        : undefined;

  if (!rowId) {
    return {
      retainedRaw: branch.filter((e) => e.type !== "label"),
      trigger: null,
      resolvedEntryId: branch.length > 0 ? String(branch[branch.length - 1]?.id ?? "") || null : null,
      promptCacheFamilyId,
    };
  }

  const visible = readVisibleTranscript(sourceDataDir, sourceSessionId);
  const matchedRow = visible.find((row) => row.rowId === rowId || row.entryId === rowId);
  const targetEntryId = matchedRow?.entryId ?? rowId;
  const targetIndex = branch.findIndex((entry) => entry.id === targetEntryId);
  if (targetIndex < 0) {
    throw new Error(`Start point "${rowId}" was not found on the active branch of "${sourceSessionId}".`);
  }

  const targetEntry = branch[targetIndex] as {
    id?: string;
    type?: string;
    message?: { role?: string; content?: unknown };
  };

  if (mode === "before_user") {
    const retainedRaw = targetIndex > 0 ? branch.slice(0, targetIndex) : [];
    const trigger = buildTriggerPayload(targetEntry.message?.content, matchedRow?.text ?? "");
    return {
      retainedRaw,
      trigger,
      resolvedEntryId: targetEntryId,
      promptCacheFamilyId,
    };
  }

  const retainedRaw = branch.slice(0, targetIndex + 1);
  return {
    retainedRaw,
    trigger: null,
    resolvedEntryId: targetEntryId,
    promptCacheFamilyId,
  };
}

function summarizeNativeEntry(entry: Record<string, unknown>): NativeHistoryItem {
  const entryId = String(entry.id ?? "");
  if (entry.type === "compaction") {
    const summary = typeof entry.summary === "string" ? entry.summary : "[Compacted history summary]";
    return {
      entryId,
      kind: "compaction",
      role: "compaction",
      text: summary,
      hasAttachments: false,
      attachmentPaths: [],
      imageCount: 0,
      editable: false,
    };
  }
  if (entry.type !== "message" || !entry.message || typeof entry.message !== "object") {
    return {
      entryId,
      kind: "other",
      role: String(entry.type ?? "other"),
      text: "",
      hasAttachments: false,
      attachmentPaths: [],
      imageCount: 0,
      editable: false,
    };
  }
  const msg = entry.message as Record<string, unknown>;
  const role = String(msg.role ?? "other");
  const { rawText, inlineImages, toolCalls } = extractTextAndImages(msg.content);
  const { attachmentPaths } = extractAttachmentPathsFromText(rawText);

  if (role === "user") {
    return {
      entryId,
      kind: "user",
      role: "user",
      text: rawText,
      hasAttachments: attachmentPaths.length > 0 || inlineImages.length > 0,
      attachmentPaths,
      imageCount: inlineImages.length,
      editable: true,
    };
  }
  if (role === "toolResult") {
    return {
      entryId,
      kind: "tool_result",
      role: "toolResult",
      text: rawText,
      toolName: typeof msg.toolName === "string" ? msg.toolName : undefined,
      hasAttachments: inlineImages.length > 0,
      attachmentPaths: [],
      imageCount: inlineImages.length,
      editable: true,
    };
  }
  if (role === "assistant") {
    const kind: NativeHistoryEntryKind = toolCalls.length > 0 && !rawText.trim() ? "tool_call" : "assistant";
    return {
      entryId,
      kind,
      role: "assistant",
      text: rawText,
      ...(toolCalls.length > 0 ? { toolNames: toolCalls } : {}),
      hasAttachments: false,
      attachmentPaths: [],
      imageCount: inlineImages.length,
      editable: toolCalls.length === 0,
    };
  }
  return {
    entryId,
    kind: "other",
    role,
    text: rawText,
    hasAttachments: false,
    attachmentPaths: [],
    imageCount: inlineImages.length,
    editable: false,
  };
}

/**
 * Inspect the full native Pi branch history up to an optional start point.
 * Used by UI editors so tool calls, tool results, attachments, and compactions
 * are never silently dropped by display-layer filtering.
 */
export function inspectNativeBranchHistory(args: {
  sourceDataDir: string;
  sourceSessionId: string;
  rowId?: string;
  mode?: "before_user" | "after_row";
}): InspectedNativeHistory {
  const { retainedRaw, trigger, resolvedEntryId } = loadSourceBranch(args);
  const entries = retainedRaw
    .filter((e) => e.type !== "session" && e.type !== "label")
    .map((e) => summarizeNativeEntry(e));
  return { entries, trigger, resolvedEntryId };
}

/**
 * Extract the exact Pi branch history from a persisted session on disk
 * (works identically for same-profile and cross-profile forks).
 *
 * Throws if the source session or `rowId` is missing (never silently falls back to blank).
 */
export function extractForkSeedHistory(args: {
  sourceDataDir: string;
  sourceSessionId: string;
  rowId: string;
  mode: "before_user" | "after_row";
}): ExtractedForkHistory {
  const { retainedRaw, trigger, resolvedEntryId, promptCacheFamilyId } = loadSourceBranch(args);
  const { entries } = cloneEntriesWithFreshChain(retainedRaw);
  return {
    seedHistory: {
      entries,
      ...(promptCacheFamilyId ? { promptCacheFamilyId } : {}),
    },
    trigger: trigger ?? { text: "", rawText: "", attachmentPaths: [], inlineImages: [] },
    resolvedEntryId: resolvedEntryId ?? args.rowId,
  };
}

function replaceMessageTextPreservingNonTextBlocks(
  originalMessage: Record<string, unknown>,
  newText: string,
): Record<string, unknown> {
  const content = originalMessage.content;
  if (!Array.isArray(content)) {
    return { ...originalMessage, content: [{ type: "text", text: newText }] };
  }
  const nonTextBlocks = content.filter((block) => {
    if (!block || typeof block !== "object") return false;
    return (block as { type?: unknown }).type !== "text";
  });
  return {
    ...originalMessage,
    content: [{ type: "text", text: newText }, ...nonTextBlocks],
  };
}

/**
 * Apply explicit non-destructive edits (`replace_text` / `delete`) directly
 * onto the full native Pi branch history.
 *
 * Every untouched entry — including tool calls, tool results, thinking blocks,
 * attachments, images, and compaction summaries — is preserved verbatim.
 * When a `toolCall`-bearing assistant entry is deleted, its paired `toolResult`
 * entries are also dropped so provider APIs never receive orphaned tool results.
 */
export function applyNativeHistoryEdits(args: {
  sourceDataDir: string;
  sourceSessionId: string;
  rowId?: string;
  mode?: "before_user" | "after_row";
  edits: NativeHistoryEditOp[];
  appendedMessages?: ScratchHistoryMessage[];
}): { seedHistory: SessionSeedHistory; trigger: SeedTriggerPayload | null } {
  const { retainedRaw, trigger, promptCacheFamilyId } = loadSourceBranch(args);
  const editById = new Map<string, NativeHistoryEditOp>();
  for (const op of args.edits) {
    editById.set(op.entryId, op);
  }

  // Track deleted toolCall IDs so any paired toolResult is also removed cleanly
  const deletedToolCallIds = new Set<string>();
  const kept: Array<Record<string, unknown>> = [];

  for (const raw of retainedRaw) {
    if (raw.type === "session" || raw.type === "label") continue;
    const id = String(raw.id ?? "");
    const op = editById.get(id);
    if (op?.op === "delete") {
      const msg = raw.message as { content?: unknown } | undefined;
      if (Array.isArray(msg?.content)) {
        for (const block of msg.content) {
          if (block && typeof block === "object" && (block as { type?: unknown }).type === "toolCall") {
            const callId = (block as { id?: unknown }).id;
            if (typeof callId === "string") deletedToolCallIds.add(callId);
          }
        }
      }
      continue;
    }
    if (raw.type === "message" && raw.message && typeof raw.message === "object") {
      const msg = raw.message as Record<string, unknown>;
      if (msg.role === "toolResult" && typeof msg.toolCallId === "string" && deletedToolCallIds.has(msg.toolCallId)) {
        continue;
      }
      if (op?.op === "replace_text") {
        kept.push({
          ...raw,
          message: replaceMessageTextPreservingNonTextBlocks(msg, op.text),
        });
        continue;
      }
    }
    kept.push(raw);
  }

  const extra = args.appendedMessages?.length
    ? buildScratchSeedHistory({ messages: args.appendedMessages }).entries
    : [];

  const { entries } = cloneEntriesWithFreshChain([...kept, ...extra]);
  return {
    seedHistory: {
      entries,
      ...(promptCacheFamilyId ? { promptCacheFamilyId } : {}),
    },
    trigger,
  };
}

/**
 * Build a clean, provider-valid Pi JSONL history from scratch messages
 * (when there is no source session or the user rewrote the context from scratch).
 *
 * `tool_result` items are always paired with a matching assistant `toolCall`
 * so provider APIs and turn-continuity never reject orphaned tool results.
 */
export function buildScratchSeedHistory(args: {
  messages: ScratchHistoryMessage[];
}): SessionSeedHistory {
  const entries: Array<Record<string, unknown>> = [];
  let parentId: string | null = null;
  let baseMs = Date.now() - Math.max(1, args.messages.length) * 1000;

  const pushEntry = (entry: Record<string, unknown>) => {
    const id = randomUUID();
    const ts = new Date(baseMs).toISOString();
    baseMs += 500;
    entries.push({ ...entry, id, parentId, timestamp: ts });
    parentId = id;
  };

  for (const msg of args.messages) {
    const text = (msg.content ?? "").trim();
    if (!text) continue;
    if (msg.role === "user") {
      pushEntry({
        type: "message",
        message: { role: "user", content: [{ type: "text", text }], timestamp: baseMs },
      });
    } else if (msg.role === "assistant") {
      pushEntry({
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: baseMs },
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

  return { entries };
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
