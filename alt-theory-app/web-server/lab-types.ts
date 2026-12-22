/**
 * Shared data contracts for Alt Theory Lab (experiments, materials, start points,
 * derived contexts, co-edited plans with CAS revision, and append-only runs).
 */

export type LabProfileId = "daily" | "isolated";

export interface LabProfileInfo {
  id: LabProfileId;
  label: string;
  dataDir: string;
  protocol: string;
  exists: boolean;
  online: boolean;
  port?: number;
  mode?: "desktop" | "headless";
  /** Quiet config-drift hints compared against daily (e.g. subagents.json differs). */
  configDiffs?: string[];
}

export interface LabDerivedMessage {
  id: string;
  role: "user" | "assistant" | "tool_result";
  content: string;
  /** Optional tool name when role === "tool_result". */
  toolName?: string;
  /** Optional source row ID when derived from a real trace row. */
  sourceRowId?: string;
  /** Whether the user/agent edited or replaced this entry relative to the source. */
  edited?: boolean;
}

export type LabNativeHistoryEditOp =
  | { entryId: string; op: "replace_text"; text: string }
  | { entryId: string; op: "delete" };

export interface LabDerivedContext {
  /**
   * "trace_fork": fork directly from source session up to rowId.
   * "edited_context": non-destructive edits on native Pi history (via nativeEdits) or rewritten messages.
   * "blank": standalone task from scratch.
   */
  kind: "trace_fork" | "edited_context" | "blank";
  /** Non-destructive edit ops applied onto the full native Pi branch history (preserving untouched tool calls/results/attachments/compactions). */
  nativeEdits?: LabNativeHistoryEditOp[];
  /** Scratch/appended messages preceding the prompt (used when rewriting from scratch or appending). */
  priorMessages?: LabDerivedMessage[];
  /** The prompt to send as the triggering user turn. */
  prompt: string;
  /** Optional note on how this derived context relates to the original source. */
  inspirationNote?: string;
  /** Optional file overrides: paths copied into each attempt's isolated workspace. */
  copyFiles?: string[];
  /** Optional read-only reference paths (shared in place, never copied). */
  referencePaths?: string[];
}

export interface LabStartPoint {
  id: string;
  /** Anchor row ID in the source conversation (optional if deferred or whole-session). */
  rowId?: string;
  /**
   * "before_user": truncate before the selected user message and re-send (or edit) it.
   * "after_row": keep history through the selected row and send a new follow-up message.
   */
  mode: "before_user" | "after_row";
  label?: string;
  note?: string;
  reason?: string;
  /** Preview snippet of the anchor row for quick scanning. */
  snippet?: string;
  /** Optional derived context override (edited messages / rewritten task). */
  derivedContext?: LabDerivedContext;
  createdAt: string;
  updatedAt: string;
}

export interface LabMaterialRef {
  id: string;
  profile: LabProfileId;
  sessionId: string;
  title?: string;
  projectName?: string;
  addedAt: string;
  note?: string;
  /** Zero, one, or multiple candidate start points within this conversation. */
  startPoints: LabStartPoint[];
}

export interface LabExperimentMeta {
  schemaVersion: 1;
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  materials: LabMaterialRef[];
}

export type LabPermissionMode = "scoped-auto" | "smart-approval" | "ask" | "full-access";

export type LabWorkspaceMode = "isolated" | "project-in-place";

export interface LabModelSpec {
  provider: string;
  modelId: string;
  thinkingLevel?: string;
}

export interface LabRunOverrides {
  profile?: LabProfileId;
  model?: LabModelSpec | null;
  rolePresetSlug?: string | null;
  roleFile?: string | null;
  soulSlug?: string | null;
  kbDomain?: string | null;
  /** Explicit skill invocation (/skill:<name>). */
  skill?: string | null;
  /** Session-level ALTTHEORY.md file override (E1, unified with NewConversationSettings). */
  appContextFile?: string | null;
  /** Session-level Skill candidate selection (E2, unified with NewConversationSettings). */
  skillDirs?: string[];
  onlySkills?: string[];
  excludeSkills?: string[];
  noSkills?: boolean;
  permissionMode?: LabPermissionMode;
  workspaceMode?: LabWorkspaceMode;
  /** Project directory used when workspaceMode === "project-in-place" or as read-only context. */
  workspaceDir?: string | null;
  /** Files to copy into each attempt's isolated workspace before running. */
  copyFiles?: string[];
  /** Extra writable folders explicitly opened for this run. */
  extraWritableDirs?: string[];
  /** Allow package installs (pip/npm/etc.) in scoped-auto mode (default false). */
  allowInstalls?: boolean;
}

export interface LabRunBaseConfig extends LabRunOverrides {
  /** Default task prompt for blank runs or items without their own prompt. */
  prompt?: string;
  /** Default target profile for batch execution (defaults to "isolated"). */
  profile: LabProfileId;
  /** Default permission mode (defaults to "scoped-auto": Path B + Direction 2). */
  permissionMode: LabPermissionMode;
  /** Default workspace mode (defaults to "isolated"). */
  workspaceMode: LabWorkspaceMode;
  /** Concurrency limit for batch execution (defaults to 2). */
  concurrency?: number;
}

export interface LabPlanItem {
  id: string;
  label: string;
  enabled: boolean;
  /** Reference to a material + start point, or omitted for blank tasks. */
  materialId?: string;
  startPointId?: string;
  /** Optional item-level prompt override (overrides base.prompt / startPoint prompt). */
  prompt?: string;
  /** Optional item-level derived context (edited trace or rewritten task). */
  derivedContext?: LabDerivedContext;
  /** Condition overrides relative to plan.base. */
  overrides: LabRunOverrides;
  /** Human or agent note explaining why this condition exists. */
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LabPlan {
  schemaVersion: 1;
  revision: number;
  updatedAt: string;
  base: LabRunBaseConfig;
  items: LabPlanItem[];
}

export type LabAttemptStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "stopped"
  | "interrupted";

export interface LabBoundaryEvent {
  timestamp: string;
  toolName: string;
  action: "denied" | "reviewer-allowed" | "reviewer-denied";
  rule: string;
  detail: string;
}

export interface LabArtifactRecord {
  path: string;
  relativePath: string;
  sizeBytes?: number;
  kind: "markdown" | "html" | "svg" | "image" | "text" | "other";
  capturedAt: string;
}

export interface LabActualSubagent {
  sessionId: string;
  title?: string;
  role?: string | null;
  provider?: string | null;
  modelId?: string | null;
  status?: string | null;
}

export interface LabActualExecution {
  provider?: string | null;
  modelId?: string | null;
  thinkingLevel?: string | null;
  rolePresetSlug?: string | null;
  roleFile?: string | null;
  appContextSource?: string | null;
  appContextPath?: string | null;
  appContextSha256?: string | null;
  systemPromptSha256?: string | null;
  systemPromptChars?: number | null;
  skillsProvided: string[];
  skillsInvoked: string[];
  skillsRead: string[];
  subagents: LabActualSubagent[];
  interruptionCause?: string | null;
}

export interface LabAttempt {
  attemptId: string;
  batchId?: string;
  planItemId: string;
  planRevision: number;
  label: string;
  profile: LabProfileId;
  sessionId?: string;
  runId?: string;
  status: LabAttemptStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  error?: string;
  /** Resolved isolated workspace path for this attempt (when workspaceMode === "isolated"). */
  workspaceDir?: string;
  /** Snapshot of planned/effective config & actual prompt sent at launch time. */
  effectiveConfig: LabRunOverrides & {
    prompt: string;
    sourceSessionId?: string;
    sourceProfile?: LabProfileId;
    sourceRowId?: string;
    startPointMode?: "before_user" | "after_row";
    derivedKind?: LabDerivedContext["kind"];
    attachmentCount?: number;
  };
  /** Reconstructed actual runtime execution facts (model, role, appContext, skills, subagents). */
  actualExecution?: LabActualExecution;
  /** Differences detected between planned effectiveConfig and actualExecution. */
  configDiffs?: string[];
  /** Short answer snippet captured on completion for quick scanning. */
  answerPreview?: string;
  /** Full final assistant response text captured on completion. */
  finalText?: string;
  /** Input files copied into the workspace before execution (distinct from output artifacts). */
  inputFiles?: LabArtifactRecord[];
  /** New or modified deliverables discovered in the attempt workspace after execution. */
  artifacts: LabArtifactRecord[];
  /** Quiet log of boundary denials / smart-approval reviews during this attempt. */
  boundaryEvents: LabBoundaryEvent[];
}

export type LabRunEvent =
  | { type: "attempt_started"; timestamp: string; attempt: LabAttempt }
  | {
      type: "attempt_updated";
      timestamp: string;
      attemptId: string;
      patch: Partial<
        Pick<
          LabAttempt,
          | "status"
          | "sessionId"
          | "runId"
          | "finishedAt"
          | "durationMs"
          | "error"
          | "answerPreview"
          | "finalText"
          | "inputFiles"
          | "artifacts"
          | "actualExecution"
          | "configDiffs"
        >
      >;
    }
  | { type: "attempt_boundary_event"; timestamp: string; attemptId: string; event: LabBoundaryEvent };

export interface LabExperimentDetail {
  meta: LabExperimentMeta;
  plan: LabPlan;
  attempts: LabAttempt[];
}

export interface LabProfileSessionItem {
  profile: LabProfileId;
  sessionId: string;
  title: string;
  updatedAt?: string;
  createdAt?: string;
  messageCount?: number;
  workspacePrimaryDir?: string | null;
  externalRef?: string | null;
  model?: string | null;
  markCount: number;
  lineageMarker?: string | null;
  forkedFrom?: { sessionId: string; purpose: string } | null;
}
