import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TranscriptMessage } from "@/api/types";
import {
  fetchComposerSuggestion,
  type ComposerSuggestionPreferences,
  type ComposerSuggestionUsage,
} from "@/api/suggestions";
import { currentLang } from "@/i18n";

export interface UseComposerSuggestionOptions {
  sessionId: string | null;
  messages: TranscriptMessage[];
  /** Increments strictly on live run_completed events (never on history open or session switch). */
  completedRunCount: number;
  isRunning: boolean;
  hasPendingApproval: boolean;
  hasPendingQuestion: boolean;
  enabled: boolean;
  preferences: ComposerSuggestionPreferences;
  composerIdle: boolean;
}

export interface ComposerSuggestionState {
  suggestion: string | null;
  refreshing: boolean;
  usage: ComposerSuggestionUsage | null;
  refresh: () => void;
  dismiss: () => void;
  markAccepted: () => void;
}

const MAX_AVOID_HISTORY = 6;
const MAX_CACHED_SUGGESTIONS = 50;

/**
 * Lightweight in-memory state (no persistence) scoped to the running app session:
 * - cachedSuggestions: remembers already-fetched suggestion per (sessionId:replyId)
 *   so switching back and forth between conversations displays it without re-fetching.
 * - pendingAutoTrigger: armed strictly when a live run_completed event finishes a reply,
 *   and consumed at most once when the composer is idle.
 */
const cachedSuggestions = new Map<string, string>();
const pendingAutoTrigger = new Map<string, string>();

function rememberSuggestion(replyIdentity: string, text: string | null): void {
  if (!text) {
    cachedSuggestions.delete(replyIdentity);
    return;
  }
  if (cachedSuggestions.has(replyIdentity)) cachedSuggestions.delete(replyIdentity);
  cachedSuggestions.set(replyIdentity, text);
  if (cachedSuggestions.size > MAX_CACHED_SUGGESTIONS) {
    const oldest = cachedSuggestions.keys().next().value;
    if (oldest !== undefined) cachedSuggestions.delete(oldest);
  }
}

/** Pure helper exported for unit testing the auto-trigger & history-switch state machine. */
export function evaluateSuggestionTrigger(state: {
  sessionId: string | null;
  latestReplyId: string | null;
  completedRunCount: number;
  prevCompletedRunCount: number;
  enabled: boolean;
  composerIdle: boolean;
  isRunning: boolean;
  hasPendingApproval: boolean;
  hasPendingQuestion: boolean;
}): { shouldAutoFetch: boolean; cached: string | null } {
  const {
    sessionId,
    latestReplyId,
    completedRunCount,
    prevCompletedRunCount,
    enabled,
    composerIdle,
    isRunning,
    hasPendingApproval,
    hasPendingQuestion,
  } = state;

  if (sessionId && isRunning) {
    pendingAutoTrigger.delete(sessionId);
  }

  // Only a newly observed live run_completed arms automatic sampling.
  if (
    completedRunCount > prevCompletedRunCount &&
    sessionId &&
    latestReplyId &&
    !isRunning &&
    !hasPendingApproval &&
    !hasPendingQuestion
  ) {
    pendingAutoTrigger.set(sessionId, latestReplyId);
  }

  const replyIdentity = sessionId && latestReplyId ? `${sessionId}:${latestReplyId}` : null;
  const cached = replyIdentity ? (cachedSuggestions.get(replyIdentity) ?? null) : null;

  if (
    enabled &&
    composerIdle &&
    !isRunning &&
    !hasPendingApproval &&
    !hasPendingQuestion &&
    sessionId &&
    latestReplyId &&
    pendingAutoTrigger.get(sessionId) === latestReplyId
  ) {
    pendingAutoTrigger.delete(sessionId);
    return { shouldAutoFetch: true, cached };
  }

  return { shouldAutoFetch: false, cached };
}

export function recordCachedSuggestion(sessionId: string, replyId: string, text: string | null): void {
  rememberSuggestion(`${sessionId}:${replyId}`, text);
}

export function resetComposerSuggestionCacheForTests(): void {
  cachedSuggestions.clear();
  pendingAutoTrigger.clear();
}

export function findLatestEligibleReplyId(messages: TranscriptMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const row = messages[i];
    if (!row) continue;
    if (row.role === "user") return null;
    if (row.role === "assistant" && row.text.trim().length > 0) {
      if (row.stopReason === "aborted" || row.stopReason === "error") return null;
      return row.rowId ?? row.entryId ?? null;
    }
  }
  return null;
}

export function useComposerSuggestion({
  sessionId,
  messages,
  completedRunCount,
  isRunning,
  hasPendingApproval,
  hasPendingQuestion,
  enabled,
  preferences,
  composerIdle,
}: UseComposerSuggestionOptions): ComposerSuggestionState {
  const latestReplyId = useMemo(() => findLatestEligibleReplyId(messages), [messages]);
  const replyIdentity = sessionId && latestReplyId ? `${sessionId}:${latestReplyId}` : null;

  const [suggestion, setSuggestion] = useState<string | null>(() =>
    replyIdentity ? (cachedSuggestions.get(replyIdentity) ?? null) : null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [usage, setUsage] = useState<ComposerSuggestionUsage | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const avoidRef = useRef<string[]>([]);
  const lastReplyIdentityRef = useRef<string | null>(replyIdentity);
  const prevCompletedRunRef = useRef(completedRunCount);

  const cancelInFlight = useCallback(() => {
    seqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRefreshing(false);
  }, []);

  // On session switch or reply change, restore any in-memory cached suggestion
  // without issuing a new request.
  useEffect(() => {
    if (lastReplyIdentityRef.current === replyIdentity) return;
    lastReplyIdentityRef.current = replyIdentity;
    cancelInFlight();
    avoidRef.current = [];
    setSuggestion(replyIdentity ? (cachedSuggestions.get(replyIdentity) ?? null) : null);
    setUsage(null);
  }, [replyIdentity, cancelInFlight]);

  // Stop in-flight requests and hide suggestion when disabled, running, or awaiting user decision.
  useEffect(() => {
    if (!enabled || isRunning || hasPendingApproval || hasPendingQuestion) {
      cancelInFlight();
      if (sessionId && isRunning) pendingAutoTrigger.delete(sessionId);
      if (!enabled || isRunning) setSuggestion(null);
    }
  }, [enabled, isRunning, hasPendingApproval, hasPendingQuestion, sessionId, cancelInFlight]);

  // Clean up on unmount.
  useEffect(() => cancelInFlight, [cancelInFlight]);

  const requestSuggestion = useCallback(
    (avoid: string[], isManualRefresh: boolean) => {
      if (!sessionId || !latestReplyId || !enabled || isRunning || hasPendingApproval || hasPendingQuestion) return;
      cancelInFlight();
      const seq = seqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      if (isManualRefresh) setRefreshing(true);

      const targetIdentity = `${sessionId}:${latestReplyId}`;
      fetchComposerSuggestion(
        sessionId,
        {
          sourceReplyId: latestReplyId,
          preferences,
          avoid,
          lang: currentLang(),
        },
        controller.signal,
      )
        .then((res) => {
          if (seqRef.current !== seq || controller.signal.aborted) return;
          if (res.sourceReplyId && res.sourceReplyId !== latestReplyId) return;
          const nextText = res.suggestion ?? null;
          rememberSuggestion(targetIdentity, nextText);
          setUsage(res.usage ?? null);
          setSuggestion(nextText);
          setRefreshing(false);
        })
        .catch(() => {
          if (seqRef.current !== seq || controller.signal.aborted) return;
          if (isManualRefresh) setRefreshing(false);
        });
    },
    [sessionId, latestReplyId, enabled, isRunning, hasPendingApproval, hasPendingQuestion, preferences, cancelInFlight],
  );

  // Automatic prediction fires ONLY after a live run_completed event, once when idle.
  useEffect(() => {
    const prevCount = prevCompletedRunRef.current;
    prevCompletedRunRef.current = completedRunCount;

    const decision = evaluateSuggestionTrigger({
      sessionId,
      latestReplyId,
      completedRunCount,
      prevCompletedRunCount: prevCount,
      enabled,
      composerIdle,
      isRunning,
      hasPendingApproval,
      hasPendingQuestion,
    });

    if (decision.shouldAutoFetch) {
      requestSuggestion([], false);
    }
  }, [
    sessionId,
    latestReplyId,
    completedRunCount,
    enabled,
    composerIdle,
    isRunning,
    hasPendingApproval,
    hasPendingQuestion,
    requestSuggestion,
  ]);

  const refresh = useCallback(() => {
    if (
      !enabled ||
      !composerIdle ||
      isRunning ||
      hasPendingApproval ||
      hasPendingQuestion ||
      !sessionId ||
      !latestReplyId
    ) {
      return;
    }
    const nextAvoid = suggestion
      ? [...avoidRef.current.filter((item) => item !== suggestion), suggestion].slice(-MAX_AVOID_HISTORY)
      : [...avoidRef.current];
    avoidRef.current = nextAvoid;
    requestSuggestion(nextAvoid, true);
  }, [
    enabled,
    composerIdle,
    isRunning,
    hasPendingApproval,
    hasPendingQuestion,
    sessionId,
    latestReplyId,
    suggestion,
    requestSuggestion,
  ]);

  const dismiss = useCallback(() => {
    cancelInFlight();
    setSuggestion(null);
    if (replyIdentity) cachedSuggestions.delete(replyIdentity);
    if (sessionId) pendingAutoTrigger.delete(sessionId);
  }, [cancelInFlight, replyIdentity, sessionId]);

  const markAccepted = useCallback(() => {
    cancelInFlight();
    setSuggestion(null);
    if (replyIdentity) cachedSuggestions.delete(replyIdentity);
    if (sessionId) pendingAutoTrigger.delete(sessionId);
  }, [cancelInFlight, replyIdentity, sessionId]);

  const visible = enabled && composerIdle && !isRunning && !hasPendingApproval && !hasPendingQuestion;
  return {
    suggestion: visible ? suggestion : null,
    refreshing: visible ? refreshing : false,
    usage,
    refresh,
    dismiss,
    markAccepted,
  };
}
