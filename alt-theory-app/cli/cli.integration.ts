import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createSessionDirs } from "../core/data-dir.js";
import { upsertProvider, setActive } from "../web-server/config-store.js";
import { writeAppSettings, readAppSettings } from "../web-server/app-settings.js";
import { appendRunRecord } from "../web-server/run-records.js";
import { readInstance } from "./client.js";
import { runCli } from "./main.js";
import type { Receipt } from "./collaboration.js";

const cli = (root: string, ...args: string[]) => runCli(["--data-dir", root, ...args]);

function invokeCli(root: string, stdin: string, ...args: string[]) {
  const entry = fileURLToPath(new URL("./main.ts", import.meta.url));
  return new Promise<{ output: Receipt; code: number | null }>((done, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", entry, "--data-dir", root, "--json", ...args], {
      windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      try { done({ output: JSON.parse(stdout), code }); } catch { reject(new Error(stderr || stdout)); }
    });
    child.stdin.end(stdin);
  });
}

test("offline CLI searches a collection and reads the annotated thinking and full tool row", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-history-"));
  try {
    const id = "d0a1ad76-628a-490d-8ec6-7ab45bd13564";
    const dirs = createSessionDirs(root, id);
    const history = join(dirs.piSessionDir, "source.jsonl");
    const timestamp = "2026-06-01T09:00:00Z";
    const header = join(dirs.recordsDir, "session.json");
    const manifest = join(dirs.recordsDir, "assembly-manifest.json");
    writeFileSync(header, JSON.stringify({ schemaVersion: 1, recordType: "session", recordModel: "v0.4", sessionId: id, createdAt: timestamp }));
    const original = readFileSync(header, "utf8");
    writeFileSync(manifest, JSON.stringify({
      provider: "test", model: "reader", effectiveThinking: { source: "user", level: "high", chosen: "high" }, piSessionFile: history,
    }));
    const message = (entryId: string, parentId: string | null, detail: object) => ({
      type: "message", id: entryId, parentId, timestamp, message: { timestamp: 0, ...detail },
    });
    writeFileSync(history, [
      { version: 3, type: "session", id, cwd: root, timestamp },
      message("u", null, { role: "user", content: [{ type: "text", text: "Read this excerpt" }] }),
      message("a", "u", { role: "assistant", stopReason: "toolUse", content: [
        { type: "thinking", thinking: "A hypothesis to investigate" },
        { type: "toolCall", id: "lookup", name: "read", arguments: { path: "evidence.md" } },
      ] }),
      message("t", "a", { role: "toolResult", toolCallId: "lookup", toolName: "read", content: [{ type: "text", text: "evidence ".repeat(3000) + "end of evidence" }] }),
      message("b", "t", { role: "assistant", stopReason: "length", content: [{ type: "thinking", thinking: "Budget exhausted" }] }),
    ].map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    writeFileSync(join(dirs.recordsDir, "marks.json"), JSON.stringify({
      bookmarks: [{ row: "u:0", note: "Background memo", createdAt: timestamp, updatedAt: timestamp }],
      marks: [{ row: "a:0#thinking", kind: "hl-1", quote: "hypothesis", prefix: "", suffix: "", note: "Methods note" }],
    }));
    const ended = appendRunRecord(dirs.recordsDir, {
      sessionId: id, runId: "run-1", turnId: "turn-1", revisionId: "rev-1", branchId: "main",
      status: "completed", piSessionFile: history, userEntryId: "u", assistantEntryIds: ["a", "b"],
      supersedesRunId: null, acceptedAt: timestamp, completedAt: timestamp,
    });
    appendRunRecord(dirs.recordsDir, {
      ...ended, runId: "run-abandoned", turnId: "turn-2", revisionId: "rev-2",
      status: "accepted", userEntryId: null, assistantEntryIds: [], completedAt: null,
    });
    const listed = await cli(root, "sessions", "background", "--marks");
    assert.equal((listed.items as { row: string }[])[0]?.row, "u:0");
    const marks = await cli(root, "sessions", "Methods", "--marks", id);
    assert.equal((marks.items as { row: string }[])[0]?.row, "a:0");
    const read = await cli(root, "read", id);
    assert.equal(read.exitCode, 0, JSON.stringify(read));
    assert.match(String(read.lines), /stale_accepted.*high.*\[a:0\] Thinking.*\[b:0\] Output limit/);
    assert.doesNotMatch(String(read.lines), /A hypothesis to investigate|end of evidence/);
    const tool = await cli(root, "read", id, "--row", "a:1", "--full");
    assert.match(String(tool.lines), /\[a:1\].*end of evidence.*A hypothesis to investigate/);
    const page = await cli(root, "read", id, "--before", "a:1", "--count", "1");
    assert.match(String(page.lines), /\[a:0\] Thinking/);
    assert.equal(readFileSync(header, "utf8"), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI starts an isolated server, reviews an attachment, and resumes after approval or a thinking cutoff", { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-online-"));
  const data = join(root, "data");
  const piDir = join(root, "pi");
  const project = join(root, "project");
  mkdirSync(piDir);
  mkdirSync(project);
  const doc = join(root, "peer review evidence.txt");
  writeFileSync(doc, "Evidence for the peer review.");
  let attached = false;
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const { messages, model } = JSON.parse(body);
    const last = messages.findLast((m: { role: string }) => m.role === "user" || m.role === "tool");
    const text = JSON.stringify(last?.content) ?? "";
    const tool = last?.role === "user" && text.includes("write the evidence");
    const cut = last?.role === "user" && text.includes("short budget");
    if (text.includes("peer review")) attached ||= text.includes("peer review evidence.txt");
    const delta = tool ? {
      tool_calls: [{ index: 0, id: "write-fixture", type: "function", function: {
        name: "write", arguments: JSON.stringify({ path: join(project, "evidence.md"), content: "Evidence." }),
      } }],
    } : cut ? { reasoning_content: "Thinking about the result." } :
      { content: last?.role === "tool" && text.includes("summarize instead") ? "Summary without writing." :
        text.includes("Continue") ? "Recovered final answer." : "Peer review complete." };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [{ index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: tool ? "tool_calls" : cut ? "length" : "stop" }]) {
      res.write("data: " + JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model, choices: [choice] }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  try {
    await new Promise<void>((ready) => provider.listen(0, "127.0.0.1", ready));
    const address = provider.address();
    assert.ok(address && typeof address !== "string");
    await upsertProvider(piDir, {
      name: "fixture", baseUrl: "http://127.0.0.1:" + address.port + "/v1", api: "openai-completions",
      apiKey: "fixture", models: [{ id: "reviewer" }],
    }, { keyStorage: "literal" });
    await setActive(piDir, "fixture", "reviewer");
    writeAppSettings(data, { ...readAppSettings(data),
      defaultPermission: "read-only",
      workingFolders: { global: [], projects: [{ id: "lab", name: "Research lab", primaryDir: project, secondaryDirs: [] }] },
    });
    const started = await cli(data, "headless", "start", "--pi-dir", piDir);
    assert.equal(started.status, "started", JSON.stringify(started));
    assert.equal((await cli(data, "headless", "status")).piDir, piDir);
    assert.equal(readInstance(data)?.mode, "headless");
    const partial = await cli(data, "start", "--prompt", "Review this", "--attach", join(root, "missing.txt"));
    assert.equal(partial.exitCode, 1);
    assert.equal(partial.step, "attachments");
    assert.match(String(partial.next), /reply.*--attach/);
    assert.ok(partial.sessionId);
    const out = join(root, "answer.md");
    const { output: review, code } = await invokeCli(data, "Please peer review the attached evidence.",
      "start", "--project", "Research", "--model", "fixture/reviewer", "--ref", "study", "--attach", doc, "--out", out);
    assert.equal(code, 0, JSON.stringify(review));
    assert.equal(review.status, "completed", JSON.stringify(review));
    assert.equal(attached, true);
    assert.equal(readFileSync(out, "utf8"), "Peer review complete.");
    assert.equal((review.config as { role: unknown; kb: unknown }).role, null);
    assert.equal((review.config as { kb: unknown }).kb, "none");
    const id = String(review.sessionId);
    const denial = await cli(data, "reply", id, "--prompt", "Please write the evidence.");
    assert.equal(denial.status, "approval_required", JSON.stringify(denial));
    assert.equal(denial.exitCode, 2);
    assert.match(String(denial.next), /approve/);
    const readLive = await cli(data, "read", id);
    assert.equal((readLive.context as { activity: string }).activity, "running");
    assert.equal((await cli(data, "approve", id, "--deny", "summarize instead")).result, "Summary without writing.");
    const bounded = await cli(data, "reply", id, "--prompt", "Please write the evidence.", "--on-approval", "stop");
    assert.equal(bounded.status, "needs_human_input", JSON.stringify(bounded));
    assert.match(String(bounded.next), /reply/);
    const { output: cut, code: cutCode } = await invokeCli(data, "", "reply", id, "--prompt", "Use a short budget.", "--out", out);
    assert.equal(cut.status, "truncated_empty", JSON.stringify(cut));
    assert.equal(cut.exitCode, 3);
    assert.equal(cutCode, 3);
    assert.equal(cut.result, null);
    assert.match(String(cut.inspect), /--row.*--full/);
    assert.equal(readFileSync(out, "utf8"), "Peer review complete.");
    const recovered = await cli(data, "reply", id, "--prompt", "Continue with the final answer.");
    assert.equal(recovered.result, "Recovered final answer.");
    const previous = await cli(data, "wait", id, "--run-id", String(review.runId));
    assert.equal(previous.result, "Peer review complete.");
    assert.equal((await cli(data, "headless", "stop")).status, "stopped");
    assert.equal(readInstance(data), undefined);
    assert.equal((await cli(data, "headless", "status")).status, "stopped");
  } finally {
    if (readInstance(data)) await cli(data, "headless", "stop");
    await new Promise<void>((done) => {
      provider.close(() => done());
      provider.closeAllConnections();
    });
    rmSync(root, { recursive: true, force: true });
  }
});
