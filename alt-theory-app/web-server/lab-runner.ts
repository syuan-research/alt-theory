/**
 * LabRunner: batch execution queue, real Pi conversation forking, non-destructive
 * derived context materialization, attachment/image replay, auto cold-start for
 * offline profiles, isolated per-attempt workspaces, diff-based artifact
 * discovery, and actual-vs-planned execution provenance.
 *
 * Executes conditions on either Daily (in-process via LocalAgentFacade) or
 * Isolated (via ProfileBridge HTTP against ~/.alt-theory/lab/data's server,
 * auto-starting headless if offline) using the exact same session-creation
 * settings (E1/E2, scoped-auto, native Pi seedHistory). Zero eval/experiment
 * wording is ever injected into the tested conversation's prompt, directory,
 * title, or tool messages.
 */

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { getSessionDirs } from "../core/data-dir.js";
import { stageAttachment } from "./attachment-staging.js";
import type { LocalAgentFacade } from "./local-agent-facade.js";
import { ExperimentService } from "./lab-store.js";
import { ProfileBridge } from "./profile-bridge.js";
import { latestRunSnapshots } from "./run-records.js";
import {
  applyNativeHistoryEdits,
  buildScratchSeedHistory,
  extractForkSeedHistory,
  type InlineImageBlock,
  type SessionSeedHistory,
} from "./session-history-seed.js";
import { readScopedAutoAuditEvents } from "./session-security-audit.js";
import { listSessionSummaries, readSessionDetail } from "./session-store.js";
import { readSessionSystemPromptInfo } from "./system-prompt-store.js";
import type {
  LabActualExecution,
  LabActualSubagent,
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

export type WorkspaceBaseline = Map<string, { size: number; mtimeMs: number }>;

export function snapshotWorkspaceFiles(workspaceDir: string): {
  baseline: WorkspaceBaseline;
  records: LabArtifactRecord[];
} {
  const baseline: WorkspaceBaseline = new Map();
  const records: LabArtifactRecord[] = [];
  if (!existsSync(workspaceDir)) return { baseline, records };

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
          const rel = relative(workspaceDir, full).replace(/\\/g, "/");
          baseline.set(rel, { size: st.size, mtimeMs: st.mtimeMs });
          records.push({
            path: full,
            relativePath: rel,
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
  return { baseline, records };
}

/**
 * Discover workspace artifacts. When `baseline` is provided, only returns
 * files that were newly created or modified after the baseline snapshot
 * (separating agent-produced outputs from pre-copied input files).
 */
export function discoverWorkspaceArtifacts(
  workspaceDir: string,
  baseline?: WorkspaceBaseline,
): LabArtifactRecord[] {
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
          const rel = relative(workspaceDir, full).replace(/\\/g, "/");
          if (baseline) {
            const prev = baseline.get(rel);
            if (prev && prev.size === st.size && Math.abs(prev.mtimeMs - st.mtimeMs) < 5) {
              continue;
            }
          }
          results.push({
            path: full,
            relativePath: rel,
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
  /** Original attachment file paths from a `before_user` retry to stage & re-attach. */
  attachmentPaths: string[];
  /** Original inline base64 images from a `before_user` retry to stage & re-attach. */
  inlineImages: InlineImageBlock[];
  derivedKind: LabDerivedContext["kind"];
  sourceSessionId?: string;
  sourceProfile?: LabProfileId;
  sourceRowId?: string;
  startPointMode?: "before_user" | "after_row";
}

/**
 * Materialize native Pi execution inputs for a plan item:
 *   1. Non-destructive edited context (`edited_context` with `nativeEdits` on a source session):
 *      applies explicit edits onto the full native Pi branch history, keeping untouched tool
 *      calls, tool results, attachments, images, and compaction summaries verbatim.
 *   2. Scratch / rewritten derived context (`edited_context` with only `priorMessages`):
 *      builds clean, provider-valid native Pi entries.
 *   3. Faithful real conversation fork (`trace_fork`):
 *      extracts exact Pi branch entries up to `before_user` or `after_row` AND preserves
 *      original attachments & inline images. Throws if source session/rowId cannot be found
 *      (never silently falls back to blank).
 *   4. Blank task: no seedHistory, prompt sent verbatim.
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
    if (material && Array.isArray(derived.nativeEdits)) {
      const sourceDataDir = profiles.dataDirFor(material.profile);
      const { seedHistory, trigger } = applyNativeHistoryEdits({
        sourceDataDir,
        sourceSessionId: material.sessionId,
        rowId: startPoint?.rowId,
        mode: startPoint?.mode,
        edits: derived.nativeEdits,
        appendedMessages: derived.priorMessages?.map((m) => ({
          role: m.role,
          content: m.content,
          toolName: m.toolName,
        })),
      });
      const prompt = (
        item.prompt ||
        derived.prompt ||
        (startPoint?.mode === "before_user" ? trigger?.text : basePrompt) ||
        ""
      ).trim();
      return {
        prompt,
        ...(seedHistory.entries.length > 0 ? { seedHistory } : {}),
        attachmentPaths: startPoint?.mode === "before_user" ? (trigger?.attachmentPaths ?? []) : [],
        inlineImages: startPoint?.mode === "before_user" ? (trigger?.inlineImages ?? []) : [],
        derivedKind: "edited_context",
        sourceSessionId: material.sessionId,
        sourceProfile: material.profile,
        sourceRowId: startPoint?.rowId,
        startPointMode: startPoint?.mode,
      };
    }

    const priorMessages = derived.priorMessages ?? [];
    const seedHistory =
      priorMessages.length > 0
        ? buildScratchSeedHistory({
            messages: priorMessages.map((m) => ({
              role: m.role,
              content: m.content,
              toolName: m.toolName,
            })),
          })
        : undefined;
    const prompt = (item.prompt || derived.prompt || basePrompt || "").trim();
    return {
      prompt,
      ...(seedHistory && seedHistory.entries.length > 0 ? { seedHistory } : {}),
      attachmentPaths: [],
      inlineImages: [],
      derivedKind: "edited_context",
      sourceSessionId: material?.sessionId,
      sourceProfile: material?.profile,
      sourceRowId: startPoint?.rowId,
      startPointMode: startPoint?.mode,
    };
  }

  // Case 2: Faithful real conversation fork from a start point (throws if missing — never silent blank!)
  if (material && startPoint?.rowId) {
    const sourceDataDir = profiles.dataDirFor(material.profile);
    const extracted = extractForkSeedHistory({
      sourceDataDir,
      sourceSessionId: material.sessionId,
      rowId: startPoint.rowId,
      mode: startPoint.mode,
    });
    const prompt = (
      item.prompt ||
      derived?.prompt ||
      (startPoint.mode === "before_user" ? extracted.trigger.text : basePrompt) ||
      ""
    ).trim();
    return {
      prompt,
      ...(extracted.seedHistory.entries.length > 0 ? { seedHistory: extracted.seedHistory } : {}),
      attachmentPaths: startPoint.mode === "before_user" ? extracted.trigger.attachmentPaths : [],
      inlineImages: startPoint.mode === "before_user" ? extracted.trigger.inlineImages : [],
      derivedKind: "trace_fork",
      sourceSessionId: material.sessionId,
      sourceProfile: material.profile,
      sourceRowId: startPoint.rowId,
      startPointMode: startPoint.mode,
    };
  }

  // Guard: if the item explicitly referenced a materialId/startPointId that no longer exists, fail loudly
  if (item.materialId && !material) {
    throw new Error(`Referenced material "${item.materialId}" no longer exists in this experiment.`);
  }
  if (item.startPointId && !startPoint) {
    throw new Error(`Referenced start point "${item.startPointId}" no longer exists on the material.`);
  }

  // Case 3: Blank task
  const prompt = (item.prompt || derived?.prompt || basePrompt || "").trim();
  return {
    prompt,
    attachmentPaths: [],
    inlineImages: [],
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

/**
 * Build a neutral session title derived solely from the user prompt (never
 * from `attempt.label` or experiment metadata) so the tested session has zero
 * eval-context leakage.
 */
export function buildNeutralSessionTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Conversation";
  return cleaned.length > 56 ? `${cleaned.slice(0, 56)}…` : cleaned;
}

function mimeToExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return ".png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  return ".bin";
}

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".md") return "text/markdown";
  if (ext === ".txt") return "text/plain";
  if (ext === ".json") return "application/json";
  return "application/octet-stream";
}

/**
 * Reconstruct actual runtime execution provenance from persisted session,
 * run, system-prompt, and subagent records, and compute diffs against the
 * planned `effective` config.
 */
export function collectActualExecution(args: {
  dataDir: string;
  sessionId: string;
  runId?: string;
  planned: LabRunOverrides;
}): { actualExecution: LabActualExecution; configDiffs: string[] } {
  const { dataDir, sessionId, runId, planned } = args;
  const detail = readSessionDetail(dataDir, sessionId);
  const sysInfo = readSessionSystemPromptInfo(dataDir, sessionId, runId ? { runId } : {});
  const dirs = getSessionDirs(dataDir, sessionId);
  const runs = dirs ? latestRunSnapshots(dirs.recordsDir) : [];
  const runRecord = runId ? runs.find((r) => r.runId === runId) : runs.at(-1);

  const primaryPrompt = sysInfo?.versions?.[0];
  const effCfg = detail?.effectiveConfig;
  const actualProvider = primaryPrompt?.provider ?? effCfg?.provider ?? null;
  const actualModelId = primaryPrompt?.model ?? effCfg?.model ?? null;
  const actualThinking = planned.model?.thinkingLevel ?? null;
  const actualRolePreset = effCfg?.rolePresetSlug ?? null;
  const actualRoleFile = effCfg?.rolePresetFile?.displayName ?? null;
  const actualAppContext = effCfg?.appContext ?? null;

  const skillsProvided = (sysInfo?.skills.provided ?? []).map((s) => s.name);
  const skillsInvoked = (sysInfo?.skills.invoked ?? []).map((s) => s.name);
  const skillsRead = (sysInfo?.skills.read ?? []).map((s) => s.name);

  // Discover child subagents spawned by this session
  const subagents: LabActualSubagent[] = [];
  try {
    const allSessions = listSessionSummaries(dataDir, { writeCache: false }).sessions;
    for (const s of allSessions) {
      if (s.forkedFrom?.sessionId === sessionId && s.forkedFrom?.purpose === "subagent") {
        const childDetail = readSessionDetail(dataDir, s.sessionId);
        const childEff = childDetail?.effectiveConfig;
        const childDirs = getSessionDirs(dataDir, s.sessionId);
        const childRuns = childDirs ? latestRunSnapshots(childDirs.recordsDir) : [];
        const lastRun = childRuns.at(-1);
        subagents.push({
          sessionId: s.sessionId,
          title: s.alias || s.snippet?.slice(0, 60) || s.sessionId,
          role: childEff?.rolePresetSlug ?? childEff?.rolePresetFile?.displayName ?? null,
          provider: childEff?.provider ?? null,
          modelId: childEff?.model ?? null,
          status: lastRun?.status ?? null,
        });
      }
    }
  } catch {
    // non-fatal
  }

  const actualExecution: LabActualExecution = {
    provider: actualProvider,
    modelId: actualModelId,
    thinkingLevel: actualThinking,
    rolePresetSlug: actualRolePreset,
    roleFile: actualRoleFile,
    appContextSource: actualAppContext?.source ?? null,
    appContextPath: actualAppContext?.path ?? null,
    appContextSha256: actualAppContext?.sha256 ?? null,
    systemPromptSha256: primaryPrompt?.sha256 ?? null,
    systemPromptChars: primaryPrompt?.chars ?? null,
    skillsProvided,
    skillsInvoked,
    skillsRead,
    subagents,
    interruptionCause: runRecord?.interruptionCause ?? null,
  };

  // Compute planned vs actual diffs
  const configDiffs: string[] = [];
  if (planned.model && actualModelId && (planned.model.modelId !== actualModelId || planned.model.provider !== actualProvider)) {
    configDiffs.push(
      `Model: planned ${planned.model.provider}/${planned.model.modelId}, actual ${actualProvider ?? "?"}/${actualModelId}`,
    );
  }
  if (planned.rolePresetSlug && actualRolePreset && planned.rolePresetSlug !== actualRolePreset) {
    configDiffs.push(`Role: planned ${planned.rolePresetSlug}, actual ${actualRolePreset}`);
  }
  if (planned.appContextFile && actualAppContext?.path) {
    if (resolve(planned.appContextFile).toLowerCase() !== resolve(actualAppContext.path).toLowerCase()) {
      configDiffs.push(`ALTTHEORY.md: planned ${planned.appContextFile}, actual ${actualAppContext.path}`);
    }
  } else if (planned.appContextFile && !actualAppContext?.path) {
    configDiffs.push(`ALTTHEORY.md: planned ${planned.appContextFile}, but no custom appContext was recorded`);
  }
  if (planned.noSkills && skillsProvided.length > 0) {
    configDiffs.push(`Skills: planned noSkills=true, but ${skillsProvided.length} skills were provided`);
  }
  if (planned.onlySkills?.length) {
    const missing = planned.onlySkills.filter((name) => !skillsProvided.includes(name));
    if (missing.length > 0) {
      configDiffs.push(`Skills: planned onlySkills missing from actual prompt: ${missing.join(", ")}`);
    }
  }

  return { actualExecution, configDiffs };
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

  private async stageTriggerAttachments(
    profile: LabProfileId,
    attachmentPaths: string[],
    inlineImages: InlineImageBlock[],
  ): Promise<string[]> {
    const staged: string[] = [];
    const targetDataDir = this.deps.profiles.dataDirFor(profile);

    for (const filePath of attachmentPaths) {
      const abs = resolve(filePath);
      if (!existsSync(abs)) continue;
      try {
        const st = statSync(abs);
        if (!st.isFile()) continue;
        const buf = readFileSync(abs);
        const name = basename(abs);
        if (profile === "daily" && this.deps.dailyFacade) {
          const res = await stageAttachment(targetDataDir, name, buf);
          staged.push(res.path);
        } else {
          const path = await this.deps.profiles.uploadAttachmentToProfile(
            profile,
            name,
            buf,
            guessMimeType(abs),
          );
          staged.push(path);
        }
      } catch {
        // skip unreadable attachment
      }
    }

    for (let i = 0; i < inlineImages.length; i += 1) {
      const img = inlineImages[i];
      if (!img.data) continue;
      try {
        const buf = Buffer.from(img.data, "base64");
        const name = `image-${i + 1}${mimeToExt(img.mimeType)}`;
        if (profile === "daily" && this.deps.dailyFacade) {
          const res = await stageAttachment(targetDataDir, name, buf);
          staged.push(res.path);
        } else {
          const path = await this.deps.profiles.uploadAttachmentToProfile(
            profile,
            name,
            buf,
            img.mimeType || "image/png",
          );
          staged.push(path);
        }
      } catch {
        // skip malformed inline image
      }
    }

    return staged;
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

      const attachmentCount = materialized.attachmentPaths.length + materialized.inlineImages.length;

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
          ...(attachmentCount > 0 ? { attachmentCount } : {}),
        },
        artifacts: [],
        boundaryEvents: [],
      };
      return { item, attempt, effective, workspaceDir, materialized };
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
      const { attempt, effective, workspaceDir, materialized } = spec;
      const { seedHistory, attachmentPaths, inlineImages } = materialized;
      batch.runningAttempts.set(attempt.attemptId, { profile: attempt.profile });

      try {
        if (!attempt.effectiveConfig.prompt && !effective.skill) {
          throw new Error("Prompt is empty for this condition.");
        }

        // Prepare isolated workspace directory, copy requested input files, and record pre-run baseline
        let baseline: WorkspaceBaseline | undefined;
        let inputFiles: LabArtifactRecord[] = [];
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
          const snap = snapshotWorkspaceFiles(workspaceDir);
          baseline = snap.baseline;
          inputFiles = snap.records;
        }

        // Auto cold-start offline target profile (e.g. Isolated) before launching
        if (!(attempt.profile === "daily" && this.deps.dailyFacade)) {
          await this.deps.profiles.ensureProfileOnline(attempt.profile);
        }

        // Stage original attachments / inline images from `before_user` retry if any
        const stagedAttachments =
          attachmentPaths.length > 0 || inlineImages.length > 0
            ? await this.stageTriggerAttachments(attempt.profile, attachmentPaths, inlineImages)
            : [];

        const draft = buildDraftSettings(effective, workspaceDir);
        const promptText = attempt.effectiveConfig.prompt;
        const skill = effective.skill || undefined;
        // Neutral client & title derived strictly from prompt — zero eval/experiment wording
        const neutralOrigin = { client: "alt-theory-workspace", listVisibility: "background" as const };
        const neutralTitle = buildNeutralSessionTitle(promptText);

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
            ...(stagedAttachments.length > 0 ? { attachments: stagedAttachments } : {}),
          });
          runId = "runId" in sent ? sent.runId : undefined;
        } else {
          const created = await this.deps.profiles.requestProfile<{
            sessionId: string;
          }>(
            attempt.profile,
            "/api/external/v1/sessions",
            "POST",
            {
              title: neutralTitle,
              externalOrigin: neutralOrigin,
              settings: draft,
              ...(seedHistory ? { seedHistory } : {}),
            },
            { autoStart: true },
          );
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
              ...(stagedAttachments.length > 0 ? { attachments: stagedAttachments } : {}),
            },
            { autoStart: true },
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
          ...(inputFiles.length > 0 ? { inputFiles } : {}),
        });

        // Poll exact runId lifecycle without an arbitrary time cap
        let finalStatus: LabAttempt["status"] = "completed";
        let errorMessage: string | undefined;
        let currentLiveStatus: LabAttempt["status"] = "running";

        while (true) {
          if (batch.aborted) {
            finalStatus = "stopped";
            break;
          }
          await new Promise((r) => setTimeout(r, 1200));

          let runState: {
            status?: string;
            error?: string | null;
            interruptionCause?: string | null;
          } | null = null;
          let hasPendingApproval = false;

          if (attempt.profile === "daily" && this.deps.dailyFacade) {
            runState = this.deps.dailyFacade.run(sessionId, runId) as {
              status?: string;
              error?: string | null;
              interruptionCause?: string | null;
            } | null;
            try {
              const cur = this.deps.dailyFacade.current(sessionId) as { pending?: unknown[] } | null;
              hasPendingApproval = Array.isArray(cur?.pending) && cur.pending.length > 0;
            } catch {
              // ignore
            }
          } else {
            if (runId) {
              try {
                runState = await this.deps.profiles.requestProfile<{
                  status?: string;
                  error?: string | null;
                  interruptionCause?: string | null;
                }>(
                  attempt.profile,
                  `/api/external/v1/sessions/${encodeURIComponent(sessionId)}/runs/${encodeURIComponent(runId)}`,
                  "GET",
                );
              } catch {
                // fallback to session summary endpoint
              }
            }
            const readRes = await this.deps.profiles.requestProfile<{
              run?: { status?: string; error?: string | null; interruptionCause?: string | null } | null;
              pending?: unknown[];
            }>(attempt.profile, `/api/external/v1/sessions/${encodeURIComponent(sessionId)}`, "GET");
            if (!runState) runState = readRes.run ?? null;
            hasPendingApproval = Array.isArray(readRes.pending) && readRes.pending.length > 0;
          }

          if (!runState) {
            // Run record not yet flushed or already cleared; check persisted disk snapshot
            const dirs = getSessionDirs(this.deps.profiles.dataDirFor(attempt.profile), sessionId);
            const diskRuns = dirs ? latestRunSnapshots(dirs.recordsDir) : [];
            const diskRun = runId ? diskRuns.find((r) => r.runId === runId) : diskRuns.at(-1);
            if (diskRun) {
              runState = {
                status: diskRun.status,
                error: diskRun.turnOutcome?.stopReason === "error" ? "Run ended with error" : null,
                interruptionCause: diskRun.interruptionCause,
              };
            }
          }

          if (!runState) {
            // Still initializing
            continue;
          }

          if (runState.status === "accepted" || runState.status === "running") {
            const nextLive: LabAttempt["status"] = hasPendingApproval ? "awaiting_approval" : "running";
            if (nextLive !== currentLiveStatus) {
              currentLiveStatus = nextLive;
              await this.deps.experiments.recordAttemptUpdated(expId, attempt.attemptId, {
                status: nextLive,
              });
            }
            continue;
          }

          if (runState.status === "completed") {
            finalStatus = "completed";
            break;
          }
          if (runState.status === "failed" || runState.status === "error") {
            finalStatus = "failed";
            errorMessage = runState.error || "Run failed";
            break;
          }
          if (runState.status === "aborted" || runState.status === "stopped" || runState.status === "deleted" || runState.status === "superseded") {
            finalStatus = "stopped";
            break;
          }
          if (runState.status === "interrupted") {
            const cause = runState.interruptionCause ?? "unknown";
            if (cause === "needs_human_input") {
              finalStatus = "awaiting_approval";
              errorMessage = "Run paused waiting for human input";
            } else if (cause === "user_abort" || cause === "lead_abort") {
              finalStatus = "stopped";
            } else {
              finalStatus = "interrupted";
              errorMessage = runState.error || `Run interrupted (${cause})`;
            }
            break;
          }
        }

        // Read final assistant reply, diff-based workspace artifacts, boundary events, and actual execution provenance
        const targetDataDir = this.deps.profiles.dataDirFor(attempt.profile);
        const sessionData = this.deps.profiles.readSession(attempt.profile, sessionId, { full: true });
        const lastAssistant = [...(sessionData?.rows ?? [])]
          .reverse()
          .find((r) => r.role === "assistant");
        const finalText = lastAssistant?.text ?? "";
        const answerPreview = finalText.slice(0, 400);
        const artifacts = workspaceDir ? discoverWorkspaceArtifacts(workspaceDir, baseline) : [];
        const boundaryEvents = readScopedAutoAuditEvents(targetDataDir, sessionId);
        for (const ev of boundaryEvents) {
          await this.deps.experiments.recordBoundaryEvent(expId, attempt.attemptId, ev);
        }

        const { actualExecution, configDiffs } = collectActualExecution({
          dataDir: targetDataDir,
          sessionId,
          runId,
          planned: effective,
        });

        await this.deps.experiments.recordAttemptUpdated(expId, attempt.attemptId, {
          status: finalStatus,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedMs,
          ...(errorMessage ? { error: errorMessage } : {}),
          finalText,
          answerPreview,
          ...(inputFiles.length > 0 ? { inputFiles } : {}),
          artifacts,
          actualExecution,
          ...(configDiffs.length > 0 ? { configDiffs } : {}),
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
