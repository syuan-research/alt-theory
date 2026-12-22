import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { discoverImportSessions, getImportAdapter, importSelectedSession } from "./session-import.js";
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
  insert.run(4, 14, field(19, field(2, "/compact Explain the follow-up")));
  insert.run(5, 23, field(30, Buffer.concat([
    field(5, "The team selected option B. Follow up on the decision."),
    field(30, field(1, "Explain the follow-up")),
  ])));
  insert.run(6, 15, field(20, field(1, "Here is what happens next.")));

  writeFileSync(join(sourceRoot, "conversations", legacyId + ".pb"), "unused binary");
  function writeTranscript(id: string, answer: string, compacted = false) {
    const path = join(sourceRoot, "brain", id, ".system_generated", "logs", "transcript.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, [
      { step_index: 0, type: "USER_INPUT", content: "Review the notes" },
      { step_index: 1, type: "PLANNER_RESPONSE", content: answer },
      ...(compacted ? [
        { step_index: 2, type: "CHECKPOINT", status: "DONE", content: "Partial summary", truncated_fields: ["content"] },
        { step_index: 3, type: "USER_INPUT", content: "Continue with the follow-up" },
        { step_index: 4, type: "PLANNER_RESPONSE", content: "The follow-up is ready." },
      ] : []),
    ].map((row) => JSON.stringify(row)).join("\n") + "\n");
    return path;
  }
  writeTranscript(nativeId, "This superseded reply must never replace the current database.");
  const legacyPath = writeTranscript(legacyId, "Earlier notes reviewed.", true);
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
    const original = adapter.read(native, {});
    assert.ok(original.some((row) => row.role === "user" && row.text === "Find the project decision"));
    assert.ok(original.some((row) => row.role === "assistant" && row.text === "Option B was selected."));
    assert.ok(!original.some((row) => row.text.includes("The project chose option B.")));
    const tool = adapter.read(native, { toolInput: true, toolOutput: true }).find((row) => row.toolCallId === "call-1");
    assert.equal(tool?.text, "The project chose option B.");
    assert.match(tool?.toolInput ?? "", /notes.md/);
    assert.equal(tool?.rowId, original.find((row) => row.toolCallId === "call-1")?.rowId);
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
    const importOptions = { changedSourcePolicy: "copy" as const, workspaceOverride: undefined, importSessions: [] };
    const registration = { dataDir, mode: "read-only" as const };
    const nativeCheck = importSelectedSession(adapter, native, registration, { ...importOptions, preflightOnly: true });
    assert.ok(nativeCheck.compaction?.hasSourceSummary);
    const nativeShort = importSelectedSession(adapter, native, registration, {
      ...importOptions, preflightOnly: false, fromCompaction: true, compactionRevision: nativeCheck.compaction.revision,
    });
    assert.ok(nativeShort.sessionId);
    const nativeFile = readSessionDetail(dataDir, nativeShort.sessionId)!.manifest!.piSessionFile;
    const nativeContext = JSON.stringify(SessionManager.open(nativeFile).buildSessionContext().messages);
    assert.match(nativeContext, /The team selected option B/);
    assert.match(nativeContext, /Explain the follow-up/);
    assert.match(nativeContext, /Here is what happens next/);
    assert.doesNotMatch(readFileSync(nativeFile, "utf8"), /Find the project decision|\/compact Explain/);

    const legacyCheck = importSelectedSession(adapter, legacy, registration, { ...importOptions, preflightOnly: true });
    assert.ok(legacyCheck.compaction?.canGenerate);
    assert.equal(legacyCheck.compaction.hasSourceSummary, false);
    for (const fromCompaction of [false, true]) {
      const imported = importSelectedSession(adapter, legacy, registration, {
        ...importOptions, preflightOnly: false, fromCompaction,
        compactionRevision: legacyCheck.compaction.revision, summary: "Reviewed the notes and planned the follow-up.",
      });
      assert.ok(imported.sessionId);
      const manifest = readSessionDetail(dataDir, imported.sessionId)!.manifest!;
      const history = readFileSync(manifest.piSessionFile, "utf8");
      const context = JSON.stringify(SessionManager.open(manifest.piSessionFile).buildSessionContext().messages);
      assert.match(context, /Reviewed the notes and planned the follow-up/);
      assert.match(context, /The follow-up is ready/);
      assert.equal(history.includes("Earlier notes reviewed."), !fromCompaction);
      assert.equal(existsSync(join(manifest.recordsDir, "source-context")), !fromCompaction);
    }
    const rediscovered = await discoverImportSessions(args);
    assert.equal(rediscovered.find((source) => source.sourceSessionId === nativeId)?.repeat, "unchanged");
  } finally {
    db.close();
  }
});
