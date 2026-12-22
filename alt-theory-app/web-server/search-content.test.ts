import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readAgentHistory, readVisibleTranscript } from "./session-store.js";
import { historyKey, LocalHistoryIndex, type HistoryQuery } from "./local-history-index.js";
import { documentRows } from "./local-history-sources.js";

test("long conversation updates only write new evidence and remove superseded rows", () => {
  const root = mkdtempSync(join(tmpdir(), "at-history-delta-"));
  const path = join(root, "index.sqlite");
  const index = new LocalHistoryIndex(path);
  const probe = new DatabaseSync(path);
  try {
    probe.exec(`CREATE TABLE writes(kind TEXT);
      CREATE TRIGGER probe_insert AFTER INSERT ON docs BEGIN INSERT INTO writes VALUES('insert'); END;
      CREATE TRIGGER probe_delete AFTER DELETE ON docs BEGIN INSERT INTO writes VALUES('delete'); END;`);
    const source = "alt-theory";
    const session = { source, sessionId: "long", title: "Long", cwd: "", updatedAt: "", createdAt: "" } as const;
    const key = historyKey(source, session.sessionId);
    const body = Array.from({ length: 1024 }, (_, i) => ({ row: "message:" + i, kind: "user", text: "Message " + i }));
    const title = { kind: "title", text: session.title };
    const writes = () => probe.prepare("SELECT kind FROM writes ORDER BY rowid").all().map((row) => row.kind);
    index.update(key, "original", session, [title, ...body]);
    probe.exec("DELETE FROM writes");
    for (let step = 0; step < 8; step++) index.update(key, "tool-" + step, session, [title, ...body]);
    assert.deepEqual(writes(), []);
    const reply = { row: "answer:0", kind: "assistant", text: "First answer" };
    index.update(key, "append", session, [title, ...body, reply]);
    assert.deepEqual(writes(), ["insert"]);
    probe.exec("DELETE FROM writes");
    index.update(key, "rename", { ...session, title: "Renamed" }, [
      { ...title, text: "Renamed" }, ...body, reply, { row: body[0]!.row, kind: "bookmark", text: "Mark" },
    ]);
    assert.deepEqual(writes(), ["delete", "insert", "insert"]);
    probe.exec("DELETE FROM writes");
    index.update(key, "retry", { ...session, title: "Renamed" }, [
      { ...title, text: "Renamed" }, ...body, { ...reply, text: "Replacement answer" },
      { row: body[0]!.row, kind: "bookmark", text: "Mark" },
    ]);
    assert.deepEqual(writes(), ["delete", "insert"]);
    const search = (query: string) => index.search({ query, sources: [source] }, new Set(), () => false).matches;
    assert.equal(search("First answer").length, 0);
    assert.equal(search("Replacement")[0]?.hits[0]?.row, "answer:0");
  } finally { probe.close(); index.close(); rmSync(root, { recursive: true, force: true }); }
});

test("the shared index matches across rows for the sidebar and within one row for find", () => {
  const transcript = [
    { role: "user" as const, rowId: "u:0", text: "分析访谈资料", timestamp: null },
    { role: "assistant" as const, rowId: "a:0", text: "Here is the summary", thinking: "secret reasoning", timestamp: null },
    { role: "tool" as const, text: "secret tool result", timestamp: null },
    { role: "tool" as const, text: "secret tool request", timestamp: null },
  ];
  const index = new LocalHistoryIndex(":memory:");
  try {
    const source = "alt-theory";
    index.update(historyKey(source, "sample"), "v1", {
      sessionId: "sample", source, title: "Test", cwd: "", updatedAt: "", createdAt: "",
    }, documentRows(transcript));
    const search = (query: string, options?: Partial<HistoryQuery>) =>
      index.search({ query, sources: [source], ...options }, new Set(), () => false).matches;
    assert.deepEqual(new Set(search("访谈 summary", { mode: "conversation" })[0]?.locations), new Set(["u:0", "a:0"]));
    assert.equal(search("访谈 summary").length, 0);
    assert.equal(search("访谈 summary", { mode: "conversation", role: "user" }).length, 0);
    assert.equal(search("访谈", { role: "user" })[0]?.hits[0].reference, "conversation:sample#u:0");
    assert.equal(search("reasoning").length, 0);
    assert.equal(search("result").length, 0);
  } finally { index.close(); }
});

test("content search reads the visible transcript and never writes to an empty history file", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "alt-theory-search-content-"));
  const history = (id: string) => {
    const dir = join(dataDir, "sessions", id, "history");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(dataDir, "sessions", id, "records"), { recursive: true });
    return join(dir, "session.jsonl");
  };
  const empty = history("empty");
  writeFileSync(empty, "");
  assert.deepEqual(readVisibleTranscript(dataDir, "empty"), []);
  assert.equal(readAgentHistory(dataDir, "empty")?.snapshot.thinking, null);
  assert.equal(statSync(empty).size, 0);

  const message = (id: string, parentId: string | null, role: "user" | "assistant", text: string) => JSON.stringify({
    type: "message", id, parentId, timestamp: "2026-09-24T00:00:00.000Z",
    message: { role, content: [{ type: "text", text }], timestamp: 0 },
  });
  writeFileSync(history("full"), [
    JSON.stringify({ type: "session", version: 3, id: "full", timestamp: "2026-09-24T00:00:00.000Z", cwd: dataDir }),
    message("u1", null, "user", "访谈编码"),
    message("a1", "u1", "assistant", "memo draft"),
    JSON.stringify({ type: "thinking_level_change", id: "effort", parentId: "a1", thinkingLevel: "high" }),
  ].join("\n") + "\n");
  const transcript = readVisibleTranscript(dataDir, "full");
  assert.deepEqual(documentRows(transcript).map((row) => row.text), ["访谈编码", "memo draft"]);
  assert.deepEqual(readAgentHistory(dataDir, "full")?.snapshot.thinking, { level: "high", source: "history" });
});
