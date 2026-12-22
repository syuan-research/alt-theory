import { mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as yieldTurn, setTimeout as delay } from "node:timers/promises";
import { parentPort, workerData } from "node:worker_threads";
import { resolveSessionsRoot } from "../core/data-dir.js";
import { listSessionDirIds } from "./session-store.js";
import { historyKey, LocalHistoryIndex, type HistoryQuery } from "./local-history-index.js";
import {
  discoverHistorySource, documentRows, externalHistoryVersion, nativeHistoryVersion,
  readExternalHistory, readNativeHistory,
} from "./local-history-sources.js";
import type { HistorySource } from "./history-ref.js";
import { historyWatchTargets, type ImportDiscoveredSession } from "./session-import.js";
import type { HistoryWorkerConfig, HistoryWorkerRequest } from "./local-history.js";
import { HistoryWatch } from "./local-history-watch.js";
import { readConversationRows, sourceReadParts } from "./history-reading.js";

const { dataDir, locations } = workerData as HistoryWorkerConfig;
const root = join(dataDir, "cache");
mkdirSync(root, { recursive: true });
const path = join(root, "local-history-v1.sqlite");
// Only the owner reconciles sources or writes the derived index.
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

function takeWriter() {
  if (!ownsWriter && acquire()) {
    ownsWriter = true;
    versions = index.versions();
  }
  return ownsWriter;
}

type IndexJob = { id: string; version: string; item?: ImportDiscoveredSession };
type SourceState = {
  jobs: Map<string, IndexJob>;
  urgent: Set<string>;
  broken: Set<string>;
  catalog?: Map<string, ImportDiscoveredSession> | Set<string>;
  checkedAt: number;
  changed: boolean;
  unavailable: boolean;
  refresh?: Promise<void>;
  watch?: HistoryWatch;
};

const states = new Map<HistorySource, SourceState>();
const native = "alt-theory";
const dirty = new Set<string>();
const inForeground = new Map<number, readonly HistorySource[]>();
let lastRequested: readonly HistorySource[] = [];
let external = true;
let background = false;
let pumping = false;
let nativeRootTime: number | undefined;
let watchTimer: NodeJS.Timeout | undefined;
const RECONCILE_MS = 10 * 60_000;
const HOT_MS = 24 * 60 * 60_000;

function stateFor(source: HistorySource): SourceState {
  let state = states.get(source);
  if (!state) states.set(source, state = {
    jobs: new Map(), urgent: new Set(), broken: new Set(), checkedAt: 0, changed: true, unavailable: false,
  });
  return state;
}

function enqueue(source: HistorySource, id: string, version: string, item?: ImportDiscoveredSession, hot = false) {
  const current = versions.get(historyKey(source, id));
  const state = stateFor(source);
  if (current === version && !state.broken.has(id)) {
    state.jobs.delete(id);
    state.urgent.delete(id);
    return;
  }
  hot ||= current !== undefined || Boolean(item && Date.now() - Date.parse(item.updatedAt) < HOT_MS);
  state.jobs.set(id, { id, version, item });
  if (hot) state.urgent.add(id);
}

function indexOne(source: HistorySource, job: IndexJob) {
  const state = stateFor(source);
  const key = historyKey(source, job.id);
  try {
    const history = source === native ? readNativeHistory(dataDir, job.id, true)
      : readExternalHistory(source, job.item!, { searchOnly: true });
    if (history) {
      const { session, rows, notes } = history;
      const documents = [
        { kind: "title", text: session.title }, ...documentRows(rows),
        ...notes.map((note) => ({
          row: note.row, kind: note.kind,
          text: [note.note, note.kind === "bookmark" ? undefined : note.text, ...(note.tags ?? [])].filter(Boolean).join(" "),
        })),
      ];
      index.update(key, job.version, session, documents, job.item);
    } else if (versions.has(key)) index.remove([key]);
    versions.set(key, job.version);
    state.broken.delete(job.id);
  } catch {
    // SQLite stores can be between writes. Hide old hits and retry the source;
    // keep the last successful version so a retry can still apply a delta.
    state.broken.add(job.id);
  }
}

function queueChangedSources() {
  if (!background || watchTimer) return;
  watchTimer = setTimeout(() => {
    watchTimer = undefined;
    for (const [source, state] of states) {
      if (source !== native && external && state.changed) void refresh(source);
    }
  }, 2500);
  watchTimer.unref();
}

function checkSource(source: HistorySource, state: SourceState) {
  if (source === native) {
    const stamp = statSync(resolveSessionsRoot(dataDir), { throwIfNoEntry: false })?.mtimeMs;
    if (stamp !== nativeRootTime) state.changed = true;
    nativeRootTime = stamp;
  } else if (background) {
    state.watch ??= new HistoryWatch(historyWatchTargets(source, locations), () => {
      state.changed = true;
      queueChangedSources();
    });
    state.watch.connect();
  }
}

async function refresh(source: HistorySource, resume = false) {
  if (source !== native && !external || !takeWriter()) return;
  const state = stateFor(source);
  if (state.refresh) return state.refresh;
  const age = Date.now() - state.checkedAt;
  try { checkSource(source, state); } catch {
    state.checkedAt = Date.now();
    state.changed = false;
    state.unavailable = true;
    return;
  }
  const interval = !background || resume ? 2000 : state.watch?.unreliable ? 45_000 : RECONCILE_MS;
  if (!state.changed && age < interval) return;
  if (age < 600) { queueChangedSources(); return; }
  state.changed = false;
  state.refresh = (async () => {
    await yieldTurn();
    try {
      if (source === native) {
        const ids = listSessionDirIds(dataDir);
        state.catalog = new Set(ids);
        for (let start = 0; start < ids.length; start += 32) {
          for (const id of ids.slice(start, start + 32)) {
            try { enqueue(source, id, nativeHistoryVersion(dataDir, id)); }
            catch { state.broken.add(id); }
          }
          await yieldTurn();
          void pump();
        }
      } else {
        const previous = state.catalog instanceof Map ? [...state.catalog.values()] : index.locators(source);
        const discovered = new Map(previous.map((item) => [item.sourceSessionId, item]));
        state.catalog = discovered;
        const seen = new Map<string, ImportDiscoveredSession>();
        const accept = (item: ImportDiscoveredSession) => {
          if (!external) return;
          const id = item.sourceSessionId;
          const previous = seen.get(id);
          if (!previous || item.updatedAt >= previous.updatedAt) {
            seen.set(id, item);
            discovered.set(id, item);
            enqueue(source, id, externalHistoryVersion(item), item);
            void pump();
          }
        };
        const sessions = await discoverHistorySource(dataDir, source, {
          ...locations, previousHistory: previous, onHistorySession: accept,
        });
        if (!external) return;
        state.catalog = sessions;
        for (const item of sessions.values()) accept(item);
      }
      const current = state.catalog;
      const gone: string[] = [];
      for (const key of versions.keys()) {
        const [owner, id] = JSON.parse(key) as [HistorySource, string];
        if (owner === source && !current?.has(id)) gone.push(key);
      }
      index.remove(gone);
      for (const key of gone) versions.delete(key);
      for (const id of state.jobs.keys()) if (!current?.has(id)) {
        state.jobs.delete(id);
        state.urgent.delete(id);
      }
      for (const id of state.broken) if (!current?.has(id)) state.broken.delete(id);
      state.unavailable = false;
    } catch {
      state.unavailable = true;
    } finally {
      state.checkedAt = Date.now();
    }
  })();
  try { await state.refresh; } finally { state.refresh = undefined; }
}

function nextJob(): [HistorySource, IndexJob] | undefined {
  const preferred = [...new Set([...Array.from(inForeground.values()).reverse().flat(), ...lastRequested])];
  const allowed = (source: HistorySource) => external || source === native;
  // Look for newly changed conversations before an older backlog, with the
  // current front-end or CLI scope first on every iteration.
  for (const sources of [preferred.filter(allowed), [...states.keys()].filter(allowed)]) {
    for (const hot of [true, false]) {
      for (const source of sources) {
        const state = stateFor(source);
        const first = hot ? state.urgent.values().next().value : state.jobs.keys().next().value;
        if (first !== undefined) return [source, state.jobs.get(first)!];
      }
    }
  }
}

async function pump() {
  if (pumping || !ownsWriter) return;
  pumping = true;
  try {
    for (;;) {
      await yieldTurn();
      for (const id of dirty) {
        dirty.delete(id);
        try {
          enqueue(native, id, nativeHistoryVersion(dataDir, id), undefined, true);
          const catalog = stateFor(native).catalog;
          if (catalog instanceof Set) catalog.add(id);
        } catch { stateFor(native).broken.add(id); }
      }
      const next = nextJob();
      if (!next) break;
      const [source, job] = next;
      const state = stateFor(source);
      state.jobs.delete(job.id);
      state.urgent.delete(job.id);
      indexOne(source, job);
      worked.set(source, (worked.get(source) ?? 0) + 1);
      await delay(4);
    }
  } finally { pumping = false; }
}
const worked = new Map<HistorySource, number>();

function coverage(sources: readonly HistorySource[]) {
  let discovered = 0;
  let unreadable = 0;
  let pending = Boolean(sources.length && !ownsWriter);
  const unavailableSources: HistorySource[] = [];
  for (const source of sources) {
    const state = stateFor(source);
    discovered += state.catalog?.size ?? 0;
    unreadable += state.broken.size;
    pending ||= Boolean(state.refresh || state.changed || !state.checkedAt || state.jobs.size || source === native && dirty.size);
    if (state.unavailable) unavailableSources.push(source);
  }
  return { discovered, unreadable, pending, unavailableSources };
}

function staleWithin(sources: readonly HistorySource[]) {
  const stale = new Set<string>();
  for (const source of sources) {
    const state = stateFor(source);
    for (const id of state.jobs.keys()) stale.add(historyKey(source, id));
    for (const id of state.broken) stale.add(historyKey(source, id));
    if (source === native) for (const id of dirty) stale.add(historyKey(source, id));
  }
  return stale;
}

async function query(request: Extract<HistoryWorkerRequest, { type: "query" }>, cancelled: () => boolean) {
  const input = request.query;
  const sources = input.sources.filter((source) => source === native || external);
  while (!ownsWriter && sources.length && !cancelled()) {
    if (takeWriter()) break;
    if (!request.wait) break;
    await delay(100);
  }
  inForeground.set(request.id, sources);
  lastRequested = sources;
  try {
    const allowed = input.nativeIds && new Set(input.nativeIds);
    const focused = sources.length === 1 && sources[0] === native && input.sessionIds
      ? [...new Set(input.sessionIds)].filter((id) => !allowed || allowed.has(id)) : undefined;
    const snapshot = (selected: readonly HistorySource[]) => {
      if (!focused || !ownsWriter) return coverage(selected);
      const state = stateFor(native);
      const unreadable = focused.filter((id) => state.broken.has(id)).length;
      const pending = focused.filter((id) => state.jobs.has(id) || dirty.has(id)).length;
      return { discovered: focused.length, unreadable, pending: pending > 0, unavailableSources: [] };
    };
    if (ownsWriter && !cancelled()) {
      if (focused) {
        for (const id of focused) {
          try { enqueue(native, id, nativeHistoryVersion(dataDir, id), undefined, true); }
          catch { stateFor(native).broken.add(id); }
        }
      } else {
        for (const source of sources) void refresh(source);
      }
      const workCount = () => sources.reduce((count, source) => count + (worked.get(source) ?? 0), 0);
      const before = workCount();
      const deadline = Date.now() + (request.offline ? 450 : 240);
      void pump();
      while (!cancelled() && snapshot(sources.filter((source) => source === native || external)).pending &&
          (request.wait || Date.now() < deadline ||
            request.offline && workCount() === before && sources.some((source) => stateFor(source).jobs.size))) {
        await delay(12);
        if (!focused) for (const source of sources) {
          const state = stateFor(source);
          if (state.changed && !state.refresh && Date.now() - state.checkedAt >= 600) void refresh(source);
        }
      }
    }
    const enabled = sources.filter((source) => source === native || external);
    const disabledSources = input.sources.filter((source) => !enabled.includes(source));
    const stale = staleWithin(enabled);
    const status = snapshot(enabled);
    const indexed = index.indexedCount(enabled, stale, focused);
    return {
      ...index.search({ ...input, sources: enabled }, stale, cancelled),
      coverage: { ...status, indexed, discovered: Math.max(status.discovered, indexed),
        ...(disabledSources.length ? { disabledSources } : {}) },
    };
  } finally { inForeground.delete(request.id); }
}

async function read(request: Extract<HistoryWorkerRequest, { type: "read" }>) {
  const { source, sessionId } = request.ref;
  if (source === "alt-theory") {
    const history = readNativeHistory(dataDir, sessionId);
    if (!history) throw new Error("Unknown conversation " + sessionId);
    return { session: history.session, view: readConversationRows(dataDir, sessionId, request.options, history.rows) };
  }
  if (!external) throw new Error("Search other apps' local conversations is turned off in Settings.");
  const fromCatalog = stateFor(source).catalog;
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
      clearTimeout(watchTimer);
      watchTimer = undefined;
      for (const [source, state] of states) {
        if (source === native) continue;
        state.jobs.clear();
        state.urgent.clear();
        state.watch?.close();
        state.watch = undefined;
        state.changed = true;
      }
    }
    return;
  }
  if (request.type === "refresh") {
    for (const source of request.sources) {
      if (source !== "alt-theory" && !external) continue;
      await refresh(source, request.resume);
      if (background) void pump();
    }
    return;
  }
  if (request.type === "dirty") {
    for (const id of request.sessionIds) dirty.add(id);
    if (background) void pump();
    return;
  }
  try {
    const cancelled = () => request.cancel ? Atomics.load(new Int32Array(request.cancel), 0) !== 0 : false;
    const value = request.type === "query" ? await query(request, cancelled) : await read(request);
    if (!cancelled()) parentPort!.postMessage({ id: request.id, value });
  } catch (error) {
    parentPort!.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
});
