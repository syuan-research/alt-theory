import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { createSessionDirs } from "../core/data-dir.js";
import {
  buildDraftSettings,
  buildNeutralSessionTitle,
  discoverWorkspaceArtifacts,
  materializeExecutionForItem,
  snapshotWorkspaceFiles,
} from "./lab-runner.js";
import { ExperimentService } from "./lab-store.js";
import { ProfileBridge } from "./profile-bridge.js";
import {
  inspectNativeBranchHistory,
  writeSeededPiSessionFile,
} from "./session-history-seed.js";
import { readScopedAutoAuditEvents } from "./session-security-audit.js";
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
    JSON.stringify({
      schemaVersion: 1,
      recordType: "session",
      recordModel: "v0.4",
      sessionId,
      createdAt: ts,
      mode: "work",
    }),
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
  return { dirs, piFile };
}

describe("LabRunner unified execution, real forking & E1/E2/scoped-auto", () => {
  it("materializes blank tasks verbatim with zero eval wording", () => {
    const bridge = new ProfileBridge();
    const item: LabPlanItem = {
      id: "i1",
      label: "Baseline",
      enabled: true,
      prompt: "Draft a 150-word abstract about urban green spaces.",
      overrides: {},
      createdAt: "",
      updatedAt: "",
    };
    const res = materializeExecutionForItem({ item, profiles: bridge });
    assert.equal(res.derivedKind, "blank");
    assert.equal(res.seedHistory, undefined);
    assert.equal(res.prompt, "Draft a 150-word abstract about urban green spaces.");
    assert.doesNotMatch(res.prompt, /experiment|eval|benchmark|lab/i);
  });

  it("forks real Pi conversation history natively (before_user and after_row) without prompt concatenation", async () => {
    await withTempDir((dir) => {
      const dailyDir = join(dir, "daily");
      const isoDir = join(dir, "isolated");
      mkdirSync(dailyDir, { recursive: true });
      mkdirSync(isoDir, { recursive: true });
      createFakePersistedSession(dailyDir, "sess-real-1");

      const bridge = new ProfileBridge({ daily: dailyDir, isolated: isoDir });

      // 1. before_user on second user message (e5): keeps e1..e4 natively, sets default prompt to e5 text
      const beforeItem: LabPlanItem = {
        id: "fork-before",
        label: "Retry turn 2",
        enabled: true,
        overrides: {},
        createdAt: "",
        updatedAt: "",
      };
      const beforeRes = materializeExecutionForItem({
        item: beforeItem,
        material: { profile: "daily", sessionId: "sess-real-1" },
        startPoint: { rowId: "e5", mode: "before_user" },
        profiles: bridge,
      });
      assert.equal(beforeRes.derivedKind, "trace_fork");
      assert.equal(beforeRes.prompt, "Now draft a 100-word abstract.");
      assert.doesNotMatch(beforeRes.prompt, /Earlier conversation context/i);
      assert.ok(beforeRes.seedHistory);
      assert.equal(beforeRes.seedHistory.entries.length, 4);

      // Verify seeded file opens cleanly in Pi SessionManager with real multi-turn messages (including toolCall/toolResult)
      const targetPiDir = join(dir, "target-pi");
      const seeded = writeSeededPiSessionFile({
        piSessionDir: targetPiDir,
        cwd: dir,
        seedHistory: beforeRes.seedHistory,
      });
      const ctx = SessionManager.open(seeded.sessionFile).buildSessionContext();
      assert.equal(ctx.messages.length, 4);
      assert.equal(ctx.messages[0].role, "user");
      assert.equal(ctx.messages[1].role, "assistant");
      assert.equal(ctx.messages[2].role, "toolResult");
      assert.equal(ctx.messages[3].role, "assistant");

      // 2. after_row on assistant reply e4: keeps e1..e4 and uses item.prompt as next user turn
      const afterRes = materializeExecutionForItem({
        item: { ...beforeItem, prompt: "Focus on transit accessibility instead." },
        material: { profile: "daily", sessionId: "sess-real-1" },
        startPoint: { rowId: "e4", mode: "after_row" },
        profiles: bridge,
      });
      assert.equal(afterRes.derivedKind, "trace_fork");
      assert.equal(afterRes.prompt, "Focus on transit accessibility instead.");
      assert.equal(afterRes.seedHistory?.entries.length, 4);
    });
  });

  it("materializes edited derived context as native Pi messages (pairing tool_result cleanly)", async () => {
    await withTempDir((dir) => {
      const bridge = new ProfileBridge();
      const item: LabPlanItem = {
        id: "i2",
        label: "Edited Context",
        enabled: true,
        overrides: {},
        derivedContext: {
          kind: "edited_context",
          priorMessages: [
            { id: "m1", role: "user", content: "Here is my rough intro." },
            { id: "m2", role: "tool_result", toolName: "read", content: "File contents here." },
            { id: "m3", role: "assistant", content: "I see two main claims." },
          ],
          prompt: "Now tighten it for an urban planning journal.",
        },
        createdAt: "",
        updatedAt: "",
      };
      const res = materializeExecutionForItem({ item, profiles: bridge });
      assert.equal(res.derivedKind, "edited_context");
      assert.equal(res.prompt, "Now tighten it for an urban planning journal.");
      assert.doesNotMatch(res.prompt, /Earlier conversation context|experiment|eval|benchmark|lab/i);
      assert.ok(res.seedHistory);
      // 1 user + (1 synthetic assistant toolCall + 1 toolResult) + 1 assistant = 4 entries
      assert.equal(res.seedHistory.entries.length, 4);

      const seeded = writeSeededPiSessionFile({
        piSessionDir: join(dir, "edited-pi"),
        cwd: dir,
        seedHistory: res.seedHistory,
      });
      const ctx = SessionManager.open(seeded.sessionFile).buildSessionContext();
      assert.equal(ctx.messages.length, 4);
      assert.equal(ctx.messages[0].role, "user");
      assert.equal(ctx.messages[1].role, "assistant");
      assert.equal(ctx.messages[2].role, "toolResult");
      assert.equal(ctx.messages[3].role, "assistant");
    });
  });

  it("maps LabRunOverrides cleanly to unified NewConversationSettings (scoped-auto + E1/E2)", () => {
    const settings = buildDraftSettings(
      {
        permissionMode: "scoped-auto",
        allowInstalls: true,
        extraWritableDirs: ["D:\\extra\\out"],
        appContextFile: "D:\\prompts\\ALTTHEORY.md",
        skillDirs: ["D:\\dev-skills\\my-skill"],
        onlySkills: ["my-skill"],
        excludeSkills: ["legacy-skill"],
        noSkills: false,
      },
      "D:\\attempt\\workspace",
    );
    assert.equal(settings.scopedAuto, true);
    assert.equal(settings.smartApproval, false);
    assert.equal(settings.fullAccess, false);
    assert.equal(settings.allowInstalls, true);
    assert.deepEqual(settings.extraWritableDirs, ["D:\\extra\\out"]);
    assert.equal(settings.appContextFile, "D:\\prompts\\ALTTHEORY.md");
    assert.deepEqual(settings.skillDirs, ["D:\\dev-skills\\my-skill"]);
    assert.deepEqual(settings.onlySkills, ["my-skill"]);
    assert.deepEqual(settings.excludeSkills, ["legacy-skill"]);
    assert.equal(settings.workspacePrimaryDir, "D:\\attempt\\workspace");
  });

  it("applies non-destructive nativeEdits without dropping untouched tool calls or tool results", async () => {
    await withTempDir((dir) => {
      const dailyDir = join(dir, "daily");
      mkdirSync(dailyDir, { recursive: true });
      createFakePersistedSession(dailyDir, "sess-native-edit");
      const bridge = new ProfileBridge({ daily: dailyDir, isolated: join(dir, "iso") });

      const inspected = inspectNativeBranchHistory({
        sourceDataDir: dailyDir,
        sourceSessionId: "sess-native-edit",
        rowId: "e5",
        mode: "before_user",
      });
      assert.equal(inspected.entries.length, 4);
      assert.equal(inspected.entries[2].kind, "tool_result");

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
      assert.equal(res.seedHistory.entries.length, 4);
      const seeded = writeSeededPiSessionFile({
        piSessionDir: join(dir, "out-pi"),
        cwd: dir,
        seedHistory: res.seedHistory,
      });
      const ctx = SessionManager.open(seeded.sessionFile).buildSessionContext();
      assert.equal(ctx.messages.length, 4);
      // Edited first user message, but untouched toolCall (e2) and toolResult (e3) survived verbatim!
      assert.equal(ctx.messages[1].role, "assistant");
      assert.equal(ctx.messages[2].role, "toolResult");
    });
  });

  it("preserves original attachments and inline images on before_user retry and fails loudly on missing rowId", async () => {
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
      assert.equal(res.inlineImages[0].mimeType, "image/png");

      // Missing rowId must throw loudly — never silent blank fallback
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

  it("uses neutral workspace paths and neutral session titles (zero eval leakage)", async () => {
    await withTempDir((dir) => {
      const store = new ExperimentService(join(dir, "experiments"), join(dir, "workspaces"));
      const ws = store.attemptWorkspaceDir("exp-test", "att-12345678");
      const relWs = ws.slice(dir.length);
      assert.doesNotMatch(relWs, /experiment|attempt|eval|lab/i);
      const title = buildNeutralSessionTitle("Summarize the housing policy draft");
      assert.equal(title, "Summarize the housing policy draft");
      assert.doesNotMatch(title, /experiment|condition|baseline/i);
    });
  });

  it("reads quiet scoped-auto boundary events from session security-audit.jsonl", async () => {
    await withTempDir((dir) => {
      const dirs = createSessionDirs(dir, "sess-audit-1");
      writeFileSync(
        join(dirs.recordsDir, "security-audit.jsonl"),
        [
          JSON.stringify({ timestamp: "2026-12-22T01:00:00Z", toolName: "bash", action: "allowed", rule: "fast-pass", detail: "ls" }),
          JSON.stringify({ timestamp: "2026-12-22T01:00:01Z", toolName: "bash", action: "denied", rule: "scoped-auto-install", detail: "pip install foo" }),
          JSON.stringify({ timestamp: "2026-12-22T01:00:02Z", toolName: "write", action: "denied", rule: "scoped-auto-out-of-scope", detail: "D:\\outside.txt" }),
        ].join("\n") + "\n",
        "utf-8",
      );
      const events = readScopedAutoAuditEvents(dir, "sess-audit-1");
      assert.equal(events.length, 2);
      assert.equal(events[0].rule, "scoped-auto-install");
      assert.equal(events[1].rule, "scoped-auto-out-of-scope");
    });
  });

  it("excludes pre-copied input files from output artifacts via baseline diff", async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, ".hidden"), { recursive: true });
      writeFileSync(join(dir, ".hidden", "secret.txt"), "skip", "utf-8");
      writeFileSync(join(dir, "input-brief.md"), "# Input", "utf-8");

      const { baseline, records } = snapshotWorkspaceFiles(dir);
      assert.equal(records.length, 1);
      assert.equal(records[0].relativePath, "input-brief.md");

      // Agent writes new deliverables after baseline snapshot
      writeFileSync(join(dir, "notes.txt"), "hello", "utf-8");
      writeFileSync(join(dir, "report.md"), "# Report", "utf-8");
      writeFileSync(join(dir, "diagram.svg"), "<svg/>", "utf-8");
      writeFileSync(join(dir, "index.html"), "<html></html>", "utf-8");

      const artifacts = discoverWorkspaceArtifacts(dir, baseline);
      assert.equal(artifacts.length, 4);
      assert.equal(artifacts[0].relativePath, "index.html");
      assert.equal(artifacts[1].relativePath, "diagram.svg");
      assert.equal(artifacts[2].relativePath, "report.md");
      assert.equal(artifacts[3].relativePath, "notes.txt");
      assert.ok(!artifacts.some((a) => a.relativePath === "input-brief.md"));
    });
  });
});
