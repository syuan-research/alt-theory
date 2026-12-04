import { onEvictSessions } from "./sessionEviction";

/**
 * Unsaved editor text and optimistic disk versions (owner ruling 2026-09-28;
 * ADR-0007): edits save themselves a second after typing stops, and at once
 * on blur, Ctrl+S, leaving the file, or pagehide. Both draft text and the
 * last known disk version (`base`, used for 409 conflict checks) live here,
 * keyed by session + root + path, so rename and delete keep them in lockstep.
 * Memory only: an app restart drops everything that could not be flushed.
 */
export interface FileBaseVersion {
  updatedAt: string | null;
  folderPath: string | null;
}

const drafts = new Map<string, string>();
/** The disk version each file's next write expects (409 when it moved). */
const bases = new Map<string, FileBaseVersion>();
/** One write chain per file, so writes land in typing order. */
const writing = new Map<string, Promise<unknown>>();
/** Active editor flush callbacks for immediate save on pagehide. */
const pagehideFlushers = new Map<string, () => void>();

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const [key, flush] of pagehideFlushers) {
      if (drafts.has(key)) {
        try { flush(); } catch { /* ignore */ }
      }
    }
  });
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
  drafts.set(key, value);
}

export function clearDraft(key: string): void {
  drafts.delete(key);
}

export function getFileBase(key: string): FileBaseVersion | undefined {
  return bases.get(key);
}

export function hasFileBase(key: string): boolean {
  return bases.has(key);
}

export function setFileBase(key: string, version: FileBaseVersion): void {
  bases.set(key, { updatedAt: version.updatedAt, folderPath: version.folderPath });
}

/** Move a file's cached draft and disk base version when the file is renamed. */
export function remapFileDraft(fromKey: string, toKey: string): void {
  if (fromKey === toKey) return;
  const text = drafts.get(fromKey);
  if (text !== undefined) {
    drafts.delete(fromKey);
    drafts.set(toKey, text);
  }
  const base = bases.get(fromKey);
  if (base !== undefined) {
    bases.delete(fromKey);
    bases.set(toKey, base);
  }
}

/** Register an active editor's flush trigger so pending debounced edits save on pagehide. */
export function registerPagehideFlush(key: string, flush: () => void): () => void {
  pagehideFlushers.set(key, flush);
  return () => {
    if (pagehideFlushers.get(key) === flush) pagehideFlushers.delete(key);
  };
}

/** Drop drafts and disk versions owned by deleted conversations. */
export function evictSessionFileDrafts(sessionIds: string[]): void {
  if (sessionIds.length === 0) return;
  const matches = (key: string) => sessionIds.some((id) => key.startsWith(`${id}|`));
  for (const key of [...drafts.keys()]) {
    if (matches(key)) drafts.delete(key);
  }
  for (const key of [...bases.keys()]) {
    if (matches(key)) bases.delete(key);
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
      if (drafts.get(key) === text) drafts.delete(key);
      return { text, result };
    });
  writing.set(key, next);
  const settle = () => {
    if (writing.get(key) === next) writing.delete(key);
  };
  next.then(settle, settle);
  return next;
}
