import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCli } from "./main.js";
import { parseArgs } from "./args.js";
import { atomicWrite, waitForRun } from "./collaboration.js";
import type { Client } from "./client.js";

test("the command help exists for every entry point and repeated attachments preserve order", async () => {
  for (const command of ["sessions", "read", "start", "reply", "wait", "approve", "stop", "list", "headless"]) {
    const output = await runCli([command, "--help"]);
    assert.equal(output.exitCode, 0);
    assert.match(String(output.lines), new RegExp("alt-theory " + command));
  }
  assert.deepEqual(parseArgs(["--json", "reply", "sample", "--attach", "first file", "--attach=second", "--prompt=--literal"]).flags.attach,
    ["first file", "second"]);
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
