import type { ListActivity } from "../api/types";
import {
  fetchComposerSuggestion,
  type ComposerSuggestionPreferences,
  type ComposerSuggestionResponse,
  type ComposerSuggestionUsage,
} from "../api/suggestions";

export type SuggestionRecordStatus = "ready" | "dismissed" | "accepted" | "empty";

export interface SuggestionRecord {
  status: SuggestionRecordStatus;
  suggestion?: string;
  updatedAt: number;
}

export interface InFlightSuggestion {
  replyId: string;
  controller: AbortController;
  manual: boolean;
}

export type SuggestionFetcher = typeof fetchComposerSuggestion;

const STORAGE_KEY = "alt-composer-suggestions-v1";
const MAX_STORED_RECORDS = 120;

let hydrated = false;
const records = new Map<string, SuggestionRecord>();
const pendingAutoSessions = new Set<string>();
const inFlightBySession = new Map<string, InFlightSuggestion>();
const manualVisibleReplies = new Set<string>();
const usageByReply = new Map<string, ComposerSuggestionUsage | null>();
const listeners = new Set<() => void>();
let storeVersion = 0;

function replyKey(sessionId: string, replyId: string): string {
  return `${sessionId}:${replyId}`;
}

function emit(): void {
  storeVersion += 1;
  for (const listener of listeners) listener();
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return;
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as Partial<SuggestionRecord>;
      if (
        entry.status !== "ready" &&
        entry.status !== "dismissed" &&
        entry.status !== "accepted" &&
        entry.status !== "empty"
      ) {
        continue;
      }
      if (entry.status === "ready" && (typeof entry.suggestion !== "string" || !entry.suggestion.trim())) {
        continue;
      }
      records.set(key, {
        status: entry.status,
        ...(entry.status === "ready" ? { suggestion: entry.suggestion } : {}),
        updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
      });
    }
    trimRecords();
  } catch {
    /* ignore storage errors */
  }
}

function trimRecords(): void {
  while (records.size > MAX_STORED_RECORDS) {
    const oldest = records.keys().next().value;
    if (oldest === undefined) break;
    records.delete(oldest);
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    const out: Record<string, SuggestionRecord> = {};
    for (const [key, value] of records.entries()) out[key] = value;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    /* ignore quota/privacy errors */
  }
}

function writeRecord(key: string, record: SuggestionRecord): void {
  hydrate();
  if (records.has(key)) records.delete(key);
  records.set(key, record);
  trimRecords();
  persist();
}

export function subscribeSuggestionStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSuggestionStoreVersion(): number {
  return storeVersion;
}

export function getSuggestionRecord(sessionId: string, replyId: string): SuggestionRecord | null {
  hydrate();
  return records.get(replyKey(sessionId, replyId)) ?? null;
}

export function getSuggestionUsage(sessionId: string, replyId: string): ComposerSuggestionUsage | null {
  return usageByReply.get(replyKey(sessionId, replyId)) ?? null;
}

export function getInFlightSuggestion(sessionId: string, replyId: string): { manual: boolean } | null {
  const entry = inFlightBySession.get(sessionId);
  if (!entry || entry.replyId !== replyId) return null;
  return { manual: entry.manual };
}

export function isReplyManuallyVisible(sessionId: string, replyId: string): boolean {
  return manualVisibleReplies.has(replyKey(sessionId, replyId));
}

export function hasPendingAutoSuggestion(sessionId: string): boolean {
  return pendingAutoSessions.has(sessionId);
}

/** Abort any in-flight suggestion request for a specific session (never affects other sessions). */
export function abortSessionSuggestion(sessionId: string): void {
  const existing = inFlightBySession.get(sessionId);
  if (!existing) return;
  inFlightBySession.delete(sessionId);
  existing.controller.abort();
  emit();
}

/**
 * Mark a session as having completed a turn in this app session (foreground or background).
 * Does not trigger network requests immediately; the suggestion runs when the user views
 * this session and the composer is idle.
 */
export function markSessionTurnCompleted(sessionId: string): void {
  if (!sessionId) return;
  if (pendingAutoSessions.has(sessionId)) return;
  pendingAutoSessions.add(sessionId);
  emit();
}

/**
 * Bridge from global list activity transitions (`AppProvider` / `stepActivity`):
 * - `running -> idle`: arms auto-suggestion for that session (supports background completion).
 * - `* -> running`: clears pending auto-trigger and aborts stale in-flight request for that session.
 * - `* -> failed | awaiting-approval`: clears pending auto-trigger.
 */
export function applySessionActivityToSuggestions(
  sessionId: string,
  before: ListActivity,
  now: ListActivity,
): void {
  if (!sessionId) return;
  if (before === "running" && now === "idle") {
    markSessionTurnCompleted(sessionId);
    return;
  }
  if (now === "running") {
    const hadPending = pendingAutoSessions.delete(sessionId);
    const hadInFlight = inFlightBySession.has(sessionId);
    if (hadInFlight) {
      abortSessionSuggestion(sessionId);
    } else if (hadPending) {
      emit();
    }
    return;
  }
  if (now === "failed" || now === "awaiting-approval") {
    if (pendingAutoSessions.delete(sessionId)) emit();
  }
}

export function evaluateAutoSuggestionEligibility(params: {
  sessionId: string | null;
  latestReplyId: string | null;
  enabled: boolean;
  composerIdle: boolean;
  isRunning: boolean;
  hasPendingApproval: boolean;
  hasPendingQuestion: boolean;
}): boolean {
  const {
    sessionId,
    latestReplyId,
    enabled,
    composerIdle,
    isRunning,
    hasPendingApproval,
    hasPendingQuestion,
  } = params;
  if (!sessionId || !latestReplyId) return false;
  if (isRunning) {
    pendingAutoSessions.delete(sessionId);
    return false;
  }
  if (!pendingAutoSessions.has(sessionId)) return false;

  const existing = getSuggestionRecord(sessionId, latestReplyId);
  if (existing) {
    // Already ready, dismissed, accepted, or genuinely empty — consume pending mark without re-fetching.
    pendingAutoSessions.delete(sessionId);
    return false;
  }
  if (!enabled || !composerIdle || hasPendingApproval || hasPendingQuestion) return false;
  if (getInFlightSuggestion(sessionId, latestReplyId)) return false;
  return true;
}

/**
 * Start a suggestion request scoped to `(sessionId, replyId)`.
 * Switching away to another conversation does NOT cancel this request; when it finishes,
 * the result is cached under `(sessionId, replyId)` without interfering with other chats.
 */
export function startSuggestionRequest(params: {
  sessionId: string;
  replyId: string;
  preferences: ComposerSuggestionPreferences;
  avoid: string[];
  lang: string;
  manual: boolean;
  fetcher?: SuggestionFetcher;
}): Promise<ComposerSuggestionResponse | null> {
  const {
    sessionId,
    replyId,
    preferences,
    avoid,
    lang,
    manual,
    fetcher = fetchComposerSuggestion,
  } = params;
  const key = replyKey(sessionId, replyId);
  pendingAutoSessions.delete(sessionId);

  const existing = inFlightBySession.get(sessionId);
  if (!manual && existing && existing.replyId === replyId) {
    return Promise.resolve(null);
  }
  if (existing) {
    inFlightBySession.delete(sessionId);
    existing.controller.abort();
  }
  if (manual) {
    manualVisibleReplies.add(key);
  }

  const controller = new AbortController();
  inFlightBySession.set(sessionId, { replyId, controller, manual });
  emit();

  return fetcher(
    sessionId,
    {
      sourceReplyId: replyId,
      preferences,
      avoid,
      lang,
    },
    controller.signal,
  )
    .then((res) => {
      const current = inFlightBySession.get(sessionId);
      if (!current || current.controller !== controller || controller.signal.aborted) {
        return null;
      }
      inFlightBySession.delete(sessionId);
      if (res.sourceReplyId && res.sourceReplyId !== replyId) {
        emit();
        return null;
      }
      usageByReply.set(key, res.usage ?? null);
      if (res.suggestion) {
        writeRecord(key, { status: "ready", suggestion: res.suggestion, updatedAt: Date.now() });
      } else if (res.skippedReason === "empty") {
        writeRecord(key, { status: "empty", updatedAt: Date.now() });
      }
      emit();
      return res;
    })
    .catch(() => {
      const current = inFlightBySession.get(sessionId);
      if (current && current.controller === controller) {
        inFlightBySession.delete(sessionId);
        emit();
      }
      return null;
    });
}

export function dismissSuggestionRecord(sessionId: string, replyId: string): void {
  const key = replyKey(sessionId, replyId);
  pendingAutoSessions.delete(sessionId);
  manualVisibleReplies.delete(key);
  const existing = inFlightBySession.get(sessionId);
  if (existing && existing.replyId === replyId) {
    inFlightBySession.delete(sessionId);
    existing.controller.abort();
  }
  writeRecord(key, { status: "dismissed", updatedAt: Date.now() });
  emit();
}

export function acceptSuggestionRecord(sessionId: string, replyId: string): void {
  const key = replyKey(sessionId, replyId);
  pendingAutoSessions.delete(sessionId);
  manualVisibleReplies.delete(key);
  const existing = inFlightBySession.get(sessionId);
  if (existing && existing.replyId === replyId) {
    inFlightBySession.delete(sessionId);
    existing.controller.abort();
  }
  writeRecord(key, { status: "accepted", updatedAt: Date.now() });
  emit();
}

export function resetComposerSuggestionStoreForTests(clearStorage = true): void {
  for (const entry of inFlightBySession.values()) entry.controller.abort();
  inFlightBySession.clear();
  pendingAutoSessions.clear();
  manualVisibleReplies.clear();
  usageByReply.clear();
  records.clear();
  hydrated = false;
  if (clearStorage && typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  emit();
}
