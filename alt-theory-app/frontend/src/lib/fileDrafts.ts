import { useCallback, useSyncExternalStore } from "react";
import type { FileContent } from "./fileContent";
import { onEvictSessions } from "./sessionEviction";

/**
 * Unsaved editor text and optimistic disk versions (owner ruling 2026-09-28;
 * ADR-0007): edits save themselves a second after typing stops, and at once
 * on blur, Ctrl+S, leaving the file, or pagehide. Both draft text and the
 * last known disk version (`base`, used for 409 conflict checks) live here,
 * keyed by session + root + path, so rename and delete keep them in lockstep.
 * Memory only: an app restart drops everything that could not be flushed.
 */
const drafts = new Map<string, string>();
/** The disk version each file's next write expects (409 when it moved). */
const bases = new Map<string, FileContent>();
const readOnlyViews = new Map<string, FileContent>();
const conflicts = new Set<string>();
const listeners = new Map<string, Set<() => void>>();
/** One write chain per file, so writes land in typing order. */
const writing = new Map<string, Promise<unknown>>();
/** Active editor flush callbacks for immediate save on pagehide. */
const pagehideFlushers = new Map<string, Set<() => void>>();

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushFileDraftsOnPagehide);
}

export function draftKey(
  sessionId: string | null,
  root: string,
  path: string
): string {
  return `${sessionId ?? ""}|${root}|${path}`;
}

export function getDraft(key: string): string | null {
  return drafts.get(key) ?? null;
}

export function setDraft(key: string, value: string): void {
  if (drafts.get(key) === value) return;
  drafts.set(key, value);
  notify(key);
}

export function clearDraft(key: string): void {
  const changed = drafts.delete(key);
  if (conflicts.delete(key) || changed) notify(key);
}

export function getFileBase(key: string): FileContent | undefined {
  return bases.get(key);
}

export function setFileBase(key: string, file: FileContent): void {
  const clearedReadOnly = readOnlyViews.delete(key);
  const previous = bases.get(key);
  if (!clearedReadOnly && previous && previous.updatedAt === file.updatedAt && previous.content === file.content &&
      previous.folderPath === file.folderPath && previous.editable === file.editable &&
      previous.readOnlyReason === file.readOnlyReason && previous.size === file.size && previous.path === file.path) return;
  bases.set(key, file);
  notify(key);
}

export function getFileView(key: string): FileContent | undefined {
  return readOnlyViews.get(key) ?? getFileBase(key);
}

/** A read-only preview can coexist with a parked draft without rebasing it. */
export function acceptFileLoad(key: string, loaded: FileContent, before: FileContent | undefined): void {
  if (getFileBase(key) !== before) return;
  if (!drafts.has(key) || !before) {
    setFileBase(key, loaded);
  } else if (!loaded.editable) {
    readOnlyViews.set(key, loaded);
    notify(key);
  } else if (readOnlyViews.delete(key)) {
    notify(key);
  }
}

export function hasFileConflict(key: string): boolean {
  return conflicts.has(key);
}

export function setFileConflict(key: string): void {
  if (conflicts.has(key)) return;
  conflicts.add(key);
  notify(key);
}

function notify(key: string) {
  listeners.get(key)?.forEach((listener) => listener());
}

export function subscribeFileDraft(key: string, listener: () => void): () => void {
  const set = listeners.get(key) ?? new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(key) === set) {
      listeners.delete(key);
      if (!drafts.has(key)) {
        bases.delete(key);
        readOnlyViews.delete(key);
      }
    }
  };
}

export function useFileDraft(key: string) {
  const subscribe = useCallback((listener: () => void) => subscribeFileDraft(key, listener), [key]);
  const file = useSyncExternalStore(subscribe, useCallback(() => getFileView(key), [key]));
  const draft = useSyncExternalStore(subscribe, useCallback(() => getDraft(key), [key]));
  const conflict = useSyncExternalStore(subscribe, useCallback(() => hasFileConflict(key), [key]));
  return { file, draft, conflict };
}

export function shouldRefreshFile(visible: boolean, finished: boolean, becameVisible: boolean): boolean {
  return visible && (finished || becameVisible);
}

/** Ignore a read that raced a save, another read, or new unsaved typing. */
export async function refreshFile(
  key: string,
  load: () => Promise<FileContent>,
  isCurrent: () => boolean,
): Promise<void> {
  await afterWrites(key);
  if (!isCurrent() || getDraft(key) !== null) return;
  const before = getFileBase(key);
  const loaded = await load();
  if (!isCurrent() || getFileBase(key) !== before || getDraft(key) !== null) return;
  // The textarea may have LF while a saved file retains CRLF on disk.
  if (before && getFileView(key) === before && before.updatedAt !== null && before.updatedAt === loaded.updatedAt &&
      before.folderPath === loaded.folderPath && before.editable === loaded.editable &&
      before.readOnlyReason === loaded.readOnlyReason) return;
  setFileBase(key, loaded);
}

/** Move a file's cached draft and disk base version when the file is renamed. */
export function remapFileDraft(fromKey: string, toKey: string): void {
  if (fromKey === toKey) return;
  const text = drafts.get(fromKey);
  if (text !== undefined) {
    drafts.delete(fromKey);
    drafts.set(toKey, text);
  }
  readOnlyViews.delete(fromKey);
  if (conflicts.delete(fromKey)) conflicts.add(toKey);
  const base = bases.get(fromKey);
  if (base !== undefined) {
    bases.delete(fromKey);
    bases.set(toKey, base);
  }
  notify(fromKey);
  notify(toKey);
}

export function flushFileDraftsOnPagehide(): void {
  for (const [key, flushers] of pagehideFlushers) {
    if (!drafts.has(key)) continue;
    for (const flush of flushers) {
      try { flush(); } catch { /* The other files can still be saved. */ }
    }
  }
}

export function hasOpenFileEditor(key: string): boolean {
  return pagehideFlushers.has(key);
}

/** Register an active editor's flush trigger so pending debounced edits save on pagehide. */
export function registerPagehideFlush(key: string, flush: () => void): () => void {
  const flushers = pagehideFlushers.get(key) ?? new Set();
  flushers.add(flush);
  pagehideFlushers.set(key, flushers);
  return () => {
    flushers.delete(flush);
    if (!flushers.size && pagehideFlushers.get(key) === flushers) pagehideFlushers.delete(key);
  };
}

/** Drop drafts and disk versions owned by deleted conversations. */
export function evictSessionFileDrafts(sessionIds: string[]): void {
  if (sessionIds.length === 0) return;
  const matches = (key: string) => sessionIds.some((id) => key.startsWith(`${id}|`));
  for (const key of [...drafts.keys()]) {
    if (matches(key)) clearDraft(key);
  }
  for (const key of [...bases.keys()]) {
    if (matches(key)) {
      bases.delete(key);
      readOnlyViews.delete(key);
      notify(key);
    }
  }
  for (const key of [...pagehideFlushers.keys()]) {
    if (matches(key)) pagehideFlushers.delete(key);
  }
}

onEvictSessions(evictSessionFileDrafts);

/** Settles once every write queued for the key has; a load waits on this
 *  so it never reads the disk from before our own write. */
export function afterWrites(key: string): Promise<unknown> {
  return (writing.get(key) ?? Promise.resolve()).catch(() => undefined);
}

/** Write the key's current draft once every earlier write for the key has
 *  settled. Resolves null when there is nothing to write; on success the
 *  draft clears unless newer text arrived during the write; on failure it
 *  stays (the caller shows why; reopening retries). */
export function flushDraft<T>(
  key: string,
  write: (text: string) => Promise<T>
): Promise<{ text: string; result: T } | null> {
  const next = (writing.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const text = drafts.get(key);
      if (text === undefined) return null;
      const result = await write(text);
      if (drafts.get(key) === text) clearDraft(key);
      else if (conflicts.delete(key)) notify(key);
      if (!drafts.has(key) && !listeners.has(key)) bases.delete(key);
      return { text, result };
    });
  writing.set(key, next);
  const settle = () => {
    if (writing.get(key) === next) writing.delete(key);
  };
  next.then(settle, settle);
  return next;
}
