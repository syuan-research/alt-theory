import { useEffect } from "react";
import { useAppLive } from "@/context/AppProvider";

export interface TurnTiming {
  runningSince: number | null;
  lastMs: number | null;
}

/** Formats elapsed milliseconds as M:SS (e.g. "0:00", "1:32"). */
export function formatTurnElapsed(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Resolves the active turn start timestamp for the composer status bar.
 * Prefers AppProvider's shared turnRuns start when the server turn is active so
 * switching panes, sessions, or scrolling keeps the same origin; falls back to
 * a local start while a new request is in flight before the session id lands;
 * returns null as soon as the model turn is no longer running.
 */
export function resolveTurnStartedAt(
  turnRunStartedAt: number | null | undefined,
  serverRunning: boolean,
  isRunning: boolean,
  localStartedAt: number | null,
): number | null {
  if (!isRunning) return null;
  if (serverRunning && turnRunStartedAt != null) return turnRunStartedAt;
  return turnRunStartedAt ?? localStartedAt;
}

/** Reads run timing recorded by AppProvider, so switching panes never inflates it. */
export function useTurnTiming(sessionId: string | null | undefined, isRunning: boolean): TurnTiming {
  const { noteTurnStarted, turnRuns } = useAppLive();
  useEffect(() => {
    if (sessionId && isRunning) noteTurnStarted(sessionId);
  }, [sessionId, isRunning, noteTurnStarted]);
  const run = sessionId ? turnRuns[sessionId] : undefined;
  return { runningSince: isRunning ? run?.startedAt ?? null : null, lastMs: run?.durationMs ?? null };
}
