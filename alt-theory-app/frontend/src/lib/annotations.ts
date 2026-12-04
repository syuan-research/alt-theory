import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  fetchSessionAnnotations,
  patchSessionMarks,
  saveBookmark,
  type NodeBookmark,
  type SessionAnnotations,
  type TextMark,
} from "@/api/sessions";
import { onEvictSessions } from "@/lib/sessionEviction";

/**
 * Unified per-session annotation store over `records/marks.json` (both node
 * bookmarks and text reader marks).
 *
 * - Auto-loads on first subscription (`useSessionAnnotations`), so center and
 *   right-pane conversations always see bookmarks and marks identically.
 * - Uses per-session listeners (no cross-session fan-out).
 * - Serializes writes per session and rolls back optimistic mark edits on error.
 * - Exposes a `committedVersion` counter that advances ONLY after the server
 *   write commits, eliminating the MarksPanel PUT-vs-GET stale-read race.
 */

const EMPTY: SessionAnnotations = { bookmarks: [], marks: [] };

const snapshots = new Map<string, SessionAnnotations>();
const loading = new Map<string, Promise<SessionAnnotations>>();
const saving = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
const commitListeners = new Set<() => void>();
let committedVersion = 0;

function notifySession(sessionId: string): void {
  listeners.get(sessionId)?.forEach((listener) => listener());
}

function notifyCommitted(): void {
  committedVersion += 1;
  commitListeners.forEach((listener) => listener());
}

function setSnapshot(sessionId: string, next: SessionAnnotations): void {
  snapshots.set(sessionId, next);
  notifySession(sessionId);
}

export function annotationsOf(sessionId: string | null): SessionAnnotations {
  return (sessionId && snapshots.get(sessionId)) || EMPTY;
}

export function subscribeSessionAnnotations(sessionId: string, listener: () => void): () => void {
  let set = listeners.get(sessionId);
  if (!set) {
    set = new Set();
    listeners.set(sessionId, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(sessionId);
  };
}

/** Load (and coalesce) one session's bookmarks + reader marks. */
export function loadAnnotations(sessionId: string): Promise<SessionAnnotations> {
  const cached = snapshots.get(sessionId);
  if (cached) return Promise.resolve(cached);
  let pending = loading.get(sessionId);
  if (!pending) {
    pending = fetchSessionAnnotations(sessionId)
      .then((data) => {
        setSnapshot(sessionId, data);
        return data;
      })
      .finally(() => loading.delete(sessionId));
    loading.set(sessionId, pending);
  }
  return pending;
}

/** Reactive per-session bookmarks & reader marks; auto-loads on first mount. */
export function useSessionAnnotations(sessionId: string | null): SessionAnnotations {
  useEffect(() => {
    if (sessionId) void loadAnnotations(sessionId).catch(() => undefined);
  }, [sessionId]);

  const subscribe = useCallback(
    (listener: () => void) => (sessionId ? subscribeSessionAnnotations(sessionId, listener) : () => undefined),
    [sessionId],
  );
  const snapshot = useCallback(() => annotationsOf(sessionId), [sessionId]);
  return useSyncExternalStore(subscribe, snapshot);
}

/** Monotonic version incremented only after a bookmark or mark write lands on the server. */
export function useAnnotationsCommitted(): number {
  return useSyncExternalStore(
    (listener) => {
      commitListeners.add(listener);
      return () => { commitListeners.delete(listener); };
    },
    () => committedVersion,
  );
}

/** Serialize bookmark writes so concurrent edits never hide each other's corner markers. */
export function setBookmark(
  sessionId: string,
  row: string,
  note: string | null,
  patch?: { tags?: string[]; flagged?: boolean },
): Promise<NodeBookmark[]> {
  const next = (saving.get(sessionId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const current = await loadAnnotations(sessionId);
      const bookmarks = await saveBookmark(sessionId, row, note, patch);
      setSnapshot(sessionId, { ...current, bookmarks });
      notifyCommitted();
      return bookmarks;
    });
  saving.set(sessionId, next);
  return next;
}

/**
 * Item-level reader-mark mutation: applies optimistically for instant visual
 * feedback, persists via `PATCH /marks` inside the per-session write queue,
 * reconciles with server truth, and rolls back if the request fails.
 */
export function mutateMarks(
  sessionId: string,
  ops: { upsert?: TextMark[]; removeIds?: string[] },
): Promise<TextMark[]> {
  const next = (saving.get(sessionId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const before = await loadAnnotations(sessionId);
      const removeSet = new Set(ops.removeIds ?? []);
      const byId = new Map<string, TextMark>();
      for (const mark of before.marks) {
        if (!removeSet.has(mark.id)) byId.set(mark.id, mark);
      }
      for (const mark of ops.upsert ?? []) {
        if (!removeSet.has(mark.id)) byId.set(mark.id, mark);
      }
      setSnapshot(sessionId, { ...before, marks: [...byId.values()] });
      try {
        const marks = await patchSessionMarks(sessionId, ops);
        const latest = snapshots.get(sessionId) ?? before;
        setSnapshot(sessionId, { ...latest, marks });
        notifyCommitted();
        return marks;
      } catch (error) {
        setSnapshot(sessionId, before);
        throw error;
      }
    });
  saving.set(sessionId, next);
  return next;
}

export function evictAnnotations(sessionIds: readonly string[]): void {
  let evicted = false;
  for (const id of sessionIds) {
    if (snapshots.delete(id)) {
      evicted = true;
      notifySession(id);
    }
    loading.delete(id);
    saving.delete(id);
  }
  if (evicted) notifyCommitted();
}

onEvictSessions(evictAnnotations);
