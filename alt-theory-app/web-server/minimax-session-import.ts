import { createHash } from "node:crypto";
import { SourceHistoryRows, sourceText, type SourceReadParts } from "./source-history-rows.js";
import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { ImportRefusalError, importSessionEntries, parseJsonl } from "./session-import-shared.js";
import type { ImportDiscoveredSession, ImportPreflight } from "./session-import.js";

interface SessionRow {
  session_id: string;
  record_json: string;
  updated_at_ms: number;
  created_at_ms?: number;
  history_relative_dir?: string;
  workspace_dir?: string;
  project_workspace_dir?: string;
  title?: string;
  visibility?: string;
  archived?: number;
  session_kind?: string;
  parent_session_id?: string;
}

interface SessionRecord {
  createdAtMs?: number;
  historyRelativeDir?: string;
  workspaceDir?: string;
  projectWorkspaceDir?: string;
  title?: string;
  visibility?: string;
  archived?: boolean;
  sessionKind?: string;
  parentSessionId?: string;
}

interface SourceSession extends ImportDiscoveredSession {
  messagesPath?: string;
}

interface Message {
  role: string;
  isError?: boolean;
  timestamp?: number;
  content?: unknown;
  toolCallId?: string;
  summary?: string;
  tokensBefore?: number;
}

interface HistoryRecord {
  message_id: string;
  message: Message;
  history_artifact?: {
    generation: number;
    producedBy: string;
    parentSnapshot: { generation: number; compactionId: string; revision: string };
  };
}

export function defaultMiniMaxDataDirs(): string[] {
  const home = homedir();
  const defaults = [join(home, ".minimax")];
  try {
    defaults.push(...readdirSync(home, { withFileTypes: true })
      .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && entry.name.startsWith(".minimax-"))
      .map((entry) => join(home, entry.name)));
  } catch { /* The configured data directory can still be used. */ }
  const custom = process.env.MINIMAX_DATA_DIR?.trim() || process.env.MAVIS_DATA_DIR?.trim();
  return [...new Set(custom ? [resolve(custom), ...defaults] : defaults)];
}

function historyPaths(dataDir: string): Map<string, string> {
  const paths = new Map<string, string>();
  function walk(dir: string, depth: number) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (depth > 0) {
      for (const entry of entries) if (entry.isDirectory()) walk(join(dir, entry.name), depth - 1);
      return;
    }
    if (!entries.some((entry) => entry.isFile() && entry.name === "messages.jsonl")) return;
    try {
      const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      if (typeof manifest.sessionId === "string") paths.set(manifest.sessionId, join(dir, "messages.jsonl"));
    } catch { /* A session can be created while the list is being read. */ }
  }
  walk(join(dataDir, "v2", "sessions"), 4);
  return paths;
}

function savedHistoryPath(dir: string, row: SessionRow, record: SessionRecord, fallback: () => Map<string, string>) {
  const relative = row.history_relative_dir ?? record.historyRelativeDir;
  if (!relative) return fallback().get(row.session_id);
  const segments = relative.split("/");
  if (segments.length !== 4 || segments.some((part) => !part || part === "." || part === ".." || /[:\\]/.test(part))) {
    return undefined;
  }
  const folder = join(dir, "v2", "sessions", ...segments);
  try {
    const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
    if (manifest.sessionId === row.session_id) return join(folder, "messages.jsonl");
  } catch { /* A missing canonical artifact cannot provide this session's current history. */ }
  return undefined;
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name));
}

function messageText(messages: Message[]): string {
  const user = messages.find((message) => message?.role === "user");
  if (!user) return "";
  if (typeof user.content === "string") return user.content.trim().slice(0, 240);
  return Array.isArray(user.content)
    ? user.content.filter((part) => part?.type === "text").map((part) => part.text).join(" ").trim().slice(0, 240)
    : "";
}

function previewHistory(path: string): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(64 * 1024);
    const text = buffer.subarray(0, readSync(fd, buffer)).toString("utf8");
    return messageText(parseJsonl(text, () => "stop", true).map((row) => row.message));
  } finally {
    closeSync(fd);
  }
}

function legacyHistory(db: DatabaseSync, id: string): Message[] {
  // Released runtimes moved the old Pi array into row storage.
  if (hasTable(db, "local_runtime_pi_history_rows")) {
    const rows = db.prepare("SELECT data_json FROM local_runtime_pi_history_rows WHERE session_id = ? ORDER BY id").all(id);
    if (rows.length) return rows.map((row) => JSON.parse(String(row.data_json)));
  }
  if (hasTable(db, "local_runtime_messages")) {
    const row = db.prepare("SELECT pi_history_json FROM local_runtime_messages WHERE session_id = ?").get(id);
    if (typeof row?.pi_history_json === "string") return JSON.parse(row.pi_history_json);
  }
  return [];
}

function catalogSession(
  db: DatabaseSync, path: string, dir: string, row: SessionRow, fallback: () => Map<string, string>, metadataOnly: boolean,
) {
  const record = JSON.parse(row.record_json) as SessionRecord;
  const kind = row.session_kind ?? record.sessionKind;
  if ((row.visibility ?? record.visibility) === "hidden" || (row.archived ?? record.archived) ||
      (kind && !["conversation", "unknown"].includes(kind)) ||
      ((!kind || kind === "unknown") && (row.parent_session_id ?? record.parentSessionId))) return undefined;
  const cwd = row.workspace_dir ?? record.workspaceDir ?? "";
  const projectDir = row.project_workspace_dir ?? record.projectWorkspaceDir;
  const pathToMessages = savedHistoryPath(dir, row, record, fallback);
  const file = pathToMessages ? statSync(pathToMessages, { throwIfNoEntry: false }) : undefined;
  const currentStore = path.endsWith(join("sqlite", "runtime-state.sqlite"));
  if (currentStore && (row.history_relative_dir || record.historyRelativeDir) && !file?.size) return undefined;
  const legacy = file?.size ? null : legacyHistory(db, row.session_id);
  if (legacy && !legacy.length) return undefined;
  const updated = Math.max(row.updated_at_ms, file?.mtimeMs ?? 0);
  const title = row.title ?? record.title;
  return {
    sourceId: `minimax-code:${row.session_id}`, sourceSessionId: row.session_id, sourceStore: path,
    sourceVersion: file?.size ? `${file.size}:${file.mtimeMs}` : String(row.updated_at_ms),
    messagesPath: file?.size ? pathToMessages : undefined,
    name: title?.trim() || null, cwd: isAbsolute(cwd) ? cwd : "",
    projectDir: projectDir && isAbsolute(projectDir) ? projectDir : undefined,
    createdAt: new Date(row.created_at_ms ?? record.createdAtMs ?? updated).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    messageCount: null, preview: metadataOnly ? "" : pathToMessages && file?.size
      ? previewHistory(pathToMessages) : messageText(legacy ?? []),
  } satisfies SourceSession;
}

export function discoverMiniMaxSessions(roots = defaultMiniMaxDataDirs(), metadataOnly = false): ImportDiscoveredSession[] {
  const sessions = new Map<string, ImportDiscoveredSession>();
  for (const dir of roots) {
    const known = new Set<string>();
    let scannedPaths: Map<string, string> | undefined;
    const fallback = () => scannedPaths ??= historyPaths(dir);
    for (const path of [join(dir, "v2", "sqlite", "runtime-state.sqlite"), join(dir, "local-runtime", "local-runtime.sqlite")]) {
      if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      let db: DatabaseSync | undefined;
      try {
        db = new DatabaseSync(path, { readOnly: true });
        if (!hasTable(db, "local_runtime_sessions")) continue;
        for (const row of db.prepare("SELECT * FROM local_runtime_sessions").iterate() as Iterable<unknown>) {
          const meta = row as SessionRow;
          const id = meta.session_id;
          if (known.has(id) || !/^[\w-]+$/.test(id)) continue;
          known.add(id);
          try {
            const item = catalogSession(db, path, dir, meta, fallback, metadataOnly);
            if (item && (!sessions.has(id) || item.updatedAt > sessions.get(id)!.updatedAt)) sessions.set(id, item);
          } catch { /* A single unavailable history cannot hide the rest of the catalog. */ }
        }
      } catch { /* Discovery checks both released locations. */ }
      finally { db?.close(); }
    }
  }
  return [...sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function refusal(reason: string) {
  return new ImportRefusalError("MiniMax Code", "conversation", 1, reason);
}

function decodeHistory(raw: string): HistoryRecord[] {
  return parseJsonl(raw, () => {
    throw refusal("MiniMax Code was writing this history or the file is unreadable. Run Import check again.");
  }, true) as HistoryRecord[];
}

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, sortedJson(record[key])]));
  }
  return value;
}

function historyRevision(records: HistoryRecord[]): string {
  const hash = createHash("sha256").update("[");
  for (const [index, record] of records.entries()) {
    if (index) hash.update(",");
    hash.update(JSON.stringify(sortedJson(record)));
  }
  return "sha256:" + hash.update("]").digest("hex");
}

function earlierHistory(path: string, current: HistoryRecord[]) {
  const files: NonNullable<ImportPreflight["sourceContextFiles"]> = [];
  const prefixes: HistoryRecord[][] = [];
  const seen = new Set(current.map((record) => record.message_id));
  let next = current;
  let missing = false;
  for (;;) {
    const marker = next[0]?.history_artifact;
    const parent = marker?.parentSnapshot;
    // A context reset can also leave an archive. Only a real summary identifies
    // a compaction whose prior messages belong above the active checkpoint.
    if (marker?.producedBy !== "llm_checkpoint" || next[0]?.message.role !== "compactionSummary") break;
    if (!parent || !Number.isSafeInteger(parent.generation) || parent.generation < 0 ||
        parent.generation !== marker.generation - 1 || !/^[\w.-]+$/.test(parent.compactionId)) {
      missing = true;
      break;
    }
    const stem = `g${String(parent.generation).padStart(12, "0")}--${parent.compactionId}.jsonl`;
    try {
      const content = readFileSync(join(dirname(path), "snapshots", stem), "utf8");
      const records = decodeHistory(content);
      if (historyRevision(records) !== parent.revision) {
        missing = true;
        break;
      }
      const overlap = records.findIndex((record) => seen.has(record.message_id));
      const prefix = overlap < 0 ? records : records.slice(0, overlap);
      prefixes.unshift(prefix.filter((record) => record.message.role !== "compactionSummary"));
      for (const record of records) seen.add(record.message_id);
      files.unshift({ filename: "minimax-code-" + stem, content });
      next = records;
      if (next[0]?.history_artifact && next[0].history_artifact.generation !== parent.generation) {
        missing = true;
        break;
      }
    } catch {
      missing = true;
      break;
    }
  }
  const records = prefixes.flat();
  return { records, prefix: records.map((record) => record.message), files, missing };
}

function projectHistory(messages: Message[], source: ImportDiscoveredSession) {
  const createdAt = Date.parse(source.createdAt);
  const entries = importSessionEntries(source.cwd, createdAt);
  let summary = false;
  let skipped = false;
  for (const message of messages) {
    const at = Number.isFinite(message.timestamp) ? message.timestamp! : createdAt;
    switch (message.role) {
      case "user":
      case "assistant":
      case "toolResult":
        entries.append({ type: "message", message }, at);
        break;
      case "compactionSummary":
        if (typeof message.summary === "string" && message.summary.trim()) {
          entries.append({ type: "compaction", summary: message.summary, tokensBefore: message.tokensBefore ?? 0 }, at);
          summary = true;
        }
        break;
      default:
        // Provider/runtime context is retained with the source, outside Alt Theory's active prompt.
        skipped = true;
    }
  }
  return { piSessionJsonl: entries.jsonl(), summary, skipped };
}

export function readMiniMaxHistory(source: ImportDiscoveredSession, parts: SourceReadParts) {
  const saved = source as SourceSession;
  const rows = new SourceHistoryRows(parts);
  const records = (() => {
    if (saved.messagesPath) {
      const current = decodeHistory(readFileSync(saved.messagesPath, "utf8"));
      return [...earlierHistory(saved.messagesPath, current).records, ...current];
    }
    const db = new DatabaseSync(saved.sourceStore!, { readOnly: true });
    try {
      return legacyHistory(db, source.sourceSessionId).map((message, index) => ({ message, message_id: "r" + index }));
    } finally { db.close(); }
  })();
  for (const { message_id: key, message } of records) {
    const at = message.timestamp;
    if (message.role === "user") rows.message(key, at, "user", sourceText(message.content));
    else if (message.role === "assistant") {
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block.type === "text") rows.message(key, at, "assistant", block.text ?? "");
        else if (block.type === "thinking") rows.message(key, at, "assistant", "", block.thinking);
        else if (block.type === "toolCall") rows.call(key, at, block.id, block.name, block.arguments);
      }
    } else if (message.role === "toolResult") {
      rows.result(key, at, String(message.toolCallId ?? ""), parts.toolOutput ? sourceText(message.content) : "", message.isError === true);
    }
  }
  return rows.rows;
}

export function preflightMiniMaxSession(source: ImportDiscoveredSession): ImportPreflight {
  const saved = source as SourceSession;
  if (!saved.sourceStore) throw refusal("The saved MiniMax Code conversation is unavailable.");
  try {
    let raw: string;
    let messages: Message[];
    let archives: ReturnType<typeof earlierHistory> | undefined;
    if (saved.messagesPath) {
      raw = readFileSync(saved.messagesPath, "utf8");
      const current = decodeHistory(raw);
      if (current.some((record) => !record.message || typeof record.message_id !== "string")) {
        throw refusal("The saved history has an unrecognized message record.");
      }
      archives = earlierHistory(saved.messagesPath, current);
      messages = [...archives.prefix, ...current.map((row) => row.message)];
    } else {
      const db = new DatabaseSync(saved.sourceStore, { readOnly: true });
      try { messages = legacyHistory(db, source.sourceSessionId); } finally { db.close(); }
      raw = messages.map((message) => JSON.stringify(message)).join("\n") + "\n";
    }
    if (messages.some((message) => typeof message?.role !== "string") ||
        !messages.some((message) => message.role === "user" || message.role === "compactionSummary")) {
      throw refusal("The saved history has no recoverable user context.");
    }
    const { piSessionJsonl, summary, skipped } = projectHistory(messages, source);
    parseSessionEntries(piSessionJsonl);
    const sourceFiles = [...(archives?.files ?? []), { filename: "minimax-code-history.jsonl", content: raw }];
    const fingerprint = createHash("sha256");
    for (const file of sourceFiles) fingerprint.update(file.content);
    return {
      piSessionJsonl, sourceVersion: source.sourceVersion,
      sourceFingerprint: fingerprint.digest("hex"),
      sourceContextFiles: sourceFiles,
      transformations: [
        "MiniMax Code imports the current saved Pi history into an independent conversation.",
        ...(archives?.prefix.length ? ["MiniMax Code restores earlier messages from the saved compaction snapshots."] : []),
        ...(summary && (!archives?.prefix.length || archives.missing) ?
          ["MiniMax Code could not recover all earlier messages. Continuation uses the saved summary and retained messages."] : []),
        ...(skipped ? ["MiniMax Code runtime and custom records are retained as source context."] : []),
      ],
    };
  } catch (error) {
    if (error instanceof ImportRefusalError) throw error;
    throw refusal("The saved MiniMax Code history could not be read in a supported format.");
  }
}
