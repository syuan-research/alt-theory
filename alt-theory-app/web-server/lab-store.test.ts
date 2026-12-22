import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExperimentService, PlanRevisionConflictError } from "./lab-store.js";
import { parseProfileLink, ProfileBridge } from "./profile-bridge.js";

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "alt-theory-lab-test-"));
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

describe("ExperimentService (Lab store)", () => {
  it("creates, lists, updates, and deletes experiments with materials and multiple start points", async () => {
    await withTempDir(async (dir) => {
      const store = new ExperimentService(dir);
      const created = store.createExperiment({
        title: "Writing Skill S1A",
        description: "Compare writing skill revisions",
      });
      assert.ok(created.meta.id.includes("writing-skill-s1a"));
      assert.equal(created.plan.revision, 1);

      const { meta, added } = await store.addMaterials(created.meta.id, [
        { profile: "daily", sessionId: "sess-1", title: "Drafting abstract" },
      ]);
      assert.equal(meta.materials.length, 1);
      const matId = added[0].id;

      // Multiple candidate start points on the same session
      const sp1 = await store.addStartPoint(created.meta.id, matId, {
        label: "Retry user prompt #2",
        mode: "before_user",
        rowId: "row-2",
      });
      const sp2 = await store.addStartPoint(created.meta.id, matId, {
        label: "Continue after feedback #4",
        mode: "after_row",
        rowId: "row-4",
      });
      assert.equal(sp2.meta.materials[0].startPoints.length, 2);

      // Update derived context on start point 1
      const updatedSp = await store.updateStartPoint(created.meta.id, matId, sp1.startPoint.id, {
        derivedContext: {
          mode: "edited_prefix",
          messages: [{ role: "user", text: "Tighten this abstract to 150 words." }],
          inspiredBy: { profile: "daily", sessionId: "sess-1", rowId: "row-2" },
        },
      });
      assert.equal(updatedSp.startPoint.derivedContext?.mode, "edited_prefix");

      // List and find
      const list = store.listExperiments();
      assert.equal(list.length, 1);
      assert.equal(store.findExperiment("writing skill")?.id, created.meta.id);

      // Delete
      assert.equal(await store.deleteExperiment(created.meta.id), true);
      assert.equal(store.listExperiments().length, 0);
    });
  });

  it("enforces optimistic CAS revision checks on plan.json updates", async () => {
    await withTempDir(async (dir) => {
      const store = new ExperimentService(dir);
      const { meta } = store.createExperiment({ title: "CAS Plan Test" });

      const rev2 = await store.updatePlan(meta.id, {
        expectedRevision: 1,
        base: { model: "openai/gpt-5", concurrency: 3 },
        items: [
          {
            id: "item-1",
            label: "Baseline",
            prompt: "Summarize this paper",
            createdAt: "",
            updatedAt: "",
          },
        ],
      });
      assert.equal(rev2.revision, 2);
      assert.equal(rev2.base.concurrency, 3);
      assert.equal(rev2.items.length, 1);

      // Stale revision must throw PlanRevisionConflictError carrying current plan
      await assert.rejects(
        () =>
          store.updatePlan(meta.id, {
            expectedRevision: 1,
            items: [],
          }),
        (err: unknown) => {
          assert.ok(err instanceof PlanRevisionConflictError);
          assert.equal(err.expectedRevision, 1);
          assert.equal(err.current.revision, 2);
          return true;
        },
      );
    });
  });

  it("replays append-only runs.jsonl attempt lifecycle and boundary events", async () => {
    await withTempDir(async (dir) => {
      const store = new ExperimentService(dir);
      const { meta } = store.createExperiment({ title: "Runs Replay" });

      await store.recordAttemptStarted(meta.id, {
        attemptId: "att-1",
        itemId: "item-1",
        label: "Baseline",
        profile: "isolated",
        status: "running",
        startedAt: "2026-12-22T00:00:00.000Z",
        artifacts: [],
        boundaryEvents: [],
      });
      await store.recordBoundaryEvent(meta.id, "att-1", {
        timestamp: "2026-12-22T00:00:05.000Z",
        kind: "denied",
        tool: "write",
        summary: "Write outside workspace",
      });
      await store.recordAttemptUpdated(meta.id, "att-1", {
        status: "completed",
        finishedAt: "2026-12-22T00:00:10.000Z",
        durationMs: 10_000,
        finalText: "Result output",
      });

      const attempts = store.readAttempts(meta.id);
      assert.equal(attempts.length, 1);
      assert.equal(attempts[0].status, "completed");
      assert.equal(attempts[0].boundaryEvents.length, 1);
      assert.equal(attempts[0].boundaryEvents[0].kind, "denied");
    });
  });
});

describe("ProfileBridge", () => {
  it("parses daily and isolated protocol links", () => {
    assert.deepEqual(parseProfileLink("alttheory://session/abc-123?row=r4"), {
      profile: "daily",
      sessionId: "abc-123",
      rowId: "r4",
    });
    assert.deepEqual(parseProfileLink("alttheory-lab://session/xyz_9"), {
      profile: "isolated",
      sessionId: "xyz_9",
    });
    assert.equal(parseProfileLink("https://example.com"), null);
  });

  it("detects subagents.json config drift between daily and isolated profiles", async () => {
    await withTempDir((dir) => {
      const daily = join(dir, "daily");
      const isolated = join(dir, "isolated");
      mkdirSync(daily, { recursive: true });
      mkdirSync(isolated, { recursive: true });
      writeFileSync(join(daily, "subagents.json"), JSON.stringify({ roles: { researcher: {} } }), "utf-8");

      const bridge = new ProfileBridge({ daily, isolated });
      const profiles = bridge.listProfiles();
      const iso = profiles.find((p) => p.id === "isolated");
      assert.ok(iso);
      assert.ok((iso.configDiffs ?? []).length > 0);
    });
  });
});
