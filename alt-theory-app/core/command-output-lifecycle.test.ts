import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import {
  createBoundedShellOperations,
  createCommandOutputRegistry,
  extractCommandOutputPath,
  isOwnedCommandOutputPath,
} from "./command-output-lifecycle.js";
import { createSessionShellTool, selectSessionShell } from "./session-shell.js";

test("createBoundedShellOperations passes normal output through untouched", async () => {
  const base: BashOperations = {
    async exec(_command, _cwd, options) {
      options.onData(Buffer.from("line 1\n"));
      options.onData(Buffer.from("line 2\n"));
      return { exitCode: 0 };
    },
  };
  const bounded = createBoundedShellOperations(base, { maxBytes: 1024, tailBytes: 128 });
  const received: Buffer[] = [];
  const res = await bounded.exec("echo hi", process.cwd(), {
    onData: (chunk) => received.push(Buffer.from(chunk)),
  });
  assert.equal(res.exitCode, 0);
  assert.equal(Buffer.concat(received).toString("utf-8"), "line 1\nline 2\n");
});

test("createBoundedShellOperations caps oversized output, respects UTF-8 boundaries, and preserves final tail", async () => {
  const base: BashOperations = {
    async exec(_command, _cwd, options) {
      // Multi-byte CJK + emoji intentionally straddle the 512-byte head cap.
      options.onData(Buffer.from("HEAD-START-中文边界测试🚀".repeat(25) + "\n"));
      for (let i = 0; i < 200; i++) {
        options.onData(Buffer.from(`noise-line-${String(i).padStart(4, "0")}-${"中".repeat(15)}\n`));
      }
      options.onData(Buffer.from("FINAL-ERROR: 最终错误标记🚀\n"));
      return { exitCode: 1 };
    },
  };
  const bounded = createBoundedShellOperations(base, { maxBytes: 512, tailBytes: 160 });
  const received: Buffer[] = [];
  const res = await bounded.exec("noisy", process.cwd(), {
    onData: (chunk) => received.push(Buffer.from(chunk)),
  });
  assert.equal(res.exitCode, 1);
  const combined = Buffer.concat(received);
  const text = combined.toString("utf-8");
  assert.ok(text.startsWith("HEAD-START-中文边界测试🚀"), "keeps leading output up to cap");
  assert.ok(!text.includes("\uFFFD"), "does not split multi-byte UTF-8 characters at head or tail boundary");
  assert.ok(text.includes("omitted to limit disk usage"), "emits omission notice");
  assert.ok(text.includes("FINAL-ERROR: 最终错误标记🚀"), "preserves final tail");
  assert.ok(combined.length < 1024, `total forwarded bytes (${combined.length}) stay strictly bounded`);

  // Slightly over maxBytes (within tailBytes) must forward cleanly without a "0B omitted" banner.
  const tinyOverflow = createBoundedShellOperations(
    {
      async exec(_command, _cwd, options) {
        options.onData(Buffer.from("a".repeat(530)));
        return { exitCode: 0 };
      },
    },
    { maxBytes: 512, tailBytes: 64 },
  );
  const tinyReceived: Buffer[] = [];
  await tinyOverflow.exec("tiny", process.cwd(), { onData: (chunk) => tinyReceived.push(Buffer.from(chunk)) });
  const tinyText = Buffer.concat(tinyReceived).toString("utf-8");
  assert.equal(tinyText, "a".repeat(530));
});

test("createBoundedShellOperations still flushes final tail when exec throws (abort/timeout)", async () => {
  const base: BashOperations = {
    async exec(_command, _cwd, options) {
      options.onData(Buffer.from("a".repeat(600)));
      options.onData(Buffer.from("LAST-WORDS-BEFORE-TIMEOUT\n"));
      throw new Error("timeout:10");
    },
  };
  const bounded = createBoundedShellOperations(base, { maxBytes: 200, tailBytes: 80 });
  const received: Buffer[] = [];
  await assert.rejects(
    () => bounded.exec("slow", process.cwd(), { onData: (chunk) => received.push(Buffer.from(chunk)) }),
    /timeout:10/,
  );
  const text = Buffer.concat(received).toString("utf-8");
  assert.ok(text.includes("omitted to limit disk usage"));
  assert.ok(text.includes("LAST-WORDS-BEFORE-TIMEOUT"));
});

test("isOwnedCommandOutputPath and extractCommandOutputPath enforce strict ownership", () => {
  const fakeTemp = mkdtempSync(join(tmpdir(), "at-owned-temp-"));
  const otherDir = mkdtempSync(join(tmpdir(), "at-other-dir-"));
  try {
    const validBash = join(fakeTemp, "pi-bash-0123456789abcdef.log");
    const validPs = join(fakeTemp, "pi-powershell-abcdef0123456789.log");
    const unrelated = join(fakeTemp, "user-important.log");
    const outside = join(otherDir, "pi-bash-0123456789abcdef.log");

    assert.equal(isOwnedCommandOutputPath(validBash, fakeTemp), true);
    assert.equal(isOwnedCommandOutputPath(validPs, fakeTemp), true);
    assert.equal(isOwnedCommandOutputPath(unrelated, fakeTemp), false);
    assert.equal(isOwnedCommandOutputPath(outside, fakeTemp), false);
    assert.equal(isOwnedCommandOutputPath("pi-bash-0123456789abcdef.log", fakeTemp), false);

    assert.equal(extractCommandOutputPath({ fullOutputPath: validBash }), validBash);
    assert.equal(
      extractCommandOutputPath(undefined, `some output\n\n[Showing lines 1-10. Full output: ${validPs}]\n\nCommand aborted`),
      validPs,
    );
  } finally {
    rmSync(fakeTemp, { recursive: true, force: true });
    rmSync(otherDir, { recursive: true, force: true });
  }
});

test("CommandOutputRegistry cleans expired and over-budget tracked files while protecting active and untracked files", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "at-cmd-data-"));
  const fakeTemp = mkdtempSync(join(tmpdir(), "at-cmd-temp-"));
  try {
    const now = Date.now();
    const oldFile = join(fakeTemp, "pi-bash-1111111111111111.log");
    const activeFile = join(fakeTemp, "pi-bash-2222222222222222.log");
    const recentOlder = join(fakeTemp, "pi-powershell-3333333333333333.log");
    const recentNewer = join(fakeTemp, "pi-powershell-4444444444444444.log");
    const foreignPiFile = join(fakeTemp, "pi-bash-9999999999999999.log");
    const userFile = join(fakeTemp, "notes.log");

    writeFileSync(oldFile, "x".repeat(400));
    writeFileSync(activeFile, "x".repeat(400));
    writeFileSync(recentOlder, "x".repeat(400));
    writeFileSync(recentNewer, "x".repeat(400));
    writeFileSync(foreignPiFile, "do not touch");
    writeFileSync(userFile, "user file");

    // Backdate files so mtime reflects their intended ages.
    const oldSec = (now - 48 * 60 * 60 * 1000) / 1000;
    const recentOlderSec = (now - 2 * 60 * 60 * 1000) / 1000;
    const recentNewerSec = (now - 10 * 60 * 1000) / 1000;
    utimesSync(oldFile, oldSec, oldSec);
    utimesSync(activeFile, oldSec, oldSec);
    utimesSync(recentOlder, recentOlderSec, recentOlderSec);
    utimesSync(recentNewer, recentNewerSec, recentNewerSec);
    utimesSync(foreignPiFile, oldSec, oldSec);

    // Seed persisted registry as if written by a prior server run.
    const regPath = join(dataDir, "command-output-files.json");
    writeFileSync(
      regPath,
      JSON.stringify({
        version: 1,
        files: [
          { path: oldFile, createdAt: now - 48 * 60 * 60 * 1000 },
          { path: activeFile, createdAt: now - 48 * 60 * 60 * 1000 },
          { path: recentOlder, createdAt: now - 2 * 60 * 60 * 1000 },
          { path: recentNewer, createdAt: now - 10 * 60 * 1000 },
        ],
      }),
    );

    // Reload via a fresh registry instance (simulating restart) and re-mark activeFile as active.
    const reloaded = createCommandOutputRegistry({
      dataDir,
      tempDir: fakeTemp,
      maxAgeMs: 24 * 60 * 60 * 1000,
      maxTotalBytes: 900, // active(400) + recentNewer(400) = 800 <= 900; recentOlder pushes to 1200 -> evicted
      maxFiles: 10,
    });
    reloaded.markActive(activeFile);

    const result = reloaded.sweep(now);
    assert.equal(result.removed, 2, "removes expired oldFile and over-budget recentOlder");
    assert.equal(existsSync(oldFile), false, "expired tracked file deleted");
    assert.equal(existsSync(recentOlder), false, "oldest non-active file evicted to satisfy byte budget");
    assert.equal(existsSync(activeFile), true, "active file is never deleted");
    assert.equal(existsSync(recentNewer), true, "newest recent file stays readable");
    assert.equal(existsSync(foreignPiFile), true, "untracked pi-bash file is never touched");
    assert.equal(existsSync(userFile), true, "unrelated user temp file is never touched");

    // Verify opportunistic eviction on markFinished when a new file pushes over budget.
    const burstFile = join(fakeTemp, "pi-bash-5555555555555555.log");
    writeFileSync(burstFile, "x".repeat(450));
    reloaded.markFinished(burstFile);
    assert.equal(existsSync(recentNewer), false, "opportunistic eviction removes oldest non-active file");
    assert.equal(existsSync(burstFile), true, "newly finished file stays readable");
    assert.equal(existsSync(activeFile), true, "active file remains protected during opportunistic eviction");

    // Even when active files alone already exceed maxTotalBytes, markFinished must never self-evict the just-finished file.
    const heavyActive = join(fakeTemp, "pi-bash-6666666666666666.log");
    const justFinished = join(fakeTemp, "pi-bash-7777777777777777.log");
    writeFileSync(heavyActive, "x".repeat(1000));
    writeFileSync(justFinished, "x".repeat(200));
    reloaded.markActive(heavyActive);
    reloaded.markActive(justFinished);
    reloaded.markFinished(justFinished);
    assert.equal(existsSync(justFinished), true, "just-finished file is protected from self-eviction");
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(fakeTemp, { recursive: true, force: true });
  }
});

test("createSessionShellTool tracks Pi temp output files and preserves full output readability", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "at-shell-e2e-"));
  const lifecycle = createCommandOutputRegistry({
    dataDir,
    maxAgeMs: 60 * 60 * 1000,
  });
  let createdPath: string | null = null;
  try {
    const shell = process.platform === "win32" ? { tool: "powershell" as const } : selectSessionShell();
    const tool = createSessionShellTool(process.cwd(), shell, undefined, {
      outputLifecycle: lifecycle,
    });
    // Emit >60 KiB so Pi's OutputAccumulator (>50 KiB) spills to a temp file.
    const nodeBin = process.execPath;
    const js = "for (let i = 1; i <= 2200; i++) console.log('line-' + i + '-abcdefghijklmnopqrstuvwxyz0123456789')";
    const cmd = shell.tool === "powershell"
      ? `& '${nodeBin}' -e "${js}"`
      : `'${nodeBin.replace(/\\/g, "/")}' -e "${js}"`;

    const result = await tool.execute("call-1", { command: cmd }, undefined, undefined, undefined as never);
    createdPath = extractCommandOutputPath(result?.details);
    assert.ok(createdPath, `Pi created a fullOutputPath for >50 KiB output (result=${JSON.stringify(result?.content)})`);
    assert.equal(existsSync(createdPath), true, "full output file exists and is readable right after command");
    assert.ok(readFileSync(createdPath, "utf-8").includes("line-1-"), "beginning of full output is preserved on disk");
    assert.ok(readFileSync(createdPath, "utf-8").includes("line-2200-"), "end of full output is preserved on disk");
    assert.equal(lifecycle.trackedCount(), 1, "lifecycle tracked the created temp output file");

    // Once past TTL, sweep removes it cleanly.
    const sweep = lifecycle.sweep(Date.now() + 2 * 60 * 60 * 1000);
    assert.equal(sweep.removed, 1);
    assert.equal(existsSync(createdPath), false);
    assert.equal(lifecycle.trackedCount(), 0);
  } finally {
    if (createdPath && existsSync(createdPath)) rmSync(createdPath, { force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
