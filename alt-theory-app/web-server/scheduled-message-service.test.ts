import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeFailure, isQuotaExhaustionMessage, parseQuotaResetAt } from "../core/failure.js";
import { ScheduledMessageService } from "./scheduled-message-service.js";
import type { ScheduledMessageRecord } from "../shared/scheduled-messages.js";

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "alt-sched-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
}

describe("WP 4 — Quota exhaustion classification vs ordinary 429", () => {
  it("separates quota exhaustion from short rate limits and extracts reliable reset times", () => {
    const now = Date.parse("2026-12-25T10:00:00.000Z");

    // Ordinary 429 / short rate limit -> NOT quotaExhausted
    const shortRateLimit = describeFailure(
      "429 Too Many Requests: rate limit exceeded, retry in 15 seconds",
      "run",
      now,
    );
    assert.equal(shortRateLimit.kind, "rate-limit");
    assert.equal(shortRateLimit.quotaExhausted, undefined);

    // Explicit quota exhaustion with ISO reset timestamp
    const quotaWithIso = describeFailure(
      "Usage limit reached. Your quota exhausted until 2026-12-25T16:30:00Z.",
      "run",
      now,
    );
    assert.equal(quotaWithIso.kind, "rate-limit");
    assert.equal(quotaWithIso.quotaExhausted, true);
    assert.equal(quotaWithIso.quotaResetAt, "2026-12-25T16:30:00.000Z");

    // Quota exhaustion with relative duration ("resets in 2 hours 30 minutes")
    const rel = parseQuotaResetAt("Daily quota exceeded, resets in 2 hours 30 minutes.", now);
    assert.equal(rel, new Date(now + (2 * 60 + 30) * 60_000).toISOString());

    // Quota exhaustion with no reliable reset time -> quotaExhausted=true, quotaResetAt=undefined
    const quotaNoTime = describeFailure(
      "You have exceeded your monthly quota. Please upgrade your plan.",
      "run",
      now,
    );
    assert.equal(quotaNoTime.quotaExhausted, true);
    assert.equal(quotaNoTime.quotaResetAt, undefined);

    // Ordinary transient network / 5xx errors are not quota exhaustion
    assert.equal(isQuotaExhaustionMessage("503 Service Unavailable"), false);
  });
});

describe("WP 4 — ScheduledMessageService lifecycle, persistence, wake & idempotency", () => {
  it("supports create, edit, cancel (never resurrects), and controllable-clock delivery", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const delivered: ScheduledMessageRecord[] = [];

      const svc = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push({ ...item });
        },
      });

      const first = svc.create({
        sessionId: "sess-A",
        scheduledAt: clock + 30 * 60_000,
        text: "Initial text",
        preventSleep: true,
      });
      const second = svc.create({
        sessionId: "sess-A",
        scheduledAt: clock + 15 * 60_000,
        text: "Cancel me",
      });

      assert.equal(svc.pendingCount(), 2);
      assert.equal(svc.needsPreventSleep(), true);

      // Edit first message text & time
      const updated = svc.update(first.id, {
        text: "Continue analysis",
        scheduledAt: clock + 60 * 60_000,
        preventSleep: false,
      });
      assert.equal(updated.text, "Continue analysis");
      assert.equal(svc.needsPreventSleep(), false);

      // Cancel second message
      svc.cancel(second.id);
      assert.equal(svc.pendingCount(), 1);

      // Advance past second's original time -> must NOT deliver cancelled item
      clock += 20 * 60_000;
      await svc.checkDue();
      assert.equal(delivered.length, 0);

      // Advance past first's updated time -> concurrent checkDue calls (timer + wake + startup) deliver exactly once
      clock += 50 * 60_000;
      await Promise.all([svc.checkDue(), svc.checkDue(), svc.checkDue()]);
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].id, first.id);
      assert.equal(delivered[0].text, "Continue analysis");
      assert.equal(svc.pendingCount(), 0);

      // Reload from disk -> neither delivered nor cancelled item resurrects
      const reloaded = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock + 10_000,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push({ ...item });
        },
      });
      await reloaded.checkDue();
      assert.equal(delivered.length, 1);
      assert.equal(reloaded.list("sess-A").length, 0);
    });
  });

  it("catches up overdue messages after app restart and system wake without duplicates", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const delivered: string[] = [];

      const svc1 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push(`svc1:${item.id}`);
        },
      });

      const item = svc1.create({
        sessionId: "sess-unloaded",
        scheduledAt: clock + 30 * 60_000,
        text: "Resume after quota reset",
        continueFromBreakpoint: true,
        preventSleep: true,
      });
      svc1.stop();

      // App restarts 2 hours later (overdue)
      clock += 2 * 60 * 60_000;
      const svc2 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (rec) => {
          delivered.push(`svc2:${rec.id}:${rec.continueFromBreakpoint}`);
        },
      });

      assert.equal(svc2.pendingCount(), 1);
      await svc2.checkDue();
      await svc2.checkDue();
      assert.deepEqual(delivered, [`svc2:${item.id}:true`]);
      assert.equal(svc2.pendingCount(), 0);
      assert.equal(svc2.needsPreventSleep(), false);
    });
  });

  it("keeps failed messages retrievable with reason when target session is deleted or unrecoverable", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const svc = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          throw new Error(`Session ${item.sessionId} no longer exists.`);
        },
      });

      const rec = svc.create({
        sessionId: "sess-deleted",
        scheduledAt: clock + 1_000,
        text: "Important scheduled note",
      });

      clock += 2_000;
      await svc.checkDue();

      const visible = svc.list("sess-deleted");
      assert.equal(visible.length, 1);
      assert.equal(visible[0].id, rec.id);
      assert.equal(visible[0].status, "failed");
      assert.equal(visible[0].text, "Important scheduled note");
      assert.match(visible[0].errorReason ?? "", /no longer exists/i);
      assert.equal(svc.pendingCount(), 0);

      // User can dismiss the failed item
      svc.cancel(rec.id);
      assert.equal(svc.list("sess-deleted").length, 0);
    });
  });

  it("delivers scheduled messages to unloaded sessions and queues follow-up when session is busy", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const events: string[] = [];
      const busySessions = new Set<string>(["sess-B"]);
      const loadedSessions = new Set<string>(["sess-B"]); // sess-A is unloaded!

      const svc = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          if (!loadedSessions.has(item.sessionId)) {
            events.push(`reopen:${item.sessionId}`);
            loadedSessions.add(item.sessionId);
          }
          if (busySessions.has(item.sessionId)) {
            events.push(`queue_followup:${item.sessionId}:${item.text}`);
          } else {
            events.push(`send_now:${item.sessionId}:${item.text}`);
          }
        },
      });

      svc.create({
        sessionId: "sess-A",
        scheduledAt: clock + 5_000,
        text: "Deliver to unloaded A",
      });
      svc.create({
        sessionId: "sess-B",
        scheduledAt: clock + 5_000,
        text: "Queue on busy B",
      });

      clock += 6_000;
      await svc.checkDue();

      assert.deepEqual(events, [
        "reopen:sess-A",
        "send_now:sess-A:Deliver to unloaded A",
        "queue_followup:sess-B:Queue on busy B",
      ]);
    });
  });

  it("supports attachments-only schedules, targetRunId breakpoint semantics, and cancelSession on delete", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const delivered: string[] = [];
      const svc = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push(`${item.id}:${item.text}:${item.attachments?.join(",") ?? ""}`);
        },
      });

      // P1-1: Attachments-only schedule is allowed and preserves attachments across edits
      const attachOnly = svc.create({
        sessionId: "sess-1",
        scheduledAt: clock + 10_000,
        text: "",
        attachments: ["/workspace/uploads/report.docx"],
      });
      assert.deepEqual(attachOnly.attachments, ["/workspace/uploads/report.docx"]);
      const editedAttach = svc.update(attachOnly.id, { scheduledAt: clock + 20_000 });
      assert.deepEqual(editedAttach.attachments, ["/workspace/uploads/report.docx"]);

      // P1-2: continueFromBreakpoint keeps targetRunId; adding text converts to normal prompt
      const cont = svc.create({
        sessionId: "sess-2",
        scheduledAt: clock + 10_000,
        text: "",
        continueFromBreakpoint: true,
        targetRunId: "run_0003",
      });
      assert.equal(cont.continueFromBreakpoint, true);
      assert.equal(cont.targetRunId, "run_0003");
      const converted = svc.update(cont.id, { text: "New instruction instead" });
      assert.equal(converted.continueFromBreakpoint, undefined);
      assert.equal(converted.targetRunId, undefined);
      assert.equal(converted.text, "New instruction instead");

      // P1-3: cancelSession cancels all pending schedules for sess-1 without touching sess-2
      const cancelledCount = svc.cancelSession("sess-1");
      assert.equal(cancelledCount, 1);
      assert.equal(svc.list("sess-1").length, 0);
      assert.equal(svc.list("sess-2").length, 1);

      // Reload from disk (simulating restart/restore) — cancelled schedule stays cancelled
      svc.stop();
      clock += 30_000;
      const svc2 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push(`${item.id}:${item.text}`);
        },
      });
      await svc2.checkDue();
      assert.deepEqual(delivered, [`${cont.id}:New instruction instead`]);
    });
  });

  it("persists proactiveGuidance (true and false) across restarts and passes it on delivery", async () => {
    await withTempDir(async (dir) => {
      let clock = 2_000_000;
      const svc1 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async () => {},
      });

      const onItem = svc1.create({
        sessionId: "sess-g1",
        scheduledAt: clock + 5_000,
        text: "Run with guidance on",
        proactiveGuidance: true,
      });
      const offItem = svc1.create({
        sessionId: "sess-g2",
        scheduledAt: clock + 6_000,
        text: "Run with guidance off",
        proactiveGuidance: false,
      });
      assert.equal(onItem.proactiveGuidance, true);
      assert.equal(offItem.proactiveGuidance, false);
      svc1.stop();

      // Simulate full app restart and due delivery
      clock += 10_000;
      const delivered: Array<{ id: string; proactiveGuidance: boolean | undefined }> = [];
      const svc2 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push({ id: item.id, proactiveGuidance: item.proactiveGuidance });
        },
      });
      await svc2.checkDue();
      assert.deepEqual(delivered, [
        { id: onItem.id, proactiveGuidance: true },
        { id: offItem.id, proactiveGuidance: false },
      ]);
      svc2.stop();
    });
  });
});
