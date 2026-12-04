/**
 * Drafts (M2, state-architecture plan 2026-09-24): what the user is writing
 * in a conversation — text and staged files, plus, for the new-conversation
 * draft, the settings it will be created with. One per conversation key (a
 * session id, or NEW_DRAFT), wherever the conversation is displayed.
 *
 * Lifetime: kept on this device across switching, reconnects and restarts
 * (localStorage — the browser already scopes it per server origin; the
 * scope is part of the key here). A draft ends only by being sent, or its
 * conversation being deleted or leaving the list. There is
 * no eviction: unsent text is never dropped to make room — a failed write
 * is reported instead.
 */
import { useCallback, useSyncExternalStore } from "react";
import type { NewConversationSettings } from "../api/types";

export const NEW_DRAFT = "new";

/**
 * Everything here lives as long as the draft: per conversation, on this
 * device. A new field of that lifetime is declared here and nowhere else —
 * loading, emptiness and persistence treat fields alike.
 */
export interface Draft {
  text: string;
  attachments: string[];
  /** Conversations dragged into the composer; the message names their session IDs. */
  sessions: string[];
  /** New-conversation draft only: what the user chose on that screen. */
  settings?: NewConversationSettings;
}

const EMPTY: Draft = { text: "", attachments: [], sessions: [] };
const PREFIX = "alt-theory:draft:";
const WRITE_DELAY_MS = 400;

/** null until the app has loaded: nothing is read or written before. */
let scope: string | null = null;
const drafts = new Map<string, Draft>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const failed = new Set<string>();
const globalListeners = new Set<() => void>();
const keyListeners = new Map<string, Set<() => void>>();
/** Hand-backs already taken (two windows of one conversation get each one). */
const taken = new Set<string>();

function storageKey(key: string): string {
  return `${PREFIX}${scope}:${key}`;
}

function notify(key?: string): void {
  if (key === undefined) {
    for (const listener of globalListeners) listener();
    for (const set of keyListeners.values()) {
      for (const listener of set) listener();
    }
    return;
  }
  const set = keyListeners.get(key);
  if (set) {
    for (const listener of set) listener();
  }
}

function isBlank(value: unknown): boolean {
  if (value === undefined || value === null || value === "" || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === "object" && Object.keys(value).length === 0;
}

function isEmpty(draft: Draft): boolean {
  return Object.values(draft).every(isBlank);
}

function load(key: string): Draft {
  try {
    const raw = localStorage.getItem(storageKey(key));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (!parsed || typeof parsed !== "object") return EMPTY;
    // The two fields every editor reads are made safe; the rest is as saved.
    return {
      ...parsed,
      text: typeof parsed.text === "string" ? parsed.text : "",
      attachments: Array.isArray(parsed.attachments)
        ? parsed.attachments.filter((path): path is string => typeof path === "string")
        : [],
      sessions: Array.isArray(parsed.sessions)
        ? parsed.sessions.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return EMPTY;
  }
}

function write(key: string): void {
  const timer = timers.get(key);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(key);
  if (scope === null) return;
  const draft = drafts.get(key) ?? EMPTY;
  try {
    if (isEmpty(draft)) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), JSON.stringify(draft));
    if (failed.delete(key)) notify(key);
  } catch {
    // Quota or storage off: the draft stays in memory for this run, and the
    // editor says it is not saved on this device.
    if (!failed.has(key)) {
      failed.add(key);
      notify(key);
    }
  }
}

/** Paths join the staged ones of that conversation's draft. */
export function stageInDraft(key: string, paths: string[]): void {
  updateDraft(key, (draft) => {
    const added = [...new Set(paths)].filter((path) => path && !draft.attachments.includes(path));
    return added.length ? { ...draft, attachments: [...draft.attachments, ...added] } : draft;
  });
}

export function unstageInDraft(key: string, paths: string[]): void {
  updateDraft(key, (draft) =>
    draft.attachments.some((path) => paths.includes(path))
      ? { ...draft, attachments: draft.attachments.filter((path) => !paths.includes(path)) }
      : draft,
  );
}

export function stageSessionsInDraft(key: string, sessions: string[]): void {
  updateDraft(key, (draft) => {
    const added = [...new Set(sessions)].filter((id) => id && !draft.sessions.includes(id));
    return added.length ? { ...draft, sessions: [...draft.sessions, ...added] } : draft;
  });
}

export function unstageSessionsInDraft(key: string, sessions: string[]): void {
  updateDraft(key, (draft) =>
    draft.sessions.some((id) => sessions.includes(id))
      ? { ...draft, sessions: draft.sessions.filter((id) => !sessions.includes(id)) }
      : draft,
  );
}

/** Write every pending draft now (page hide, scope change). */
export function flushDrafts(): void {
  for (const key of [...timers.keys()]) write(key);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushDrafts);
  // Another window of this app on the device saved a draft: read it again,
  // unless this window has a change of its own still to write.
  window.addEventListener("storage", (event) => {
    if (scope === null) return;
    if (event.key === null) {
      drafts.clear();
      notify();
      return;
    }
    const prefix = `${PREFIX}${scope}:`;
    if (!event.key.startsWith(prefix)) return;
    const key = event.key.slice(prefix.length);
    if (timers.has(key)) return;
    drafts.delete(key);
    notify(key);
  });
}

/** The key prefix the drafts live under (the app sets "local"). */
export function setDraftScope(next: string): void {
  if (next === scope) return;
  flushDrafts();
  scope = next;
  drafts.clear();
  failed.clear();
  notify();
}

export function draftsReady(): boolean {
  return scope !== null;
}

export function currentDraftScope(): string | null {
  return scope;
}

export function readDraft(key: string): Draft {
  if (scope === null) return EMPTY;
  let draft = drafts.get(key);
  if (!draft) {
    draft = load(key);
    drafts.set(key, draft);
  }
  return draft;
}

export function updateDraft(key: string, change: (draft: Draft) => Draft): void {
  if (scope === null) return;
  const current = readDraft(key);
  const next = change(current);
  if (next === current) return;
  drafts.set(key, next);
  const timer = timers.get(key);
  if (timer !== undefined) clearTimeout(timer);
  timers.set(key, setTimeout(() => write(key), WRITE_DELAY_MS));
  notify(key);
}

/**
 * Text joins what is typed on its own line — ahead of it for what a send
 * hands back, after it for a queued message taken back to edit; paths join
 * the staged ones.
 */
export function appendToDraft(
  key: string,
  text: string,
  paths: string[] = [],
  place: "before" | "after" = "before",
  once?: string,
): void {
  if (once) {
    if (taken.has(once)) return;
    taken.add(once);
  }
  updateDraft(key, (draft) => {
    const joined = place === "before" ? appendDraft(text, draft.text) : appendDraft(draft.text, text);
    const added = [...new Set(paths)].filter((path) => path && !draft.attachments.includes(path));
    if (joined === draft.text && !added.length) return draft;
    return { ...draft, text: joined, attachments: [...draft.attachments, ...added] };
  });
}

/** A conversation that is gone takes its draft with it (no delay). */
export function discardDraft(key: string): void {
  if (scope === null) return;
  drafts.set(key, EMPTY);
  write(key);
  notify(key);
}

/**
 * Drop the drafts of conversations no longer in the list. `listed` must be
 * the complete list of conversations. The new-conversation
 * draft always stays, and so does any draft opened this run — a list read
 * just before a conversation was created must not take its draft.
 */
export function pruneDrafts(listed: ReadonlySet<string>): void {
  if (scope === null) return;
  const prefix = `${PREFIX}${scope}:`;
  const gone: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      if (!name?.startsWith(prefix)) continue;
      const key = name.slice(prefix.length);
      if (key !== NEW_DRAFT && !listed.has(key) && !drafts.has(key)) gone.push(key);
    }
  } catch {
    return;
  }
  for (const key of gone) discardDraft(key);
}

/** The last write of this draft failed (it lives only in memory). */
export function draftUnsaved(key: string): boolean {
  return failed.has(key);
}

function subscribeGlobal(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => { globalListeners.delete(listener); };
}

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

/** Whether drafts have loaded for the current device scope (does not fire on keystrokes). */
export function useDraftReady(): boolean {
  return useSyncExternalStore(subscribeGlobal, draftsReady);
}

/**
 * Only the settings sub-object of a draft (e.g. NEW_DRAFT). Typing text keeps
 * `draft.settings` reference-equal, so callers never re-render on keystrokes.
 */
export function useDraftSettings(key: string): NewConversationSettings | undefined {
  const subscribe = useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  const snapshot = useCallback(() => readDraft(key).settings, [key]);
  return useSyncExternalStore(subscribe, snapshot);
}

/** Only the new-conversation draft's target project directory (never fires on typing). */
export function useDraftProjectDir(): string | null | undefined {
  const subscribe = useCallback((listener: () => void) => subscribeKey(NEW_DRAFT, listener), []);
  return useSyncExternalStore(subscribe, () => readDraft(NEW_DRAFT).settings?.workspacePrimaryDir);
}

/** One conversation's draft, and whether its last write failed. */
export function useDraft(key: string): { draft: Draft; saveFailed: boolean; ready: boolean } {
  const subscribe = useCallback((listener: () => void) => subscribeKey(key, listener), [key]);
  const draft = useSyncExternalStore(subscribe, useCallback(() => readDraft(key), [key]));
  const saveFailed = useSyncExternalStore(subscribe, useCallback(() => draftUnsaved(key), [key]));
  const ready = useSyncExternalStore(subscribeGlobal, draftsReady);
  return { draft, saveFailed, ready };
}

/**
 * Text recalled from the queue joins whatever is already typed, on its own
 * line; an empty side contributes nothing.
 */
export function appendDraft(current: string, text: string): string {
  return [current, text].filter((part) => part.trim()).join("\n");
}
