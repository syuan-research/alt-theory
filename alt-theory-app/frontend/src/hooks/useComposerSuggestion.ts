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
  isRunning: boolean;
  hasPendingApproval: boolean;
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

function findLatestEligibleReplyId(messages: TranscriptMessage[]): string | null {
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
  isRunning,
  hasPendingApproval,
  enabled,
  preferences,
  composerIdle,
}: UseComposerSuggestionOptions): ComposerSuggestionState {
  const latestReplyId = useMemo(() => findLatestEligibleReplyId(messages), [messages]);
  const prefsKey = `${preferences.critique ? 1 : 0}${preferences.explore ? 1 : 0}${preferences.features ? 1 : 0}`;
  const targetKey = sessionId && latestReplyId ? `${sessionId}:${latestReplyId}:${prefsKey}` : null;

  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [usage, setUsage] = useState<ComposerSuggestionUsage | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const avoidRef = useRef<string[]>([]);
  const handledKeyRef = useRef<string | null>(null);
  const lastReplyIdentityRef = useRef<string | null>(null);

  const cancelInFlight = useCallback(() => {
    seqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setRefreshing(false);
  }, []);

  // Reset avoid history and stale suggestion whenever session or latest reply changes.
  const replyIdentity = sessionId && latestReplyId ? `${sessionId}:${latestReplyId}` : null;
  useEffect(() => {
    if (lastReplyIdentityRef.current === replyIdentity) return;
    lastReplyIdentityRef.current = replyIdentity;
    cancelInFlight();
    avoidRef.current = [];
    handledKeyRef.current = null;
    setSuggestion(null);
    setUsage(null);
  }, [replyIdentity, cancelInFlight]);

  // Clear immediately when globally disabled, running, or waiting for approval.
  useEffect(() => {
    if (!enabled || isRunning || hasPendingApproval) {
      cancelInFlight();
      setSuggestion(null);
      if (!enabled) handledKeyRef.current = null;
    }
  }, [enabled, isRunning, hasPendingApproval, cancelInFlight]);

  // Clean up on unmount.
  useEffect(() => cancelInFlight, [cancelInFlight]);

  const requestSuggestion = useCallback(
    (avoid: string[], isManualRefresh: boolean) => {
      if (!sessionId || !latestReplyId || !enabled || isRunning || hasPendingApproval) return;
      cancelInFlight();
      const seq = seqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      if (isManualRefresh) setRefreshing(true);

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
          setUsage(res.usage ?? null);
          setSuggestion(res.suggestion ?? null);
          setRefreshing(false);
        })
        .catch(() => {
          if (seqRef.current !== seq || controller.signal.aborted) return;
          if (isManualRefresh) setRefreshing(false);
        });
    },
    [sessionId, latestReplyId, enabled, isRunning, hasPendingApproval, preferences, cancelInFlight],
  );

  // Automatic on-demand request once a reply finishes and the composer is idle.
  useEffect(() => {
    if (!enabled || !composerIdle || isRunning || hasPendingApproval || !targetKey) return;
    if (handledKeyRef.current === targetKey) return;
    handledKeyRef.current = targetKey;
    requestSuggestion([], false);
  }, [enabled, composerIdle, isRunning, hasPendingApproval, targetKey, requestSuggestion]);

  const refresh = useCallback(() => {
    if (!enabled || !composerIdle || isRunning || hasPendingApproval || !sessionId || !latestReplyId) return;
    const nextAvoid = suggestion
      ? [...avoidRef.current.filter((item) => item !== suggestion), suggestion].slice(-MAX_AVOID_HISTORY)
      : [...avoidRef.current];
    avoidRef.current = nextAvoid;
    if (targetKey) handledKeyRef.current = targetKey;
    requestSuggestion(nextAvoid, true);
  }, [enabled, composerIdle, isRunning, hasPendingApproval, sessionId, latestReplyId, suggestion, targetKey, requestSuggestion]);

  const dismiss = useCallback(() => {
    cancelInFlight();
    setSuggestion(null);
    if (targetKey) handledKeyRef.current = targetKey;
  }, [cancelInFlight, targetKey]);

  const markAccepted = useCallback(() => {
    cancelInFlight();
    setSuggestion(null);
    if (targetKey) handledKeyRef.current = targetKey;
  }, [cancelInFlight, targetKey]);

  return {
    suggestion: enabled && composerIdle && !isRunning && !hasPendingApproval ? suggestion : null,
    refreshing: enabled && composerIdle && !isRunning && !hasPendingApproval ? refreshing : false,
    usage,
    refresh,
    dismiss,
    markAccepted,
  };
}
