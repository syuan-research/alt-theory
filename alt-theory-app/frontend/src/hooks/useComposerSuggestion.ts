import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { TranscriptMessage } from "@/api/types";
import type {
  ComposerSuggestionPreferences,
  ComposerSuggestionUsage,
} from "@/api/suggestions";
import { currentLang } from "@/i18n";
import {
  abortSessionSuggestion,
  acceptSuggestionRecord,
  dismissSuggestionRecord,
  evaluateAutoSuggestionEligibility,
  getInFlightSuggestion,
  getSuggestionRecord,
  getSuggestionStoreVersion,
  getSuggestionUsage,
  isReplyManuallyVisible,
  markSessionTurnCompleted,
  startSuggestionRequest,
  subscribeSuggestionStore,
} from "@/lib/composerSuggestionStore";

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
  /** Whether the user can manually trigger "Generate next-step suggestion" right now. */
  canGenerate: boolean;
  generate: () => void;
  refresh: () => void;
  dismiss: () => void;
  markAccepted: () => void;
}

const MAX_AVOID_HISTORY = 6;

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

  // Subscribe to cross-session suggestion store so background completions & in-flight
  // requests that finish while switched away immediately reflect on return.
  const storeVersion = useSyncExternalStore(
    subscribeSuggestionStore,
    getSuggestionStoreVersion,
    getSuggestionStoreVersion,
  );

  const avoidRef = useRef<string[]>([]);
  const lastReplyIdentityRef = useRef<string | null>(replyIdentity);
  const prevCompletedRunRef = useRef(completedRunCount);

  useEffect(() => {
    if (lastReplyIdentityRef.current === replyIdentity) return;
    lastReplyIdentityRef.current = replyIdentity;
    avoidRef.current = [];
  }, [replyIdentity]);

  // If the current session starts a new run, abort any stale in-flight request for *this*
  // session only (never on conversation switch or unmount).
  useEffect(() => {
    if (sessionId && isRunning) {
      abortSessionSuggestion(sessionId);
    }
  }, [sessionId, isRunning]);

  // Arm auto-suggestion on live run_completed (complements global session_activity
  // running -> idle for background completions).
  useEffect(() => {
    const prevCount = prevCompletedRunRef.current;
    prevCompletedRunRef.current = completedRunCount;
    if (completedRunCount > prevCount && sessionId && !isRunning) {
      markSessionTurnCompleted(sessionId);
    }
  }, [completedRunCount, sessionId, isRunning]);

  // Auto-trigger when this session completed a turn (foreground or background),
  // auto-suggestions are enabled, composer is idle, and this reply has no prior record.
  useEffect(() => {
    if (
      !evaluateAutoSuggestionEligibility({
        sessionId,
        latestReplyId,
        enabled,
        composerIdle,
        isRunning,
        hasPendingApproval,
        hasPendingQuestion,
      })
    ) {
      return;
    }
    if (!sessionId || !latestReplyId) return;
    void startSuggestionRequest({
      sessionId,
      replyId: latestReplyId,
      preferences,
      avoid: [],
      lang: currentLang(),
      manual: false,
    });
  }, [
    storeVersion,
    sessionId,
    latestReplyId,
    enabled,
    composerIdle,
    isRunning,
    hasPendingApproval,
    hasPendingQuestion,
    preferences,
  ]);

  const record = sessionId && latestReplyId ? getSuggestionRecord(sessionId, latestReplyId) : null;
  const inFlight = sessionId && latestReplyId ? getInFlightSuggestion(sessionId, latestReplyId) : null;
  const usage = sessionId && latestReplyId ? getSuggestionUsage(sessionId, latestReplyId) : null;
  const manualVisible = sessionId && latestReplyId ? isReplyManuallyVisible(sessionId, latestReplyId) : false;

  const readySuggestion = record?.status === "ready" ? (record.suggestion ?? null) : null;
  const canManualInvoke = Boolean(
    sessionId &&
      latestReplyId &&
      composerIdle &&
      !isRunning &&
      !hasPendingApproval &&
      !hasPendingQuestion,
  );

  // Manual invocation is independent of the global auto-suggestion toggle (`enabled`),
  // historical status, and prior dismiss/accept records.
  const generate = useCallback(() => {
    if (!canManualInvoke || !sessionId || !latestReplyId) return;
    const nextAvoid = readySuggestion
      ? [...avoidRef.current.filter((item) => item !== readySuggestion), readySuggestion].slice(-MAX_AVOID_HISTORY)
      : [...avoidRef.current];
    avoidRef.current = nextAvoid;
    void startSuggestionRequest({
      sessionId,
      replyId: latestReplyId,
      preferences,
      avoid: nextAvoid,
      lang: currentLang(),
      manual: true,
    });
  }, [canManualInvoke, sessionId, latestReplyId, readySuggestion, preferences]);

  const refresh = generate;

  const dismiss = useCallback(() => {
    if (!sessionId || !latestReplyId) return;
    dismissSuggestionRecord(sessionId, latestReplyId);
  }, [sessionId, latestReplyId]);

  const markAccepted = useCallback(() => {
    if (!sessionId || !latestReplyId) return;
    acceptSuggestionRecord(sessionId, latestReplyId);
  }, [sessionId, latestReplyId]);

  const visible =
    (enabled || manualVisible) &&
    composerIdle &&
    !isRunning &&
    !hasPendingApproval &&
    !hasPendingQuestion;

  return {
    suggestion: visible ? readySuggestion : null,
    refreshing: visible ? Boolean(inFlight?.manual) : false,
    usage,
    canGenerate: canManualInvoke && !inFlight,
    generate,
    refresh,
    dismiss,
    markAccepted,
  };
}
