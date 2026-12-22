import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import { createSessionDirs } from "../core/data-dir.js";
import {
  buildDraftSettings,
  discoverWorkspaceArtifacts,
  materializeExecutionForItem,
} from "./lab-runner.js";
import { ProfileBridge } from "./profile-bridge.js";
import {
  readSessionBoundaryEvents,
  writeSeededPiSessionFile,
} from "./session-history-seed.js";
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
      const events = readSessionBoundaryEvents(dir, "sess-audit-1");
      assert.equal(events.length, 2);
      assert.equal(events[0].rule, "scoped-auto-install");
      assert.equal(events[1].rule, "scoped-auto-out-of-scope");
    });
  });

  it("discovers and ranks deliverable artifacts (html > svg > markdown > text)", async () => {
    await withTempDir((dir) => {
      mkdirSync(join(dir, ".hidden"), { recursive: true });
      writeFileSync(join(dir, ".hidden", "secret.txt"), "skip", "utf-8");
      writeFileSync(join(dir, "notes.txt"), "hello", "utf-8");
      writeFileSync(join(dir, "report.md"), "# Report", "utf-8");
      writeFileSync(join(dir, "diagram.svg"), "<svg/>", "utf-8");
      writeFileSync(join(dir, "index.html"), "<html></html>", "utf-8");

      const artifacts = discoverWorkspaceArtifacts(dir);
      assert.equal(artifacts.length, 4);
      assert.equal(artifacts[0].relativePath, "index.html");
      assert.equal(artifacts[1].relativePath, "diagram.svg");
      assert.equal(artifacts[2].relativePath, "report.md");
      assert.equal(artifacts[3].relativePath, "notes.txt");
    });
  });
});
