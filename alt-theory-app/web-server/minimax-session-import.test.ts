import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { discoverImportSessions, getImportAdapter } from "./session-import.js";
import { readSessionDetail } from "./session-store.js";

test("MiniMax Code imports current Pi history and lists visible conversations on rescan", async () => {
  const dir = mkdtempSync(join(tmpdir(), "at-minimax-import-"));
  const dataDir = join(dir, "alt-theory");
  const dbPath = join(dir, "v2", "sqlite", "runtime-state.sqlite");
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE local_runtime_sessions (
      session_id TEXT PRIMARY KEY, record_json TEXT, updated_at_ms INTEGER,
      visibility TEXT, session_kind TEXT, history_relative_dir TEXT, title TEXT
    );
  `);
  const now = Date.now();
  const insert = db.prepare("INSERT INTO local_runtime_sessions VALUES (?, ?, ?, ?, ?, ?, ?)");
  const assistant = {
    role: "assistant", content: [{ type: "text", text: "The current answer is B." }],
    timestamp: now + 1, stopReason: "stop", api: "openai-completions", model: "MiniMax",
    provider: "minimax", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  function writeSession(id: string, visibility: string, kind: string) {
    const relativeDir = `2026/12/11/00-00-00-000-${id}`;
    const folder = join(dir, "v2", "sessions", relativeDir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ sessionId: id, createdAtMs: now }));
    const rows = [
      { message_id: "m1", turn_id: "t1", message: { role: "user", timestamp: now, content: "Which option?" } },
      { message_id: "m2", turn_id: "t1", message: assistant },
    ];
    const jsonl = (records: unknown[]) => records.map((row) => JSON.stringify(row)).join("\n") + "\n";
    mkdirSync(join(folder, "snapshots"));
    writeFileSync(join(folder, "snapshots", "g000000000000--checkpoint.jsonl"), jsonl(rows));
    const digest = createHash("sha256").update(JSON.stringify(rows, (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]])) : value,
    )).digest("hex");
    writeFileSync(join(folder, "messages.jsonl"), jsonl([
      {
        message_id: "m3", turn_id: "t2", message: { role: "compactionSummary", summary: "Option B was selected." },
        history_artifact: { generation: 1, producedBy: "llm_checkpoint",
          parentSnapshot: { generation: 0, compactionId: "checkpoint", revision: "sha256:" + digest } },
      },
      { message_id: "m4", turn_id: "t3", message: { role: "user", timestamp: now + 2, content: "Continue with B" } },
    ]));
    insert.run(id, JSON.stringify({ workspaceDir: dir, createdAtMs: now }), now, visibility, kind, relativeDir, "Decision");
  }
  try {
    writeSession("current", "visible", "conversation");
    writeSession("old-regeneration", "hidden", "conversation");
    writeSession("worker", "visible", "task");
    const args = { harness: "minimax-code" as const, dataDir, minimaxDataDirs: [dir] };
    const list = await discoverImportSessions(args);
    assert.deepEqual(list.map((source) => source.sourceSessionId), ["current"]);
    const source = list[0]!;
    assert.equal(source.preview, "Continue with B");
    assert.equal(source.cwd, dir);
    const adapter = getImportAdapter("minimax-code");
    const prepared = adapter.preflight(source);
    const { sessionId } = adapter.register({ dataDir, source, preflight: prepared, mode: "read-only" });
    const detail = readSessionDetail(dataDir, sessionId);
    assert.ok(detail?.transcript.some((row) => row.text === "The current answer is B."));
    assert.ok(detail.pi.sessionFile);
    const active = JSON.stringify(SessionManager.open(detail.pi.sessionFile).buildSessionContext().messages);
    assert.match(active, /Option B was selected.*Continue with B/);
    assert.doesNotMatch(active, /The current answer is B/);
    writeSession("fork", "visible", "conversation");
    const reopened = await discoverImportSessions(args);
    assert.deepEqual(reopened.map((row) => row.sourceSessionId).sort(), ["current", "fork"]);
    assert.equal(reopened.find((row) => row.sourceSessionId === "current")?.repeat, "unchanged");
  } finally {
    db.close();
  }
});
