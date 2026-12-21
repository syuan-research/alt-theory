import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readAgentHistory, readVisibleTranscript } from "./session-store.js";
import { historyKey, LocalHistoryIndex, type HistoryQuery } from "./local-history-index.js";
import { documentRows } from "./local-history-sources.js";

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
    index.replace(historyKey(source, "sample"), "v1", {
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
