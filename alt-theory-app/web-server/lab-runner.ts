/**
 * LabRunner: batch execution queue, real Pi conversation forking, derived
 * context materialization, isolated per-attempt workspaces, and artifact
 * discovery.
 *
 * Executes conditions on either Daily (in-process via LocalAgentFacade) or
 * Isolated (via ProfileBridge HTTP against ~/.alt-theory/lab/data's live
 * server) using the exact same session-creation settings (E1/E2, scoped-auto,
 * native Pi seedHistory). Zero eval/experiment wording is ever injected into
 * the tested conversation's prompt, directory, or tool messages.
 */

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import type { LocalAgentFacade } from "./local-agent-facade.js";
import { ExperimentService } from "./lab-store.js";
import { ProfileBridge } from "./profile-bridge.js";
import {
  buildEditedContextSeedHistory,
  extractForkSeedHistory,
  readSessionBoundaryEvents,
  type SessionSeedHistory,
} from "./session-history-seed.js";
import type {
  LabArtifactRecord,
  LabAttempt,
  LabDerivedContext,
  LabPlanItem,
  LabProfileId,
  LabRunOverrides,
} from "./lab-types.js";
import type { NewConversationSettings } from "./websocket-protocol.js";

export interface LabRunnerDeps {
  experiments: ExperimentService;
  profiles: ProfileBridge;
  /** In-process Daily facade (used when target profile === "daily"). */
  dailyFacade?: LocalAgentFacade;
}

interface ActiveBatch {
  batchId: string;
  expId: string;
  aborted: boolean;
  runningAttempts: Map<string, { profile: LabProfileId; sessionId?: string; runId?: string }>;
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"]);
const TEXT_EXTS = new Set([".txt", ".json", ".csv", ".tsv", ".yaml", ".yml", ".py", ".ts", ".js", ".css", ".tex"]);

function classifyArtifact(filePath: string): LabArtifactRecord["kind"] {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".html" || ext === ".htm") return "html";
  if (ext === ".svg") return "svg";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (TEXT_EXTS.has(ext)) return "text";
  return "other";
}

export function discoverWorkspaceArtifacts(workspaceDir: string): LabArtifactRecord[] {
  if (!existsSync(workspaceDir)) return [];
  const results: LabArtifactRecord[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = statSync(full);
          results.push({
            path: full,
            relativePath: relative(workspaceDir, full).replace(/\\/g, "/"),
            sizeBytes: st.size,
            kind: classifyArtifact(full),
            capturedAt: st.mtime.toISOString(),
          });
        } catch {
          // ignore unreadable entries
        }
      }
    }
  };
  walk(workspaceDir, 0);

  // Rank deliverable-like artifacts first (html, svg, markdown, image, text, other)
  const rank: Record<LabArtifactRecord["kind"], number> = {
    html: 0,
    svg: 1,
    markdown: 2,
    image: 3,
    text: 4,
    other: 5,
  };
  results.sort((a, b) => {
    const r = rank[a.kind] - rank[b.kind];
    if (r !== 0) return r;
    return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0);
  });
  return results.slice(0, 60);
}

export interface MaterializedExecution {
  /** Triggering user prompt sent on the live turn (verbatim, zero eval wrapper). */
  prompt: string;
  /** Native Pi history entries seeded into the new session before the triggering turn. */
  seedHistory?: SessionSeedHistory;
  derivedKind: LabDerivedContext["kind"];
  sourceSessionId?: string;
  sourceProfile?: LabProfileId;
  sourceRowId?: string;
  startPointMode?: "before_user" | "after_row";
}

/**
 * Materialize native Pi execution inputs for a plan item:
 *   1. Blank task -> no seedHistory, prompt sent verbatim.
 *   2. Real conversation fork (`trace_fork`) -> extracts exact Pi branch entries
 *      up to `before_user` or `after_row` (works across Daily and Isolated).
 *   3. Edited / rewritten derived context (`edited_context`) -> builds native Pi
 *      multi-turn message entries from `priorMessages` (preserving unedited source
 *      entries when linked), then sends the triggering prompt as the live turn.
 */
export function materializeExecutionForItem(args: {
  item: LabPlanItem;
  basePrompt?: string;
  material?: { profile: LabProfileId; sessionId: string };
  startPoint?: { rowId?: string; mode: "before_user" | "after_row"; derivedContext?: LabDerivedContext };
  profiles: ProfileBridge;
}): MaterializedExecution {
  const { item, basePrompt, material, startPoint, profiles } = args;
  const derived = item.derivedContext ?? startPoint?.derivedContext;

  // Case 1: Explicit edited or rewritten derived context
  if (derived && derived.kind === "edited_context") {
    const priorMessages = derived.priorMessages ?? [];
    const seedHistory =
      priorMessages.length > 0
        ? buildEditedContextSeedHistory({
            priorMessages,
            sourceDataDir: material ? profiles.dataDirFor(material.profile) : undefined,
            sourceSessionId: material?.sessionId,
          })
        : undefined;
    const prompt = (item.prompt || derived.prompt || basePrompt || "").trim();
    return {
      prompt,
      ...(seedHistory && seedHistory.entries.length > 0 ? { seedHistory } : {}),
      derivedKind: "edited_context",
      sourceSessionId: material?.sessionId,
      sourceProfile: material?.profile,
      sourceRowId: startPoint?.rowId,
      startPointMode: startPoint?.mode,
    };
  }

  // Case 2: Faithful real conversation fork from a start point
  if (material && startPoint?.rowId) {
    const sourceDataDir = profiles.dataDirFor(material.profile);
    const extracted = extractForkSeedHistory({
      sourceDataDir,
      sourceSessionId: material.sessionId,
      rowId: startPoint.rowId,
      mode: startPoint.mode,
    });
    if (extracted) {
      const prompt = (
        item.prompt ||
        derived?.prompt ||
        (startPoint.mode === "before_user" ? extracted.defaultPrompt : basePrompt) ||
        ""
      ).trim();
      return {
        prompt,
        ...(extracted.seedHistory.entries.length > 0 ? { seedHistory: extracted.seedHistory } : {}),
        derivedKind: "trace_fork",
        sourceSessionId: material.sessionId,
        sourceProfile: material.profile,
        sourceRowId: startPoint.rowId,
        startPointMode: startPoint.mode,
      };
    }
  }

  // Case 3: Blank task
  const prompt = (item.prompt || derived?.prompt || basePrompt || "").trim();
  return {
    prompt,
    derivedKind: "blank",
    sourceSessionId: material?.sessionId,
    sourceProfile: material?.profile,
    sourceRowId: startPoint?.rowId,
    startPointMode: startPoint?.mode,
  };
}

/**
 * Translate unified LabRunOverrides into standard NewConversationSettings so
 * CLI, ordinary sessions, and Lab share one underlying runtime mechanism.
 */
export function buildDraftSettings(effective: LabRunOverrides, workspaceDir?: string): NewConversationSettings {
  const perm = effective.permissionMode ?? "scoped-auto";
  const settings: NewConversationSettings = {
    mode: "work",
    fullAccess: perm === "full-access",
    smartApproval: perm === "smart-approval",
    scopedAuto: perm === "scoped-auto",
    ...(perm === "scoped-auto" && effective.allowInstalls === true ? { allowInstalls: true } : {}),
    ...(effective.extraWritableDirs?.length ? { extraWritableDirs: effective.extraWritableDirs } : {}),
    ...(workspaceDir ? { workspacePrimaryDir: workspaceDir } : {}),
    ...(effective.rolePresetSlug ? { rolePresetSlug: effective.rolePresetSlug } : {}),
    ...(effective.roleFile ? { roleFile: effective.roleFile } : {}),
    ...(effective.appContextFile ? { appContextFile: effective.appContextFile } : {}),
    ...(effective.skillDirs?.length ? { skillDirs: effective.skillDirs } : {}),
    ...(effective.onlySkills?.length ? { onlySkills: effective.onlySkills } : {}),
    ...(effective.excludeSkills?.length ? { excludeSkills: effective.excludeSkills } : {}),
    ...(effective.noSkills === true ? { noSkills: true } : {}),
    ...(effective.soulSlug ? { soulSlug: effective.soulSlug } : {}),
    ...(effective.kbDomain ? { kbDomain: effective.kbDomain } : {}),
    ...(effective.model
      ? {
          modelOverride: {
            provider: effective.model.provider,
            modelId: effective.model.modelId,
            ...(effective.model.thinkingLevel ? { thinkingLevel: effective.model.thinkingLevel as never } : {}),
          },
        }
      : {}),
  };
  return settings;
}

export class LabRunner {
  private activeBatches = new Map<string, ActiveBatch>();

  constructor(private readonly deps: LabRunnerDeps) {}

  getActiveBatchForExperiment(expId: string): { batchId: string; runningCount: number } | null {
    for (const batch of this.activeBatches.values()) {
      if (batch.expId === expId && !batch.aborted) {
        return { batchId: batch.batchId, runningCount: batch.runningAttempts.size };
      }
    }
    return null;
  }

  async stopExperiment(expId: string, attemptId?: string): Promise<{ stopped: number }> {
    let stopped = 0;
    for (const batch of this.activeBatches.values()) {
      if (batch.expId !== expId) continue;
      if (!attemptId) batch.aborted = true;
      for (const [aid, info] of batch.runningAttempts.entries()) {
        if (attemptId && aid !== attemptId) continue;
        if (info.sessionId) {
          try {
            if (info.profile === "daily" && this.deps.dailyFacade) {
              await this.deps.dailyFacade.interrupt(info.sessionId, info.runId);
            } else {
              await this.deps.profiles.requestProfile(
                info.profile,
                `/api/external/v1/sessions/${encodeURIComponent(info.sessionId)}/interrupt`,
                "POST",
                info.runId ? { runId: info.runId } : {},
              );
            }
          } catch {
            // best-effort interrupt
          }
        }
        await this.deps.experiments.recordAttemptUpdated(expId, aid, {
          status: "stopped",
          finishedAt: new Date().toISOString(),
        });
        stopped += 1;
      }
    }
    return { stopped };
  }

  async startBatch(expId: string, options: { itemIds?: string[] } = {}): Promise<{
    batchId: string;
    attemptIds: string[];
  }> {
    const detail = this.deps.experiments.getExperiment(expId);
    if (!detail) throw new Error(`Unknown experiment: ${expId}`);
    const { meta, plan } = detail;
    const selectedItems = options.itemIds?.length
      ? plan.items.filter((it) => options.itemIds!.includes(it.id))
      : plan.items.filter((it) => it.enabled !== false);

    if (selectedItems.length === 0) {
      throw new Error("No enabled items in the plan to run.");
    }

    const batchId = `batch-${randomBytes(4).toString("hex")}`;
    const batch: ActiveBatch = {
      batchId,
      expId,
      aborted: false,
      runningAttempts: new Map(),
    };
    this.activeBatches.set(batchId, batch);

    const attemptSpecs = selectedItems.map((item) => {
      const attemptId = `att-${randomBytes(4).toString("hex")}`;
      const effective: LabRunOverrides = {
        ...plan.base,
        ...item.overrides,
      };
      const profile: LabProfileId = effective.profile ?? plan.base.profile ?? "isolated";
      const material = item.materialId ? meta.materials.find((m) => m.id === item.materialId) : undefined;
      const startPoint =
        material && item.startPointId
          ? material.startPoints.find((s) => s.id === item.startPointId)
          : undefined;

      const materialized = materializeExecutionForItem({
        item,
        basePrompt: plan.base.prompt,
        material: material ? { profile: material.profile, sessionId: material.sessionId } : undefined,
        startPoint,
        profiles: this.deps.profiles,
      });

      const workspaceMode = effective.workspaceMode ?? plan.base.workspaceMode ?? "isolated";
      const workspaceDir =
        workspaceMode === "isolated"
          ? this.deps.experiments.attemptWorkspaceDir(expId, attemptId)
          : effective.workspaceDir || undefined;

      const attempt: LabAttempt = {
        attemptId,
        batchId,
        planItemId: item.id,
        planRevision: plan.revision,
        label: item.label,
        profile,
        status: "queued",
        startedAt: new Date().toISOString(),
        workspaceDir,
        effectiveConfig: {
          ...effective,
          prompt: materialized.prompt,
          sourceSessionId: materialized.sourceSessionId,
          sourceProfile: materialized.sourceProfile,
          sourceRowId: materialized.sourceRowId,
          startPointMode: materialized.startPointMode,
          derivedKind: materialized.derivedKind,
        },
        artifacts: [],
        boundaryEvents: [],
      };
      return { item, attempt, effective, workspaceDir, seedHistory: materialized.seedHistory };
    });

    for (const spec of attemptSpecs) {
      await this.deps.experiments.recordAttemptStarted(expId, spec.attempt);
    }

    const concurrency = Math.max(1, Math.min(plan.base.concurrency ?? 2, 6));
    const queue = [...attemptSpecs];

    const runOne = async (spec: (typeof attemptSpecs)[number]) => {
      if (batch.aborted) {
        await this.deps.experiments.recordAttemptUpdated(expId, spec.attempt.attemptId, {
          status: "stopped",
          finishedAt: new Date().toISOString(),
        });
        return;
      }

      const startedMs = Date.now();
      const { attempt, effective, workspaceDir, seedHistory } = spec;
      batch.runningAttempts.set(attempt.attemptId, { profile: attempt.profile });

      try {
        if (!attempt.effectiveConfig.prompt && !effective.skill) {
          throw new Error("Prompt is empty for this condition.");
        }

        // Prepare isolated workspace directory & copy requested input files
        if (workspaceDir) {
          mkdirSync(workspaceDir, { recursive: true });
          const filesToCopy = [
            ...(effective.copyFiles ?? []),
            ...(spec.item.derivedContext?.copyFiles ?? []),
          ];
          for (const src of filesToCopy) {
            const abs = resolve(src);
            if (existsSync(abs) && statSync(abs).isFile()) {
              copyFileSync(abs, join(workspaceDir, basename(abs)));
            }
          }
        }

        const draft = buildDraftSettings(effective, workspaceDir);
        const promptText = attempt.effectiveConfig.prompt;
        const skill = effective.skill || undefined;
        // Neutral client & title — never expose experiment/eval wording to the session
        const neutralOrigin = { client: "alt-theory-workspace", listVisibility: "background" as const };
        const neutralTitle = attempt.label.slice(0, 72);

        let sessionId: string;
        let runId: string | undefined;

        if (attempt.profile === "daily" && this.deps.dailyFacade) {
          const created = await this.deps.dailyFacade.createSession(
            draft,
            neutralOrigin,
            neutralTitle,
            seedHistory,
          );
          sessionId = created.sessionId;
          const sent = await this.deps.dailyFacade.sendPrompt(sessionId, {
            text: promptText,
            ...(skill ? { skill } : {}),
          });
          runId = "runId" in sent ? sent.runId : undefined;
        } else {
          const created = await this.deps.profiles.requestProfile<{
            sessionId: string;
          }>(attempt.profile, "/api/external/v1/sessions", "POST", {
            title: neutralTitle,
            externalOrigin: neutralOrigin,
            settings: draft,
            ...(seedHistory ? { seedHistory } : {}),
          });
          sessionId = created.sessionId;
          const sent = await this.deps.profiles.requestProfile<{
            runId?: string;
          }>(
            attempt.profile,
            `/api/external/v1/sessions/${encodeURIComponent(sessionId)}/prompts`,
            "POST",
            {
              text: promptText,
              ...(skill ? { skill } : {}),
            },
          );
          runId = sent.runId;
        }

        batch.runningAttempts.set(attempt.attemptId, {
          profile: attempt.profile,
          sessionId,
          runId,
        });
        await this.deps.experiments.recordAttemptUpdated(expId, attempt.attemptId, {
          status: "running",
          sessionId,
          runId,
        });

        // Poll until completion (or batch abort)
        const deadline = Date.now() + 20 * 60 * 1000;
        let finalStatus: LabAttempt["status"] = "completed";
        let errorMessage: string | undefined;

        while (Date.now() < deadline) {
          if (batch.aborted) {
            finalStatus = "stopped";
            break;
          }
          await new Promise((r) => setTimeout(r, 1200));
          let runState: { status?: string; error?: string } | null = null;
          if (attempt.profile === "daily" && this.deps.dailyFacade) {
            runState = this.deps.dailyFacade.run(sessionId) as { status?: string; error?: string } | null;
          } else {
            const readRes = await this.deps.profiles.requestProfile<{
              run?: { status?: string; error?: string } | null;
            }>(attempt.profile, `/api/external/v1/sessions/${encodeURIComponent(sessionId)}`, "GET");
            runState = readRes.run ?? null;
          }
          if (!runState || runState.status === "completed" || runState.status === "idle") {
            finalStatus = "completed";
            break;
          }
          if (runState.status === "failed" || runState.status === "error") {
            finalStatus = "failed";
            errorMessage = runState.error || "Run failed";
            break;
          }
          if (runState.status === "stopped" || runState.status === "aborted") {
            finalStatus = "stopped";
            break;
          }
        }

        // Read final assistant reply, workspace artifacts, and scoped-auto boundary events
        const sessionData = this.deps.profiles.readSession(attempt.profile, sessionId, { full: true });
        const lastAssistant = [...(sessionData?.rows ?? [])]
          .reverse()
          .find((r) => r.role === "assistant");
        const finalText = lastAssistant?.text ?? "";
        const answerPreview = finalText.slice(0, 400);
        const artifacts = workspaceDir ? discoverWorkspaceArtifacts(workspaceDir) : [];
        const boundaryEvents = readSessionBoundaryEvents(
          this.deps.profiles.dataDirFor(attempt.profile),
          sessionId,
        );
        for (const ev of boundaryEvents) {
          await this.deps.experiments.recordBoundaryEvent(expId, attempt.attemptId, ev);
        }

        await this.deps.experiments.recordAttemptUpdated(expId, attempt.attemptId, {
          status: finalStatus,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedMs,
          ...(errorMessage ? { error: errorMessage } : {}),
          finalText,
          answerPreview,
          artifacts,
        });
      } catch (err) {
        await this.deps.experiments.recordAttemptUpdated(expId, attempt.attemptId, {
          status: batch.aborted ? "stopped" : "failed",
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedMs,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        batch.runningAttempts.delete(attempt.attemptId);
      }
    };

    // Launch worker pool in background
    void Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        while (queue.length > 0 && !batch.aborted) {
          const next = queue.shift();
          if (next) await runOne(next);
        }
      }),
    ).finally(() => {
      this.activeBatches.delete(batchId);
    });

    return {
      batchId,
      attemptIds: attemptSpecs.map((s) => s.attempt.attemptId),
    };
  }
}
