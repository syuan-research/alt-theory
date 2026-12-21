import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as yieldTurn, setTimeout as delay } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";
import { listSessionDirIds } from "./session-store.js";
import { historyKey, LocalHistoryIndex, type HistoryQuery } from "./local-history-index.js";
import {
  discoverHistorySource, documentRows, externalHistoryVersion, nativeHistoryVersion,
  readExternalHistory, readNativeHistory,
} from "./local-history-sources.js";
import type { HistorySource } from "./history-ref.js";
import type { ImportDiscoveredSession } from "./session-import.js";
import type { HistoryWorkerConfig, HistoryWorkerRequest } from "./local-history.js";
import { readConversationRows, sourceReadParts } from "./history-reading.js";

const { dataDir, locations } = workerData as HistoryWorkerConfig;
const root = join(dataDir, "cache");
mkdirSync(root, { recursive: true });
const path = join(root, "local-history-v1.sqlite");
// Another offline CLI can query a growing cache. Only its current owner may
// index, prune, or rebuild it. SQLite releases the lease on process exit.
const lease = new DatabaseSync(join(root, "local-history-writer.sqlite"));
function acquire() {
  try { lease.exec("BEGIN IMMEDIATE"); return true; } catch { return false; }
}
let ownsWriter = acquire();
let index: LocalHistoryIndex;
try {
  index = new LocalHistoryIndex(path);
} catch (error) {
  const sqliteError = error as { errcode?: number };
  if (!ownsWriter || ![11, 26].includes((sqliteError.errcode ?? 0) & 255)) throw error;
  for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
  index = new LocalHistoryIndex(path);
}
let versions = index.versions();
const catalogs = new Map<HistorySource, Map<string, ImportDiscoveredSession> | Set<string>>();
const refreshed = new Map<HistorySource, number>();
const refreshing = new Map<HistorySource, Promise<void>>();
const unavailable = new Set<HistorySource>();
const failures = new Map<HistorySource, Set<string>>();
const dirty = new Set<string>();
const queued = new Map<string, { source: HistorySource; id: string; version: string; item?: ImportDiscoveredSession }>();
let external = true;
let background = false;
let pumping = false;

type IndexJob = { source: HistorySource; id: string; version: string; item?: ImportDiscoveredSession };

function enqueue(source: HistorySource, id: string, version: string, item?: ImportDiscoveredSession) {
  const key = historyKey(source, id);
  if (versions.get(key) !== version) queued.set(key, { source, id, version, item });
}

function indexOne(key: string, job: IndexJob) {
  const broken = failures.get(job.source) ?? new Set<string>();
  failures.set(job.source, broken);
  try {
    const history = job.source === "alt-theory" ? readNativeHistory(dataDir, job.id, true)
      : readExternalHistory(job.source, job.item!, { searchOnly: true });
    if (history) {
      const { session, rows, notes } = history;
      const documents = [
        { kind: "title", text: session.title }, ...documentRows(rows),
        ...notes.map((note) => ({
          row: note.row, kind: note.kind,
          text: [note.note, note.kind === "bookmark" ? undefined : note.text, ...(note.tags ?? [])].filter(Boolean).join(" "),
        })),
      ];
      index.replace(key, job.version, session, documents, job.item);
    } else if (versions.has(key)) index.remove([key]);
    versions.set(key, job.version);
    broken.delete(job.id);
  } catch {
    if (versions.has(key)) index.remove([key]);
    versions.delete(key);
    broken.add(job.id);
  }
}

async function refresh(source: HistorySource) {
  const ongoing = refreshing.get(source);
  if (ongoing) return ongoing;
  if (Date.now() - (refreshed.get(source) ?? 0) < 2000) return;
  const task = (async () => {
    if (!ownsWriter) return;
    try {
      const active = new Set<string>();
      const broken = new Set<string>();
      if (source === "alt-theory") {
        const ids = listSessionDirIds(dataDir);
        catalogs.set(source, new Set(ids));
        for (let start = 0; start < ids.length; start += 32) {
          for (const id of ids.slice(start, start + 32)) {
            active.add(historyKey(source, id));
            try { enqueue(source, id, nativeHistoryVersion(dataDir, id)); }
            catch { broken.add(id); }
          }
          await yieldTurn();
        }
      } else {
        const sessions = await discoverHistorySource(dataDir, source, locations);
        if (!external) return;
        catalogs.set(source, sessions);
        for (const [id, item] of sessions) {
          active.add(historyKey(source, id));
          enqueue(source, id, externalHistoryVersion(item), item);
        }
      }
      const gone = [...new Set([...versions.keys(), ...queued.keys()])].filter((key) =>
        (JSON.parse(key) as string[])[0] === source && !active.has(key));
      index.remove(gone);
      for (const key of gone) { versions.delete(key); queued.delete(key); }
      failures.set(source, broken);
      unavailable.delete(source);
    } catch {
      unavailable.add(source);
    } finally {
      refreshed.set(source, Date.now());
    }
  })();
  refreshing.set(source, task);
  try { await task; } finally { refreshing.delete(source); }
}

async function pump(sources: readonly HistorySource[]) {
  if (pumping || !ownsWriter) return;
  pumping = true;
  try {
    // Let foreground requests run between conversations, including on a cold cache.
    while (dirty.size || queued.size) {
      await yieldTurn();
      for (const id of dirty) {
        dirty.delete(id);
        try { enqueue("alt-theory", id, nativeHistoryVersion(dataDir, id)); }
        catch { /* a transient filesystem failure is retried on discovery */ }
      }
      let next = queued.entries().next().value;
      for (const entry of queued) {
        if (sources.includes(entry[1].source)) { next = entry; break; }
      }
      if (!next) break;
      const [key, job] = next;
      queued.delete(key);
      if (job.source !== "alt-theory" && !external) continue;
      indexOne(key, job);
      // An initial build is background work so queries and the rest of the
      // application also get CPU time on smaller machines.
      await delay(4);
    }
  } finally { pumping = false; }
}

function coverage(sources: readonly HistorySource[]) {
  const discovered = sources.reduce((sum, source) => sum + (catalogs.get(source)?.size ?? 0), 0);
  const unreadable = sources.reduce((sum, source) => sum + (failures.get(source)?.size ?? 0), 0);
  const pendingCount = [...queued.values()].filter((job) => sources.includes(job.source)).length;
  const unavailableSources = sources.filter((source) => unavailable.has(source));
  return {
    discovered, unreadable, indexed: Math.max(0, discovered - pendingCount - unreadable),
    pending: !ownsWriter || pendingCount > 0 || sources.some((source) => refreshing.has(source) || !refreshed.has(source)),
    unavailableSources,
  };
}

async function query(input: HistoryQuery, cancelled: () => boolean, wait: boolean) {
  const sources = input.sources.filter((source) => source === "alt-theory" || external);
  if (!ownsWriter && acquire()) { ownsWriter = true; versions = index.versions(); }
  if (ownsWriter && sources.length === 1 && sources[0] === "alt-theory" && input.sessionIds) {
    const ids = [...new Set(input.sessionIds)].filter((id) => !input.nativeIds || input.nativeIds.includes(id));
    const unavailable = new Set<string>();
    let processed = 0;
    for (const id of ids) {
      if (cancelled()) break;
      const key = historyKey("alt-theory", id);
      try {
        const version = nativeHistoryVersion(dataDir, id);
        if (versions.get(key) !== version) indexOne(key, { source: "alt-theory", id, version });
        queued.delete(key);
        dirty.delete(id);
        if (!versions.has(key)) unavailable.add(key);
      } catch { unavailable.add(key); }
      processed++;
      await yieldTurn();
    }
    return {
      ...index.search(input, unavailable, cancelled),
      coverage: { discovered: ids.length, indexed: processed - unavailable.size, unreadable: unavailable.size,
        pending: processed < ids.length, unavailableSources: [] },
    };
  }
  if (ownsWriter && sources.length && !cancelled()) {
    const update = Promise.all(sources.map(async (source) => {
      await refresh(source);
      void pump(sources);
    }));
    // Giving discovery a bounded head start makes fresh conversations
    // searchable without requiring the rest of a cold index to finish.
    const deadline = Date.now() + 240;
    while (!cancelled() && coverage(sources).pending && (wait || Date.now() < deadline)) {
      await delay(12);
    }
    if (wait && !cancelled()) await update;
  }
  const enabledSources = sources.filter((source) => source === "alt-theory" || external);
  const stale = new Set(queued.keys());
  for (const id of dirty) stale.add(historyKey("alt-theory", id));
  const disabledSources = input.sources.filter((source) => !enabledSources.includes(source));
  return {
    ...index.search({ ...input, sources: enabledSources }, stale, cancelled),
    coverage: { ...coverage(enabledSources), ...(disabledSources.length ? { disabledSources } : {}) },
  };
}

async function read(request: Extract<HistoryWorkerRequest, { type: "read" }>) {
  const { source, sessionId } = request.ref;
  if (source === "alt-theory") {
    const history = readNativeHistory(dataDir, sessionId);
    if (!history) throw new Error("Unknown conversation " + sessionId);
    return { session: history.session, view: readConversationRows(dataDir, sessionId, request.options, history.rows) };
  }
  if (!external) throw new Error("Search other apps' local conversations is turned off in Settings.");
  const fromCatalog = catalogs.get(source);
  const detail = sourceReadParts(request.options);
  let item = fromCatalog instanceof Map ? fromCatalog.get(sessionId) : index.locator(source, sessionId);
  let history;
  if (item) {
    try { history = readExternalHistory(source, item, detail); } catch { /* resolve moved or replaced stores again */ }
  }
  if (!history) {
    item = (await discoverHistorySource(dataDir, source, locations)).get(sessionId);
    if (!external) throw new Error("Search other apps' local conversations is turned off in Settings.");
    if (!item) throw new Error(`No ${source} conversation ${sessionId}.`);
    history = readExternalHistory(source, item, detail);
  }
  return { session: history.session, view: readConversationRows(dataDir, sessionId, request.options, history.rows, []) };
}

parentPort!.on("message", async (request: HistoryWorkerRequest) => {
  if (request.type === "configure") {
    external = request.external;
    background = request.background;
    if (!external) {
      for (const [key, job] of queued) if (job.source !== "alt-theory") queued.delete(key);
      for (const source of refreshed.keys()) if (source !== "alt-theory") refreshed.delete(source);
    }
    return;
  }
  if (request.type === "refresh") {
    for (const source of request.sources) {
      if (source !== "alt-theory" && !external) continue;
      await refresh(source);
      if (background) void pump(request.sources);
    }
    return;
  }
  if (request.type === "dirty") {
    dirty.add(request.sessionId);
    if (background) void pump(["alt-theory"]);
    return;
  }
  try {
    const cancelled = () => request.cancel ? Atomics.load(new Int32Array(request.cancel), 0) !== 0 : false;
    const value = request.type === "query" ? await query(request.query, cancelled, request.wait) : await read(request);
    if (!cancelled()) parentPort!.postMessage({ id: request.id, value });
  } catch (error) {
    parentPort!.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
});
