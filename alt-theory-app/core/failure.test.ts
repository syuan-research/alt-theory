import assert from "node:assert/strict";
import { test } from "node:test";
import { describeFailure, throwFailure } from "./failure.js";

test("fetch failed is a network failure; the raw text is kept", () => {
  assert.deepEqual(describeFailure(new TypeError("fetch failed"), "run"), {
    operation: "run",
    kind: "network",
    message: "fetch failed",
    retryable: true,
  });
});

test("typed shapes win over text: abort and busy", () => {
  const abort = new Error("interrupted by network");
  abort.name = "AbortError";
  assert.equal(describeFailure(abort, "run").kind, "aborted");
  const busy = Object.assign(new Error("Session is busy: s1"), { code: "session_busy" });
  assert.equal(describeFailure(busy, "switch_kb").kind, "busy");
});

test("provider text maps to auth, rate-limit, provider; anything else is unknown and not retryable", () => {
  assert.equal(describeFailure("401 status code (no body)", "run").kind, "auth");
  assert.equal(describeFailure("429 Too Many Requests", "run").kind, "rate-limit");
  assert.equal(describeFailure("OAuth refresh failed: invalid refresh_token", "run").kind, "auth-refresh");
  assert.equal(describeFailure("502 Bad Gateway", "run").kind, "provider");
  const unknown = describeFailure("No model is selected.", "run");
  assert.equal(unknown.kind, "unknown");
  assert.equal(unknown.retryable, false);
  assert.equal(unknown.message, "No model is selected.");
});

test("an envelope passes through unchanged", () => {
  const failure = describeFailure("fetch failed", "run");
  assert.equal(describeFailure(failure, "other"), failure);
});

test("throwFailure is a not_found envelope, not a classified Error message", () => {
  try {
    throwFailure("spawn_agent", "not_found", 'Unknown role "missing"');
  } catch (error) {
    const failure = describeFailure(error, "other");
    assert.equal(failure.kind, "not_found");
    assert.equal(failure.operation, "spawn_agent");
    assert.equal(failure.retryable, false);
    assert.equal(failure.message, 'Unknown role "missing"');
    return;
  }
  assert.fail("throwFailure must throw");
});

test("P2-2: quota reset parsing requires reset context for ISO timestamps and supports timezones", () => {
  const now = Date.parse("2026-12-25T10:00:00.000Z");

  // Arbitrary log timestamp without reset context must NOT be treated as reset time
  const logPrefix = describeFailure("2026-12-25T10:05:00Z ERROR: daily limit exceeded", "run", now);
  assert.equal(logPrefix.kind, "rate-limit");
  assert.equal(logPrefix.quotaExhausted, true);
  assert.equal(logPrefix.quotaResetAt, undefined);

  // Contextual ISO timestamp parses cleanly
  const withIso = describeFailure("Usage limit reached. Resets at 2026-12-25T15:30:00Z", "run", now);
  assert.equal(withIso.quotaExhausted, true);
  assert.equal(withIso.quotaResetAt, "2026-12-25T15:30:00.000Z");

  // Timezone-aware clock times
  const utcClock = describeFailure("Plan limit reached. Try again at 14:30 UTC.", "run", now);
  assert.equal(utcClock.quotaResetAt, "2026-12-25T14:30:00.000Z");

  const pstClock = describeFailure("Weekly limit exceeded; resets at 2:00 PM PST.", "run", now);
  assert.equal(pstClock.quotaResetAt, "2026-12-25T22:00:00.000Z");

  const offsetClock = describeFailure("Daily limit reached, available at 09:00 +08:00.", "run", now);
  // 09:00 +08:00 is 01:00Z (already passed at 10:00Z -> rolls to next day 2026-12-26T01:00:00.000Z)
  assert.equal(offsetClock.quotaResetAt, "2026-12-26T01:00:00.000Z");
});

test("P2-2: HTTP 403 quota exhaustion aligns failureKind with quotaExhausted; short 429 stays non-quota", () => {
  const forbiddenQuota = describeFailure("HTTP 403 Forbidden: Your credit balance is too low to access this API.", "run");
  assert.equal(forbiddenQuota.kind, "rate-limit");
  assert.equal(forbiddenQuota.quotaExhausted, true);

  const short429 = describeFailure("429 Too Many Requests. Retry after 5 seconds.", "run");
  assert.equal(short429.kind, "rate-limit");
  assert.equal(short429.quotaExhausted, undefined);
  assert.equal(short429.quotaResetAt, undefined);
});
