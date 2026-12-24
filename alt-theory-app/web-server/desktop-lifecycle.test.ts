import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { BackgroundCommandManager } from "../core/background-command-manager.js";
import { ScheduledMessageService } from "./scheduled-message-service.js";

const require = createRequire(import.meta.url);
const {
  hasPendingWork,
  shouldKeepAliveOnLastWindowClosed,
  buildPendingWorkSummaryLines,
  buildTrayTooltip,
  buildQuitConfirmationCopy,
  createSleepBlockerController,
} = require("../../electron/desktop-lifecycle.cjs");

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "alt-desktop-joint-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
}

describe("WP 3 & WP 4 Joint Desktop Lifecycle", () => {
  it("coordinates tray keep-alive, prevent-app-suspension release, cancel-one, quit, and restart catch-up", async () => {
    await withTempDir(async (dir) => {
      let clock = 1_700_000_000_000;
      const blockerCalls: string[] = [];
      let nextBlockerId = 10;
      const activeBlockers = new Set<number>();
      const fakePowerSaveBlocker = {
        start(type: string) {
          const id = nextBlockerId++;
          activeBlockers.add(id);
          blockerCalls.push(`start:${type}:${id}`);
          return id;
        },
        stop(id: number) {
          activeBlockers.delete(id);
          blockerCalls.push(`stop:${id}`);
        },
        isStarted(id: number) {
          return activeBlockers.has(id);
        },
      };

      const sleepBlocker = createSleepBlockerController(fakePowerSaveBlocker);
      const bgManager = new BackgroundCommandManager();
      const delivered: string[] = [];

      const sched1 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push(`run1:${item.id}`);
        },
      });

      const getSummary = () => ({
        activeCommands: bgManager.activeCount(),
        pendingSchedules: sched1.pendingCount(),
        preventSleep: sched1.needsPreventSleep(),
      });

      // 1. Start a long background command (node sleep) AND create a preventSleep scheduled message
      const startRes = await bgManager.startCommand({
        sessionId: "sess-1",
        toolCallId: "tc-bg-1",
        command: "long-sleep",
        cwd: dir,
        yieldMs: 80,
        operations: {
          exec(_cmd, _cwd, opts) {
            return new Promise((resolve) => {
              const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
                cwd: dir,
                stdio: ["ignore", "pipe", "pipe"],
              });
              child.stdout.on("data", (d: Buffer) => opts.onData(d));
              child.stderr.on("data", (d: Buffer) => opts.onData(d));
              opts.signal?.addEventListener("abort", () => {
                child.kill("SIGTERM");
              });
              child.on("close", (code) => resolve({ exitCode: code }));
            });
          },
        },
      });
      assert.equal(startRes.yielded, true);

      const schedItem = sched1.create({
        sessionId: "sess-1",
        scheduledAt: clock + 30 * 60_000,
        text: "Check results after run",
        preventSleep: true,
      });

      const both = getSummary();
      assert.deepEqual(both, { activeCommands: 1, pendingSchedules: 1, preventSleep: true });
      sleepBlocker.sync(both.preventSleep);
      assert.equal(sleepBlocker.isActive(), true);
      assert.equal(shouldKeepAliveOnLastWindowClosed({ isMac: false, summary: both }), true);
      assert.equal(shouldKeepAliveOnLastWindowClosed({ isMac: true, summary: both }), true);
      assert.match(buildTrayTooltip(both), /1 background command, 1 scheduled message/);
      assert.deepEqual(buildPendingWorkSummaryLines(both), [
        "Background commands running: 1",
        "Scheduled messages pending: 1",
      ]);

      const quitCopy = buildQuitConfirmationCopy(both);
      assert.match(quitCopy.message, /1 active background command and 1 pending scheduled message/);
      assert.match(quitCopy.detail, /stop managed background commands/i);
      assert.match(quitCopy.detail, /caught up after you reopen/i);

      // 2. Cancel the scheduled message -> sleep blocker auto-releases, but Windows still keeps alive for the active command
      sched1.cancel(schedItem.id);
      const onlyCmd = getSummary();
      assert.deepEqual(onlyCmd, { activeCommands: 1, pendingSchedules: 0, preventSleep: false });
      sleepBlocker.sync(onlyCmd.preventSleep);
      assert.equal(sleepBlocker.isActive(), false);
      assert.equal(shouldKeepAliveOnLastWindowClosed({ isMac: false, summary: onlyCmd }), true);

      // 3. Re-add a second schedule, then simulate confirmed full quit -> stops managed command, preserves schedule on disk
      const survivingSched = sched1.create({
        sessionId: "sess-1",
        scheduledAt: clock + 15 * 60_000,
        text: "Catch me up after relaunch",
        preventSleep: true,
      });
      sleepBlocker.sync(getSummary().preventSleep);
      assert.equal(sleepBlocker.isActive(), true);

      // Explicit quit cleanup
      sleepBlocker.release();
      assert.equal(sleepBlocker.isActive(), false);
      await bgManager.shutdownAll();
      sched1.stop();
      assert.equal(bgManager.activeCount(), 0);
      assert.equal(
        shouldKeepAliveOnLastWindowClosed({ isMac: false, summary: { activeCommands: 0, pendingSchedules: 0, preventSleep: false } }),
        false,
      );
      assert.equal(
        shouldKeepAliveOnLastWindowClosed({ isMac: true, summary: { activeCommands: 0, pendingSchedules: 0, preventSleep: false } }),
        true,
      );
      assert.equal(hasPendingWork({ activeCommands: 0, pendingSchedules: 0, preventSleep: false }), false);

      // 4. Relaunch after 20 minutes -> overdue surviving schedule is caught up once
      clock += 20 * 60_000;
      const sched2 = new ScheduledMessageService({
        dataDir: dir,
        now: () => clock,
        disableTimers: true,
        deliver: async (item) => {
          delivered.push(`relaunch:${item.id}:${item.text}`);
        },
      });
      await sched2.checkDue();
      assert.deepEqual(delivered, [`relaunch:${survivingSched.id}:Catch me up after relaunch`]);
      assert.deepEqual(blockerCalls, [
        "start:prevent-app-suspension:10",
        "stop:10",
        "start:prevent-app-suspension:11",
        "stop:11",
      ]);
    });
  });
});
