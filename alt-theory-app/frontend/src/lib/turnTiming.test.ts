import test from "node:test";
import assert from "node:assert/strict";
import { formatTurnElapsed, resolveTurnStartedAt } from "./turnTiming.ts";

test("formatTurnElapsed formats M:SS and clamps negative deltas to 0:00", () => {
  assert.equal(formatTurnElapsed(-500), "0:00");
  assert.equal(formatTurnElapsed(0), "0:00");
  assert.equal(formatTurnElapsed(9_999), "0:09");
  assert.equal(formatTurnElapsed(92_000), "1:32");
  assert.equal(formatTurnElapsed(3_605_000), "60:05");
});

test("resolveTurnStartedAt prefers shared AppProvider start and stops when turn ends", () => {
  // New send in flight before serverRunning/sessionId arrives: immediate local start
  assert.equal(resolveTurnStartedAt(null, false, true, 1000), 1000);
  // Once server turn is running, shared AppProvider timestamp wins across panes/sessions
  assert.equal(resolveTurnStartedAt(900, true, true, 1000), 900);
  // When the model turn settles (even if background commands continue), timer stops
  assert.equal(resolveTurnStartedAt(900, false, false, 1000), null);
});
