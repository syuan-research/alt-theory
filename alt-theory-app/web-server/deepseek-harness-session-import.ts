import { createHash } from "node:crypto";
import { SourceHistoryRows, type SourceReadParts } from "./source-history-rows.js";
import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import type { ImportDiscoveredSession, ImportPreflight } from "./session-import.js";
import { assistantMessage, importSessionEntries, ImportRefusalError } from "./session-import-shared.js";

type SourceBlock = {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  arguments?: string;
  attachment?: { name?: string; attachmentId?: string; mediaType?: string; bytes?: number };
};

type SourceMessage = {
  source?: { kind?: string; provider?: string; model?: string; compactionId?: string };
  content?: SourceBlock[];
  toolCallId?: string;
  isError?: boolean;
};

type DshEvent = {
  type: string;
  time?: number;
  surfaceOp?: "append" | { op: "replace"; startSeq: number; endSeq: number };
  data?: SourceMessage & {
    compactionId?: string;
    message?: SourceMessage;
    summary?: SourceBlock[];
    shadowedTokenCount?: number;
    title?: string;
  };
};

type Header = {
  type: "session";
  version: 4;
  id: string;
  cwd: string;
  createdAt: number;
  origin?: string;
};

type SurfaceNode = { seq: number; event: DshEvent; originalSeq: number };

const generationNames = ["session.v4.jsonl.zstd", "session.v4.jsonl"];
let previousListings = new Map<string, { revision: string; session: ImportDiscoveredSession | null }>();

function dshHome(): string {
  const configured = process.env.DSH_HOME;
  if (!configured?.trim()) return join(homedir(), ".dsh");
  if (configured === "~") return homedir();
  if (/^~[\\/]/.test(configured)) return resolve(homedir(), configured.slice(2));
  return resolve(configured);
}

function refusal(reason: string): ImportRefusalError {
  return new ImportRefusalError("DeepSeek Harness", "session-log", 1, reason);
}

function readLog(bytes: Buffer, compressed: boolean) {
  if (!compressed) return bytes.toString("utf8");
  // DSH writes one independent checksummed frame per durable append. Older
  // Node versions consume one such frame per call.
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < bytes.length;) {
    try {
      const decoded = zstdDecompressSync(bytes.subarray(offset), { info: true }) as unknown as {
        buffer: Buffer;
        engine: { bytesWritten: number };
      };
      if (!decoded.engine.bytesWritten) throw refusal("The compressed session did not advance.");
      chunks.push(decoded.buffer);
      offset += decoded.engine.bytesWritten;
    } catch (error) {
      if (chunks.length && (error as NodeJS.ErrnoException).code === "Z_BUF_ERROR") break;
      throw error;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parseLog(raw: string): { header: Header; events: DshEvent[] } {
  const lines = raw.trimEnd().split("\n");
  const header = JSON.parse(lines[0] ?? "") as Header;
  if (header?.type !== "session" || header.version !== 4 ||
      typeof header.id !== "string" || !/^[\w-]+$/.test(header.id) ||
      typeof header.cwd !== "string" || !Number.isFinite(header.createdAt)) {
    throw refusal("The session header is not a supported DeepSeek Harness V4 record.");
  }
  const events: DshEvent[] = [];
  for (let i = 1; i < lines.length; i++) {
    try {
      events.push(JSON.parse(lines[i]!) as DshEvent);
    } catch (error) {
      // A reader can see an unfinished last append while DSH is still writing.
      if (i !== lines.length - 1 || raw.endsWith("\n")) throw error;
    }
  }
  return { header, events };
}

function blocksText(blocks: SourceBlock[] | undefined): string {
  return (blocks ?? []).filter((block) => block.type === "text").map((block) => block.text ?? "").join("\n");
}

function humanMessage(event: DshEvent): boolean {
  return event.type === "user/message" && event.data?.source?.kind === "user" &&
    Boolean(event.data.content?.length);
}

async function directories(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((entry) => entry.isDirectory())
      .map((entry) => join(path, entry.name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function discoverDeepSeekHarnessSessions(
  root = defaultDeepSeekSessionsDir(),
  onSession?: (session: ImportDiscoveredSession) => void,
): Promise<ImportDiscoveredSession[]> {
  const nextListings = new Map<string, { revision: string; session: ImportDiscoveredSession | null }>();
  const sessions = new Map<string, ImportDiscoveredSession>();
  for (const project of await directories(root)) {
    for (const directory of await directories(project)) {
      for (const name of generationNames) {
        const path = join(directory, name);
        try {
          const file = await stat(path);
          if (!file.isFile()) continue;
          const revision = name + ":" + file.size + ":" + file.mtimeMs;
          const prior = previousListings.get(path);
          let session = prior?.revision === revision ? prior.session : null;
          if (prior?.revision !== revision) {
            const { header, events } = parseLog(readLog(await readFile(path), name.endsWith(".zstd")));
            const first = events.find(humanMessage);
            // Explicit forks have their own Session ID. Subagent logs and blank
            // session shells do not become duplicate conversation picker rows.
            if (header.origin !== "subagent" && first) {
              const title = events.filter((event) => event.type === "session/title").at(-1)?.data?.title;
              session = {
                sourceId: "deepseek-harness:" + header.id,
                sourceSessionId: header.id,
                sourceStore: path,
                sourceVersion: revision,
                name: title?.trim() || null,
                cwd: header.cwd,
                createdAt: new Date(header.createdAt).toISOString(),
                updatedAt: file.mtime.toISOString(),
                messageCount: null,
                preview: blocksText(first.data?.content).replace(/\s+/g, " ").trim().slice(0, 240),
              };
            }
          }
          nextListings.set(path, { revision, session });
          if (session && (sessions.get(session.sourceId)?.updatedAt ?? "") <= session.updatedAt) {
            sessions.set(session.sourceId, session);
            onSession?.(session);
          }
          break;
        } catch {
          // A disappearing, unreadable or unsupported log leaves other sessions available.
        }
      }
    }
  }
  previousListings = nextListings;
  return [...sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function defaultDeepSeekSessionsDir() {
  return join(dshHome(), "sessions");
}

function replaySurface(events: DshEvent[]): SurfaceNode[] {
  const surface: SurfaceNode[] = [];
  // V4 sequences are zero-based physical event positions after the header.
  for (const [seq, event] of events.entries()) {
    if (event.surfaceOp === "append") {
      surface.push({ seq, event, originalSeq: seq });
    } else if (event.surfaceOp?.op === "replace") {
      const { startSeq, endSeq } = event.surfaceOp;
      const start = surface.findIndex((node) => node.seq === startSeq);
      const end = surface.findIndex((node) => node.seq === endSeq);
      if (start < 0 || end < start) throw refusal("The saved session refers to a missing conversation range.");
      surface.splice(start, end - start + 1, {
        seq,
        event,
        originalSeq: start === end && event.data?.source?.kind !== "compact-checkpoint"
          ? surface[start]!.originalSeq
          : seq,
      });
    }
  }
  return surface;
}

function contentBlocks(blocks: SourceBlock[] | undefined) {
  return (blocks ?? []).flatMap<Record<string, unknown>>((block) => {
    if (block.type === "text" && typeof block.text === "string") return [{ type: "text", text: block.text }];
    if (block.type === "image" && block.attachment) {
      const { attachmentId, mediaType, bytes } = block.attachment;
      const digest = /^sha256:([a-f0-9]{64})$/.exec(attachmentId ?? "")?.[1];
      if (digest && /^image\/(png|jpeg|webp|gif)$/.test(mediaType ?? "")) {
        try {
          const image = readFileSync(join(dshHome(), "attachments", "v1", "objects", digest.slice(0, 2), digest));
          if (image.length === bytes && createHash("sha256").update(image).digest("hex") === digest) {
            return [{ type: "image", data: image.toString("base64"), mimeType: mediaType }];
          }
        } catch {
          // A moved or cleaned attachment store still leaves a named placeholder.
        }
      }
    }
    if (block.type === "image" || block.type === "file") {
      return [{ type: "text", text: "[DeepSeek Harness attachment: " + (block.attachment?.name || block.type) + "]" }];
    }
    return [];
  });
}

function toolArguments(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // Keep the requested call visible even if its argument JSON was incomplete.
  }
  return { raw };
}

function projectLog(header: Header, events: DshEvent[]) {
  const entries = importSessionEntries(header.cwd, header.createdAt);
  const toolNames = new Map<string, string>();
  const append = (event: DshEvent) => {
    const timestamp = event.time ?? header.createdAt;
    if (humanMessage(event) || event.data?.source?.kind === "compact-checkpoint") {
      const content = contentBlocks(event.data?.content);
      if (content.length) entries.append({ type: "message", message: { role: "user", content, timestamp } }, timestamp);
    } else if (event.type === "assistant/message") {
      const message = event.data?.message;
      const content = (message?.content ?? []).flatMap<Record<string, unknown>>((block) => {
        if (block.type === "reasoning" && typeof block.text === "string") return [{ type: "thinking", thinking: block.text }];
        if (block.type === "tool-call" && block.id && block.name) {
          toolNames.set(block.id, block.name);
          return [{ type: "toolCall", id: block.id, name: block.name, arguments: toolArguments(block.arguments) }];
        }
        return contentBlocks([block]);
      });
      if (content.length) entries.append({ type: "message", message: assistantMessage({
        content,
        model: message?.source?.model ?? "unknown",
        provider: message?.source?.provider ?? "deepseek-harness",
        api: "openai-completions",
        stopReason: content.some((block) => block.type === "toolCall") ? "toolUse" : "stop",
        timestamp,
      }) }, timestamp);
    } else if (event.type === "tool/result") {
      const message = event.data?.message;
      const id = message?.toolCallId;
      if (id && toolNames.has(id)) entries.append({ type: "message", message: {
        role: "toolResult", toolCallId: id, toolName: toolNames.get(id),
        content: contentBlocks(message?.content), isError: message?.isError === true, timestamp,
      } }, timestamp);
    }
  };

  const surface = replaySurface(events);
  const checkpoint = surface.reduce<SurfaceNode | undefined>((latest, node) =>
    node.event.data?.source?.kind === "compact-checkpoint" && (!latest || node.seq > latest.seq) ? node : latest, undefined);
  if (checkpoint) {
    const kept = new Set(surface.map((node) => node.originalSeq));
    // The durable append-origin messages remain visible in a full import. The
    // Pi checkpoint then limits continuation to the native summary and surface.
    for (const [seq, event] of events.entries()) {
      if (event.surfaceOp === "append" && !kept.has(seq)) append(event);
    }
    toolNames.clear();
    const compactionId = checkpoint.event.data?.source?.compactionId;
    const summaryEvent = events.filter((event) =>
      event.type === "compaction/summary" && event.data?.compactionId === compactionId).at(-1);
    const summary = blocksText(summaryEvent?.data?.summary).trim();
    entries.append({
      type: "compaction",
      summary,
      tokensBefore: summaryEvent?.data?.shadowedTokenCount ?? 0,
      details: { sourceSummaryUnavailable: !summary },
    }, checkpoint.event.time ?? header.createdAt);
  }
  for (const node of surface) {
    if (node !== checkpoint) append(node.event);
  }
  return { piSessionJsonl: entries.jsonl(), compacted: Boolean(checkpoint) };
}

export function readDeepSeekHarnessHistory(source: ImportDiscoveredSession, parts: SourceReadParts) {
  const path = source.sourceStore!;
  const { header, events } = parseLog(readLog(readFileSync(path), path.endsWith(".zstd")));
  if (header.id !== source.sourceSessionId) throw new Error("DeepSeek Harness session changed");
  const rows = new SourceHistoryRows(parts);
  const surface = replaySurface(events);
  const checkpoint = [...surface].reverse().find((node) => node.event.data?.source?.kind === "compact-checkpoint");
  const retained = new Set(surface.map((node) => node.originalSeq));
  const earlier = checkpoint ? events.flatMap((event, seq) =>
    seq < checkpoint.seq && event.surfaceOp === "append" && !retained.has(seq) ? [{ event, seq }] : []) : [];
  for (const { event, seq } of [...earlier, ...surface]) {
    const at = event.time ?? header.createdAt;
    if (humanMessage(event)) rows.message(seq, at, "user", blocksText(event.data?.content));
    else if (event.type === "assistant/message") {
      for (const block of event.data?.message?.content ?? []) {
        if (block.type === "text") rows.message(seq, at, "assistant", block.text ?? "");
        else if (block.type === "reasoning") rows.message(seq, at, "assistant", "", block.text);
        else if (block.type === "tool-call" && block.id && block.name) rows.call(seq, at, block.id, block.name, block.arguments);
      }
    } else if (event.type === "tool/result" && event.data?.message?.toolCallId) {
      const message = event.data.message;
      rows.result(seq, at, message.toolCallId!, parts.toolOutput ? blocksText(message.content) : "", message.isError);
    }
  }
  return rows.rows;
}

export function preflightDeepSeekHarnessSession(source: ImportDiscoveredSession): ImportPreflight {
  if (!source.sourceStore) throw refusal("The saved conversation is unavailable.");
  try {
    const bytes = readFileSync(source.sourceStore);
    const raw = readLog(bytes, source.sourceStore.endsWith(".zstd"));
    const { header, events } = parseLog(raw);
    if (header.id !== source.sourceSessionId || !events.some(humanMessage)) {
      throw refusal("The saved conversation changed or has no recoverable user messages.");
    }
    const { piSessionJsonl, compacted } = projectLog(header, events);
    return {
      piSessionJsonl,
      sourceVersion: source.sourceVersion,
      sourceFingerprint: createHash("sha256").update(bytes).digest("hex"),
      sourceContextFiles: [{ filename: "deepseek-harness-events.jsonl", content: raw }],
      transformations: [
        "DeepSeek Harness runtime records are saved separately.",
        ...(compacted ? ["Source compaction detected: DeepSeek Harness continuation follows its saved checkpoint."] : []),
      ],
    };
  } catch (error) {
    if (error instanceof ImportRefusalError) throw error;
    throw refusal(error instanceof Error ? error.message : String(error));
  }
}
