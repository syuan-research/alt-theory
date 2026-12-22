import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExperimentService } from "./lab-store.js";
import { LabRunner } from "./lab-runner.js";
import { createLabTools } from "./lab-tools.js";
import { ProfileBridge } from "./profile-bridge.js";

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "alt-theory-lab-tools-test-"));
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

describe("Native Lab tools (Agent Designer / ordinary conversation co-editing)", () => {
  it("creates experiments, co-edits plans with CAS conflict detection, and inspects attempts", async () => {
    await withTempDir(async (dir) => {
      const experiments = new ExperimentService(join(dir, "experiments"), join(dir, "workspaces"));
      const profiles = new ProfileBridge({ daily: join(dir, "daily"), isolated: join(dir, "iso") });
      const runner = new LabRunner({ experiments, profiles });
      const tools = createLabTools({ experiments, runner, profiles });
      const byName = new Map(tools.map((t) => [t.name, t]));

      const exec = async (name: string, params: Record<string, unknown>) => {
        const tool = byName.get(name);
        assert.ok(tool, `missing tool ${name}`);
        const res = await tool.execute("call-1", params, undefined, undefined, {} as never);
        const first = res.content[0];
        return first && "text" in first ? first.text : "";
      };

      const createdText = await exec("lab_create_experiment", {
        title: "Writing Skill v1 vs v2",
        description: "Compare conciseness",
      });
      const created = JSON.parse(createdText) as { experimentId: string; planRevision: number };
      assert.ok(created.experimentId.length > 0);
      assert.equal(created.planRevision, 1);

      const listText = await exec("lab_list_experiments", {});
      assert.match(listText, /Writing Skill v1 vs v2/);

      // Co-edit plan with valid expected_revision
      const updatedText = await exec("lab_update_plan", {
        experiment_id: created.experimentId,
        expected_revision: 1,
        base: { prompt: "Tighten this abstract to 120 words." },
        items: [
          { id: "", label: "Skill v1", enabled: true, overrides: { skillDirs: ["D:\\skills\\v1"] }, createdAt: "", updatedAt: "" },
          { id: "", label: "Skill v2", enabled: true, overrides: { skillDirs: ["D:\\skills\\v2"] }, createdAt: "", updatedAt: "" },
        ],
      });
      const updated = JSON.parse(updatedText) as { updated: boolean; revision: number; itemCount: number };
      assert.equal(updated.updated, true);
      assert.equal(updated.revision, 2);
      assert.equal(updated.itemCount, 2);

      // Stale revision must be rejected with PLAN_REVISION_CONFLICT
      const conflictText = await exec("lab_update_plan", {
        experiment_id: created.experimentId,
        expected_revision: 1,
        base: { prompt: "Stale edit" },
      });
      assert.match(conflictText, /PLAN_REVISION_CONFLICT/);

      // Record a completed attempt with an artifact and inspect it via lab_inspect_attempt
      const artifactPath = join(dir, "draft.md");
      writeFileSync(artifactPath, "# Tight Abstract\n\nUrban parks improve wellbeing.", "utf-8");
      await experiments.recordAttemptStarted(created.experimentId, {
        attemptId: "att-test-1",
        planItemId: "item-1",
        planRevision: 2,
        label: "Skill v2",
        profile: "isolated",
        status: "completed",
        startedAt: new Date().toISOString(),
        effectiveConfig: { prompt: "Tighten this abstract to 120 words." },
        finalText: "Done! Saved draft.md.",
        artifacts: [
          {
            path: artifactPath,
            relativePath: "draft.md",
            kind: "markdown",
            sizeBytes: 48,
            capturedAt: new Date().toISOString(),
          },
        ],
        boundaryEvents: [],
      });

      const inspectText = await exec("lab_inspect_attempt", {
        experiment_id: created.experimentId,
        attempt_id: "att-test-1",
        read_artifact: "draft.md",
      });
      const inspected = JSON.parse(inspectText) as { artifactContent?: string; finalText?: string };
      assert.equal(inspected.finalText, "Done! Saved draft.md.");
      assert.match(inspected.artifactContent ?? "", /Urban parks improve wellbeing/);
    });
  });
});
