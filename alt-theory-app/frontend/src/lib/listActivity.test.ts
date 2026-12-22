import assert from "node:assert/strict";
import { test } from "node:test";
import { alertsFor, stepActivity, stepTurnRuns, conversationState } from "./listActivity.ts";

test("the first picture is the baseline; each change after it says what moved", () => {
  const first = stepActivity(null, { type: "activity_snapshot", payload: { activity: { a: "running" } } });
  assert.deepEqual(first, { next: { a: "running" }, changes: [] });
  const approval = stepActivity(first.next, { type: "session_activity", payload: { sessionId: "a", status: "awaiting-approval" } });
  assert.deepEqual(approval.changes, [{ sessionId: "a", before: "running", now: "awaiting-approval" }]);
  const done = stepActivity(approval.next, { type: "session_activity", payload: { sessionId: "a", status: "idle" } });
  assert.deepEqual(done.next, {});
  assert.deepEqual(done.changes, [{ sessionId: "a", before: "awaiting-approval", now: "idle" }]);
  const same = stepActivity(done.next, { type: "session_activity", payload: { sessionId: "b", status: "idle", listChanged: true } });
  assert.deepEqual(same.changes, [], "a list change alone moves no activity");
});

test("a reconnect's picture reports what moved while away", () => {
  const away = stepActivity({ a: "running", b: "running" }, {
    type: "activity_snapshot",
    payload: { activity: { b: "failed", c: "running" } },
  });
  assert.deepEqual(
    away.changes.sort((x, y) => x.sessionId.localeCompare(y.sessionId)),
    [
      { sessionId: "a", before: "running", now: "idle" },
      { sessionId: "b", before: "running", now: "failed" },
      { sessionId: "c", before: "idle", now: "running" },
    ],
  );
});

test("the marks follow the old rules and skip the open conversation", () => {
  assert.equal(conversationState("running", "approval"), "running");
  assert.equal(conversationState("idle", "failed"), "failed");
  assert.equal(conversationState("idle", "approval"), null);
  assert.equal(conversationState("failed"), "failed");
  assert.equal(conversationState("awaiting-approval"), "approval");
  assert.equal(conversationState("idle", "done"), "done");
  assert.deepEqual(
    alertsFor(
      [
        { sessionId: "a", before: "running", now: "idle" },
        { sessionId: "b", before: "running", now: "failed" },
        { sessionId: "c", before: "running", now: "awaiting-approval" },
        { sessionId: "d", before: "idle", now: "running" },
        { sessionId: "e", before: "running", now: "idle" },
      ],
      "e",
    ),
    { a: "done", b: "failed", c: "approval" },
  );
});

test("stepTurnRuns clears stale startedAt on idle snapshots so the next turn starts at zero", () => {
  const snapshotMsg = { type: "activity_snapshot" as const, payload: { activity: {} } };
  const snap = stepActivity({}, snapshotMsg);
  const cleared = stepTurnRuns({ a: { startedAt: 1000, durationMs: null } }, snapshotMsg, snap.next, snap.changes, 5000);
  assert.deepEqual(cleared, { a: { startedAt: null, durationMs: null } });

  const startMsg = { type: "session_activity" as const, payload: { sessionId: "a", status: "running" as const } };
  const started = stepActivity(snap.next, startMsg);
  const running = stepTurnRuns(cleared, startMsg, started.next, started.changes, 130_000);
  assert.deepEqual(running, { a: { startedAt: 130_000, durationMs: null } });

  const otherMsg = { type: "session_activity" as const, payload: { sessionId: "b", status: "idle" as const } };
  const other = stepActivity(started.next, otherMsg);
  const untouched = stepTurnRuns(running, otherMsg, other.next, other.changes, 131_000);
  assert.equal(untouched, running, "an unrelated session update must not disturb a running timer");

  const doneMsg = { type: "session_activity" as const, payload: { sessionId: "a", status: "idle" as const } };
  const done = stepActivity(other.next, doneMsg);
  const settled = stepTurnRuns(untouched, doneMsg, done.next, done.changes, 136_000);
  assert.deepEqual(settled, { a: { startedAt: null, durationMs: 6000 } });
});
