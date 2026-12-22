import { createHash, randomUUID } from "crypto";
import { SourceHistoryRows, sourceHasAttachment, sourceText, type SourceReadParts } from "./source-history-rows.js";
import {
  closeSync,
  createReadStream,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from "fs";
import { homedir } from "os";
import { basename, dirname, join, resolve } from "path";
import { DatabaseSync } from "node:sqlite";
import { constants, createZstdDecompress, zstdDecompressSync } from "node:zlib";
import { parse as parseToml } from "smol-toml";
import {
  CURRENT_SESSION_VERSION,
  parseSessionEntries,
} from "@earendil-works/pi-coding-agent";

import {
  ImportRefusalError,
  assistantMessage as sharedAssistantMessage,
  emptyUsage,
  parseDataImage,
  parseJsonl as sharedParseJsonl,
} from "./session-import-shared.js";
import { openingPreview } from "./import-preview.js";

type Row = Record<string, any>;

export interface CodexDiscoveredSession {
  sourceId: string;
  sourceSessionId: string;
  sourceStore: string;
  sourceVersion: string;
  name: string | null;
  cwd: string;
  projectDir?: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number | null;
  preview: string;
}

export interface CodexPreflight {
  piSessionJsonl: string;
  sourceFingerprint: string;
  sourceVersion: string;
  transformations: string[];
  sourceContextFiles: Array<{ filename: string; content: string }>;
}

export class CodexImportRefusalError extends ImportRefusalError {
  constructor(recordType: string, count: number, reason: string) {
    super("Codex", recordType, count, reason);
  }
}

export function defaultCodexSessionsDir(): string {
  return resolve(
    process.env.CODEX_SESSIONS_DIR?.trim() ||
      join(process.env.CODEX_HOME?.trim() || join(homedir(), ".codex"), "sessions")
  );
}

type CodexHead = { version: string; meta?: Row; messageCount: number | null; preview: string };
const codexHeads = new Map<string, CodexHead>();

async function discoveryHead(path: string, version: string): Promise<CodexHead> {
  const saved = codexHeads.get(path);
  if (saved?.version === version) return saved;
  const { meta, previewRecords } = await readDiscoveryHead(path);
  const header = meta && {
    id: meta.id, session_id: meta.session_id, cwd: meta.cwd, timestamp: meta.timestamp, source: meta.source,
    thread_source: meta.thread_source, attached_thread: meta.attached_thread,
  };
  const head = {
    version, meta: header,
    messageCount: meta || previewRecords.length
      ? previewRecords.filter((record) => record.type === "response_item" && record.payload?.type === "message").length : null,
    preview: codexOpeningPreview(previewRecords),
  };
  if (codexHeads.size >= 8192) codexHeads.delete(codexHeads.keys().next().value!);
  codexHeads.set(path, head);
  return head;
}

export async function discoverCodexSessions(
  sessionsDir = defaultCodexSessionsDir(),
  onSession?: (session: CodexDiscoveredSession) => void,
  savedSessions?: readonly { sourceStore?: string; sourceVersion?: string; sourceSessionId: string; cwd: string; createdAt: string; messageCount: number | null; preview: string }[],
): Promise<CodexDiscoveredSession[]> {
  const root = resolve(sessionsDir);
  const home = dirname(root);
  const { threads, projectDirs } = readCodexStateIndex(home);
  const desktopProjectDirs = readCodexDesktopProjectDirs(home);
  const threadNames = readCodexThreadNames(home);
  const indexedPaths = new Map<string, string>();
  for (const [id, row] of threads) {
    const path = existingRollout(row.rollout_path);
    if (path) indexedPaths.set(path, id);
  }
  const paths = new Set(existsSync(root) ? jsonlFiles(root) : []);
  for (const path of indexedPaths.keys()) paths.add(path);
  const sortedPaths = [...paths].sort((a, b) =>
    basename(b).replace(/\.jsonl(?:\.zst)?$/, "").localeCompare(
      basename(a).replace(/\.jsonl(?:\.zst)?$/, "")
    ) || Number(a.endsWith(".zst")) - Number(b.endsWith(".zst"))
  );
  const stats = new Map<string, import("node:fs").Stats>();
  if (onSession || savedSessions) {
    for (const path of sortedPaths) {
      try { stats.set(path, statSync(path)); } catch { /* rotated during discovery */ }
    }
    sortedPaths.sort((a, b) => (stats.get(b)?.mtimeMs ?? 0) - (stats.get(a)?.mtimeMs ?? 0));
  }

  const sessions = new Map<string, CodexDiscoveredSession>();
  const prior = new Map(savedSessions?.map((session) => [session.sourceStore, session]));
  for (const path of sortedPaths) {
    const indexedId = indexedPaths.get(path);
    try {
      const stat = stats.get(path) ?? statSync(path);
      if (!stat.isFile()) continue;
      const version = `${stat.size}:${stat.mtimeMs}`;
      let head: CodexHead;
      try {
        const saved = prior.get(path);
        head = saved?.sourceVersion === version ? {
          version, meta: { id: saved.sourceSessionId, cwd: saved.cwd, timestamp: saved.createdAt },
          messageCount: saved.messageCount, preview: saved.preview,
        } : await discoveryHead(path, version);
      } catch (error) {
        // An indexed compressed file can still be opened by preflight's full reader.
        if (!indexedId || !path.endsWith(".zst")) throw error;
        head = { version, messageCount: null, preview: "" };
      }
      const { meta } = head;
      const id = String(meta?.id ?? meta?.session_id ?? indexedId ?? "");
      if (!id || sessions.has(id)) continue;
      const row = threads.get(id);
      if (Number(row?.archived ?? 0) !== 0 || row?.attached_thread_parent_id ||
          meta?.attached_thread === true || row?.thread_source === "subagent" ||
          meta?.thread_source === "subagent" || isSubagentSource(row?.source) ||
          isSubagentSource(meta?.source)) continue;
      if (!row && (!meta?.cwd || !meta?.timestamp)) continue;
      const projectDir = projectDirs.get(row?.project_id) ?? desktopProjectDirs.get(id);
      sessions.set(id, {
        sourceId: `codex:${id}`,
        sourceSessionId: id,
        sourceStore: path,
        sourceVersion: version,
        name: String(row?.name ?? "").trim() || String(row?.title ?? "").trim() ||
          threadNames.get(id) || null,
        cwd: String(row?.cwd || meta?.cwd || ""),
        ...(projectDir ? { projectDir } : {}),
        createdAt: timestamp(row?.created_at, meta?.timestamp, stat.birthtimeMs),
        updatedAt: timestamp(indexedId === id ? row?.updated_at : null, null, stat.mtimeMs),
        messageCount: head.messageCount,
        preview: head.preview || String(row?.preview ?? "").slice(0, 240),
      });
      onSession?.(sessions.get(id)!);
    } catch {
      // A missing or unreadable file does not prevent discovering other conversations.
    }
  }
  return [...sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function codexStateDbPath(home: string): string {
  const override = process.env.CODEX_STATE_DB_PATH?.trim();
  if (override) return resolve(override);
  try {
    const { sqlite_home: configured } = parseToml(readFileSync(join(home, "config.toml"), "utf-8"));
    if (typeof configured === "string" && configured) {
      return resolve(home, configured, "state_5.sqlite");
    }
  } catch {
    // Discovery can proceed with the environment/default paths and the saved rollouts.
  }
  return resolve(process.env.CODEX_SQLITE_HOME?.trim() || home, "state_5.sqlite");
}

function readCodexThreadNames(home: string): Map<string, string> {
  const names = new Map<string, string>();
  let lines: string[];
  try {
    lines = readFileSync(join(home, "session_index.jsonl"), "utf-8").split("\n");
  } catch {
    return names;
  }
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const { id, thread_name: name } = JSON.parse(line);
      if (typeof id === "string" && typeof name === "string") names.set(id, name.trim());
    } catch {
      // The append-only index may be read while its final line is being written.
    }
  }
  return names;
}

function readCodexStateIndex(home: string) {
  const threads = new Map<string, Row>();
  const projectDirs = new Map<string, string>();
  const index = { threads, projectDirs };
  const dbPath = codexStateDbPath(home);
  if (!existsSync(dbPath)) return index;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const columns = new Set(
      (db.prepare("PRAGMA table_info(threads)").all() as Row[]).map((row) =>
        String(row.name)
      )
    );
    if (!columns.has("id") || !columns.has("rollout_path")) return index;
    const value = (name: string) =>
      columns.has(name) ? name : `NULL AS ${name}`;
    const rows = db.prepare(`
      SELECT id, rollout_path, ${value("name")}, ${value("title")}, ${value("cwd")},
        ${value("created_at")}, ${value("updated_at")}, ${value("source")},
        ${value("thread_source")}, ${value("archived")}, ${value("preview")},
        ${value("attached_thread_parent_id")}, ${value("project_id")}
      FROM threads
    `).all() as Row[];
    for (const row of rows) threads.set(String(row.id), row);
    if (columns.has("project_id")) {
      const roots = db.prepare(
        "SELECT project_id, path FROM project_roots ORDER BY position"
      ).all();
      for (const { project_id, path } of roots) {
        if (typeof project_id === "string" && typeof path === "string" && path.trim() &&
            !projectDirs.has(project_id)) projectDirs.set(project_id, path);
      }
    }
  } catch {
    // Older indexes may lack project roots. On-disk rollouts remain discoverable.
  } finally {
    db?.close();
  }
  return index;
}

function readCodexDesktopProjectDirs(home: string): Map<string, string> {
  const dirs = new Map<string, string>();
  try {
    const state = JSON.parse(readFileSync(join(home, ".codex-global-state.json"), "utf-8"));
    const projects = state["local-projects"] ?? {};
    for (const [id, assignment] of Object.entries<Row>(state["thread-project-assignments"] ?? {})) {
      if (assignment?.projectKind !== "local") continue;
      const roots = projects[assignment.projectId]?.rootPaths;
      const dir = Array.isArray(roots) && roots.find((root) => typeof root === "string" && root.trim());
      if (dir) dirs.set(id, dir);
    }
  } catch {
    // The desktop state is optional for CLI-only and older Codex stores.
  }
  return dirs;
}

// Codex records its injected context as user-role messages.
const CODEX_INJECTED_USER_TEXT = /^\s*(<environment_context>|<user_instructions>|# AGENTS\.md instructions)/;

function codexOpeningPreview(records: Row[]): string {
  return openingPreview(records
    .filter((record) => record.type === "response_item" && record.payload?.type === "message")
    .map((record) => ({
      role: String(record.payload?.role ?? ""),
      text: messageText(record.payload?.content ?? []),
    }))
    .filter((message) => !(message.role === "user" && CODEX_INJECTED_USER_TEXT.test(message.text))));
}

function timestamp(primary: unknown, fallback: unknown, finalMs: number): string {
  const value = primary ?? fallback;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric).toISOString();
  }
  return new Date(finalMs).toISOString();
}

function isSubagentSource(source: unknown): boolean {
  let value = source;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      value = JSON.parse(value);
    } catch {
      return false;
    }
  }
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    "subagent" in value
  );
}

export function readCodexHistory(source: { sourceStore?: string; sourceSessionId: string }, parts: SourceReadParts) {
  const path = source.sourceStore!;
  const records = parseJsonl(rolloutText(path, readFileSync(path)));
  const meta = records.find((record) => record.type === "session_meta")?.payload;
  if ((meta?.id ?? meta?.session_id) !== source.sourceSessionId) throw new Error("Codex session changed");
  const inherited = readHistoryBase(path, meta.history_base);
  const history = [...inherited.flatMap((segment) => segment.records), ...records]
    .map((record, sourceIndex) => ({ ...record, sourceIndex }));
  const current = normalizeCurrentSuffix(history, 0).records;
  const rows = new SourceHistoryRows(parts);
  let turn: typeof current = [];
  let bounded = false;
  let turnId: string | undefined;
  const messages = (record: Row): { role: "user" | "assistant"; text: string } | undefined => {
    const item = record.payload;
    if (record.type === "response_item" && item?.type === "message" && ["user", "assistant"].includes(item.role)) {
      const text = sourceText(item.content);
      if (item.role === "user" && /^\s*(?:<environment_context>|<permissions instructions>|<app-context>|<skills_instructions>|# AGENTS\.md instructions for )/i.test(text)) return;
      return { role: item.role, text };
    }
    if (record.type === "event_msg" && ["user_message", "agent_message"].includes(item?.type) && typeof item.message === "string") {
      return { role: item.type === "user_message" ? "user" : "assistant", text: item.message };
    }
  };
  function flush() {
    const seen = new Map<string, [number, number]>();
    for (const record of turn) {
      const item = record.payload;
      const id = "r" + record.sourceIndex;
      const at = record.timestamp;
      const message = messages(record);
      if (message) {
        const key = message.role + "\0" + message.text.trim();
        // Match a response item and a UI event only inside a known turn.
        // Retain the earlier source position if the second representation arrives later.
        if (bounded) {
          const counts = seen.get(key) ?? [0, 0];
          const side = record.type === "event_msg" ? 0 : 1;
          if (counts[side]++ >= counts[side === 0 ? 1 : 0]) rows.message(id, at, message.role, message.text);
          seen.set(key, counts);
        } else {
          rows.message(id, at, message.role, message.text);
        }
        if (sourceHasAttachment(item.content) || item.local_images?.length) rows.attachment(id, at, message.role);
      } else if (record.type === "response_item" && item) {
        if (item.type === "reasoning") rows.message(id, at, "assistant", "", reasoningSummaryText(item));
        else if (item.type === "image_generation_call" && item.result) rows.attachment(id, at, "assistant");
        else if (["function_call", "custom_tool_call", "web_search_call", "image_generation_call", "tool_search_call"].includes(item.type)) {
          rows.call(id, at, String(item.call_id ?? item.id ?? ""), String(item.name ?? item.type), item.arguments ?? item.input ?? item.action);
        } else if (["function_call_output", "custom_tool_call_output", "tool_search_output"].includes(item.type) && !isCodexAmbientContext(item)) {
          rows.result(id, at, String(item.call_id ?? ""), parts.toolOutput
            ? sourceText(item.output) || (item.output == null ? "" : JSON.stringify(item.output)) : "");
        }
      }
    }
    turn = [];
    bounded = false;
    turnId = undefined;
  }
  for (const record of current) {
    if (record.type === "event_msg" && record.payload?.type === "task_started") {
      flush();
      bounded = true;
      turnId = record.payload.turn_id;
    } else if (record.type === "turn_context" && typeof record.payload?.turn_id === "string") {
      if (turnId && turnId !== record.payload.turn_id) flush();
      bounded = true;
      turnId = record.payload.turn_id;
    }
    turn.push(record);
    if (record.type === "event_msg" && ["task_complete", "task_completed", "turn_aborted"].includes(record.payload?.type)) flush();
  }
  flush();
  return rows.rows;
}

export function preflightCodexSession(args: {
  sourceSessionId: string;
  sourceStore?: string;
}): CodexPreflight {
  const path = resolve(args.sourceStore ?? "");
  if (!path || !existsSync(path)) {
    throw new CodexImportRefusalError("source_store", 1, "Codex rollout is missing");
  }
  let bytes: Buffer;
  let source: string;
  try {
    bytes = readFileSync(path);
    source = rolloutText(path, bytes);
  } catch {
    throw new CodexImportRefusalError("source_store", 1, "Codex rollout cannot be read");
  }
  const records = parseJsonl(source, true);
  const metaRecords = records.filter((record) => record.type === "session_meta");
  const matchingMeta = metaRecords.filter((record) => {
    const id = String(record.payload?.id ?? record.payload?.session_id ?? "");
    return id === args.sourceSessionId;
  });
  if (
    matchingMeta.length !== 1 ||
    metaRecords[0] !== matchingMeta[0]
  ) {
    throw new CodexImportRefusalError(
      "session_meta",
      metaRecords.length,
      "rollout must begin with exactly one metadata record for the selected session"
    );
  }
  const meta = matchingMeta[0]!.payload;
  if (metaRecords.length > 1) {
    const completeUserForkChain =
      meta.thread_source === "user" &&
      metaRecords.every((record, index) => {
        if (index === metaRecords.length - 1) {
          return !record.payload?.forked_from_id;
        }
        const next = metaRecords[index + 1]!.payload;
        return (
          String(record.payload?.forked_from_id ?? "") ===
          String(next?.id ?? next?.session_id ?? "")
        );
      });
    if (!completeUserForkChain) {
      throw new CodexImportRefusalError(
        "session_relationship",
        metaRecords.length,
        "embedded session metadata does not form a complete user-fork lineage"
      );
    }
  }
  const inherited = readHistoryBase(path, meta.history_base);
  const history = [...inherited.flatMap((segment) => segment.records), ...records];
  validateCompleteRollout(history, meta);
  const piSessionJsonl = projectToPi(history, meta);
  parseSessionEntries(piSessionJsonl);
  const stat = statSync(path);
  const childContext = exportCodexChildContext(path, args.sourceSessionId);
  const sourceContextFiles = [
    ...inherited.map(({ id, source }) => ({ filename: `codex-history-${id}.jsonl`, content: source })),
    ...childContext,
  ];
  const transformations = describeTransformations(history);
  if (childContext.length) {
    transformations.push(
      "Child agent sessions are indexed beside the import; available records are preserved as searchable source context, not replayed into the main conversation."
    );
  }
  return {
    piSessionJsonl,
    sourceFingerprint: createHash("sha256").update(bytes).digest("hex"),
    sourceVersion: `${stat.size}:${stat.mtimeMs}`,
    transformations,
    sourceContextFiles,
  };
}

function readHistoryBase(path: string, base: Row | undefined) {
  const segments: Array<{ id: string; source: string; records: Row[] }> = [];
  if (base == null) return segments;
  const root = namedAncestor(dirname(path), "sessions") ??
    namedAncestor(dirname(path), "archived_sessions");
  const roots = root
    ? [join(dirname(root), "sessions"), join(dirname(root), "archived_sessions")]
    : [dirname(path)];
  const paths = new Map<string, string>();
  for (const dir of roots) {
    if (!existsSync(dir)) continue;
    for (const file of jsonlFiles(dir)) {
      const match = /-([\da-f-]{36})(?:_([\da-f-]{36}))?\.jsonl(?:\.zst)?$/i.exec(basename(file));
      const id = match?.[2] ?? match?.[1];
      if (id && (!paths.has(id) || !file.endsWith(".zst"))) paths.set(id, file);
    }
  }
  const invalid = (reason: string) => new CodexImportRefusalError("history_base", 1, reason);
  const visited = new Set<string>([path]);
  while (base != null) {
    const { thread_id: id, end_byte_offset: offset, end_ordinal_exclusive: ordinal } = base;
    const file = paths.get(id);
    if (!file || visited.has(file)) throw invalid("Codex history segment is missing or circular");
    visited.add(file);
    if (!Number.isSafeInteger(offset) || offset <= 0) {
      throw invalid("Codex history segment has an invalid byte boundary");
    }
    const raw = readFileSync(file);
    const bytes = file.endsWith(".zst") ? zstdDecompressSync(raw) : raw;
    if (offset > bytes.length || bytes[offset - 1] !== 0x0a) {
      throw invalid("Codex history segment does not end at a record boundary");
    }
    const source = bytes.subarray(0, offset).toString("utf-8");
    const records = parseJsonl(source, true);
    const meta = records[0];
    if (meta?.type !== "session_meta" ||
        (ordinal != null && records.at(-1)?.ordinal !== ordinal - 1)) {
      throw invalid("Codex history segment metadata does not match its boundary");
    }
    segments.unshift({ id, source, records: records.filter((record) => record.type !== "session_meta") });
    base = meta.payload?.history_base;
  }
  return segments;
}

function exportCodexChildContext(
  rootRolloutPath: string,
  rootSessionId: string
): Array<{ filename: string; content: string }> {
  const sessionsRoot = namedAncestor(dirname(rootRolloutPath), "sessions");
  if (!sessionsRoot) return [];
  const dbPath = codexStateDbPath(dirname(sessionsRoot));
  const candidates = existsSync(dbPath)
    ? codexRelationsFromDb(dbPath)
    : codexRelationsFromRollouts(sessionsRoot);
  const descendants: Array<{
    id: string;
    parentId: string;
    path: string;
  }> = [];
  const parents = new Set([rootSessionId]);
  // ponytail: O(n²) over local thread metadata; replace with a parent map only
  // if real stores become large enough for import preflight to notice.
  let added = true;
  while (added) {
    added = false;
    for (const candidate of candidates) {
      if (
        !parents.has(candidate.id) &&
        parents.has(candidate.parentId) &&
        existsSync(candidate.path)
      ) {
        parents.add(candidate.id);
        descendants.push(candidate);
        added = true;
      }
    }
  }
  if (!descendants.length) return [];
  const files = descendants.map((child, index) => {
    const filename = `codex-${String(index + 1).padStart(3, "0")}.jsonl`;
    try {
      return {
        filename,
        content: rolloutText(child.path, readFileSync(child.path)),
        index: {
          sourceSessionId: child.id,
          parentSessionId: child.parentId,
          filename,
          available: true,
        },
      };
    } catch {
      return {
        filename: null,
        content: null,
        index: {
          sourceSessionId: child.id,
          parentSessionId: child.parentId,
          filename: null,
          available: false,
        },
      };
    }
  });
  return [
    {
      filename: "index.json",
      content: `${JSON.stringify({
        schemaVersion: 1,
        harness: "codex",
        rootSessionId,
        sessions: files.map((file) => file.index),
      }, null, 2)}\n`,
    },
    ...files.flatMap(({ filename, content }) =>
      filename && content ? [{ filename, content }] : []
    ),
  ];
}

function namedAncestor(path: string, name: string): string | null {
  let current = resolve(path);
  while (dirname(current) !== current) {
    if (current.toLowerCase().endsWith(`\\${name.toLowerCase()}`) ||
        current.toLowerCase().endsWith(`/${name.toLowerCase()}`)) {
      return current;
    }
    current = dirname(current);
  }
  return null;
}

function codexRelationsFromDb(
  dbPath: string
): Array<{ id: string; parentId: string; path: string }> {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return [];
  }
  try {
    const columns = new Set(
      (db.prepare("PRAGMA table_info(threads)").all() as Row[]).map((row) =>
        String(row.name)
      )
    );
    if (
      !columns.has("id") ||
      !columns.has("rollout_path") ||
      !columns.has("source")
    ) {
      return [];
    }
    return (db.prepare(
      "SELECT id, rollout_path, source FROM threads"
    ).all() as Row[]).flatMap((row) => {
      const parentId = codexParentThreadId(row.source);
      const path = existingRollout(row.rollout_path);
      return parentId && path
        ? [{
            id: String(row.id),
            parentId,
            path,
          }]
        : [];
    });
  } catch {
    return [];
  } finally {
    db.close();
  }
}

function codexRelationsFromRollouts(
  sessionsRoot: string
): Array<{ id: string; parentId: string; path: string }> {
  return jsonlFiles(sessionsRoot).flatMap((path) => {
    try {
      const meta = parseJsonl(readHead(path)).find(
        (record) => record.type === "session_meta"
      )?.payload;
      const id = String(meta?.id ?? meta?.session_id ?? "");
      const parentId = codexParentThreadId(meta?.source);
      return id && parentId ? [{ id, parentId, path }] : [];
    } catch {
      return [];
    }
  });
}

function codexParentThreadId(source: unknown): string | null {
  let value = source;
  if (typeof value === "string" && value.trim().startsWith("{")) {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const subagent = (value as Row).subagent;
  if (!subagent || typeof subagent !== "object") return null;
  const parent =
    (subagent as Row).thread_spawn?.parent_thread_id ??
    (subagent as Row).parent_thread_id;
  return typeof parent === "string" && parent ? parent : null;
}

function existingRollout(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const path = resolve(value);
  if (existsSync(path)) return path;
  if (path.endsWith(".jsonl") && existsSync(`${path}.zst`)) return `${path}.zst`;
  return undefined;
}

function rolloutText(path: string, bytes: Buffer): string {
  return (path.endsWith(".zst") ? zstdDecompressSync(bytes) : bytes).toString("utf-8");
}

function jsonlFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return jsonlFiles(path);
    return entry.isFile() && /\.jsonl(?:\.zst)?$/.test(entry.name) ? [path] : [];
  });
}

async function readDiscoveryHead(path: string): Promise<{ meta?: Row; previewRecords: Row[] }> {
  const file = createReadStream(path);
  const compressed = path.endsWith(".zst") ? createZstdDecompress() : null;
  if (compressed) {
    file.on("error", (error) => compressed.destroy(error));
    file.pipe(compressed);
  }
  const header: Buffer[] = [];
  const preview: Buffer[] = [];
  let previewBytesLeft = 512 * 1024;
  let foundHeader = false;
  try {
    for await (let chunk of compressed ?? file) {
      if (!foundHeader) {
        const end = chunk.indexOf(0x0a);
        if (end < 0) {
          header.push(chunk);
          continue;
        }
        header.push(chunk.subarray(0, end));
        chunk = chunk.subarray(end + 1);
        foundHeader = true;
      }
      const bytes = chunk.subarray(0, previewBytesLeft);
      preview.push(bytes);
      previewBytesLeft -= bytes.length;
      if (!previewBytesLeft) break;
    }
  } finally {
    file.destroy();
    compressed?.destroy();
  }
  const [first] = parseJsonl(Buffer.concat(header).toString("utf8"));
  return {
    meta: first?.type === "session_meta" ? first.payload : undefined,
    previewRecords: parseJsonl(Buffer.concat(preview).toString("utf8")),
  };
}

function readHead(path: string): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(512 * 1024);
    const prefix = buffer.subarray(0, readSync(fd, buffer));
    return (path.endsWith(".zst") ? zstdDecompressSync(prefix, {
      finishFlush: constants.ZSTD_e_flush,
      maxOutputLength: 16 * 1024 * 1024,
    }).subarray(0, buffer.length) : prefix).toString("utf-8");
  } finally {
    closeSync(fd);
  }
}

function parseJsonl(source: string, strict = false): Row[] {
  return sharedParseJsonl(source, () => {
    if (strict) {
      throw new CodexImportRefusalError("jsonl", 1, "rollout contains invalid JSON");
    }
    return "stop";
  });
}

function isCodexAmbientContext(item: Row): boolean {
  return item.type === "function_call_output" && item.namespace === "agent" && item.call_id == null;
}

function validateCompleteRollout(records: Row[], meta: Row): void {
  const allowedTop = new Set([
    "session_meta",
    "response_item",
    "event_msg",
    "turn_context",
    "token_usage_record",
    "world_state",
    "compacted",
    "inter_agent_communication_metadata",
  ]);
  const unsupportedTop = records.filter((record) => !allowedTop.has(String(record.type)));
  if (unsupportedTop.length) {
    throw new CodexImportRefusalError(
      String(unsupportedTop[0]?.type ?? "rollout_item"),
      unsupportedTop.length,
      "rollout item requires current-history reconstruction that is not yet supported"
    );
  }
  for (const record of records.filter((candidate) => candidate.type === "compacted")) {
    const payload = record.payload;
    if (
      !payload || typeof payload !== "object" || Array.isArray(payload) ||
      (payload.replacement_history != null && !Array.isArray(payload.replacement_history)) ||
      (payload.message != null && typeof payload.message !== "string")
    ) {
      throw new CodexImportRefusalError(
        "compacted",
        1,
        "compacted record payload is malformed, so the current effective history is indeterminate"
      );
    }
  }
  if (
    meta.parent_thread_id ||
    meta.subagent_history_start_ordinal != null || meta.agent_role || meta.agent_path
  ) {
    throw new CodexImportRefusalError(
      "session_relationship",
      1,
      "inherited, forked, or subagent history is outside the current-tip import scope"
    );
  }
  if (typeof meta.base_instructions?.text !== "string" || !meta.base_instructions.text.trim()) {
    throw new CodexImportRefusalError(
      "base_instructions",
      1,
      "persisted base instructions are required for a faithful supported import"
    );
  }
  const normalized = normalizeCurrentSuffix(
    records.map((record, sourceIndex) => ({ ...record, sourceIndex })),
    0
  );
  const calls = new Map<string, { name: string; outputs: number }>();
  for (const record of normalized.records.filter(
    (record) => record.type === "response_item"
  )) {
    const item = record.payload;
    const type = String(item?.type ?? "missing_response_item_type");
    if (type === "additional_tools" || type === "configuration_update") continue;
    if (type === "reasoning") {
      validateReasoning(item);
      continue;
    }
    if (type === "compaction") continue;
    if (type === "message") {
      validateMessage(item);
      continue;
    }
    if (type === "agent_message") {
      const content = item.content;
      if (
        typeof item.author !== "string" ||
        !item.author ||
        typeof item.recipient !== "string" ||
        !item.recipient ||
        !Array.isArray(content) ||
        content.length === 0 ||
        content.some(
          (part: Row) =>
            !part ||
            !(
              (part.type === "input_text" && typeof part.text === "string") ||
              (part.type === "encrypted_content" &&
                typeof part.encrypted_content === "string")
            )
        )
      ) {
        throw new CodexImportRefusalError(
          type,
          1,
          "inter-agent message structure is malformed"
        );
      }
      continue;
    }
    if (type === "function_call" || type === "custom_tool_call") {
      const callId = String(item.call_id ?? "");
      if (!callId || calls.has(callId)) {
        throw new CodexImportRefusalError(type, 1, "tool call ID is missing or duplicated");
      }
      if (type === "function_call") parseArguments(item.arguments, type);
      else if (typeof item.input !== "string") {
        throw new CodexImportRefusalError(type, 1, "custom tool input is not text");
      }
      const name = String(item.name ?? "").trim() ||
        (type === "function_call" ? "codex_function" : "codex_custom_tool");
      calls.set(callId, { name, outputs: 0 });
      continue;
    }
    if (type === "web_search_call") {
      if (
        item.status !== "completed" ||
        (item.id != null && typeof item.id !== "string") ||
        (item.action != null &&
          (!item.action || typeof item.action !== "object" || Array.isArray(item.action))) ||
        (item.metadata != null &&
          (!item.metadata || typeof item.metadata !== "object" || Array.isArray(item.metadata)))
      ) {
        throw new CodexImportRefusalError(type, 1, "web-search control record is malformed");
      }
      continue;
    }
    if (type === "image_generation_call") {
      if (
        typeof item.id !== "string" ||
        item.status !== "generating" ||
        typeof item.revised_prompt !== "string" ||
        !generatedImage(item.result)
      ) {
        throw new CodexImportRefusalError(type, 1, "generated image record is malformed or unsupported");
      }
      continue;
    }
    if (type === "tool_search_call") {
      const callId = String(item.call_id ?? "");
      if (
        !callId ||
        calls.has(callId) ||
        !item.arguments ||
        typeof item.arguments !== "object" ||
        Array.isArray(item.arguments)
      ) {
        throw new CodexImportRefusalError(
          type,
          1,
          "tool-search call ID/arguments is missing, duplicated, or malformed"
        );
      }
      calls.set(callId, { name: "__tool_search__", outputs: 0 });
      continue;
    }
    if (type === "function_call_output" || type === "custom_tool_call_output") {
      if (isCodexAmbientContext(item)) continue;
      const call = calls.get(String(item.call_id ?? ""));
      if (!call) {
        throw new CodexImportRefusalError(type, 1, "tool output has no earlier source call");
      }
      if (item.name != null && String(item.name) !== call.name) {
        throw new CodexImportRefusalError(type, 1, "tool output name does not match its source call");
      }
      call.outputs += 1;
      if (call.outputs > 1) {
        throw new CodexImportRefusalError(type, 1, "tool call has multiple source outputs");
      }
      outputContent(item.output, type);
      continue;
    }
    if (type === "tool_search_output") {
      const call = calls.get(String(item.call_id ?? ""));
      if (!call || call.name !== "__tool_search__" || !Array.isArray(item.tools)) {
        throw new CodexImportRefusalError(
          type,
          1,
          "tool-search output has no matching source call or a malformed tools list"
        );
      }
      call.outputs += 1;
      if (call.outputs > 1) {
        throw new CodexImportRefusalError(type, 1, "tool-search call has multiple outputs");
      }
      continue;
    }
    throw new CodexImportRefusalError(type, 1, "response item has no verified Pi mapping");
  }
  const dangling = [...calls.entries()].filter(
    ([callId, call]) =>
      call.outputs !== 1 && !normalized.interruptedCallIds.has(callId)
  );
  if (dangling.length) {
    throw new CodexImportRefusalError("tool_call", dangling.length, "tool call has no source output");
  }
}

// Codex stores its visible transcript as top-level response items. Compaction
// replacement_history is model context, not a UI transcript: current versions
// commonly retain old user prompts but no old assistant messages there.
function visibleHistoryRecords(records: Row[]): Row[] {
  return normalizeCurrentSuffix(
    records.map((record, sourceIndex) => ({ ...record, sourceIndex })),
    0
  ).records.filter((record) => record.type === "response_item");
}

// Codex records completed/interrupted task blocks plus explicit
// `thread_rolled_back {num_turns}` controls. Bounded task starts and the count
// deterministically identify which current-tip turns to remove; malformed or
// overreaching controls still refuse.
function normalizeCurrentSuffix(
  records: Row[],
  startIndex: number
): {
  records: Row[];
  rolledBackTurns: number;
  interruptedTurns: number;
  interruptedCallIds: Set<string>;
} {
  const suffix = records.slice(startIndex);
  const normalized: Row[] = [];
  const turnStarts: number[] = [];
  let rolledBackTurns = 0;
  let interruptedTurns = 0;
  const interruptedCallIds = new Set<string>();
  let index = 0;
  const eventType = (record: Row) =>
    record.type === "event_msg" ? String(record.payload?.type ?? "") : "";
  const isControl = (record: Row) =>
    ["turn_aborted", "thread_rolled_back"].includes(eventType(record));

  while (index < suffix.length) {
    if (eventType(suffix[index]!) !== "task_started") {
      if (eventType(suffix[index]!) === "turn_aborted") {
        const turnId = String(suffix[index]?.payload?.turn_id ?? "");
        const hasMatchingContext = normalized.some(
          (record) =>
            record.type === "turn_context" &&
            String(record.payload?.turn_id ?? "") === turnId
        );
        let nextTaskIndex = index + 1;
        while (
          nextTaskIndex < suffix.length &&
          eventType(suffix[nextTaskIndex]!) !== "task_started"
        ) {
          nextTaskIndex += 1;
        }
        const trailing = suffix.slice(index + 1, nextTaskIndex);
        if (
          turnId &&
          hasMatchingContext &&
          !trailing.some(
            (record) =>
              record.type === "response_item" ||
              ["turn_aborted", "thread_rolled_back"].includes(eventType(record))
          )
        ) {
          normalized.push(suffix[index]!);
          interruptedTurns += 1;
          index += 1;
          continue;
        }
      }
      if (isControl(suffix[index]!)) {
        throw new CodexImportRefusalError(
          eventType(suffix[index]!),
          1,
          "rollback control is not attached to a supported interrupted turn"
        );
      }
      normalized.push(suffix[index]!);
      index += 1;
      continue;
    }

    let end = index + 1;
    while (end < suffix.length && eventType(suffix[end]!) !== "task_started") {
      end += 1;
    }
    const turn = suffix.slice(index, end);
    const aborts = turn.filter((record) => eventType(record) === "turn_aborted");
    const rollbacks = turn.filter((record) => eventType(record) === "thread_rolled_back");
    if (aborts.length === 0 && rollbacks.length === 0) {
      turnStarts.push(normalized.length);
      normalized.push(...turn);
      index = end;
      continue;
    }

    const abortIndex = turn.findIndex((record) => eventType(record) === "turn_aborted");
    const rollbackIndex = turn.findIndex((record) => eventType(record) === "thread_rolled_back");
    const matchingAbort =
      aborts.length === 1 &&
      String(aborts[0]?.payload?.turn_id ?? "") ===
        String(turn[0]?.payload?.turn_id ?? "");
    const keptInterruption =
      matchingAbort &&
      rollbacks.length === 0;
    if (keptInterruption) {
      turnStarts.push(normalized.length);
      normalized.push(...turn);
      const outputs = new Set(
        turn
          .filter(
            (record) =>
              record.type === "response_item" &&
              ["function_call_output", "custom_tool_call_output"].includes(
                String(record.payload?.type)
              )
          )
          .map((record) => String(record.payload?.call_id ?? ""))
      );
      for (const record of turn) {
        if (
          record.type === "response_item" &&
          ["function_call", "custom_tool_call"].includes(
            String(record.payload?.type)
          ) &&
          !outputs.has(String(record.payload?.call_id ?? ""))
        ) {
          interruptedCallIds.add(String(record.payload.call_id));
        }
      }
      interruptedTurns += 1;
      index = end;
      continue;
    }
    const rollbackCounts = rollbacks.map((record) =>
      Number(record.payload?.num_turns)
    );
    const rollbackCount = rollbackCounts.reduce((sum, value) => sum + value, 0);
    const validRollback =
      (aborts.length === 0 || matchingAbort) &&
      rollbacks.length >= 1 &&
      (aborts.length === 0 || abortIndex < rollbackIndex) &&
      rollbackCounts.every(
        (value) => Number.isInteger(value) && value > 0
      ) &&
      !turn
        .slice(turn.findLastIndex((record) => eventType(record) === "thread_rolled_back") + 1)
        .some((record) => record.type === "response_item");
    const currentHasResponse = turn.some(
      (record) => record.type === "response_item"
    );
    const previousTurnsToRemove =
      rollbackCount - (currentHasResponse ? 1 : 0);
    if (
      !validRollback ||
      previousTurnsToRemove < 0 ||
      previousTurnsToRemove > turnStarts.length
    ) {
      const control = [...aborts, ...rollbacks][0];
      throw new CodexImportRefusalError(
        eventType(control),
        aborts.length + rollbacks.length,
        "rollback control does not match bounded task turns and its explicit num_turns"
      );
    }
    if (previousTurnsToRemove > 0) {
      const firstRemoved = turnStarts.length - previousTurnsToRemove;
      normalized.splice(turnStarts[firstRemoved]!);
      turnStarts.splice(firstRemoved);
    }
    rolledBackTurns += rollbackCount;
    index = end;
  }

  return {
    records: normalized,
    rolledBackTurns,
    interruptedTurns,
    interruptedCallIds,
  };
}

function validateMessage(item: Row): void {
  if (!["system", "developer", "user", "assistant"].includes(String(item.role))) {
    throw new CodexImportRefusalError("message_role", 1, "message role has no verified mapping");
  }
  if (!Array.isArray(item.content) || item.content.length === 0) {
    throw new CodexImportRefusalError("message_content", 1, "message content is empty or malformed");
  }
  if (item.local_images != null && !Array.isArray(item.local_images)) {
    throw new CodexImportRefusalError("local_images", 1, "message local_images is malformed");
  }
  const malformed = item.content.filter(
    (part: Row) => !part || typeof part !== "object" || typeof part.type !== "string"
  );
  if (malformed.length) {
    throw new CodexImportRefusalError(
      "message_content",
      malformed.length,
      "message content part is malformed, so the source intent is indeterminate"
    );
  }
}

// Build Pi content parts for a source message. Text parts map directly;
// input_image parts with data: URLs become Pi image content; anything else
// stays visible as a labelled placeholder text instead of refusing the session.
function messageContent(item: Row): Row[] {
  const parts: Row[] = [];
  for (const part of item.content as Row[]) {
    const type = String(part.type);
    if ((type === "input_text" || type === "output_text") && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
      continue;
    }
    if (type === "input_image") {
      const image = parseDataImage(part.image_url);
      parts.push(
        image ?? {
          type: "text",
          text: "[Image attached in the source session is not replayed because it is not an embedded data URL; retained in raw source records]",
        }
      );
      continue;
    }
    parts.push({
      type: "text",
      text: `[Unsupported content part "${type}" from the source session is not replayed; retained in raw source records]`,
    });
  }
  const localImages = Array.isArray(item.local_images) ? item.local_images : [];
  for (const entry of localImages) {
    const path = typeof entry?.path === "string" ? entry.path : "unknown path";
    parts.push(
      localImage(path) ?? {
        type: "text",
        text: `[Local image attached in the source session at ${path}; image content is not readable as a supported image, retained in raw source records]`,
      }
    );
  }
  return parts;
}

function localImage(path: string): Row | null {
  if (path === "unknown path") return null;
  try {
    const bytes = readFileSync(path);
    const mimeType =
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        ? "image/png"
        : bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
          ? "image/jpeg"
          : bytes.subarray(0, 6).toString("ascii") === "GIF87a" ||
              bytes.subarray(0, 6).toString("ascii") === "GIF89a"
            ? "image/gif"
            : bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
                bytes.subarray(8, 12).toString("ascii") === "WEBP"
              ? "image/webp"
              : null;
    return mimeType ? { type: "image", data: bytes.toString("base64"), mimeType } : null;
  } catch {
    return null;
  }
}


function validateReasoning(item: Row): void {
  if (item.summary == null) return;
  if (
    !Array.isArray(item.summary) ||
    item.summary.some(
      (part: Row) =>
        !part ||
        typeof part !== "object" ||
        typeof part.type !== "string" ||
        (part.text != null && typeof part.text !== "string")
    )
  ) {
    throw new CodexImportRefusalError(
      "reasoning",
      1,
      "reasoning summary is malformed"
    );
  }
}

function reasoningSummaryText(item: Row): string {
  if (!Array.isArray(item.summary)) return "";
  return item.summary
    .map((part: Row) => (typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

function webSearchPlaceholder(item: Row): string {
  const action = item.action && typeof item.action === "object" ? item.action : {};
  const query = typeof action.query === "string" ? `; query="${action.query}"` : "";
  return `[Imported provenance, not original conversation content: provider-side web search executed by Codex${query}; results are not replayed, retained in raw source records]`;
}

function generatedImage(value: unknown): Row | null {
  if (typeof value !== "string" || !value) return null;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(value.slice(0, 16), "base64");
  } catch {
    return null;
  }
  const mimeType =
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      ? "image/png"
      : bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        ? "image/jpeg"
        : null;
  return mimeType ? { type: "image", data: value, mimeType } : null;
}

function flattenText(parts: Row[]): string {
  return parts
    .filter((part) => part.type === "text")
    .map((part) => String(part.text ?? ""))
    .filter(Boolean)
    .join("\n");
}

function projectToPi(records: Row[], meta: Row): string {
  const entries: Row[] = [{
    type: "session",
    version: CURRENT_SESSION_VERSION,
    id: randomUUID(),
    timestamp: new Date(meta.timestamp).toISOString(),
    cwd: String(meta.cwd),
  }];
  let parentId = String(entries[0]!.id);
  const append = (entry: Row) => {
    const id = randomUUID();
    entries.push({ ...entry, id, parentId, timestamp: entry.timestamp ?? new Date().toISOString() });
    parentId = id;
    return id;
  };
  const baseInstructionsId = append({
    type: "custom_message",
    customType: "source-codex-base-instructions",
    content: `[Imported Codex base instructions; source role=system]\n${meta.base_instructions.text}`,
    display: false,
    details: { sourceRole: "system" },
  });
  const callNames = new Map<string, string>();
  const interruptedCallIds = normalizeCurrentSuffix(
    records.map((record, sourceIndex) => ({ ...record, sourceIndex })),
    0
  ).interruptedCallIds;
  const model = String(
    [...records].reverse().find((record) => record.type === "turn_context")?.payload?.model ??
      "source-unknown"
  );
  const lastCompactedIndex = records.findLastIndex(
    (record) => record.type === "compacted"
  );
  let previousCompactedIndex = lastCompactedIndex - 1;
  while (previousCompactedIndex >= 0 && records[previousCompactedIndex]?.type !== "compacted") {
    previousCompactedIndex -= 1;
  }
  let firstVisibleAfterPreviousCompaction: string | undefined;
  let lastVisibleBeforeCompaction: string | null = null;
  let firstVisibleAfterCompaction: string | null = null;
  const rememberVisible = (id: string, record: Row) => {
    if (lastCompactedIndex < 0) return;
    if (previousCompactedIndex >= 0 && Number(record.sourceIndex) > previousCompactedIndex) {
      firstVisibleAfterPreviousCompaction ??= id;
    }
    if (Number(record.sourceIndex) < lastCompactedIndex) {
      lastVisibleBeforeCompaction = id;
    } else if (!firstVisibleAfterCompaction) {
      firstVisibleAfterCompaction = id;
    }
  };
  let pendingThinking: Array<{ text: string; record: Row }> = [];
  const takeThinking = (): Row[] => {
    const result = pendingThinking.map(({ text }) => ({ type: "thinking", thinking: text }));
    pendingThinking = [];
    return result;
  };
  const flushThinking = (fallback: Row) => {
    if (!pendingThinking.length) return;
    const source = pendingThinking[0]?.record ?? fallback;
    const id = append({
      type: "message",
      message: assistantMessage(takeThinking(), model, "stop", source.timestamp),
      timestamp: source.timestamp,
    });
    rememberVisible(id, source);
  };

  for (const record of visibleHistoryRecords(records)) {
    const item = record.payload;
    if (item.type === "reasoning") {
      const text = reasoningSummaryText(item);
      if (text) pendingThinking.push({ text, record });
      continue;
    }
    if (item.type === "message") {
      const parts = messageContent(item);
      if (item.role === "system" || item.role === "developer") {
        flushThinking(record);
        const id = append({
          type: "custom_message",
          customType: `source-codex-${item.role}`,
          content: `[Imported Codex context; source role=${item.role}]\n${flattenText(parts)}`,
          display: false,
          details: { sourceRole: item.role },
          timestamp: record.timestamp,
        });
        rememberVisible(id, record);
      } else if (item.role === "user") {
        flushThinking(record);
        const id = append({ type: "message", message: { role: "user", content: parts, timestamp: Date.parse(record.timestamp) }, timestamp: record.timestamp });
        rememberVisible(id, record);
      } else {
        const id = append({
          type: "message",
          message: assistantMessage(
            [...takeThinking(), { type: "text", text: flattenText(parts) }],
            model,
            "stop",
            record.timestamp
          ),
          timestamp: record.timestamp,
        });
        rememberVisible(id, record);
      }
      continue;
    }
    if (item.type === "function_call" || item.type === "custom_tool_call") {
      const name = String(item.name ?? "").trim() ||
        (item.type === "function_call" ? "codex_function" : "codex_custom_tool");
      callNames.set(String(item.call_id), name);
      const args = item.type === "function_call"
        ? parseArguments(item.arguments, item.type)
        : { input: String(item.input) };
      const id = append({
        type: "message",
        message: assistantMessage(
          [...takeThinking(), { type: "toolCall", id: String(item.call_id), name, arguments: args }],
          model,
          "toolUse",
          record.timestamp
        ),
        timestamp: record.timestamp,
      });
      rememberVisible(id, record);
      if (interruptedCallIds.has(String(item.call_id))) {
        const resultId = append({
          type: "message",
          message: {
            role: "toolResult",
            toolCallId: String(item.call_id),
            toolName: name,
            content: [{
              type: "text",
              text: "[Tool execution was interrupted in the source Codex turn; no source output was recorded]",
            }],
            details: { sourceInterrupted: true },
            isError: true,
            timestamp: Date.parse(record.timestamp),
          },
          timestamp: record.timestamp,
        });
        rememberVisible(resultId, record);
      }
      continue;
    }
    if (item.type === "image_generation_call") {
      const id = append({
        type: "message",
        message: assistantMessage(
          [...takeThinking(), generatedImage(item.result)!],
          model,
          "stop",
          record.timestamp
        ),
        timestamp: record.timestamp,
      });
      rememberVisible(id, record);
      continue;
    }
    if (item.type === "web_search_call") {
      const id = append({
        type: "message",
        message: assistantMessage(
          [{ type: "text", text: webSearchPlaceholder(item) }],
          model,
          "stop",
          record.timestamp
        ),
        timestamp: record.timestamp,
      });
      rememberVisible(id, record);
      continue;
    }
    if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
      if (isCodexAmbientContext(item)) continue;
      flushThinking(record);
      const id = append({
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: String(item.call_id),
          toolName: callNames.get(String(item.call_id)),
          content: outputContent(item.output, item.type),
          details: item,
          isError: false,
          timestamp: Date.parse(record.timestamp),
        },
        timestamp: record.timestamp,
      });
      rememberVisible(id, record);
    }
  }
  flushThinking(records[lastCompactedIndex] ?? records[records.length - 1] ?? meta);
  if (lastCompactedIndex >= 0) {
    append({
      type: "compaction",
      summary:
        "This conversation was compacted in Codex. Codex's source summary is encrypted and cannot be transferred across harnesses. Earlier turns remain in the imported transcript and source records; search them when older context is relevant.",
      firstKeptEntryId:
        firstVisibleAfterCompaction ??
        lastVisibleBeforeCompaction ??
        baseInstructionsId,
      tokensBefore: 0,
      details: {
        displayAfterEntryId: lastVisibleBeforeCompaction,
        sourceSummaryUnavailable: true,
        previousCompactionFirstKeptEntryId: firstVisibleAfterPreviousCompaction,
        ...(firstVisibleAfterCompaction ? {} : { sourceTailEmpty: true }),
        markerText:
          "Codex compressed the conversation here. Its encrypted summary could not be transferred; earlier turns remain available to search.",
        sourceHarness: "codex",
      },
    });
  }
  return `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
}

function describeTransformations(records: Row[]): string[] {
  const itemTypes = new Set(
    records.filter((record) => record.type === "response_item").map((record) => String(record.payload?.type))
  );
  const result = [
    "The full Codex rollout is retained as a verified managed source snapshot instead of being duplicated into active Pi history.",
    "Codex system/developer text stays labelled and model-visible, but Pi presents it at user-role priority.",
    "Codex runtime records remain raw-only; the selected Alt Theory mode owns active permissions, model, and tools.",
  ];
  const compactedCount = records.filter((record) => record.type === "compacted").length;
  if (compactedCount) {
    result.push(
      `Source compaction detected: recoverable top-level turns remain visible around the real boundary; active context starts from the post-compaction suffix because Codex's encrypted summary is not portable.` +
        (compactedCount > 1
          ? ` ${compactedCount} compacted records exist; only the last one defines the boundary.`
          : "")
    );
  }
  const visible = visibleHistoryRecords(records);
  const effectiveItems = visible.map((record) => record.payload);
  const normalizedSuffix = normalizeCurrentSuffix(records, 0);
  if (normalizedSuffix.rolledBackTurns) {
    result.push(
      `${normalizedSuffix.rolledBackTurns} Codex turn(s) were removed by explicit bounded rollback controls; those turns stay in raw records and are excluded from active history.`
    );
  }
  if (normalizedSuffix.interruptedTurns) {
    result.push(
      `${normalizedSuffix.interruptedTurns} interrupted Codex turn(s) were not rolled back; their complete recorded messages remain active while interruption metadata stays raw-only.`
    );
  }
  if (normalizedSuffix.interruptedCallIds.size) {
    result.push(
      `${normalizedSuffix.interruptedCallIds.size} Codex tool call(s) ended in an explicit interrupted turn without source output; labelled error results close those calls without fabricating output.`
    );
  }
  if (
    effectiveItems.some(
      (item) =>
        (item?.type === "message" &&
          (item.content ?? []).some((part: Row) => part?.type === "input_image")) ||
        ((item?.type === "function_call_output" || item?.type === "custom_tool_call_output") &&
          Array.isArray(item.output) &&
          item.output.some((part: Row) => part?.type === "input_image"))
    )
  ) {
    result.push("Embedded source images are replayed as Pi image content wherever the source carried a data URL.");
  }
  if (
    effectiveItems.some(
      (item) =>
        item?.type === "message" &&
        ((item.content ?? []).some(
          (part: Row) =>
            part &&
            !["input_text", "output_text"].includes(String(part.type)) &&
            !(part.type === "input_image" && parseDataImage(part.image_url))
        ) ||
          (Array.isArray(item.local_images) && item.local_images.length > 0))
    )
  ) {
    result.push("Some source content could not be replayed exactly and is kept as labelled placeholder text; the originals remain in raw entries.");
  }
  const meta = records.find((record) => record.type === "session_meta")?.payload;
  if (Array.isArray(meta?.dynamic_tools) && meta.dynamic_tools.length) {
    result.push("Codex dynamic tool definitions remain in the raw session metadata but are not registered as active Alt Theory tools.");
  }
  if (itemTypes.has("reasoning")) {
    result.push("Plaintext Codex reasoning summaries become Pi assistant thinking; encrypted reasoning remains raw-only.");
  }
  if (itemTypes.has("custom_tool_call")) {
    result.push("Codex freeform tool input is retained in Pi tool arguments under the input field.");
  }
  if (itemTypes.has("tool_search_call") || itemTypes.has("tool_search_output")) {
    result.push("Codex tool-search control records and discovered definitions stay raw-only; the selected Alt Theory mode supplies the active tools.");
  }
  if (itemTypes.has("web_search_call")) {
    result.push("Codex provider-side web-search activity is shown as labelled provenance; results are not fabricated and the source control record remains raw.");
  }
  if (itemTypes.has("image_generation_call")) {
    result.push("Embedded Codex-generated PNG/JPEG results are replayed as assistant images; generation control metadata stays raw-only.");
  }
  if (
    effectiveItems.some(
      (item) =>
        item?.type === "function_call" &&
        !String(item.name ?? "").trim()
    )
  ) {
    result.push('Older Codex function calls with an empty source name use the visible fallback name "codex_function"; original records remain raw.');
  }
  if (records.filter((record) => record.type === "session_meta").length > 1) {
    result.push("An embedded Codex user-fork lineage was verified and replayed as one current conversation; every lineage record remains raw.");
  }
  if (
    itemTypes.has("agent_message") ||
    records.some((record) => record.type === "inter_agent_communication_metadata")
  ) {
    result.push("Codex inter-agent messages and communication metadata stay in raw source records and are not replayed as main-conversation turns.");
  }
  return result;
}

function messageText(content: Row[]): string {
  return (Array.isArray(content) ? content : [])
    .map((part) => String(part?.text ?? ""))
    .filter(Boolean)
    .join("\n");
}

function outputContent(output: unknown, recordType: string): Row[] {
  if (typeof output === "string") return [{ type: "text", text: output }];
  if (!Array.isArray(output)) {
    throw new CodexImportRefusalError(recordType, 1, "tool output is neither text nor content items");
  }
  const malformed = output.filter(
    (part) => !part || typeof part !== "object" || typeof part.type !== "string"
  );
  if (malformed.length) {
    throw new CodexImportRefusalError(recordType, malformed.length, "tool output content part is malformed");
  }
  return (output as Row[]).map((part) => {
    const type = String(part.type);
    if ((type === "input_text" || type === "output_text") && typeof part.text === "string") {
      return { type: "text", text: part.text };
    }
    if (type === "input_image") {
      return parseDataImage(part.image_url) ?? {
        type: "text",
        text: "[Image attached to this tool output in the source session is not replayed; retained in raw source records]",
      };
    }
    return {
      type: "text",
      text: `[Unsupported tool output part "${type}" from the source session is not replayed; retained in raw source records]`,
    };
  });
}

function parseArguments(value: unknown, recordType: string): Row {
  try {
    const parsed = JSON.parse(String(value ?? ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new CodexImportRefusalError(recordType, 1, "function arguments are not a JSON object");
  }
}

function assistantMessage(content: Row[], model: string, stopReason: string, timestamp: string): Row {
  return sharedAssistantMessage({
    content,
    model,
    stopReason,
    timestamp: Date.parse(timestamp),
    api: "openai-completions",
    provider: "imported-codex",
  });
}

