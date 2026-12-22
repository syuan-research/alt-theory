import { createHash } from "node:crypto";
import { SourceHistoryRows, type SourceReadParts } from "./source-history-rows.js";
import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { openingPreview } from "./import-preview.js";
import {
  assistantMessage, ImportRefusalError, importSessionEntries, parseJsonl,
} from "./session-import-shared.js";
import type { ImportDiscoveredSession, ImportPreflight } from "./session-import.js";

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const transcriptPath = (root: string, id: string) =>
  join(root, "brain", id, ".system_generated", "logs", "transcript.jsonl");

// gemini_coder.Step and exa.cortex_pb field numbers, checked against
// mjacobs/agy-reader's schema and T3 Code's AntigravityChildWork reader.
const kindByType: Record<number, string> = {
  2: "FINISH", 14: "USER_INPUT", 15: "PLANNER_RESPONSE", 17: "ERROR_MESSAGE",
  23: "CHECKPOINT", 101: "SYSTEM_MESSAGE", 132: "GENERIC",
};

type Fields = Map<number, Array<Buffer | bigint>>;

function proto(bytes: Uint8Array | null | undefined): Fields {
  const fields: Fields = new Map();
  if (!bytes) return fields;
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  function varint(): bigint {
    let value = 0n;
    for (let shift = 0n; offset < buffer.length && shift < 70n; shift += 7n) {
      const byte = buffer[offset++]!;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error("Invalid Antigravity protobuf varint");
  }
  while (offset < buffer.length) {
    const tag = Number(varint());
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!field) throw new Error("Invalid Antigravity protobuf field");
    let value: Buffer | bigint;
    if (wire === 0) {
      value = varint();
    } else {
      const size = wire === 2 ? Number(varint()) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (size < 0 || size > buffer.length - offset) throw new Error("Invalid Antigravity protobuf field length");
      value = buffer.subarray(offset, offset + size);
      offset += size;
    }
    const values = fields.get(field) ?? [];
    values.push(value);
    fields.set(field, values);
  }
  return fields;
}

const blobs = (fields: Fields, id: number): Buffer[] =>
  (fields.get(id) ?? []).filter((value): value is Buffer => Buffer.isBuffer(value));
const fieldText = (fields: Fields, id: number) => blobs(fields, id).at(-1)?.toString("utf8") ?? "";
const nested = (fields: Fields, id: number) => proto(blobs(fields, id).at(-1));
const number = (fields: Fields, id: number) => Number(fields.get(id)?.at(-1) ?? 0);

function protoTime(fields: Fields): number | undefined {
  const seconds = fields.get(1)?.at(-1);
  return typeof seconds === "bigint" ? Number(seconds) * 1000 + Math.floor(number(fields, 2) / 1e6) : undefined;
}

interface NativeStep {
  idx: number;
  step_type: number;
  status: number;
  step_format: number;
  step_payload: Uint8Array;
}

interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

interface Step {
  idx: number;
  kind: string;
  time?: number;
  text?: string;
  thinking?: string;
  calls?: ToolCall[];
  resultId?: string;
  failed?: boolean;
  truncated?: boolean;
  media?: Array<{ type: "image"; mimeType: string; data: string }>;
  checkpoint?: {
    summary: string;
    retainedRequests?: Array<{ text: string; media?: Step["media"] }>;
  };
}

function nativeUserText(fields: Fields): string {
  return fieldText(fields, 2) || fieldText(fields, 1) ||
    blobs(fields, 3).map((item) => fieldText(proto(item), 1)).join("\n");
}

function parseArgumentJson(value: string): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // Retain the supplied input even when it was not valid JSON.
  }
  return { input: value };
}

function nativeCalls(fields: Fields): ToolCall[] {
  return blobs(fields, 7).flatMap((value) => {
    const call = proto(value);
    const name = fieldText(call, 2);
    const id = fieldText(call, 1);
    return name ? [{ id, name, args: parseArgumentJson(fieldText(call, 3) || fieldText(call, 4)) }] : [];
  });
}

function plannerText(fields: Fields): string {
  return fieldText(fields, 8) || fieldText(fields, 1) ||
    blobs(fields, 21).map((value) => {
      const step = proto(value);
      return fieldText(nested(nested(nested(step, 2), 1), 10), 3) ||
        fieldText(nested(step, 6), 1);
    }).join("");
}

function nativeMedia(fields: Fields, id: number): NonNullable<Step["media"]> {
  return blobs(fields, id).flatMap((value) => {
    const media = proto(value);
    const mimeType = fieldText(media, 1);
    const bytes = blobs(media, 2).at(-1);
    return bytes?.length && ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mimeType)
      ? [{ type: "image", mimeType, data: bytes.toString("base64") }]
      : [];
  });
}

function nativeToolText(step: Fields, type: number): string {
  switch (type) {
    case 21: {
      const run = nested(step, 28);
      const output = (id: number) => {
        const saved = nested(run, id);
        return fieldText(saved, 1) || fieldText(saved, 2);
      };
      return output(21) || output(26) || [
        output(19) || fieldText(run, 4) || fieldText(run, 7),
        output(20) || fieldText(run, 5) || fieldText(run, 8),
      ].filter(Boolean).join("\n");
    }
    case 28: {
      const status = nested(step, 37);
      return fieldText(status, 9) || fieldText(status, 12) ||
        [fieldText(status, 3), fieldText(status, 4)].filter(Boolean).join("\n");
    }
    case 8: {
      const view = nested(step, 14);
      return fieldText(view, 4) || fieldText(view, 9);
    }
    case 7: {
      const grep = nested(step, 13);
      return fieldText(grep, 3) || fieldText(grep, 5);
    }
    case 9: {
      const listing = nested(step, 15);
      return blobs(listing, 2).map((value) => value.toString("utf8")).join("\n") ||
        blobs(listing, 3).map((value) => fieldText(proto(value), 1)).join("\n");
    }
    default:
      return "";
  }
}

function nativeStep(row: NativeStep): Step {
  if (row.step_format !== 0) throw refused("step", "This saved step uses an unrecognized Antigravity format.");
  const fields = proto(row.step_payload);
  const meta = nested(fields, 5);
  const kind = kindByType[row.step_type] ?? "NATIVE_TOOL";
  const step: Step = {
    idx: row.idx, kind, time: protoTime(nested(meta, 1)),
    failed: row.status === 4 || row.status === 6 || row.status === 7 || row.status === 12,
  };
  switch (kind) {
    case "USER_INPUT": {
      const user = nested(fields, 19);
      return { ...step, text: nativeUserText(user), media: nativeMedia(user, 9) };
    }
    case "PLANNER_RESPONSE": {
      const planner = nested(fields, 20);
      return {
        ...step, text: plannerText(planner),
        thinking: fieldText(planner, 3), calls: nativeCalls(planner), media: nativeMedia(planner, 20),
      };
    }
    case "FINISH":
      return { ...step, text: fieldText(nested(fields, 12), 2) };
    case "ERROR_MESSAGE": {
      const error = nested(nested(fields, 24), 3);
      return { ...step, text: fieldText(error, 1) || fieldText(error, 2) };
    }
    case "CHECKPOINT": {
      // CortexStepCheckpoint stores session_summary in 5, intent_only in 9,
      // and captured_user_requests in 30 (older user_requests in 19).
      const checkpoint = nested(fields, 30);
      if (row.status !== 3 || !fields.has(30) || number(checkpoint, 9)) return step;
      const requests = blobs(checkpoint, 30).map((value) => {
        const request = proto(value);
        return { text: fieldText(request, 1), media: nativeMedia(request, 2) };
      });
      return {
        ...step,
        checkpoint: {
          summary: fieldText(checkpoint, 5).trim(),
          retainedRequests: requests.length ? requests
            : blobs(checkpoint, 19).map((value) => ({ text: value.toString("utf8") })),
        },
      };
    }
    case "GENERIC": {
      const result = nested(nested(fields, 140), 2);
      return {
        ...step, resultId: fieldText(nested(meta, 4), 1),
        text: fieldText(result, 1) || fieldText(nested(result, 11), 3), media: nativeMedia(result, 4),
      };
    }
    case "NATIVE_TOOL":
      return { ...step, resultId: fieldText(nested(meta, 4), 1), text: nativeToolText(fields, row.step_type) };
    default:
      return step;
  }
}

interface TranscriptRow {
  step_index: number;
  type: string;
  created_at?: string;
  content?: string;
  thinking?: string;
  error?: string;
  status?: string;
  truncated_fields?: string[];
  tool_calls?: Array<{ name: string; args?: Record<string, unknown> }>;
}

function transcriptStep(row: TranscriptRow): Step {
  const calls = Array.isArray(row.tool_calls) ? row.tool_calls.flatMap((call, i) => {
    if (typeof call?.name !== "string" || !call.name) return [];
    const args = Object.fromEntries(Object.entries(call.args ?? {}).map(([key, value]) => {
      if (typeof value === "string") {
        try { return [key, JSON.parse(value)]; } catch { /* Plain argument text. */ }
      }
      return [key, value];
    }));
    return [{ id: `log:${row.step_index}:${i}`, name: call.name, args }];
  }) : [];
  return {
    idx: row.step_index, kind: row.type, time: readTime(row.created_at),
    text: readText(row.type === "ERROR_MESSAGE" ? row.error || row.content : row.content),
    thinking: readText(row.thinking), calls,
    failed: ["ERROR", "CANCELED", "INVALID", "INTERRUPTED"].includes(row.status ?? ""),
    truncated: Boolean(row.truncated_fields?.length),
    ...(row.type === "CHECKPOINT" && row.status === "DONE" ? {
      checkpoint: {
        summary: row.truncated_fields?.includes("content") ? "" : readText(row.content).trim(),
      },
    } : {}),
  };
}

interface SavedSummary {
  Title?: string;
  Preview?: string;
  UpdatedAt?: string;
  WorkspaceURIs?: string[];
  ProjectID?: string;
  Internal?: boolean;
  Cloud?: boolean;
}

interface CatalogEntry {
  summary?: SavedSummary;
  is_internal?: boolean;
  last_modified_time?: string;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readTime(value: unknown): number | undefined {
  const parsed = Date.parse(readText(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readJson<T>(path: string): T | undefined {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; }
}

function workspacePath(value: unknown): string | undefined {
  const path = readText(value);
  if (isAbsolute(path)) return path;
  if (path.startsWith("file:")) {
    try { return fileURLToPath(path); } catch { return undefined; }
  }
  return undefined;
}

function projectFolder(root: string, id: string): string | undefined {
  if (!idPattern.test(id)) return undefined;
  const project = readJson<{
    projectResources?: { resources?: Array<{ gitFolder?: { folderUri?: string }; folder?: { folderUri?: string } }> };
  }>(join(dirname(root), "config", "projects", id + ".json"));
  return project?.projectResources?.resources?.map((resource) =>
    workspacePath(resource.gitFolder?.folderUri ?? resource.folder?.folderUri)).find(Boolean);
}

function databaseMetadata(db: DatabaseSync): Uint8Array | undefined {
  const row = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main'").get();
  return row?.data instanceof Uint8Array ? row.data : undefined;
}

function sourceStat(path: string) {
  const stat = statSync(path);
  let updatedAt = stat.mtimeMs;
  let version = `${stat.size}:${stat.mtimeMs}`;
  if (path.endsWith(".db")) {
    const wal = statSync(path + "-wal", { throwIfNoEntry: false });
    if (wal?.size) {
      updatedAt = Math.max(updatedAt, wal.mtimeMs);
      version += `:${wal.size}:${wal.mtimeMs}`;
    }
  }
  return { createdAt: stat.birthtimeMs, updatedAt, version };
}

function previewTranscript(path: string): TranscriptRow[] {
  const fd = openSync(path, "r");
  try {
    const prefix = Buffer.alloc(128 * 1024);
    return parseJsonl(prefix.subarray(0, readSync(fd, prefix)).toString("utf8"),
      () => "stop", true) as TranscriptRow[];
  } finally {
    closeSync(fd);
  }
}

export function defaultAntigravityDataDirs() {
  return process.env.ANTIGRAVITY_DATA_DIR?.trim()
    ? [resolve(process.env.ANTIGRAVITY_DATA_DIR.trim())]
    : ["antigravity-cli", "antigravity", "antigravity-acp"].map((dir) => join(homedir(), ".gemini", dir));
}

const trajectoryListings = new Map<string, { revision: string; title: string; workspace?: string; projectId: string; preview: string; createdAt: number }>();

export function discoverAntigravitySessions(roots = defaultAntigravityDataDirs()): ImportDiscoveredSession[] {
  return [...new Map([...iterateAntigravitySessions(roots)].map((item) => [item.sourceSessionId, item])).values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function* iterateAntigravitySessions(roots = defaultAntigravityDataDirs()): Iterable<ImportDiscoveredSession> {
  const found = new Map<string, ImportDiscoveredSession>();
  for (const root of roots) {
    const conversations = join(root, "conversations");
    let files: Set<string>;
    try { files = new Set(readdirSync(conversations, { withFileTypes: true }).filter((file) => file.isFile()).map((file) => file.name)); }
    catch { continue; }
    const catalog = readJson<{ conversations?: Record<string, CatalogEntry> }>(
      join(root, "cache", "conversation_metadata.json"),
    )?.conversations;
    for (const file of files) {
      const id = basename(file, file.endsWith(".db") ? ".db" : ".pb");
      if (!idPattern.test(id) || !/\.(db|pb)$/.test(file)) continue;
      const native = file.endsWith(".db");
      if (!native && files.has(id + ".db")) continue;
      const cached = catalog?.[id];
      const summary = cached?.summary;
      if (cached?.is_internal || summary?.Internal || summary?.Cloud) continue;
      const sourceStore = native ? join(conversations, file) : transcriptPath(root, id);
      try {
        const stat = sourceStat(sourceStore);
        let workspace = summary?.WorkspaceURIs?.map(workspacePath).find(Boolean);
        let projectId = readText(summary?.ProjectID);
        let createdAt = stat.createdAt;
        let title = readText(summary?.Title);
        let preview = readText(summary?.Preview);
        if (native) {
          let saved = trajectoryListings.get(sourceStore);
          if (saved?.revision !== stat.version) {
            const db = new DatabaseSync(sourceStore, { readOnly: true });
            try {
              const meta = proto(databaseMetadata(db));
              if (fieldText(meta, 5) || blobs(meta, 8).length) continue;
              const firstUser = db.prepare("SELECT * FROM steps WHERE step_type = 14 ORDER BY idx LIMIT 1").get();
              const firstReply = db.prepare("SELECT 1 FROM steps WHERE step_type IN (2, 15) LIMIT 1").get();
              if (!firstUser || !firstReply) continue;
              const checkpoint = db.prepare("SELECT step_payload FROM steps WHERE step_type = 23 ORDER BY idx DESC LIMIT 1").get();
              saved = {
                revision: stat.version,
                workspace: blobs(meta, 7).map((uri) => workspacePath(uri.toString("utf8"))).find(Boolean) ??
                  blobs(meta, 1).map((value) => workspacePath(fieldText(proto(value), 1))).find(Boolean),
                projectId: fieldText(meta, 18), createdAt: protoTime(nested(meta, 2)) ?? createdAt,
                title: fieldText(nested(proto(checkpoint?.step_payload as Uint8Array | undefined), 30), 10),
                preview: nativeUserText(nested(proto(firstUser.step_payload as Uint8Array), 19)).slice(0, 240),
              };
              if (trajectoryListings.size >= 4096) trajectoryListings.delete(trajectoryListings.keys().next().value!);
              trajectoryListings.set(sourceStore, saved);
            } finally { db.close(); }
          }
          workspace = saved.workspace ?? workspace;
          projectId = saved.projectId || projectId;
          createdAt = saved.createdAt;
          preview ||= saved.preview;
          title ||= saved.title;
        } else if (!preview) {
          const rows = previewTranscript(sourceStore);
          if (!rows.some((row) => row.type === "USER_INPUT")) continue;
          createdAt = readTime(rows[0]?.created_at) ?? createdAt;
          preview = openingPreview(rows.flatMap((row) =>
            row.type === "USER_INPUT" ? [{ role: "user", text: readText(row.content) }] :
            row.type === "PLANNER_RESPONSE" ? [{ role: "assistant", text: readText(row.content) }] : []));
        }
        const projectDir = projectFolder(root, projectId);
        const updatedAt = Math.max(stat.updatedAt, readTime(summary?.UpdatedAt) ?? 0, readTime(cached?.last_modified_time) ?? 0);
        const prior = found.get(id);
        if (prior) {
          const priorNative = prior.sourceStore?.endsWith(".db");
          if (priorNative === native ? Date.parse(prior.updatedAt) >= updatedAt : priorNative) continue;
        }
        found.set(id, {
          sourceId: `antigravity:${id}`, sourceSessionId: id, sourceStore, sourceVersion: stat.version,
          name: title.trim() || null, cwd: workspace ?? projectDir ?? "", projectDir,
          createdAt: new Date(createdAt).toISOString(), updatedAt: new Date(updatedAt).toISOString(),
          messageCount: null, preview: preview.trim().slice(0, 240),
        });
        yield found.get(id)!;
      } catch {
        // The saved catalog, database, and logs are updated independently.
      }
    }
  }
}

function refused(record: string, reason: string): ImportRefusalError {
  return new ImportRefusalError("Antigravity", record, 1, reason);
}

function readDatabase(path: string, id: string, snapshot = true) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("BEGIN");
    const identity = db.prepare("SELECT * FROM trajectory_meta").get();
    if (identity?.cascade_id !== id) throw refused("conversation", "The saved database belongs to a different Antigravity conversation.");
    const rows = db.prepare("SELECT * FROM steps ORDER BY idx").all();
    const raw = snapshot ? [identity, { metadata: databaseMetadata(db) }, ...rows].map((row) => JSON.stringify(row, (_key, value) =>
      value instanceof Uint8Array ? { base64: Buffer.from(value).toString("base64") } : value,
    )).join("\n") + "\n" : "";
    return { steps: rows.map((row) => nativeStep(row as unknown as NativeStep)), raw };
  } finally { db.close(); }
}

function projectSteps(steps: Step[], source: ImportDiscoveredSession, legacy: boolean): string {
  const start = Date.parse(source.createdAt);
  const entries = importSessionEntries(source.cwd, start);
  const time = (step: Step) => step.time ?? start;
  const assistant = (content: Array<Record<string, unknown>>, at: number, toolUse = false) =>
    entries.append({ type: "message", message: assistantMessage({
      content, timestamp: at, model: "Antigravity", api: "openai-completions",
      provider: "imported-antigravity", stopReason: toolUse ? "toolUse" : "stop",
    }) }, at);
  const appendActivity = (label: string, text: string, at: number) => entries.append({
    type: "custom_message", customType: "source-antigravity-activity",
    content: `[Antigravity ${label}] ${text}`, display: true,
  }, at);
  let firstUser = true;
  const insideTurn = (step: Step) =>
    !["USER_INPUT", "PLANNER_RESPONSE", "FINISH", "SYSTEM_MESSAGE", "ERROR_MESSAGE"].includes(step.kind);
  const consumed = new Set<number>();
  for (const [index, step] of steps.entries()) {
    if (consumed.has(index)) continue;
    const at = time(step);
    const text = step.text?.trim() ?? "";
    if (step.checkpoint) {
      const { summary, retainedRequests } = step.checkpoint;
      entries.append({
        type: "compaction",
        summary: summary || "Antigravity compacted the conversation here. Its source summary is unavailable.",
        tokensBefore: 0,
        details: { sourceHarness: "antigravity", sourceSummaryUnavailable: !summary },
      }, at);
      for (const { text, media } of retainedRequests ?? []) {
        if (!text && !media?.length) continue;
        entries.append({
          type: "custom_message",
          customType: "source-antigravity-retained-user-request",
          content: [{ type: "text", text: `[User request retained at Antigravity compaction]\n${text}` }, ...(media ?? [])],
          display: false,
        }, at);
      }
    } else if (step.kind === "USER_INPUT" && (text || step.media?.length)) {
      entries.append({ type: "message", message: { role: "user", timestamp: at,
        content: [...(text ? [{ type: "text", text }] : []), ...(step.media ?? [])],
      } }, at);
      firstUser = false;
    } else if (step.kind === "PLANNER_RESPONSE" || step.kind === "FINISH") {
      const content: Array<Record<string, unknown>> = [
        ...(step.thinking ? [{ type: "thinking", thinking: step.thinking }] : []),
        ...(text ? [{ type: "text", text }] : []), ...(step.media ?? []),
      ];
      const calls = step.calls ?? [];
      const candidates = [];
      if (calls.length) {
        for (let next = index + 1; next < steps.length && insideTurn(steps[next]!); next += 1) {
          const candidate = steps[next]!;
          if (legacy ? candidate.kind !== "CHECKPOINT" : candidate.resultId) {
            candidates.push({ next, candidate });
          }
        }
      }
      const pairs: Array<{ call: ToolCall; candidate: Step }> = [];
      const unmatched: ToolCall[] = [];
      for (const [callIndex, call] of calls.entries()) {
        const match = legacy
          ? (candidates.length === calls.length && !step.truncated ? candidates[callIndex] : undefined)
          : candidates.find(({ candidate, next }) => call.id && candidate.resultId === call.id && !consumed.has(next));
        if (match && (match.candidate.text || match.candidate.media?.length) && !match.candidate.truncated) {
          consumed.add(match.next);
          pairs.push({ call, candidate: match.candidate });
          content.push({ type: "toolCall", id: call.id, name: call.name, arguments: call.args });
        } else {
          unmatched.push(call);
        }
      }
      if (content.length) assistant(content, at, pairs.length > 0);
      for (const { call, candidate } of pairs) {
        entries.append({ type: "message", message: {
          role: "toolResult", toolCallId: call.id, toolName: call.name, timestamp: time(candidate),
          content: [...(candidate.text ? [{ type: "text", text: candidate.text }] : []), ...(candidate.media ?? [])],
          isError: Boolean(candidate.failed),
        } }, time(candidate));
      }
      for (const call of unmatched) {
        appendActivity("tool call", `${call.name} ${JSON.stringify(call.args)}\n[Result unavailable in the imported transcript]`, at);
      }
    } else if (!firstUser && step.kind === "ERROR_MESSAGE" && text) {
      appendActivity("error", text, at);
    } else if (!firstUser && step.kind !== "SYSTEM_MESSAGE" && step.kind !== "CHECKPOINT" && text) {
      appendActivity("tool output", text, at);
    }
  }
  return entries.jsonl();
}

function readTranscriptSteps(raw: string, strict: boolean) {
  const records = parseJsonl(raw, () => {
    if (strict) throw refused("transcript", "The Antigravity transcript contains a broken record.");
    return "stop";
  }, strict) as TranscriptRow[];
  const steps: Step[] = [];
  for (const row of records) {
    if (!Number.isSafeInteger(row.step_index) || typeof row.type !== "string") {
      if (strict) throw refused("transcript", "The Antigravity transcript contains an unrecognized step.");
      continue;
    }
    const last = steps.at(-1);
    if (last && row.step_index < last.idx) {
      if (strict) throw refused("transcript", "The older transcript contains overlapping history and its current conversation cannot be identified.");
      while (steps.length && steps.at(-1)!.idx > row.step_index) steps.pop();
    }
    if (steps.at(-1)?.idx === row.step_index) steps.pop();
    steps.push(transcriptStep(row));
  }
  return steps;
}

export function readAntigravityHistory(source: ImportDiscoveredSession, parts: SourceReadParts) {
  const path = source.sourceStore!;
  const steps = path.endsWith(".db") ? readDatabase(path, source.sourceSessionId, false).steps
    : readTranscriptSteps(readFileSync(path, "utf8"), false);
  const rows = new SourceHistoryRows(parts);
  for (const step of steps) {
    const at = step.time ?? source.createdAt;
    if (step.checkpoint) continue;
    if (step.kind === "USER_INPUT") {
      rows.message(step.idx, at, "user", step.text ?? "");
      if (step.media?.length) rows.attachment(step.idx, at, "user");
    }
    else if (step.kind === "PLANNER_RESPONSE" || step.kind === "FINISH") {
      rows.message(step.idx, at, "assistant", step.text ?? "", step.thinking);
      if (step.media?.length) rows.attachment(step.idx, at, "assistant");
      for (const call of step.calls ?? []) rows.call(step.idx, at, call.id, call.name, call.args);
    } else if (step.resultId || (step.text && !["SYSTEM_MESSAGE", "ERROR_MESSAGE", "CHECKPOINT"].includes(step.kind))) {
      rows.result(step.idx, at, step.resultId ?? "", step.text ?? "", step.failed, step.kind);
    }
  }
  return rows.rows;
}

export function preflightAntigravitySession(source: ImportDiscoveredSession): ImportPreflight {
  const path = source.sourceStore;
  if (!path) throw refused("conversation", "The saved Antigravity conversation is unavailable.");
  const legacy = !path.endsWith(".db");
  try {
    const version = sourceStat(path).version;
    const readLog = () => {
      const raw = readFileSync(path, "utf8");
      return { raw, steps: readTranscriptSteps(raw, true) };
    };
    const { steps, raw } = legacy ? readLog() : readDatabase(path, source.sourceSessionId);
    if (sourceStat(path).version !== version) throw refused("conversation", "Antigravity wrote to this conversation during import. Run Import check again.");
    if (!steps.some((step) => step.kind === "USER_INPUT" && (step.text?.trim() || step.media?.length)) ||
        !steps.some((step) => ["PLANNER_RESPONSE", "FINISH"].includes(step.kind) &&
          (step.text?.trim() || step.thinking?.trim() || step.calls?.length || step.media?.length))) {
      throw refused("conversation", "The saved history does not contain both a user message and recoverable assistant activity.");
    }
    const piSessionJsonl = projectSteps(steps, source, legacy);
    parseSessionEntries(piSessionJsonl);
    return {
      piSessionJsonl, sourceVersion: version,
      sourceFingerprint: createHash("sha256").update(raw).digest("hex"),
      transformations: [
        "Antigravity imports the recoverable conversation. Source steps are saved separately; subagent trajectories and unsupported attachments do not become active Alt Theory history.",
        ...(steps.some((step) => step.checkpoint) ? [
          "Source compaction detected: completed Antigravity checkpoints define the continuation context.",
        ] : []),
        ...(legacy ? ["This older Antigravity conversation uses its saved transcript, which can contain truncated text and tool output."] : []),
      ],
      sourceContextFiles: [{ filename: legacy ? "antigravity-transcript.jsonl" : "antigravity-steps.jsonl", content: raw }],
    };
  } catch (error) {
    if (error instanceof ImportRefusalError) throw error;
    throw refused("conversation", "The saved Antigravity history could not be read in a supported format.");
  }
}
