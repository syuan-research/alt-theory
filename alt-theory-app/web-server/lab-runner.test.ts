import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { createSessionDirs } from "../core/data-dir.js";
import {
  discoverWorkspaceArtifacts,
  materializeExecutionForItem,
  snapshotWorkspaceFiles,
} from "./lab-runner.js";
import { ProfileBridge } from "./profile-bridge.js";
import { writeSeededPiSessionFile } from "./session-history-seed.js";
import type { LabPlanItem } from "./lab-types.js";

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "alt-theory-lab-runner-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    });
}

function createFakePersistedSession(dataDir: string, sessionId: string) {
  const dirs = createSessionDirs(dataDir, sessionId);
  const ts = "2026-12-22T01:00:00.000Z";
  const entries = [
    { type: "session", version: CURRENT_SESSION_VERSION, id: "pi-src-1", timestamp: ts, cwd: dirs.sessionCwd },
    {
      type: "message",
      id: "e1",
      parentId: null,
      timestamp: ts,
      message: { role: "user", content: [{ type: "text", text: "Read notes.md and summarize." }], timestamp: 1000 },
    },
    {
      type: "message",
      id: "e2",
      parentId: "e1",
      timestamp: ts,
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Let me check notes.md." },
          { type: "toolCall", id: "call_1", name: "read", arguments: { path: "notes.md" } },
        ],
        stopReason: "toolUse",
        timestamp: 2000,
      },
    },
    {
      type: "message",
      id: "e3",
      parentId: "e2",
      timestamp: ts,
      message: {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: "read",
        content: [{ type: "text", text: "Urban green spaces improve wellbeing." }],
        isError: false,
        timestamp: 2500,
      },
    },
    {
      type: "message",
      id: "e4",
      parentId: "e3",
      timestamp: ts,
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Notes emphasize wellbeing benefits of urban parks." }],
        stopReason: "stop",
        timestamp: 3000,
      },
    },
    {
      type: "message",
      id: "e5",
      parentId: "e4",
      timestamp: ts,
      message: { role: "user", content: [{ type: "text", text: "Now draft a 100-word abstract." }], timestamp: 4000 },
    },
    {
      type: "message",
      id: "e6",
      parentId: "e5",
      timestamp: ts,
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Here is the draft abstract..." }],
        stopReason: "stop",
        timestamp: 5000,
      },
    },
  ];
  const piFile = join(dirs.piSessionDir, "2026-12-22T01-00-00-000Z_pi-src-1.jsonl");
  writeFileSync(piFile, entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf-8");
  writeFileSync(
    join(dirs.recordsDir, "session.json"),
    JSON.stringify({ schemaVersion: 1, recordType: "session", recordModel: "v0.4", sessionId, createdAt: ts, mode: "work" }),
    "utf-8",
  );
  writeFileSync(
    join(dirs.recordsDir, "assembly-manifest.json"),
    JSON.stringify({
      sessionId,
      createdAt: ts,
      openedFrom: "new",
      piSessionFile: piFile,
      recordsDir: dirs.recordsDir,
      sessionRoot: dirs.sessionRoot,
      workspace: { primaryDir: dirs.sessionCwd },
    }),
    "utf-8",
  );
}

describe("LabRunner history forking, native edits & artifact baseline", () => {
  it("forks real Pi history with exact context range for before_user and after_row", async () => {
    await withTempDir((dir) => {
      const dailyDir = join(dir, "daily");
      mkdirSync(dailyDir, { recursive: true });
      createFakePersistedSession(dailyDir, "sess-real-1");
      const bridge = new ProfileBridge({ daily: dailyDir, isolated: join(dir, "iso") });
      const baseItem: LabPlanItem = { id: "fork", label: "Retry", enabled: true, overrides: {}, createdAt: "", updatedAt: "" };

      const beforeRes = materializeExecutionForItem({
        item: baseItem,
        material: { profile: "daily", sessionId: "sess-real-1" },
        startPoint: { rowId: "e5", mode: "before_user" },
        profiles: bridge,
      });
      assert.equal(beforeRes.prompt, "Now draft a 100-word abstract.");
      assert.ok(beforeRes.seedHistory);
      const seeded = writeSeededPiSessionFile({
        piSessionDir: join(dir, "target-pi"),
        cwd: dir,
        seedHistory: beforeRes.seedHistory,
      });
      const ctx = SessionManager.open(seeded.sessionFile).buildSessionContext();
      assert.deepEqual(
        ctx.messages.map((m) => m.role),
        ["user", "assistant", "toolResult", "assistant"],
      );

      const afterRes = materializeExecutionForItem({
        item: { ...baseItem, prompt: "Focus on transit accessibility instead." },
        material: { profile: "daily", sessionId: "sess-real-1" },
        startPoint: { rowId: "e4", mode: "after_row" },
        profiles: bridge,
      });
      assert.equal(afterRes.prompt, "Focus on transit accessibility instead.");
      assert.equal(afterRes.seedHistory?.entries.length, 4);
    });
  });

  it("preserves untouched tool calls and tool results when applying nativeEdits", async () => {
    await withTempDir((dir) => {
      const dailyDir = join(dir, "daily");
      mkdirSync(dailyDir, { recursive: true });
      createFakePersistedSession(dailyDir, "sess-native-edit");
      const bridge = new ProfileBridge({ daily: dailyDir, isolated: join(dir, "iso") });

      const item: LabPlanItem = {
        id: "edit-1",
        label: "Light edit",
        enabled: true,
        overrides: {},
        derivedContext: {
          kind: "edited_context",
          nativeEdits: [{ entryId: "e1", op: "replace_text", text: "Read notes.md and list 3 bullets." }],
          prompt: "Now draft a 50-word abstract.",
        },
        createdAt: "",
        updatedAt: "",
      };
      const res = materializeExecutionForItem({
        item,
        material: { profile: "daily", sessionId: "sess-native-edit" },
        startPoint: { rowId: "e5", mode: "before_user" },
        profiles: bridge,
      });
      assert.ok(res.seedHistory);
      const seeded = writeSeededPiSessionFile({
        piSessionDir: join(dir, "out-pi"),
        cwd: dir,
        seedHistory: res.seedHistory,
      });
      const ctx = SessionManager.open(seeded.sessionFile).buildSessionContext();
      assert.deepEqual(
        ctx.messages.map((m) => m.role),
        ["user", "assistant", "toolResult", "assistant"],
      );
    });
  });

  it("preserves attachments and inline images on before_user retry and throws on missing rowId", async () => {
    await withTempDir((dir) => {
      const dailyDir = join(dir, "daily");
      const dirs = createSessionDirs(dailyDir, "sess-attach");
      const ts = "2026-12-22T01:00:00.000Z";
      const piFile = join(dirs.piSessionDir, "2026-12-22T01-00-00-000Z_att.jsonl");
      const entries = [
        { type: "session", version: CURRENT_SESSION_VERSION, id: "att", timestamp: ts, cwd: dirs.sessionCwd },
        {
          type: "message",
          id: "u1",
          parentId: null,
          timestamp: ts,
          message: {
            role: "user",
            content: [
              { type: "text", text: "Review this draft.\n\n(Attachments: D:\\docs\\paper.pdf, D:\\docs\\data.csv)" },
              { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
            ],
            timestamp: 1000,
          },
        },
      ];
      writeFileSync(piFile, entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf-8");
      writeFileSync(
        join(dirs.recordsDir, "session.json"),
        JSON.stringify({ schemaVersion: 1, recordType: "session", recordModel: "v0.4", sessionId: "sess-attach", createdAt: ts, mode: "work" }),
      );
      writeFileSync(
        join(dirs.recordsDir, "assembly-manifest.json"),
        JSON.stringify({ sessionId: "sess-attach", createdAt: ts, openedFrom: "new", piSessionFile: piFile, recordsDir: dirs.recordsDir, sessionRoot: dirs.sessionRoot, workspace: { primaryDir: dirs.sessionCwd } }),
      );

      const bridge = new ProfileBridge({ daily: dailyDir, isolated: join(dir, "iso") });
      const res = materializeExecutionForItem({
        item: { id: "i-att", label: "Retry", enabled: true, overrides: {}, createdAt: "", updatedAt: "" },
        material: { profile: "daily", sessionId: "sess-attach" },
        startPoint: { rowId: "u1", mode: "before_user" },
        profiles: bridge,
      });
      assert.equal(res.prompt, "Review this draft.");
      assert.deepEqual(res.attachmentPaths, ["D:\\docs\\paper.pdf", "D:\\docs\\data.csv"]);
      assert.equal(res.inlineImages.length, 1);

      assert.throws(() => {
        materializeExecutionForItem({
          item: { id: "i-miss", label: "Missing", enabled: true, overrides: {}, createdAt: "", updatedAt: "" },
          material: { profile: "daily", sessionId: "sess-attach" },
          startPoint: { rowId: "nonexistent-row", mode: "before_user" },
          profiles: bridge,
        });
      }, /not found/i);
    });
  });

  it("excludes pre-existing input files from output artifacts via baseline diff", async () => {
    await withTempDir((dir) => {
      writeFileSync(join(dir, "input-brief.md"), "# Input", "utf-8");
      const { baseline } = snapshotWorkspaceFiles(dir);

      writeFileSync(join(dir, "report.md"), "# Report", "utf-8");
      const artifacts = discoverWorkspaceArtifacts(dir, baseline);
      assert.deepEqual(artifacts.map((a) => a.relativePath), ["report.md"]);
    });
  });
});
