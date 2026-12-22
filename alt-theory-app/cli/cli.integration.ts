import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createSessionDirs } from "../core/data-dir.js";
import { upsertProvider, setActive } from "../web-server/config-store.js";
import { writeAppSettings, readAppSettings } from "../web-server/app-settings.js";
import { appendRunRecord } from "../web-server/run-records.js";
import { readInstance } from "./client.js";
import { runCli } from "./main.js";
import type { Receipt } from "./collaboration.js";
import JSZip from "jszip";
import type { HistoryHit, HistoryCoverage } from "../web-server/local-history-index.js";

const packagedCli = process.env.ALT_THEORY_TEST_PACKAGED_CLI;
const cli = async (root: string, ...args: string[]) => packagedCli
  ? (await invokeCli(root, "", ...args)).output
  : runCli(["--data-dir", root, ...args]);

function invokeCli(root: string, stdin: string, ...args: string[]) {
  const entry = fileURLToPath(new URL("./main.ts", import.meta.url));
  const cliArgs = ["--data-dir", root, "--json", ...args];
  return new Promise<{ output: Receipt; code: number | null }>((done, reject) => {
    const windows = process.platform === "win32" && Boolean(packagedCli?.endsWith(".cmd"));
    const command = windows ? (process.env.ComSpec ?? "cmd.exe") : packagedCli ?? process.execPath;
    const args = windows
      ? ["/d", "/s", "/c", '"' + [resolve(packagedCli!), ...cliArgs].map((part) => '"' + part + '"').join(" ") + '"']
      : packagedCli ? ["--cli", ...cliArgs] : ["--import", "tsx", entry, ...cliArgs];
    const child = spawn(command, args, {
      ...(packagedCli ? { cwd: root } : {}), windowsVerbatimArguments: windows,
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
      message("abort", "t", { role: "assistant", stopReason: "aborted", content: [
        { type: "toolCall", id: "lookup", name: "read", arguments: { path: "cancelled.md" } },
      ] }),
      message("b", "abort", { role: "assistant", stopReason: "length", content: [{ type: "thinking", thinking: "Budget exhausted" }] }),
      message("detached", "t", { role: "assistant", stopReason: "toolUse", content: [
        { type: "toolCall", id: "lookup", name: "read", arguments: { path: "other.md" } },
      ] }),
      message("detached-result", "detached", { role: "toolResult", toolCallId: "lookup", toolName: "read",
        content: [{ type: "text", text: "a result from another attempt" }] }),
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
    assert.equal(((await cli(root, "sessions", "--marks=")).items as unknown[]).length, 2);
    const read = await cli(root, "read", id);
    assert.equal(read.exitCode, 0, JSON.stringify(read));
    const reading = (receipt: Receipt) => receipt.view as {
      rows: { rowId: string; text: string; thinking?: string; stopReason?: string }[];
    };
    assert.equal((read.context as { activity: string }).activity, "stale_accepted");
    assert.equal((read.context as { effectiveThinking: { level: string } }).effectiveThinking.level, "high");
    assert.ok(reading(read).rows.some((row) => row.rowId === "a:0" && !row.thinking));
    assert.ok(reading(read).rows.some((row) => row.rowId === "b:0" && row.stopReason === "length"));
    assert.doesNotMatch(JSON.stringify(reading(read).rows), /A hypothesis to investigate|end of evidence/);
    const tool = await cli(root, "read", id, "--row", "a:1", "--full");
    assert.match(reading(tool).rows[0].text, /end of evidence/);
    assert.equal(reading(tool).rows[0].thinking, "A hypothesis to investigate");
    const nearby = await cli(root, "read", id, "--row", "a:1", "--full", "--count", "1", "--thinking");
    assert.equal(reading(nearby).rows.filter((row) => row.thinking === "A hypothesis to investigate").length, 1);
    const aborted = await cli(root, "read", id, "--row", "abort:0", "--full");
    assert.equal(reading(aborted).rows[0].rowId, "abort:0");
    assert.doesNotMatch(JSON.stringify(reading(aborted).rows), /a result from another attempt/);
    const page = await cli(root, "read", id, "--before", "a:1", "--count", "1");
    assert.equal(reading(page).rows[0].rowId, "a:0");
    assert.equal(readFileSync(header, "utf8"), original);
    if (packagedCli) {
      assert.equal((await invokeCli(root, "", "--help")).code, 0);
      assert.equal((await invokeCli(root, "", "read", "missing")).code, 1);
      assert.equal(((await cli(root, "sessions")).sessions as unknown[]).length, 1);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("local history finds a user's original Codex message, pages around it and exports the same full text", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-connector-history-"));
  const dataDir = join(root, "alt");
  const sources = join(root, "codex", "sessions");
  const previous = process.env.CODEX_SESSIONS_DIR;
  const previousDb = process.env.CODEX_STATE_DB_PATH;
  process.env.CODEX_SESSIONS_DIR = sources;
  process.env.CODEX_STATE_DB_PATH = join(root, "no-codex-db.sqlite");
  try {
    mkdirSync(dataDir);
    mkdirSync(sources, { recursive: true });
    const id = "56f166cc-71ee-4f14-acf2-c6b105316c85";
    const path = join(sources, `rollout-2026-12-19T12-00-00-${id}.jsonl`);
    const timestamp = "2026-12-19T12:00:00.000Z";
    const record = (type: string, payload: object) => ({ timestamp, type, payload });
    const msg = (role: "user" | "assistant", text: string) => record("response_item", {
      type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }],
    });
    const longAnswer = "Findings follow. ".repeat(300) + "Final evidence outside the preview.";
    const lines = (...records: object[]) => records.map((row) => JSON.stringify(row)).join("\n") + "\n";
    writeFileSync(path, lines(
      record("session_meta", { id, timestamp, cwd: root }),
      record("event_msg", { type: "task_started" }),
      msg("user", "Earlier discussion"),
      msg("assistant", "抽樣 here is the assistant's formulation"),
      record("event_msg", { type: "task_complete" }),
      record("event_msg", { type: "task_started" }),
      msg("user", "<environment_context>抽樣 injected context</environment_context>"),
      msg("user", "我先以抽樣比較這兩條路徑"),
      record("event_msg", { type: "user_message", message: "我先以抽樣比較這兩條路徑" }),
      record("response_item", { type: "function_call", call_id: "inspect", name: "read", arguments: '{"file":"paper.md"}' }),
      record("response_item", { type: "function_call_output", call_id: "inspect", output: "Tool-only marker" }),
      msg("assistant", longAnswer),
      record("event_msg", { type: "task_complete" }),
    ));
    const found = await cli(dataDir, "sessions", "抽樣", "--role", "user", "--source", "codex");
    assert.equal(found.exitCode, 0, JSON.stringify(found));
    assert.equal((found.coverage as HistoryCoverage).pending, false);
    const hits = found.hits as HistoryHit[];
    assert.equal(hits.length, 1);
    assert.equal(hits[0].excerpt, "我先以抽樣比較這兩條路徑");
    const around = await cli(dataDir, "read", hits[0].reference);
    assert.equal(around.exitCode, 0, JSON.stringify(around));
    assert.match(JSON.stringify(around.view), /Earlier discussion|我先以抽樣/);
    assert.doesNotMatch(JSON.stringify(around.view), /Tool-only marker/);
    const row = hits[0].row!;
    const later = await cli(dataDir, "read", id, "--source", "codex", "--after", row, "--count", "1");
    const laterRows = (later.view as { rows: { rowId: string; text: string }[] }).rows;
    const all = await cli(dataDir, "read", id, "--source", "codex", "--all");
    assert.ok((all.view as { rows: { text: string }[] }).rows.some((msg) => msg.text === longAnswer));
    const exported = join(root, "handoff.md");
    const saved = await cli(dataDir, "read", id, "--source", "codex", "--from", row, "--to", laterRows[0].rowId, "--export", exported);
    assert.equal(saved.exitCode, 0, JSON.stringify(saved));
    const markdown = readFileSync(exported, "utf8");
    assert.ok(markdown.includes(longAnswer) && markdown.includes(hits[0].reference));
    const withTools = await cli(dataDir, "read", id, "--source", "codex", "--all", "--tool-output");
    assert.match(JSON.stringify(withTools.view), /Tool-only marker/);
    assert.equal(((await cli(dataDir, "sessions", "Tool-only marker", "--source", "codex")).hits as HistoryHit[]).length, 0);

    appendFileSync(path, lines(record("event_msg", { type: "task_started" }),
      record("event_msg", { type: "user_message", message: "追加寫入後的續聊" })));
    const updated = await cli(dataDir, "sessions", "續聊", "--source", "codex", "--role", "user");
    assert.equal((updated.hits as HistoryHit[])[0]?.excerpt, "追加寫入後的續聊");
    if (!packagedCli) {
      const offlineAfterAppend = await cli(dataDir, "read", hits[0].reference);
      appendFileSync(path, lines(msg("user", "追加寫入後的續聊")));
      const { createAltTheoryServer } = await import("../web-server/server.js");
      const server = createAltTheoryServer({ dataDir, localAgentMode: "headless", resourceDiscovery: "clean" });
      try {
        await new Promise<void>((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
        const online = await cli(dataDir, "sessions", "抽樣", "--source", "codex", "--role", "user", "--wait-index");
        assert.deepEqual((online.hits as HistoryHit[]).map((hit) => hit.reference), [hits[0].reference]);
        const onlineRead = await cli(dataDir, "read", hits[0].reference);
        assert.deepEqual(onlineRead.view, JSON.parse(JSON.stringify(offlineAfterAppend.view)));
        const appended = await cli(dataDir, "sessions", "續聊", "--source", "codex", "--role", "user", "--wait-index");
        assert.deepEqual((appended.hits as HistoryHit[]).map((hit) => hit.reference),
          (updated.hits as HistoryHit[]).map((hit) => hit.reference));
        const instance = readInstance(dataDir)!;
        const settings = await fetch(`http://127.0.0.1:${instance.port}/api/settings/local-history`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ searchExternalHistory: false }),
        });
        assert.equal(settings.status, 200);
        const disabled = await cli(dataDir, "sessions", "抽樣", "--source", "codex");
        assert.deepEqual((disabled.coverage as HistoryCoverage).disabledSources, ["codex"]);
      } finally { await server.shutdown(); }
    }
    writeAppSettings(dataDir, { ...readAppSettings(dataDir), searchExternalHistory: false });
    const disabled = await cli(dataDir, "sessions", "抽樣", "--source", "codex");
    assert.deepEqual(disabled.hits, []);
    assert.deepEqual((disabled.coverage as HistoryCoverage).disabledSources, ["codex"]);
    assert.equal((await cli(dataDir, "read", hits[0].reference)).exitCode, 1);
  } finally {
    if (previous === undefined) delete process.env.CODEX_SESSIONS_DIR; else process.env.CODEX_SESSIONS_DIR = previous;
    if (previousDb === undefined) delete process.env.CODEX_STATE_DB_PATH; else process.env.CODEX_STATE_DB_PATH = previousDb;
    rmSync(root, { recursive: true, force: true });
  }
});

test("CLI starts an isolated server, reviews an attachment, and resumes after approval or a thinking cutoff", { timeout: packagedCli ? 120_000 : 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-online-"));
  const data = join(root, "data");
  const piDir = join(root, "pi");
  const project = join(root, "project");
  mkdirSync(piDir);
  mkdirSync(project);
  const doc = join(root, "peer review evidence.txt");
  writeFileSync(doc, "Evidence for the peer review.");
  const finalAnswer = "同儕評審完成。 Peer review complete.";
  let converted = false;
  if (packagedCli) {
    const deck = new JSZip();
    deck.file("ppt/slides/slide1.xml", '<p:sld xmlns:p="p" xmlns:a="a"><a:t>Peer slide</a:t></p:sld>');
    writeFileSync(join(project, "deck.pptx"), await deck.generateAsync({ type: "nodebuffer" }));
  }
  let attached = false;
  let reviewPrompt = "";
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const { messages, model } = JSON.parse(body);
    const last = messages.findLast((m: { role: string }) => m.role === "user" || m.role === "tool");
    const text = JSON.stringify(last?.content) ?? "";
    const tool = last?.role === "user" && text.includes("write the evidence");
    const convert = last?.role === "user" && text.includes("convert deck");
    const cut = last?.role === "user" && text.includes("short budget");
    if (last?.role === "user" && text.includes("peer review")) {
      reviewPrompt = text;
      attached ||= text.includes("peer review evidence.txt") && text.includes("請評審");
    }
    if (last?.role === "tool" && text.includes("Extracted document text:")) converted = true;
    const delta = tool || convert ? {
      tool_calls: [{ index: 0, id: "write-fixture", type: "function", function: {
        name: convert ? "convert_document" : "write",
        arguments: JSON.stringify(convert ? { path: join(project, "deck.pptx") } : { path: join(project, "evidence.md"), content: "Evidence." }),
      } }],
    } : cut ? { reasoning_content: "Thinking about the result." } :
      { content: last?.role === "tool" && text.includes("summarize instead") ? "Summary without writing." :
        text.includes("Continue") ? "Recovered final answer." : finalAnswer };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [{ index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: tool || convert ? "tool_calls" : cut ? "length" : "stop" }]) {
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
    const partial = await cli(data, "start", "--prompt", "Review this", "--attach", join(root, "missing.txt"),
      "--out", join(root, "recover.md"));
    assert.equal(partial.exitCode, 1);
    assert.equal(partial.step, "attachments");
    assert.match(String(partial.next), /reply.*--attach.*--out.*recover\.md/);
    assert.ok(partial.sessionId);
    const out = join(root, "answer.md");
    const { output: review, code } = await invokeCli(data, "請評審。 Please peer review the attached evidence.",
      "start", "--project", "Research", "--model", "fixture/reviewer", "--ref", "study", "--attach", doc, "--out", out);
    assert.equal(code, 0, JSON.stringify(review));
    assert.equal(review.status, "completed", JSON.stringify(review));
    assert.equal(attached, true, reviewPrompt || "The provider did not receive the review prompt.");
    assert.equal(review.result, finalAnswer);
    assert.equal(readFileSync(out, "utf8"), finalAnswer);
    assert.equal((review.config as { role: unknown; kb: unknown }).role, null);
    assert.equal((review.config as { kb: unknown }).kb, "none");
    const id = String(review.sessionId);
    const { output: denial, code: denialCode } = await invokeCli(data, "", "reply", id, "--prompt", "Please write the evidence.");
    assert.equal(denial.status, "approval_required", JSON.stringify(denial));
    assert.equal(denial.exitCode, 2);
    assert.equal(denialCode, 2);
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
    assert.equal(readFileSync(out, "utf8"), finalAnswer);
    const recovered = await cli(data, "reply", id, "--prompt", "Continue with the final answer.");
    assert.equal(recovered.result, "Recovered final answer.");
    const previous = await cli(data, "wait", id, "--run-id", String(review.runId));
    assert.equal(previous.result, finalAnswer);
    if (packagedCli) {
      const conversion = await cli(data, "reply", id, "--prompt", "Please convert deck.");
      assert.equal(conversion.status, "completed", JSON.stringify(conversion));
      assert.ok(converted, "the packaged document worker returned a derived text file");
    }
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
