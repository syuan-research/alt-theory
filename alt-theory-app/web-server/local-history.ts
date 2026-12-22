import { Worker } from "node:worker_threads";
import { observeSessionCatalogChanges } from "../core/data-dir.js";
import { readAppSettings } from "./app-settings.js";
import type { ReadOptions, readConversationRows } from "./history-reading.js";
import type { HistoryQuery, HistorySearchResult } from "./local-history-index.js";
import { HISTORY_SOURCES, type HistoryRef, type HistorySession, type HistorySource } from "./history-ref.js";
import type { ImportDiscoveryArgs } from "./session-import.js";

export interface HistoryWorkerConfig {
  dataDir: string;
  locations?: Partial<ImportDiscoveryArgs>;
}

type Operation =
  | { type: "query"; query: HistoryQuery; wait: boolean; offline: boolean }
  | { type: "read"; ref: HistoryRef; options: ReadOptions };

export type HistoryWorkerRequest =
  | (Operation & { id: number; cancel?: SharedArrayBuffer })
  | { type: "configure"; external: boolean; background: boolean }
  | { type: "refresh"; sources: readonly HistorySource[]; resume: boolean }
  | { type: "dirty"; sessionIds: string[] };

export interface HistoryReadResult {
  session: HistorySession;
  view: ReturnType<typeof readConversationRows>;
}

/** Shared by the live server's callers; an offline command owns a short-lived
 * worker for the same derived index. Parsing and SQLite never block the UI loop. */
export class LocalHistory {
  private worker?: Worker;
  private nextId = 0;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private poll?: NodeJS.Timeout;
  private startTimer?: NodeJS.Timeout;
  private stopObserving?: () => void;
  private background = false;
  private closing?: Promise<number>;
  private dirty = new Set<string>();
  private dirtyTimer?: NodeJS.Timeout;

  constructor(private readonly config: HistoryWorkerConfig) {}

  private getWorker() {
    if (this.worker) return this.worker;
    const url = import.meta.url.endsWith(".ts")
      ? new URL("./local-history-worker.ts", import.meta.url)
      : new URL("../web-server/local-history-worker.js", import.meta.url);
    const worker = new Worker(url, { workerData: this.config });
    const fail = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
    };
    worker.on("error", fail);
    worker.on("exit", (code) => fail(new Error("Local history worker exited (" + code + ")")));
    worker.on("message", ({ id, value, error }) => {
      const request = this.pending.get(id);
      this.pending.delete(id);
      if (!request) return;
      if (error) request.reject(new Error(error));
      else request.resolve(value);
    });
    this.worker = worker;
    this.configure();
    return worker;
  }

  private async call<T>(operation: Operation, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const worker = this.getWorker();
    this.configure();
    const id = ++this.nextId;
    const cancel = signal && new Int32Array(new SharedArrayBuffer(4));
    let abort: () => void;
    try {
      return await new Promise<T>((resolve, reject) => {
        abort = () => {
          Atomics.store(cancel!, 0, 1);
          this.pending.delete(id);
          reject(signal!.reason);
        };
        this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
        signal?.addEventListener("abort", abort, { once: true });
        worker.postMessage({ ...operation, id, cancel: cancel?.buffer });
      });
    } finally {
      signal?.removeEventListener("abort", abort!);
      this.pending.delete(id);
    }
  }

  search(query: HistoryQuery, options: { signal?: AbortSignal; wait?: boolean; offline?: boolean } = {}) {
    return this.call<HistorySearchResult>({
      type: "query", query, wait: options.wait ?? false, offline: options.offline ?? false,
    }, options.signal);
  }

  read(ref: HistoryRef, options: ReadOptions, signal?: AbortSignal) {
    return this.call<HistoryReadResult>({ type: "read", ref, options }, signal);
  }

  configure() {
    const external = readAppSettings(this.config.dataDir).searchExternalHistory !== false;
    this.worker?.postMessage({ type: "configure", external, background: this.background });
    return external;
  }

  refresh(resume = false) {
    if (!this.background) return;
    const worker = this.getWorker();
    worker.postMessage({ type: "refresh", sources: this.configure() ? HISTORY_SOURCES : ["alt-theory"], resume });
  }

  startBackground() {
    if (this.background) return;
    this.background = true;
    this.startTimer = setTimeout(() => this.refresh(), 1800);
    this.startTimer.unref();
    this.poll = setInterval(() => this.refresh(), 45_000);
    this.poll.unref();
    this.stopObserving = observeSessionCatalogChanges(this.config.dataDir, (sessionId) => {
      this.dirty.add(sessionId);
      if (this.dirtyTimer) return;
      this.dirtyTimer = setTimeout(() => {
        this.dirtyTimer = undefined;
        this.worker?.postMessage({ type: "dirty", sessionIds: [...this.dirty] });
        this.dirty.clear();
      }, 350);
      this.dirtyTimer.unref();
    });
  }

  async close() {
    clearTimeout(this.startTimer);
    clearInterval(this.poll);
    clearTimeout(this.dirtyTimer);
    this.stopObserving?.();
    this.background = false;
    if (this.worker && !this.closing) this.closing = this.worker.terminate();
    await this.closing;
  }
}
