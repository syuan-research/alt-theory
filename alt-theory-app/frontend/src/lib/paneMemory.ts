import { useCallback, useSyncExternalStore } from "react";
import { onEvictSessions } from "./sessionEviction";

/**
 * View state that must outlive its component (Owner 2026-09-03): the right
 * pane unmounts on collapse, rail switch and child open, and every
 * `useState` inside it forgot the tree position, the open view mode, the
 * filters. Backed by one reactive app-lifetime map with per-key subscriptions,
 * so concurrent readers of the same key (e.g. ChangesPanel, OpenFileReader,
 * and CenterFile sharing `${sessionId}:changes:groups`) stay in sync.
 * In memory only — nothing survives a restart.
 */
const memory = new Map<string, unknown>();
const keyListeners = new Map<string, Set<() => void>>();

function subscribeKey(key: string, listener: () => void): () => void {
  let set = keyListeners.get(key);
  if (!set) {
    set = new Set();
    keyListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) keyListeners.delete(key);
  };
}

function notifyKey(key: string): void {
  const set = keyListeners.get(key);
  if (!set) return;
  for (const listener of set) listener();
}

/** True when a pane-memory key belongs to any deleted session id.
 *  Matches both `${id}:...` prefixes and embedded `:${id}:` segments
 *  (e.g. `chats:conversation:${id}:scroll`, `records:record:${id}:...`). */
function keyBelongsToSession(key: string, sessionId: string): boolean {
  return key.startsWith(`${sessionId}:`) || key.includes(`:${sessionId}:`);
}

export function usePaneMemory<T>(
  key: string,
  initial: T | (() => T),
): [T, (next: T | ((prev: T) => T)) => void] {
  if (!memory.has(key)) {
    memory.set(key, typeof initial === "function" ? (initial as () => T)() : initial);
  }
  const subscribe = useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  const snapshot = useCallback(() => {
    if (!memory.has(key)) {
      memory.set(key, typeof initial === "function" ? (initial as () => T)() : initial);
    }
    return memory.get(key) as T;
    // `initial` is intentionally only a fallback when the key is absent or evicted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const value = useSyncExternalStore(subscribe, snapshot);

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const prev = memory.get(key) as T;
      const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      if (Object.is(resolved, prev)) return;
      memory.set(key, resolved);
      notifyKey(key);
    },
    [key],
  );
  return [value, set];
}

/** Plain read/write for non-React callers (scroll handlers, shared loaders). */
export const paneMemory = {
  get: <T,>(key: string): T | undefined => memory.get(key) as T | undefined,
  set: (key: string, value: unknown): void => {
    if (memory.has(key) && Object.is(memory.get(key), value)) return;
    memory.set(key, value);
    notifyKey(key);
  },
  delete: (key: string): void => {
    if (!memory.delete(key)) return;
    notifyKey(key);
  },
  subscribe: subscribeKey,
  /** Deleted conversations take their view state with them. */
  forgetSessions: (sessionIds: string[]): void => {
    if (sessionIds.length === 0) return;
    for (const key of [...memory.keys()]) {
      if (sessionIds.some((id) => keyBelongsToSession(key, id))) {
        memory.delete(key);
        notifyKey(key);
      }
    }
  },
};

onEvictSessions((sessionIds) => paneMemory.forgetSessions(sessionIds));
