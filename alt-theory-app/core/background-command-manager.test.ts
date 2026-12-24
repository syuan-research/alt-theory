import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import {
  BackgroundCommandManager,
  createCommandManageTool,
} from "./background-command-manager.js";
import { createCommandOutputRegistry } from "./command-output-lifecycle.js";
import { createSessionShellTool } from "./session-shell.js";
import { createAltTheorySession } from "./alt-theory-core.js";
import { releasable } from "../web-server/runtime-retention.js";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

function extractCommandId(text: string): string {
  const match = text.match(/command_id:\s*(cmd_[0-9a-f]+)/i);
  assert.ok(match, `Expected command_id in:\n${text}`);
  return match[1];
}

/** Real child-process BashOperations using Node so bash-path tests run even inside Windows MSYS2-restricted sandboxes. */
function createNodeChildOperations(): BashOperations {
  return {
    exec(command, cwd, options) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["-e", command], {
          cwd,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let settled = false;
        const finish = (err: Error | null, exitCode: number | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", onAbort);
          if (err) reject(err);
          else resolve({ exitCode });
        };
        const onAbort = () => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          finish(new Error("Command aborted"), null);
        };
        if (options.signal) {
          if (options.signal.aborted) {
            onAbort();
            return;
          }
          options.signal.addEventListener("abort", onAbort, { once: true });
        }
        const timer = options.timeout
          ? setTimeout(() => {
              try {
                child.kill();
              } catch {
                // ignore
              }
              finish(new Error(`Command timed out after ${options.timeout}s`), null);
            }, options.timeout * 1000)
          : undefined;
        child.stdout?.on("data", (d: Buffer) => options.onData(d));
        child.stderr?.on("data", (d: Buffer) => options.onData(d));
        child.on("error", (err) => finish(err, null));
        child.on("close", (code) => finish(null, code));
      });
    },
  };
}

test("WP3 (Windows PowerShell live): short command, streaming long command yield, concurrent work, session retention, and natural completion", async () => {
  if (process.platform !== "win32") return;
  const dir = makeTempDir("alt-wp3-ps-");
  const lifecycle = createCommandOutputRegistry({ dataDir: dir, tempDir: dir });
  const manager = new BackgroundCommandManager({ outputLifecycle: lifecycle, tempDir: dir });

  try {
    const shellTool = createSessionShellTool(dir, { tool: "powershell" }, undefined, {
      outputLifecycle: lifecycle,
      backgroundCommands: manager,
      sessionId: "sess-ps",
      defaultYieldMs: 400,
    });
    const manageTool = createCommandManageTool(manager, "sess-ps");

    // 1. Short command completes directly.
    const shortRes = await shellTool.execute(
      "call-short",
      { command: `Write-Output "short-ok-ps"`, yieldMs: 8000 },
      undefined,
      undefined,
      {} as any,
    );
    assert.match(textOf(shortRes), /short-ok-ps/);
    assert.equal((shortRes.details as any)?.backgroundStatus, "completed");

    // 2. Streaming long command yields control after yieldMs.
    const longCmd = `Write-Output "tick-1"; Start-Sleep -Milliseconds 1200; Write-Output "tick-2"; Start-Sleep -Milliseconds 800; Write-Output "done-ps"`;
    const turnAbort = new AbortController();
    const longRes = await shellTool.execute(
      "call-long",
      { command: longCmd, yieldMs: 300 },
      turnAbort.signal,
      undefined,
      {} as any,
    );
    const commandId = extractCommandId(textOf(longRes));
    assert.equal((longRes.details as any)?.backgroundCommandId, commandId);
    assert.equal((longRes.details as any)?.backgroundStatus, "running");

    // Aborting the model turn AFTER yield must NOT kill the managed background command.
    turnAbort.abort();

    // 3. Perform another operation concurrently while the long command runs.
    const concurrentRes = await shellTool.execute(
      "call-concurrent",
      { command: `Write-Output "concurrent-ps"`, yieldMs: 8000 },
      undefined,
      undefined,
      {} as any,
    );
    assert.match(textOf(concurrentRes), /concurrent-ps/);

    // 4. Session switching & runtime retention keep command findable and session protected.
    assert.ok(manager.list("sess-ps").some((c) => c.id === commandId));
    assert.equal(manager.list("sess-other").length, 0);
    assert.equal(
      releasable({
        sessionId: "sess-ps",
        listeners: 0,
        idle: true,
        hold: 0,
        pendingApprovals: 0,
        queuedSubagent: false,
        activeChildren: false,
        activeBackgroundCommands: manager.activeCount("sess-ps") > 0,
        idleSince: 0,
        onDisk: true,
      }),
      false,
    );

    // 5. Wait for natural completion and verify real exit code & output.
    const waitRes = await manageTool.execute(
      "call-wait",
      { action: "wait", commandId, waitMs: 12000 },
      undefined,
      undefined,
      {} as any,
    );
    const finalSnap = manager.get(commandId);
    assert.ok(finalSnap);
    assert.equal(finalSnap.status, "completed");
    assert.equal(finalSnap.exitCode, 0);
    assert.ok(finalSnap.fullOutputPath && existsSync(finalSnap.fullOutputPath));
    const fullSlice = manager.readOutput(commandId, { offset: 0 });
    assert.ok(fullSlice);
    assert.match(fullSlice.output, /done-ps/);
    assert.match(textOf(waitRes), /completed/i);
  } finally {
    await manager.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("WP3 (managed child process / bash contract): incremental output, manual stop isolation, and shutdownAll", async () => {
  const dir = makeTempDir("alt-wp3-stop-");
  const manager = new BackgroundCommandManager({ tempDir: dir });
  const ops = createNodeChildOperations();

  try {
    const sleeper = `console.log("alive"); setTimeout(() => console.log("late"), 20000);`;
    const resA = await manager.startCommand({
      sessionId: "sess-stop",
      shell: "bash",
      command: sleeper,
      effectiveCommand: sleeper,
      cwd: dir,
      operations: ops,
      yieldMs: 250,
    });
    const resB = await manager.startCommand({
      sessionId: "sess-stop",
      shell: "bash",
      command: sleeper,
      effectiveCommand: sleeper,
      cwd: dir,
      operations: ops,
      yieldMs: 250,
    });
    assert.equal(resA.yielded, true);
    assert.equal(resB.yielded, true);
    assert.equal(manager.activeCount("sess-stop"), 2);

    // Stop only A; B must keep running.
    const manageTool = createCommandManageTool(manager, "sess-stop");
    const stopRes = await manageTool.execute(
      "c-stop",
      { action: "stop", commandId: resA.snapshot.id },
      undefined,
      undefined,
      {} as any,
    );
    assert.match(textOf(stopRes), /stopped/i);
    assert.equal(manager.get(resA.snapshot.id)?.status, "stopped");
    assert.equal(manager.get(resB.snapshot.id)?.status, "running");
    assert.equal(manager.activeCount("sess-stop"), 1);

    // Cleanly terminate B on shutdownAll.
    await manager.shutdownAll();
    assert.equal(manager.activeCount("sess-stop"), 0);
    assert.equal(manager.get(resB.snapshot.id)?.status, "stopped");
  } finally {
    await manager.shutdownAll();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("WP3: PTC (codemode) launches managed background command, script exits first, and command completes naturally", async () => {
  const dir = makeTempDir("alt-wp3-ptc-");
  const manager = new BackgroundCommandManager({ tempDir: dir });
  const appContextPath = join(dir, "ALTTHEORY.md");
  const kbDir = join(dir, "kb");
  const sessionDir = join(dir, "pi-session");
  const recordsDir = join(dir, "records");
  const writeDir = join(dir, "write");

  mkdirSync(kbDir, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });
  mkdirSync(recordsDir, { recursive: true });
  mkdirSync(writeDir, { recursive: true });
  writeFileSync(appContextPath, "# Test Context\n", "utf8");

  try {
    // Register a managed PowerShell tool (on Windows) or session shell tool so PTC invokes it live.
    const psShellTool = process.platform === "win32"
      ? createSessionShellTool(dir, { tool: "powershell" }, undefined, {
          backgroundCommands: manager,
          sessionId: "sess-ptc-bg",
          defaultYieldMs: 250,
        })
      : undefined;

    const created = await createAltTheorySession({
      sessionId: "sess-ptc-bg",
      appContextPath,
      kbDir,
      sessionCwd: dir,
      piSessionDir: sessionDir,
      recordsDir,
      writeDir,
      altMode: "work",
      fullAccess: true,
      resourceDiscovery: "clean",
      modelHooks: false,
      backgroundCommands: manager,
      defaultCommandYieldMs: 250,
      extraTools: psShellTool ? [{ ...psShellTool, name: "run_ps_bg" }] : [],
    });

    try {
      const activeNames = created.session.getActiveToolNames();
      assert.ok(activeNames.includes("codemode"));
      assert.ok(activeNames.includes("command_manage"));

      await created.session.bindExtensions({
        uiContext: { select: async () => "Allow once", notify: () => {} } as never,
      });

      const codemodeTool = created.session.agent.state.tools.find((t) => t.name === "codemode");
      assert.ok(codemodeTool, "codemode tool should be registered");

      const toolToCall = psShellTool ? "run_ps_bg" : "bash";
      const bgCmd = psShellTool
        ? `Write-Output "ptc-start"; Start-Sleep -Milliseconds 1400; Write-Output "ptc-finished"`
        : `echo "ptc-start"; sleep 1.4; echo "ptc-finished"`;

      const code = `
        const out = await tools.${toolToCall}({ command: ${JSON.stringify(bgCmd)}, yieldMs: 200 });
        return out;
      `;

      const callId = "cm-bg-1";
      (created.session.agent.state.messages as unknown[]).push({
        role: "assistant",
        content: [{ type: "toolCall", id: callId, name: "codemode", arguments: { code } }],
        api: "openai-completions",
        provider: "test",
        model: "test",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "toolUse",
        timestamp: Date.now(),
      });

      const outcome = await codemodeTool.execute(callId, { code });
      const outText = textOf(outcome as any);
      const commandId = extractCommandId(outText);

      // Script has already exited; verify Pi's script-end cancellation did NOT kill the background command.
      const snapAfterScript = manager.get(commandId);
      assert.ok(snapAfterScript);
      assert.equal(snapAfterScript.status, "running", "Background command must survive codemode script exit");

      // Wait for natural completion and verify real output.
      const waited = await manager.wait(commandId, { waitMs: 12000 });
      assert.ok(waited);
      assert.equal(waited.snapshot.status, "completed");
      assert.equal(waited.snapshot.exitCode, 0);
      const fullSlice = manager.readOutput(commandId, { offset: 0 });
      assert.ok(fullSlice);
      assert.match(fullSlice.output, /ptc-finished/);
    } finally {
      created.session.dispose();
    }
  } finally {
    await manager.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  }
});
