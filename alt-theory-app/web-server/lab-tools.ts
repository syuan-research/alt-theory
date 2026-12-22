/**
 * Native Lab tools exposed to ordinary (non-background, non-subagent) Alt Theory
 * conversations — especially Agent Designer and Daily conversations docked in
 * the Lab right pane.
 *
 * Tested sessions launched by LabRunner use `listVisibility: "background"` and
 * NEVER receive these tools, preserving zero eval-context leakage.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { LabRunner } from "./lab-runner.js";
import { PlanRevisionConflictError, type ExperimentService } from "./lab-store.js";
import type { ProfileBridge } from "./profile-bridge.js";
import type { LabPlanItem, LabProfileId, LabRunBaseConfig } from "./lab-types.js";
import { readSessionSystemPromptInfo } from "./system-prompt-store.js";

export interface LabToolsDeps {
  experiments: ExperimentService;
  runner: LabRunner;
  profiles: ProfileBridge;
}

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });

export function createLabTools(deps: LabToolsDeps): ToolDefinition<any, any>[] {
  const { experiments, runner, profiles } = deps;

  const listSchema = Type.Object({});
  const listExperiments: ToolDefinition<typeof listSchema, undefined> = {
    name: "lab_list_experiments",
    label: "List Lab experiments",
    description:
      "List all Alt Theory Lab experiments in the shared experiments directory with their IDs, titles, material counts, plan condition counts, and attempt counts.",
    parameters: listSchema,
    async execute() {
      const list = experiments.listExperiments();
      if (list.length === 0) {
        return text("No Lab experiments exist yet. Use lab_create_experiment to create one.");
      }
      const lines = list.map(
        (e) =>
          `- ${e.id} | ${e.title} | materials=${e.materials.length} | conditions=${e.itemCount} | attempts=${e.attemptCount} | updated=${e.updatedAt}`,
      );
      return text(lines.join("\n"));
    },
  };

  const getSchema = Type.Object({
    experiment_id: Type.String({ description: "Experiment ID (e.g. exp-...)" }),
  });
  const getExperiment: ToolDefinition<typeof getSchema, undefined> = {
    name: "lab_get_experiment",
    label: "Get Lab experiment",
    description:
      "Read a Lab experiment's full metadata (materials & start points), current plan (revision, base defaults, and condition items), and recent run attempts with status, actualExecution, configDiffs, and artifact paths.",
    parameters: getSchema,
    async execute(_id, params) {
      const detail = experiments.getExperiment(params.experiment_id.trim());
      if (!detail) return text(`Experiment not found: ${params.experiment_id}`);
      const summary = {
        meta: detail.meta,
        plan: detail.plan,
        attempts: detail.attempts.slice(-20).map((a) => ({
          attemptId: a.attemptId,
          label: a.label,
          planItemId: a.planItemId,
          profile: a.profile,
          sessionId: a.sessionId,
          status: a.status,
          durationMs: a.durationMs,
          error: a.error,
          configDiffs: a.configDiffs,
          actualExecution: a.actualExecution,
          artifacts: a.artifacts.map((art) => art.relativePath),
          answerPreview: a.answerPreview?.slice(0, 220),
        })),
      };
      return text(JSON.stringify(summary, null, 2));
    },
  };

  const createSchema = Type.Object({
    title: Type.String({ description: "Short descriptive title for the experiment" }),
    description: Type.Optional(Type.String({ description: "Goal, hypothesis, or notes" })),
  });
  const createExperiment: ToolDefinition<typeof createSchema, undefined> = {
    name: "lab_create_experiment",
    label: "Create Lab experiment",
    description: "Create a new Alt Theory Lab experiment and return its experiment_id and initial plan revision.",
    parameters: createSchema,
    async execute(_id, params) {
      const detail = await experiments.createExperiment({
        title: params.title,
        description: params.description,
      });
      return text(
        JSON.stringify(
          {
            experimentId: detail.meta.id,
            title: detail.meta.title,
            planRevision: detail.plan.revision,
          },
          null,
          2,
        ),
      );
    },
  };

  const addMaterialSchema = Type.Object({
    experiment_id: Type.String({ description: "Experiment ID" }),
    profile: Type.Union([Type.Literal("daily"), Type.Literal("isolated")], {
      description: "Profile where the source conversation lives",
    }),
    session_id: Type.String({ description: "Source conversation session ID" }),
    note: Type.Optional(Type.String({ description: "Why this conversation was curated" })),
    start_point_row_id: Type.Optional(
      Type.String({ description: "Optional anchor row ID to register as a candidate start point" }),
    ),
    start_point_mode: Type.Optional(
      Type.Union([Type.Literal("before_user"), Type.Literal("after_row")], {
        description: "before_user to retry/edit a user turn; after_row to continue after a row",
      }),
    ),
    start_point_label: Type.Optional(Type.String({ description: "Short label for the start point" })),
  });
  const addMaterial: ToolDefinition<typeof addMaterialSchema, undefined> = {
    name: "lab_add_material",
    label: "Add Lab material",
    description:
      "Add a real Daily or Isolated conversation to a Lab experiment as material, optionally marking a candidate start point (rowId + before_user/after_row).",
    parameters: addMaterialSchema,
    async execute(_id, params) {
      const expId = params.experiment_id.trim();
      const profile = params.profile as LabProfileId;
      const sessionId = params.session_id.trim();
      const sessions = profiles.listSessions({ profile });
      const found = sessions.find((s) => s.sessionId === sessionId);
      const { meta, added } = await experiments.addMaterials(expId, [
        {
          profile,
          sessionId,
          title: found?.title,
          note: params.note,
        },
      ]);
      const mat =
        added[0] ?? meta.materials.find((m) => m.profile === profile && m.sessionId === sessionId);
      if (mat && params.start_point_row_id) {
        const spRes = await experiments.addStartPoint(expId, mat.id, {
          rowId: params.start_point_row_id,
          mode: params.start_point_mode ?? "before_user",
          label: params.start_point_label,
        });
        return text(
          JSON.stringify(
            {
              materialId: mat.id,
              startPointId: spRes.startPoint.id,
              rowId: spRes.startPoint.rowId,
              mode: spRes.startPoint.mode,
            },
            null,
            2,
          ),
        );
      }
      return text(JSON.stringify({ materialId: mat?.id, sessionId, profile }, null, 2));
    },
  };

  const updatePlanSchema = Type.Object({
    experiment_id: Type.String({ description: "Experiment ID" }),
    expected_revision: Type.Number({
      description: "Current plan.revision from lab_get_experiment (optimistic CAS lock)",
    }),
    base: Type.Optional(
      Type.Record(Type.String(), Type.Any(), {
        description:
          "Partial update to plan.base (e.g. profile, prompt, model, rolePresetSlug, skill, appContextFile, skillDirs, onlySkills, excludeSkills, noSkills, permissionMode, workspaceMode, concurrency)",
      }),
    ),
    items: Type.Optional(
      Type.Array(Type.Record(Type.String(), Type.Any()), {
        description:
          "Full replacement list of plan.items (each item has id [empty string for new], label, enabled, materialId?, startPointId?, prompt?, derivedContext?, overrides, note?)",
      }),
    ),
  });
  const updatePlan: ToolDefinition<typeof updatePlanSchema, undefined> = {
    name: "lab_update_plan",
    label: "Update Lab plan",
    description:
      "Co-edit a Lab experiment's plan.json using optimistic concurrency control (expected_revision). Always read the latest plan with lab_get_experiment first so you don't overwrite user edits.",
    parameters: updatePlanSchema,
    async execute(_id, params) {
      try {
        const plan = await experiments.updatePlan(params.experiment_id.trim(), {
          expectedRevision: params.expected_revision,
          base: params.base as Partial<LabRunBaseConfig> | undefined,
          items: params.items as LabPlanItem[] | undefined,
        });
        return text(
          JSON.stringify(
            {
              updated: true,
              revision: plan.revision,
              itemCount: plan.items.length,
              items: plan.items.map((i) => ({ id: i.id, label: i.label, enabled: i.enabled })),
            },
            null,
            2,
          ),
        );
      } catch (err) {
        if (err instanceof PlanRevisionConflictError) {
          return text(
            `PLAN_REVISION_CONFLICT: expected revision ${err.expectedRevision}, but current revision is ${err.current.revision}. Call lab_get_experiment to read the latest plan and re-apply your edits.`,
          );
        }
        throw err;
      }
    },
  };

  const runSchema = Type.Object({
    experiment_id: Type.String({ description: "Experiment ID" }),
    item_ids: Type.Optional(
      Type.Array(Type.String(), {
        description: "Optional subset of plan item IDs to run; omit to run all enabled items.",
      }),
    ),
  });
  const runExperiment: ToolDefinition<typeof runSchema, undefined> = {
    name: "lab_run_experiment",
    label: "Run Lab experiment",
    description:
      "Start executing enabled conditions (or specified item_ids) in a Lab experiment. Returns immediately with batchId and attemptIds; use lab_get_experiment or lab_inspect_attempt to check progress and results.",
    parameters: runSchema,
    async execute(_id, params) {
      const started = await runner.startBatch(params.experiment_id.trim(), {
        itemIds: params.item_ids,
      });
      return text(JSON.stringify(started, null, 2));
    },
  };

  const inspectSchema = Type.Object({
    experiment_id: Type.String({ description: "Experiment ID" }),
    attempt_id: Type.String({ description: "Attempt ID (e.g. att-...)" }),
    read_artifact: Type.Optional(
      Type.String({ description: "Optional relativePath of a text/markdown/html artifact to read in full (truncated at 16KB)" }),
    ),
    include_system_prompt: Type.Optional(
      Type.Boolean({ description: "If true, include the actual sent system prompt summary & skills" }),
    ),
  });
  const inspectAttempt: ToolDefinition<typeof inspectSchema, undefined> = {
    name: "lab_inspect_attempt",
    label: "Inspect Lab attempt",
    description:
      "Inspect a specific Lab attempt's full result, actualExecution provenance, configDiffs, boundaryEvents, artifacts, and optionally read an artifact file or the actual sent system prompt.",
    parameters: inspectSchema,
    async execute(_id, params) {
      const detail = experiments.getExperiment(params.experiment_id.trim());
      if (!detail) return text(`Experiment not found: ${params.experiment_id}`);
      const attempt = detail.attempts.find((a) => a.attemptId === params.attempt_id.trim());
      if (!attempt) return text(`Attempt not found: ${params.attempt_id}`);

      const out: Record<string, unknown> = {
        attemptId: attempt.attemptId,
        label: attempt.label,
        profile: attempt.profile,
        sessionId: attempt.sessionId,
        runId: attempt.runId,
        status: attempt.status,
        durationMs: attempt.durationMs,
        error: attempt.error,
        effectiveConfig: attempt.effectiveConfig,
        actualExecution: attempt.actualExecution,
        configDiffs: attempt.configDiffs,
        inputFiles: attempt.inputFiles?.map((f) => f.relativePath),
        artifacts: attempt.artifacts.map((a) => ({ relativePath: a.relativePath, kind: a.kind, sizeBytes: a.sizeBytes })),
        boundaryEvents: attempt.boundaryEvents,
        finalText: attempt.finalText,
      };

      if (params.read_artifact) {
        const art = attempt.artifacts.find((a) => a.relativePath === params.read_artifact);
        if (art && existsSync(art.path) && statSync(art.path).isFile()) {
          const raw = readFileSync(art.path, "utf-8");
          out.artifactContent = raw.length > 16000 ? `${raw.slice(0, 16000)}\n...[truncated]` : raw;
        } else {
          out.artifactError = `Artifact not found: ${params.read_artifact}`;
        }
      }

      if (params.include_system_prompt && attempt.sessionId) {
        const sysInfo = readSessionSystemPromptInfo(
          profiles.dataDirFor(attempt.profile),
          attempt.sessionId,
          attempt.runId ? { runId: attempt.runId } : {},
        );
        out.systemPrompt = sysInfo
          ? {
              versionCount: sysInfo.versions.length,
              chars: sysInfo.versions[0]?.chars,
              sha256: sysInfo.versions[0]?.sha256,
              skills: sysInfo.skills,
              preview: sysInfo.versions[0]?.text?.slice(0, 4000),
            }
          : null;
      }

      return text(JSON.stringify(out, null, 2));
    },
  };

  return [
    listExperiments,
    getExperiment,
    createExperiment,
    addMaterial,
    updatePlan,
    runExperiment,
    inspectAttempt,
  ];
}
