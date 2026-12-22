/**
 * The conversation list's activity, as pushed (WP-4): a picture on
 * (re)connect, then one change at a time. Pure, so the list, its alerts and
 * the running count read one source.
 */
import type { ListActivity, ServerMessage } from "../api/types";

export type ActivityMessage = Extract<ServerMessage, { type: "activity_snapshot" | "session_activity" }>;

/** A conversation's list activity moved: what it was, what it is. */
export interface ActivityChange {
  sessionId: string;
  before: ListActivity;
  now: ListActivity;
}

/** Completion/failure stay unread; approval describes a current pending action. */
export type ListAlert = "done" | "failed" | "approval";
export type ConversationState = "running" | ListAlert;

/** Live activity wins; unseen completion/failure can survive an idle snapshot. */
export function conversationState(
  activity: ListActivity | undefined,
  alert?: ListAlert,
): ConversationState | null {
  if (activity === "running") return "running";
  if (activity === "awaiting-approval") return "approval";
  if (activity === "failed") return "failed";
  return alert === "done" || alert === "failed" ? alert : null;
}

/**
 * The marks these changes leave (the open conversation's own changes leave
 * none): a turn that ended from running is done, a failure is failed, a
 * wait for approval is approval.
 */
export function alertsFor(changes: ActivityChange[], openId: string | null): Record<string, ListAlert> {
  const raised: Record<string, ListAlert> = {};
  for (const { sessionId, before, now } of changes) {
    if (sessionId === openId) continue;
    if (before === "running" && now === "idle") raised[sessionId] = "done";
    else if (now === "failed") raised[sessionId] = "failed";
    else if (now === "awaiting-approval") raised[sessionId] = "approval";
  }
  return raised;
}

/** Non-idle conversations only; null until the first picture arrives. */
export type ActivityMap = Record<string, ListActivity> | null;

/**
 * The next picture and what moved. The first picture is the baseline (no
 * changes); a later one (a reconnect) reports what moved while away.
 */
export function stepActivity(
  previous: ActivityMap,
  message: ActivityMessage,
): { next: Record<string, ListActivity>; changes: ActivityChange[] } {
  let next: Record<string, ListActivity>;
  if (message.type === "activity_snapshot") {
    next = message.payload.activity;
  } else {
    const { sessionId, status } = message.payload;
    next = { ...previous };
    if (status === "idle") delete next[sessionId];
    else next[sessionId] = status;
  }
  if (!previous) return { next, changes: [] };
  const ids = new Set([...Object.keys(previous), ...Object.keys(next)]);
  const changes = [...ids].flatMap((sessionId) => {
    const before = previous[sessionId] ?? "idle";
    const now = next[sessionId] ?? "idle";
    return before === now ? [] : [{ sessionId, before, now }];
  });
  return { next, changes };
}

export interface TurnRunState {
  startedAt: number | null;
  durationMs: number | null;
}

function isActiveStatus(status: ListActivity | undefined): boolean {
  return status === "running" || status === "awaiting-approval";
}

/**
 * Advances per-session turn timing from a list activity update. Clears any
 * stale `startedAt` contradicted by an authoritative snapshot or an idle
 * update for that session, while leaving unrelated sessions untouched.
 */
export function stepTurnRuns(
  current: Record<string, TurnRunState>,
  message: ActivityMessage,
  nextActivity: Record<string, ListActivity>,
  changes: ActivityChange[],
  now: number,
): Record<string, TurnRunState> {
  let next = current;
  const write = (sessionId: string, run: TurnRunState) => {
    if (next === current) next = { ...current };
    next[sessionId] = run;
  };
  for (const { sessionId, before, now: status } of changes) {
    const activeBefore = isActiveStatus(before);
    const activeNow = isActiveStatus(status);
    if (!activeBefore && activeNow) {
      if (next[sessionId]?.startedAt == null) write(sessionId, { startedAt: now, durationMs: null });
    } else if (activeBefore && !activeNow) {
      const startedAt = next[sessionId]?.startedAt;
      write(sessionId, { startedAt: null, durationMs: startedAt != null ? Math.max(0, now - startedAt) : null });
    }
  }
  if (message.type === "activity_snapshot") {
    for (const [sessionId, run] of Object.entries(next)) {
      if (run.startedAt != null && !isActiveStatus(nextActivity[sessionId])) {
        write(sessionId, { startedAt: null, durationMs: run.durationMs });
      }
    }
  } else {
    const { sessionId, status } = message.payload;
    const run = next[sessionId];
    if (run?.startedAt != null && !isActiveStatus(status)) {
      write(sessionId, { startedAt: null, durationMs: run.durationMs });
    }
  }
  return next;
}
