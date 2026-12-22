import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ExperimentService } from "./lab-store.js";
import { LabRunner } from "./lab-runner.js";
import { createLabTools } from "./lab-tools.js";
import { ProfileBridge } from "./profile-bridge.js";
import { AGENT_DESIGNER_ROLE, SessionService } from "./session-service.js";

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

function createMinimalSessionService(root: string) {
  const dataDir = join(root, "data");
  const rolePresetsDir = join(root, "role-presets");
  const soulDir = join(root, "soul");
  const kbDir = join(root, "kb");
  const skillsDir = join(root, "skills");
  const instructionsDir = join(root, "instructions");
  const agentDir = join(root, "agent");
  const modelsPath = join(agentDir, "models.json");
  const authPath = join(agentDir, "auth.json");
  const appContextPath = join(root, "ALTTHEORY.md");
  for (const d of [rolePresetsDir, soulDir, join(kbDir, "ep-core"), skillsDir, instructionsDir, agentDir]) {
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        test: {
          baseUrl: "https://example.test/v1",
          api: "openai-completions",
          models: [{ id: "model", name: "Test model", contextWindow: 16_000, maxTokens: 4_000 }],
        },
      },
    }),
    "utf-8",
  );
  writeFileSync(authPath, JSON.stringify({ test: { type: "api_key", key: "test-key" } }), "utf-8");
  writeFileSync(appContextPath, "App context", "utf-8");
  writeFileSync(join(rolePresetsDir, "role-a.md"), "Role A", "utf-8");
  writeFileSync(join(rolePresetsDir, `${AGENT_DESIGNER_ROLE}.md`), "Agent Designer role", "utf-8");
  writeFileSync(join(soulDir, "soul-latest.md"), "Latest soul", "utf-8");

  return new SessionService({
    dataDir,
    assetPaths: {
      rootDir: root,
      appContextPath,
      instructionsDir,
      skillsDir,
      soulDir,
      soulPath: join(soulDir, "soul-latest.md"),
      rolePresetsDir,
      kbDir,
      piPromptTemplatesDir: resolve("agent-assets", "prompts", "pi"),
      modelsPath,
    },
    kbDir,
    rolePresetsDir,
    soulDir,
    legacySoulPath: join(soulDir, "soul-latest.md"),
    resourceDiscovery: "clean",
    skillsDir,
    instructionsDir,
    runLabel: null,
    testBatch: null,
    resolveRuntimeModelConfig: () => ({ modelProvider: "test", modelId: "model", modelsPath, authPath }),
  });
}

describe("Lab collaboration & on-demand tool isolation", () => {
  it("prevents stale agent plan updates from overwriting newer user edits (CAS conflict)", async () => {
    await withTempDir(async (dir) => {
      const experiments = new ExperimentService(join(dir, "experiments"), join(dir, "workspaces"));
      const profiles = new ProfileBridge({ daily: join(dir, "daily"), isolated: join(dir, "iso") });
      const runner = new LabRunner({ experiments, profiles });
      const updatePlanTool = createLabTools({ experiments, runner, profiles }).find((t) => t.name === "lab_update_plan");
      assert.ok(updatePlanTool);

      const { meta } = experiments.createExperiment({ title: "Co-edit CAS" });
      await experiments.updatePlan(meta.id, {
        expectedRevision: 1,
        base: { prompt: "User's newer prompt" },
      });

      const res = await updatePlanTool.execute(
        "call-1",
        { experiment_id: meta.id, expected_revision: 1, base: { prompt: "Stale agent overwrite" } },
        undefined,
        undefined,
        {} as never,
      );
      const text = res.content[0] && "text" in res.content[0] ? res.content[0].text : "";
      assert.match(text, /PLAN_REVISION_CONFLICT/);
      assert.equal(experiments.getExperiment(meta.id)?.plan.base.prompt, "User's newer prompt");
    });
  });

  it("activates Lab tools on demand for ordinary/Agent Designer sessions and excludes background sessions at birth", async () => {
    await withTempDir(async (dir) => {
      const experiments = new ExperimentService(join(dir, "experiments"), join(dir, "workspaces"));
      const profiles = new ProfileBridge({ daily: join(dir, "daily"), isolated: join(dir, "iso") });
      const runner = new LabRunner({ experiments, profiles });
      const service = createMinimalSessionService(dir);
      service.setExtraLeadToolsProvider(() => createLabTools({ experiments, runner, profiles }));

      // 1. Ordinary Daily session starts with ZERO lab_* tools active
      const ordinary = await service.createSession({ rolePresetSlug: "role-a", kbDomain: "ep-core", soulSlug: "soul-latest" });
      assert.equal(
        service.getActiveToolNames(ordinary.sessionId).some((n) => n.startsWith("lab_")),
        false,
      );

      // 2. Selecting/activating it in Lab dynamically enables lab_* tools without recreating the session
      assert.equal(service.enableLabTools(ordinary.sessionId), true);
      assert.equal(
        service.getActiveToolNames(ordinary.sessionId).some((n) => n.startsWith("lab_")),
        true,
      );

      // 3. Agent Designer session gets lab_* tools immediately at birth
      const designer = await service.createSession({ rolePresetSlug: AGENT_DESIGNER_ROLE, kbDomain: "ep-core", soulSlug: "soul-latest" });
      assert.equal(
        service.getActiveToolNames(designer.sessionId).some((n) => n.startsWith("lab_")),
        true,
      );

      // 4. Background / tested session NEVER receives lab_* tools at birth, and enableLabTools refuses it
      const tested = await service.createSession(
        { rolePresetSlug: "role-a", kbDomain: "ep-core", soulSlug: "soul-latest" },
        { externalOrigin: { client: "alt-theory-lab", listVisibility: "background" } },
      );
      assert.equal(
        service.getActiveToolNames(tested.sessionId).some((n) => n.startsWith("lab_")),
        false,
      );
      assert.equal(service.enableLabTools(tested.sessionId), false);
      assert.equal(
        service.getActiveToolNames(tested.sessionId).some((n) => n.startsWith("lab_")),
        false,
      );
    });
  });
});
