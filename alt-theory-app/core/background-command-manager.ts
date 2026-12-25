import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, openSync, readSync, closeSync, statSync, type WriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import type { BashOperations, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type {
  BackgroundCommandOutputSlice,
  BackgroundCommandSnapshot,
  BackgroundCommandStatus,
} from "../shared/background-commands.js";
import type { CommandOutputLifecycle } from "./command-output-lifecycle.js";

export const COMMAND_MANAGE_TOOL = "command_manage";

/** Default wait window before handing control back to the model while the command continues. */
export const DEFAULT_YIELD_MS = 10_000;
/** Default max bytes returned in one incremental output slice. */
export const DEFAULT_READ_SLICE_BYTES = 16 * 1024;
/** Rolling in-memory tail buffer kept per command for quick previews. */
const TAIL_BUFFER_BYTES = 32 * 1024;
/** Maximum completed commands kept in memory for lookup. */
const MAX_FINISHED_HISTORY = 200;

export interface StartManagedCommandOptions {
  sessionId: string;
  toolCallId?: string;
  shell: "bash" | "powershell";
  command: string;
  /** Actual command string passed to operations.exec (e.g. with commandPrefix applied). */
  effectiveCommand: string;
  cwd: string;
  operations: BashOperations;
  /** Wait window before yielding control back (ms). 0 yields immediately after launch. */
  yieldMs?: number;
  /** Hard kill timeout in seconds (passed to operations.exec). */
  timeout?: number;
  /** Caller abort signal (only aborts the command if fired BEFORE yield). */
  signal?: AbortSignal;
  /** Streaming partial output callback during the initial wait window. */
  onData?: (chunk: string) => void;
}

export interface StartManagedCommandResult {
  yielded: boolean;
  snapshot: BackgroundCommandSnapshot;
  output: string;
  truncated: boolean;
  wallTimeSeconds: number;
}

export type BackgroundCommandEvent =
  | { type: "updated"; command: BackgroundCommandSnapshot }
  | { type: "completed"; command: BackgroundCommandSnapshot };

interface ManagedCommandRecord {
  snapshot: BackgroundCommandSnapshot;
  abortController: AbortController;
  logPath: string;
  logStream: WriteStream | null;
  logStreamClosed: Promise<void>;
  resolveLogClosed: () => void;
  tailChunks: Buffer[];
  tailBytes: number;
  agentReadOffset: number;
  donePromise: Promise<void>;
  waiters: Set<() => void>;
  dataWaiters: Set<() => void>;
  stoppedByUser: boolean;
  lastBroadcastAt: number;
}

function makeCommandId(): string {
  return `cmd_${randomBytes(4).toString("hex")}`;
}

function makeOwnedLogPath(shell: "bash" | "powershell", tempDir: string): string {
  const prefix = shell === "powershell" ? "pi-powershell" : "pi-bash";
  return join(tempDir, `${prefix}-${randomBytes(8).toString("hex")}.log`);
}

function lastNonEmptyLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed) return trimmed.length > 200 ? `${trimmed.slice(0, 197)}...` : trimmed;
  }
  return undefined;
}

function trimTailText(buf: Buffer, maxBytes: number): { text: string; truncated: boolean } {
  if (buf.length <= maxBytes) {
    return { text: buf.toString("utf8"), truncated: false };
  }
  const sliced = buf.subarray(buf.length - maxBytes);
  return { text: sliced.toString("utf8"), truncated: true };
}

export class BackgroundCommandManager {
  private readonly records = new Map<string, ManagedCommandRecord>();
  private readonly listeners = new Set<(event: BackgroundCommandEvent) => void>();
  private readonly outputLifecycle?: CommandOutputLifecycle;
  private readonly tempDir: string;

  constructor(options: { outputLifecycle?: CommandOutputLifecycle; tempDir?: string } = {}) {
    this.outputLifecycle = options.outputLifecycle;
    this.tempDir = options.tempDir ?? tmpdir();
  }

  subscribe(listener: (event: BackgroundCommandEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: BackgroundCommandEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Listener errors must never disrupt command lifecycle.
      }
    }
  }

  private cloneSnapshot(record: ManagedCommandRecord): BackgroundCommandSnapshot {
    return { ...record.snapshot };
  }

  private notifyWaiters(record: ManagedCommandRecord, finished: boolean): void {
    for (const wake of record.dataWaiters) wake();
    record.dataWaiters.clear();
    if (finished) {
      for (const wake of record.waiters) wake();
      record.waiters.clear();
    }
  }

  private compactTail(record: ManagedCommandRecord): Buffer {
    if (record.tailChunks.length === 0) return Buffer.alloc(0);
    const combined = record.tailChunks.length === 1
      ? record.tailChunks[0]
      : Buffer.concat(record.tailChunks);
    if (combined.length <= TAIL_BUFFER_BYTES) {
      record.tailChunks = [combined];
      record.tailBytes = combined.length;
      return combined;
    }
    const sliced = Buffer.from(combined.subarray(combined.length - TAIL_BUFFER_BYTES));
    record.tailChunks = [sliced];
    record.tailBytes = sliced.length;
    return sliced;
  }

  private pushChunk(record: ManagedCommandRecord, data: Buffer): void {
    if (data.length === 0) return;
    record.snapshot.totalBytes += data.length;
    record.snapshot.updatedAt = Date.now();
    if (record.logStream) {
      try {
        record.logStream.write(data);
      } catch {
        // Ignore stream write errors if closing.
      }
    }
    record.tailChunks.push(Buffer.from(data));
    record.tailBytes += data.length;
    if (record.tailBytes > TAIL_BUFFER_BYTES * 2) {
      this.compactTail(record);
    }
    const text = data.toString("utf8");
    const last = lastNonEmptyLine(text);
    if (last) record.snapshot.lastLine = last;
    const tail = this.compactTail(record);
    record.snapshot.tailPreview = tail.subarray(Math.max(0, tail.length - 4096)).toString("utf8");
    this.notifyWaiters(record, false);
    if (record.snapshot.yielded && Date.now() - record.lastBroadcastAt >= 400) {
      record.lastBroadcastAt = Date.now();
      this.emit({ type: "updated", command: this.cloneSnapshot(record) });
    }
  }

  private pruneFinished(): void {
    const finished = Array.from(this.records.values())
      .filter((r) => r.snapshot.status !== "running")
      .sort((a, b) => (a.snapshot.endedAt ?? a.snapshot.updatedAt) - (b.snapshot.endedAt ?? b.snapshot.updatedAt));
    while (finished.length > MAX_FINISHED_HISTORY) {
      const oldest = finished.shift();
      if (oldest) this.records.delete(oldest.snapshot.id);
    }
  }

  async startCommand(options: StartManagedCommandOptions): Promise<StartManagedCommandResult> {
    if (options.signal?.aborted) {
      throw new Error("Command aborted");
    }

    const id = makeCommandId();
    const logPath = makeOwnedLogPath(options.shell, this.tempDir);
    const now = Date.now();
    const abortController = new AbortController();

    let resolveLogClosed = () => {};
    const logStreamClosed = new Promise<void>((resolve) => {
      resolveLogClosed = resolve;
    });
    const logStream = createWriteStream(logPath, { flags: "a" });
    logStream.on("close", () => resolveLogClosed());
    logStream.on("error", () => resolveLogClosed());
    this.outputLifecycle?.markActive(logPath);

    const record: ManagedCommandRecord = {
      snapshot: {
        id,
        sessionId: options.sessionId,
        toolCallId: options.toolCallId,
        shell: options.shell,
        command: options.command,
        cwd: options.cwd,
        status: "running",
        startedAt: now,
        updatedAt: now,
        totalBytes: 0,
        fullOutputPath: logPath,
        yielded: false,
      },
      abortController,
      logPath,
      logStream,
      logStreamClosed,
      resolveLogClosed,
      tailChunks: [],
      tailBytes: 0,
      agentReadOffset: 0,
      donePromise: Promise.resolve(),
      waiters: new Set(),
      dataWaiters: new Set(),
      stoppedByUser: false,
      lastBroadcastAt: 0,
    };

    this.records.set(id, record);

    let settled = false;
    let preYieldAborted = false;
    let resolveExecDone = () => {};
    record.donePromise = new Promise<void>((resolve) => {
      resolveExecDone = resolve;
    });

    const onCallerAbort = () => {
      if (record.snapshot.yielded || settled) return;
      preYieldAborted = true;
      record.stoppedByUser = true;
      abortController.abort();
    };
    const yieldMs = options.yieldMs === undefined
      ? DEFAULT_YIELD_MS
      : Math.max(0, Math.floor(options.yieldMs));

    if (options.signal && yieldMs > 0) {
      options.signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const finishLogStream = async () => {
      const stream = record.logStream;
      record.logStream = null;
      if (stream) {
        try {
          stream.end();
        } catch {
          record.resolveLogClosed();
        }
        await Promise.race([
          record.logStreamClosed,
          new Promise<void>((resolve) => setTimeout(resolve, 1000)),
        ]);
      }
      this.outputLifecycle?.markFinished(logPath);
    };

    // Start the underlying process immediately so it is registered and running
    // before we decide whether to wait or yield.
    void (async () => {
      try {
        const execResult = await options.operations.exec(
          options.effectiveCommand,
          options.cwd,
          {
            timeout: options.timeout,
            signal: abortController.signal,
            onData: (chunk) => {
              this.pushChunk(record, chunk);
              if (!record.snapshot.yielded && options.onData) {
                try {
                  options.onData(chunk.toString("utf8"));
                } catch {
                  // Ignore UI update callback errors.
                }
              }
            },
          },
        );
        settled = true;
        record.snapshot.exitCode = execResult.exitCode;
        record.snapshot.endedAt = Date.now();
        record.snapshot.updatedAt = record.snapshot.endedAt;
        if (record.stoppedByUser) {
          record.snapshot.status = "stopped";
        } else if (execResult.exitCode === 0) {
          record.snapshot.status = "completed";
        } else {
          record.snapshot.status = "failed";
        }
      } catch (err) {
        settled = true;
        const message = err instanceof Error ? err.message : String(err);
        record.snapshot.endedAt = Date.now();
        record.snapshot.updatedAt = record.snapshot.endedAt;
        if (record.stoppedByUser || /aborted/i.test(message)) {
          record.snapshot.status = "stopped";
          record.snapshot.error = message;
        } else {
          record.snapshot.status = "failed";
          record.snapshot.error = message;
        }
      } finally {
        await finishLogStream();
        this.notifyWaiters(record, true);
        resolveExecDone();
        this.pruneFinished();
        if (record.snapshot.yielded) {
          this.emit({ type: "completed", command: this.cloneSnapshot(record) });
        }
      }
    })();

    // Wait up to yieldMs for natural completion (or immediate yield when yieldMs === 0).
    if (yieldMs > 0) {
      await new Promise<void>((resolve) => {
        if (settled) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          record.waiters.delete(onDone);
          resolve();
        }, yieldMs);
        timer.unref?.();
        const onDone = () => {
          clearTimeout(timer);
          resolve();
        };
        record.waiters.add(onDone);
      });
    }

    // Detach caller's abort signal now: if the command is still running, Alt Theory owns it.
    if (options.signal) {
      options.signal.removeEventListener("abort", onCallerAbort);
    }

    if (preYieldAborted) {
      await record.donePromise;
      throw new Error("Command aborted");
    }

    const wallTimeSeconds = Math.max(0, (Date.now() - now) / 1000);
    const tail = this.compactTail(record);
    const { text, truncated } = trimTailText(tail, DEFAULT_READ_SLICE_BYTES);
    // Advance agent read cursor past what is already returned in the initial response.
    record.agentReadOffset = record.snapshot.totalBytes;

    if (!settled) {
      record.snapshot.yielded = true;
      record.lastBroadcastAt = Date.now();
      this.emit({ type: "updated", command: this.cloneSnapshot(record) });
      return {
        yielded: true,
        snapshot: this.cloneSnapshot(record),
        output: text,
        truncated: truncated || record.snapshot.totalBytes > tail.length,
        wallTimeSeconds,
      };
    }

    await record.donePromise;
    return {
      yielded: false,
      snapshot: this.cloneSnapshot(record),
      output: text,
      truncated: truncated || record.snapshot.totalBytes > tail.length,
      wallTimeSeconds,
    };
  }

  list(sessionId?: string): BackgroundCommandSnapshot[] {
    const items = Array.from(this.records.values())
      .filter((r) => (!sessionId || r.snapshot.sessionId === sessionId) && r.snapshot.yielded)
      .sort((a, b) => b.snapshot.startedAt - a.snapshot.startedAt)
      .map((r) => this.cloneSnapshot(r));
    return items;
  }

  get(commandId: string): BackgroundCommandSnapshot | undefined {
    const record = this.records.get(commandId);
    return record ? this.cloneSnapshot(record) : undefined;
  }

  findByToolCallId(toolCallId: string): BackgroundCommandSnapshot | undefined {
    for (const record of this.records.values()) {
      if (record.snapshot.toolCallId === toolCallId) {
        return this.cloneSnapshot(record);
      }
    }
    return undefined;
  }

  activeCount(sessionId?: string): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.snapshot.status === "running" && record.snapshot.yielded) {
        if (!sessionId || record.snapshot.sessionId === sessionId) count++;
      }
    }
    return count;
  }

  readOutput(
    commandId: string,
    options: { offset?: number; maxBytes?: number; fromCursor?: boolean } = {},
  ): BackgroundCommandOutputSlice | undefined {
    const record = this.records.get(commandId);
    if (!record) return undefined;

    const maxBytes = Math.max(256, Math.min(256 * 1024, options.maxBytes ?? DEFAULT_READ_SLICE_BYTES));
    const startOffset = options.offset !== undefined
      ? Math.max(0, Math.floor(options.offset))
      : options.fromCursor
        ? record.agentReadOffset
        : 0;

    let fileSize = record.snapshot.totalBytes;
    let output = "";
    let nextOffset = startOffset;

    if (existsSync(record.logPath)) {
      try {
        const stat = statSync(record.logPath);
        fileSize = Math.max(fileSize, stat.size);
        if (startOffset < stat.size) {
          const toRead = Math.min(maxBytes, stat.size - startOffset);
          const buf = Buffer.allocUnsafe(toRead);
          const fd = openSync(record.logPath, "r");
          try {
            const bytesRead = readSync(fd, buf, 0, toRead, startOffset);
            output = buf.subarray(0, bytesRead).toString("utf8");
            nextOffset = startOffset + bytesRead;
          } finally {
            closeSync(fd);
          }
        }
      } catch {
        // Fallback to in-memory tail preview if file cannot be read.
        output = record.snapshot.tailPreview ?? "";
        nextOffset = record.snapshot.totalBytes;
      }
    } else if (startOffset < record.snapshot.totalBytes) {
      output = record.snapshot.tailPreview ?? "";
      nextOffset = record.snapshot.totalBytes;
    }

    if (options.fromCursor || options.offset === undefined) {
      record.agentReadOffset = Math.max(record.agentReadOffset, nextOffset);
    }

    return {
      id: record.snapshot.id,
      status: record.snapshot.status,
      exitCode: record.snapshot.exitCode,
      offset: startOffset,
      nextOffset,
      totalBytes: fileSize,
      output,
      hasMore: nextOffset < fileSize,
      fullOutputPath: record.logPath,
    };
  }

  async wait(
    commandId: string,
    options: { waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<{ snapshot: BackgroundCommandSnapshot; slice: BackgroundCommandOutputSlice } | undefined> {
    const record = this.records.get(commandId);
    if (!record) return undefined;

    const waitMs = Math.max(0, Math.min(60_000, Math.floor(options.waitMs ?? 10_000)));
    if (record.snapshot.status === "running" && waitMs > 0) {
      const initialBytes = record.snapshot.totalBytes;
      // Wait until the command finishes or timeout elapses (if no new output yet, wait for finish or timeout).
      await new Promise<void>((resolve) => {
        if (record.snapshot.status !== "running" || options.signal?.aborted) {
          resolve();
          return;
        }
        const cleanup = () => {
          clearTimeout(timer);
          record.waiters.delete(onFinish);
          options.signal?.removeEventListener("abort", onAbort);
        };
        const onFinish = () => {
          cleanup();
          resolve();
        };
        const onAbort = () => {
          cleanup();
          resolve();
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve();
        }, waitMs);
        timer.unref?.();
        record.waiters.add(onFinish);
        options.signal?.addEventListener("abort", onAbort, { once: true });
      });
      void initialBytes;
    }

    const slice = this.readOutput(commandId, { fromCursor: true })!;
    return { snapshot: this.cloneSnapshot(record), slice };
  }

  async stop(commandId: string): Promise<{ snapshot: BackgroundCommandSnapshot; slice: BackgroundCommandOutputSlice } | undefined> {
    const record = this.records.get(commandId);
    if (!record) return undefined;

    if (record.snapshot.status === "running") {
      record.stoppedByUser = true;
      record.abortController.abort();
      await Promise.race([
        record.donePromise,
        new Promise<void>((resolve) => setTimeout(resolve, 3500)),
      ]);
      if (record.snapshot.status === "running") {
        record.snapshot.status = "stopped";
        record.snapshot.endedAt = Date.now();
        record.snapshot.updatedAt = record.snapshot.endedAt;
        this.emit({ type: "completed", command: this.cloneSnapshot(record) });
      }
    }

    const slice = this.readOutput(commandId, { fromCursor: true })!;
    return { snapshot: this.cloneSnapshot(record), slice };
  }

  async stopSession(sessionId: string): Promise<number> {
    const running = Array.from(this.records.values()).filter(
      (r) => r.snapshot.sessionId === sessionId && r.snapshot.status === "running",
    );
    if (running.length === 0) return 0;
    await Promise.allSettled(running.map((r) => this.stop(r.snapshot.id)));
    return running.length;
  }

  async shutdownAll(): Promise<void> {
    const running = Array.from(this.records.values()).filter((r) => r.snapshot.status === "running");
    if (running.length === 0) return;
    for (const record of running) {
      record.stoppedByUser = true;
      record.abortController.abort();
    }
    await Promise.race([
      Promise.allSettled(running.map((r) => r.donePromise)),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]);
    const endedAt = Date.now();
    for (const record of running) {
      if (record.snapshot.status === "running") {
        record.snapshot.status = "stopped";
        record.snapshot.endedAt = endedAt;
        record.snapshot.updatedAt = endedAt;
        this.emit({ type: "completed", command: this.cloneSnapshot(record) });
      }
    }
  }
}

const commandManageSchema = Type.Object({
  action: Type.Union([
    Type.Literal("list"),
    Type.Literal("status"),
    Type.Literal("output"),
    Type.Literal("wait"),
    Type.Literal("stop"),
  ], {
    description: "Action to perform on managed background commands: list, status, output, wait, or stop.",
  }),
  commandId: Type.Optional(Type.String({
    description: "Managed background command ID (required for status, output, wait, stop).",
  })),
  offset: Type.Optional(Type.Number({
    description: "Optional byte offset for action='output'. Omit to read incrementally from the last cursor.",
  })),
  maxBytes: Type.Optional(Type.Number({
    description: "Optional max bytes to read for action='output' (default 16384).",
  })),
  waitMs: Type.Optional(Type.Number({
    description: "Optional wait duration in milliseconds for action='wait' (default 10000, max 60000).",
  })),
});

function formatDuration(startedAt: number, endedAt?: number): string {
  const sec = Math.max(0, ((endedAt ?? Date.now()) - startedAt) / 1000);
  return `${sec.toFixed(1)}s`;
}

export interface CommandManageToolOptions {
  /**
   * Session access predicate aligned with agent management relationships:
   * defaults to own session only, and allows lead agents to inspect/stop
   * commands belonging to their delegated subagents.
   */
  canManageSession?: (targetSessionId: string) => boolean;
}

export function createCommandManageTool(
  manager: BackgroundCommandManager,
  sessionId: string,
  options: CommandManageToolOptions = {},
): ToolDefinition<typeof commandManageSchema, Record<string, unknown>> {
  const canAccess = (targetSessionId: string): boolean =>
    targetSessionId === sessionId || options.canManageSession?.(targetSessionId) === true;

  const requireAccessibleCommand = (commandId: string): BackgroundCommandSnapshot => {
    const snap = manager.get(commandId);
    if (!snap || !canAccess(snap.sessionId)) {
      throw new Error(`Unknown background command: ${commandId}`);
    }
    return snap;
  };

  return {
    name: COMMAND_MANAGE_TOOL,
    label: "Manage background command",
    description:
      "Inspect, read incremental output from, wait for, or stop background shell commands started in this conversation (or its delegated subagents).",
    promptSnippet: "Check status, read output, wait for, or stop background commands",
    parameters: commandManageSchema,
    async execute(_toolCallId, params, signal) {
      if (params.action === "list") {
        const items = manager.list().filter((item) => canAccess(item.sessionId));
        if (items.length === 0) {
          return {
            content: [{ type: "text", text: "No background commands in this conversation." }],
            details: { action: "list", commands: [] },
          };
        }
        const lines = items.map((item) => {
          const exitPart = item.exitCode !== undefined && item.exitCode !== null ? ` exit=${item.exitCode}` : "";
          const sessionPart = item.sessionId !== sessionId ? ` session=${item.sessionId}` : "";
          return `- ${item.id} [${item.status}${exitPart}${sessionPart}, ${formatDuration(item.startedAt, item.endedAt)}] ${item.command}`;
        });
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          details: { action: "list", commands: items },
        };
      }

      const commandId = params.commandId?.trim();
      if (!commandId) {
        throw new Error(`commandId is required for action "${params.action}".`);
      }

      if (params.action === "status") {
        const snap = requireAccessibleCommand(commandId);
        const exitPart = snap.exitCode !== undefined && snap.exitCode !== null ? `\nExit code: ${snap.exitCode}` : "";
        const errPart = snap.error ? `\nError: ${snap.error}` : "";
        const preview = snap.lastLine ? `\nLatest output: ${snap.lastLine}` : "";
        return {
          content: [{
            type: "text",
            text: `Command ${snap.id} (${snap.status}, ${formatDuration(snap.startedAt, snap.endedAt)}, ${snap.totalBytes} bytes)${exitPart}${errPart}${preview}\nFull output: ${snap.fullOutputPath ?? "unavailable"}`,
          }],
          details: { action: "status", backgroundCommandId: snap.id, command: snap },
        };
      }

      if (params.action === "output") {
        requireAccessibleCommand(commandId);
        const slice = manager.readOutput(commandId, {
          offset: params.offset,
          maxBytes: params.maxBytes,
          fromCursor: params.offset === undefined,
        });
        if (!slice) throw new Error(`Unknown background command: ${commandId}`);
        const header = `[${slice.id} · ${slice.status}${slice.exitCode !== undefined && slice.exitCode !== null ? ` · exit ${slice.exitCode}` : ""} · bytes ${slice.offset}..${slice.nextOffset}/${slice.totalBytes}${slice.hasMore ? " (more available)" : ""}]`;
        const body = slice.output || "(no new output)";
        return {
          content: [{ type: "text", text: `${header}\n${body}` }],
          details: { action: "output", backgroundCommandId: slice.id, slice },
        };
      }

      if (params.action === "wait") {
        requireAccessibleCommand(commandId);
        const res = await manager.wait(commandId, { waitMs: params.waitMs, signal });
        if (!res) throw new Error(`Unknown background command: ${commandId}`);
        const { snapshot, slice } = res;
        const header = `[${snapshot.id} · ${snapshot.status}${snapshot.exitCode !== undefined && snapshot.exitCode !== null ? ` · exit ${snapshot.exitCode}` : ""} · ${formatDuration(snapshot.startedAt, snapshot.endedAt)}]`;
        const body = slice.output || (snapshot.status === "running" ? "(still running; no new output)" : "(no additional output)");
        return {
          content: [{ type: "text", text: `${header}\n${body}` }],
          details: { action: "wait", backgroundCommandId: snapshot.id, command: snapshot, slice },
        };
      }

      if (params.action === "stop") {
        requireAccessibleCommand(commandId);
        const res = await manager.stop(commandId);
        if (!res) throw new Error(`Unknown background command: ${commandId}`);
        const { snapshot, slice } = res;
        const header = `Stopped command ${snapshot.id} (${snapshot.status}, ${formatDuration(snapshot.startedAt, snapshot.endedAt)}).`;
        const body = slice.output ? `\n${slice.output}` : "";
        return {
          content: [{ type: "text", text: `${header}${body}` }],
          details: { action: "stop", backgroundCommandId: snapshot.id, command: snapshot, slice },
        };
      }

      throw new Error(`Unsupported command_manage action: ${String(params.action)}`);
    },
  };
}
