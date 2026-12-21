import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { runCli } from "./main.js";
import { parseArgs } from "./args.js";
import { atomicWrite, commandPrefix, normalizeTitle, waitForRun } from "./collaboration.js";
import { sessionUrl } from "./desktop-profile.js";
import type { Client } from "./client.js";

test("the external skill installs and updates its docs with the current executable command", async () => {
  const { installSkill, listDestinations, cliInvocation } = createRequire(import.meta.url)("../../electron/external-agent-skill.cjs");
  const resourceRoot = fileURLToPath(new URL("../../", import.meta.url));
  const home = await mkdtemp(join(tmpdir(), "at-external-skill-"));
  try {
    await mkdir(join(home, ".codex", "skills"), { recursive: true });
    assert.deepEqual(listDestinations(home).map(({ id }) => id), ["agents", "codex"]);
    const invocation = cliInvocation({
      packaged: true, codeRoot: resourceRoot, executable: join(home, "Test app", "AltTheory.exe"), platform: "win32",
    });
    assert.ok(invocation.startsWith('"') && invocation.endsWith('alt-theory.cmd"') && !invocation.startsWith("& "));
    const devWin = cliInvocation({ packaged: false, codeRoot: resourceRoot, executable: "node.exe", platform: "win32" });
    assert.equal(devWin, `npm --prefix "${resourceRoot}" run --silent alt-theory --`);
    const macPackaged = cliInvocation({
      packaged: true, codeRoot: resourceRoot, executable: "/Applications/AltTheory.app/Contents/MacOS/AltTheory", platform: "darwin",
    });
    assert.equal(macPackaged, "'/Applications/AltTheory.app/Contents/MacOS/AltTheory' --cli");
    const source = { home, resourceRoot, invocation };
    const installed = installSkill(source, "agents");
    const installedSkill = await readFile(join(installed.path, "SKILL.md"), "utf8");
    assert.ok(installedSkill.includes("`" + invocation + "` (prefix with `&` in PowerShell)"));
    assert.match(await readFile(join(installed.path, "references", "session-data-format.md"), "utf8"), /skip thinking/);
    installSkill({ ...source, invocation: "new-app --cli" }, "agents");
    const updatedSkill = await readFile(join(installed.path, "SKILL.md"), "utf8");
    assert.match(updatedSkill, /`new-app --cli`\./);
    assert.doesNotMatch(updatedSkill, /prefix with `&` in PowerShell/);
    assert.deepEqual((await readdir(installed.path)).sort(), ["SKILL.md", "references"]);
    assert.throws(() => installSkill(source, "../outside"), /unavailable/);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("the command help exists for every entry point and repeated attachments preserve order", async () => {
  for (const command of ["sessions", "read", "start", "reply", "wait", "approve", "stop", "open", "link", "list", "headless"]) {
    const output = await runCli([command, "--help"]);
    assert.equal(output.exitCode, 0);
    assert.match(String(output.lines), new RegExp("alt-theory " + command));
  }
  assert.deepEqual(parseArgs(["--json", "reply", "sample", "--attach", "first file", "--attach=second", "--prompt=--literal"]).flags.attach,
    ["first file", "second"]);
});


test("creation titles normalize and reject empty or overlong values", () => {
  assert.equal(normalizeTitle("  Stage 1   baseline "), "Stage 1 baseline");
  assert.throws(() => normalizeTitle("   "), /non-empty/);
  assert.throws(() => normalizeTitle("x".repeat(81)), /80/);
  const parsed = parseArgs(["start", "--title", "Cond A", "--prompt", "question"]);
  assert.equal(parsed.flags.title, "Cond A");
  assert.equal(
    parseArgs(["start", "--role-file", "notes/role.md", "--prompt", "question"]).flags["role-file"],
    "notes/role.md",
  );
});

test("wait preserves an existing output on a cutoff, then replaces it for the requested successful run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "at-cli-result-"));
  const out = join(dir, "result.md");
  try {
    await writeFile(out, "previous");
    const old = { runId: "old", status: "completed", result: "partial",
      turnOutcome: { truncated: true, hasFinalText: true, stopReason: "length", finalAssistantRowId: "a:0" } };
    const fresh = { runId: "fresh", status: "completed", result: "final",
      turnOutcome: { truncated: false, hasFinalText: true, stopReason: "stop" } };
    const client = {
      state: async () => ({ run: fresh, snapshot: { status: "idle" }, pending: [] }),
      run: async (_id: string, runId: string) => runId === "old" ? old : fresh,
    } as unknown as Client;
    const cut = await waitForRun(client, "sample", "old", { out });
    assert.equal(cut.status, "truncated");
    assert.equal(cut.exitCode, 3);
    assert.equal(cut.outputWritten, false);
    assert.equal(await readFile(out, "utf8"), "previous");
    const completed = await waitForRun(client, "sample", "fresh", { out });
    assert.equal(completed.outputWritten, true);
    assert.equal(await readFile(out, "utf8"), "final");
    await assert.rejects(atomicWrite(dir, "cannot replace a directory"));
    assert.deepEqual(await readdir(dir), ["result.md"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("wait times out with the exact rejoin command while the run is active", async () => {
  const client = {
    state: async () => ({ run: { runId: "run-1", status: "accepted" }, snapshot: { status: "running" }, pending: [] }),
  } as unknown as Client;
  const output = await waitForRun(client, "sample", "run-1", {}, 30);
  assert.equal(output.exitCode, 3);
  assert.equal(output.status, "timeout");
  assert.equal(output.next, "alt-theory wait 'sample' --run-id 'run-1'");
});

test("lab continuation commands keep the alt-lab prefix and receipts carry the conversation link", async () => {
  const labDir = join(homedir(), ".alt-theory", "lab", "data");
  const active = {
    state: async () => ({ run: { runId: "run-1", status: "accepted" }, snapshot: { status: "running" }, pending: [] }),
  } as unknown as Client;
  const timeout = await waitForRun(active, "sample", "run-1", {}, 30, labDir);
  assert.equal(timeout.url, sessionUrl(labDir, "sample"));
  assert.equal(commandPrefix({}, { ALT_THEORY_CLI_PREFIX: "alt-lab" }), "alt-lab");
  const done = {
    state: async () => ({ run: null, snapshot: { status: "idle" }, pending: [] }),
    run: async () => ({ runId: "run-1", status: "completed", result: "ok",
      turnOutcome: { truncated: false, hasFinalText: true, stopReason: "stop", finalAssistantRowId: "m:0" } }),
  } as unknown as Client;
  const completed = await waitForRun(done, "sample", "run-1", {}, 2000, labDir);
  assert.equal(completed.status, "completed");
  assert.equal(completed.url, sessionUrl(labDir, "sample", "m:0"));
  assert.equal(completed.row, "m:0");
});

