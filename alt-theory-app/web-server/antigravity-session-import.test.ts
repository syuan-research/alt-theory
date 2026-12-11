import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { discoverImportSessions, getImportAdapter } from "./session-import.js";
import { readSessionDetail } from "./session-store.js";

function varint(value: number): Buffer {
  const bytes = [];
  while (value >= 128) {
    bytes.push(value % 128 + 128);
    value = Math.floor(value / 128);
  }
  return Buffer.from([...bytes, value]);
}

const field = (id: number, value: string | Buffer) => {
  const bytes = Buffer.from(value);
  return Buffer.concat([varint(id * 8 + 2), varint(bytes.length), bytes]);
};

test("Antigravity imports the current saved conversation and prior-format transcripts", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-import-antigravity-"));
  const sourceRoot = join(root, "antigravity-cli");
  const nativeId = "11000000-0000-4000-8000-000000000001";
  const legacyId = "11000000-0000-4000-8000-000000000002";
  const workspaceUri = pathToFileURL(root).href;
  const dataDir = join(root, "alt-theory");
  const dbPath = join(sourceRoot, "conversations", nativeId + ".db");
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE trajectory_meta (cascade_id TEXT);
    CREATE TABLE trajectory_metadata_blob (id TEXT, data BLOB);
    CREATE TABLE steps (
      idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER,
      step_format INTEGER DEFAULT 0, step_payload BLOB
    );
  `);
  db.prepare("INSERT INTO trajectory_meta VALUES (?)").run(nativeId);
  db.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(field(7, workspaceUri));
  const insert = db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, 3, ?)");
  insert.run(0, 14, field(19, field(2, "Find the project decision")));
  const call = Buffer.concat([field(1, "call-1"), field(2, "view_file"), field(3, '{"path":"notes.md"}')]);
  insert.run(1, 15, field(20, field(7, call)));
  insert.run(2, 8, Buffer.concat([
    field(5, field(4, call)),
    field(14, field(4, "The project chose option B.")),
  ]));
  // A structured planner reply, with no duplicate legacy response field.
  insert.run(3, 15, field(20, field(21, field(2, field(1, field(10, field(3, "Option B was selected.")))))));

  writeFileSync(join(sourceRoot, "conversations", legacyId + ".pb"), "unused binary");
  function writeTranscript(id: string, answer: string) {
    const path = join(sourceRoot, "brain", id, ".system_generated", "logs", "transcript.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, [
      { step_index: 0, type: "USER_INPUT", content: "Review the notes" },
      { step_index: 1, type: "PLANNER_RESPONSE", content: answer },
    ].map((row) => JSON.stringify(row)).join("\n") + "\n");
    return path;
  }
  writeTranscript(nativeId, "This superseded reply must never replace the current database.");
  const legacyPath = writeTranscript(legacyId, "Earlier notes reviewed.");
  mkdirSync(join(sourceRoot, "cache"));
  writeFileSync(join(sourceRoot, "cache", "conversation_metadata.json"), JSON.stringify({
    conversations: {
      [nativeId]: { summary: { Title: "Project decision", WorkspaceURIs: [workspaceUri] } },
      [legacyId]: { summary: { Title: "Earlier notes", WorkspaceURIs: [workspaceUri] } },
    },
  }));

  try {
    const args = { harness: "antigravity" as const, dataDir, antigravityDataDirs: [sourceRoot] };
    const listed = await discoverImportSessions(args);
    assert.equal(listed.length, 2);
    const native = listed.find((source) => source.sourceSessionId === nativeId);
    const legacy = listed.find((source) => source.sourceSessionId === legacyId);
    assert.ok(native && legacy);
    assert.equal(native.name, "Project decision");
    assert.equal(native.cwd, root);
    assert.equal(native.sourceStore, dbPath);
    assert.equal(legacy.sourceStore, legacyPath);

    const adapter = getImportAdapter("antigravity");
    const prepared = adapter.preflight(native);
    assert.match(prepared.piSessionJsonl, /"type":"toolCall","id":"call-1"/);
    assert.match(prepared.piSessionJsonl, /"toolCallId":"call-1".*The project chose option B/);
    const registered = adapter.register({ dataDir, source: native, preflight: prepared, mode: "read-only" });
    const detail = readSessionDetail(dataDir, registered.sessionId);
    assert.ok(detail?.transcript.some((message) => message.text === "Option B was selected."));
    assert.doesNotMatch(prepared.piSessionJsonl, /superseded reply/);
    assert.ok(prepared.sourceContextFiles?.[0]?.content.includes("base64"));
    assert.ok(adapter.preflight(legacy).sourceContextFiles?.[0]?.content.includes("Earlier notes reviewed."));
    assert.equal(readFileSync(legacyPath, "utf8").includes("Earlier notes reviewed."), true);
    const rediscovered = await discoverImportSessions(args);
    assert.equal(rediscovered.find((source) => source.sourceSessionId === nativeId)?.repeat, "unchanged");
  } finally {
    db.close();
  }
});
