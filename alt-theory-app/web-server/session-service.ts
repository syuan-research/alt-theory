import { copyMarks } from "./session-marks.js";
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, } from "fs";
import { createHash, randomUUID } from "crypto";
import { addAbortListener } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { isAgentTool, requestedAgentReferences, type AgentReference } from "../shared/agent-tool-inspection.js";
import { nestedCallsFromDetails, type NestedToolCall } from "../shared/nested-tool-calls.js";
import { backgroundCommandIdFromDetails, type BackgroundCommandSnapshot } from "../shared/background-commands.js";
import { buildOutgoingPrompt } from "../shared/outgoing-prompt.js";
import type { ScheduledMessageRecord } from "../shared/scheduled-messages.js";
import { readDeletedSessionRecord } from "./session-deletion.js";
import { BackgroundCommandManager } from "../core/background-command-manager.js";
import {
  ROLE_FILE_META_NAME,
  ROLE_FILE_SNAPSHOT_NAME,
  type RolePresetFileInfo,
} from "../shared/role-file.js";
import {
  copyAppContextSnapshot,
  copyExperimentEnvironment,
  missingSkillSnapshotInputs,
  prepareCreatedSkillSelection,
  prepareSkillSelectionPlan,
  readAppContextSnapshot,
  readSkillSelectionForAssembly,
  readSkillSelectionPlan,
  refreshSkillSelectionSnapshots,
  validateSkillSelectionAgainstManifest,
  writeAppContextSnapshot,
} from "./session-experiment.js";
import {
  APP_CONTEXT_SNAPSHOT_NAME,
  SKILL_SELECTION_FILE,
  hasSkillSelectionInput,
  type SessionSkillSelectionInput,
} from "../shared/experiment-assets.js";
import {
  readSystemPromptCapturesSince,
  systemPromptCaptureCount,
  type SystemPromptCaptureRef,
} from "../core/system-prompt-capture.js";
import { collectRunSkillUsage } from "../shared/skill-usage.js";
import {
  readSessionSystemPromptInfo,
  type SystemPromptInfo,
  type SystemPromptQuery,
} from "./system-prompt-store.js";
import {
  writeSeededPiSessionFile,
  type SessionSeedHistory,
} from "./session-history-seed.js";
import type {
  AgentSession,
  AgentSessionEvent,
  ModelRuntime,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { compact as compactWithPi, resolveCliModel } from "@earendil-works/pi-coding-agent";
import {
  buildAuxiliaryChain, runAuxiliaryChain, type AuxiliaryModel, type AuxiliaryStep,
} from "./auxiliary-model-chain.js";
import {
  parseReviewReply,
  REVIEWER_SYSTEM_PROMPT,
  type ReviewRequest,
  type ReviewVerdict,
} from "../core/approval-reviewer.js";
import { reviewerMessage } from "./reviewer-message.js";
import type { EphemeralSamplingSnapshot } from "./composer-suggestions.js";
import { omitIncidentalCwd } from "../core/prompt-cache-continuity.js";
import {
  APPROVAL_ALLOW_ONCE,
  APPROVAL_ALLOW_SESSION,
  APPROVAL_DENY,
  approvalGrantCovers,
  type SecurityAuditEntry,
} from "../core/security-extension.js";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { getSupportedThinkingLevels, type ImageContent, type Model } from "@earendil-works/pi-ai";
import {
  createAltTheorySession,
  dropPathApprovals,
  isNoModelPlaceholder,
  KB_DISABLED_DOMAIN,
  openAltTheorySession,
  readConversationApprovals,
  setCodexImageToolAvailable,
  toAltMode,
  type AssemblyManifest,
  type AltMode,
  type ResourceDiscoveryMode,
  type RuntimeMode,
  type SmartApprovalSetting,
} from "../core/alt-theory-core.js";
import {
  createCommandOutputRegistry,
  type CommandOutputLifecycle,
} from "../core/command-output-lifecycle.js";
import {
  allocateReadableSessionId,
  createSessionDirs,
  getSessionDirs,
  noteSessionCatalogChange,
  resolveSessionsRoot,
  writeJsonAtomic,
  type SessionDirectories,
} from "../core/data-dir.js";
import { basename, dirname, extname, isAbsolute, join, resolve } from "path";
import type { AgentAssetPaths } from "../core/agent-assets.js";
import {
  isKnownKbDomain,
  listRolePresets,
  listKbLibraries,
  selectedKbLibraries,
  resolveRolePresetSlug,
  resolveSoulSlug,
} from "./asset-registry.js";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { clampPromptCacheKey } from "../core/prompt-cache-continuity.js";
import { commandCodeSessionHeaders } from "../core/command-code-headers.js";
import { canonicalPathKey, isPathInside, samePath, verdict } from "../core/path-verdict.js";
import { type Root } from "../core/root-policy.js";
import {
  ApprovalBridge,
  type ApprovalRequest,
  type ApprovalResolution,
  type ApprovalResponse,
} from "./approval-bridge.js";
import {
  QuestionBridge,
  normalizeQuestionInput,
  type QuestionOutcome,
} from "./question-bridge.js";
import { createQuestionTool, type QuestionHost } from "./question-tool.js";
import { questionCardFromDetails } from "./question-card.js";
import { appendSessionEvent } from "./session-events.js";
import { appendLiveRunEvent, type LiveRun } from "./live-run.js";
import { describeFailure, throwFailure, type Failure } from "../core/failure.js";
import { RunState, type PendingChanges } from "./run-state.js";
import { pickReclaims, type RuntimeView } from "./runtime-retention.js";
import { resolveThinkingLevel, type ResolvedThinking } from "./thinking-level.js";
import { t } from "./i18n.js";
import {
  buildSessionMetrics,
  persistSessionMetrics,
  type SessionCounters,
} from "./session-metrics.js";
import {
  extendLeafPastRunRecords,
  forkFamilyIds,
  latestActiveLeafEntryId,
  listSessionSummaries,
  buildTranscriptFromEntries,
  promoteToMainlineRecords,
  canRestoreEmptyExternalSession,
  readSessionDetail,
  projectTurnResult,
  readHistoryEntry,
  readSubagentDispatchOutcomes,
  readVisibleTranscript,
  familyMemberIds,
  readSessionAccessSummary,
  getSessionRootForRequest,
  stripSkillWrapper,
} from "./session-store.js";
import {
  defaultSessionPermission,
  effectiveAutoTitleChain,
  effectiveCompactionModel,
  effectiveExplainChain,
  effectiveReviewerChain,
  folderPolicyFor,
  readAppSettings,
  writeAppSettings,
  type ProjectFolderSettings,
} from "./app-settings.js";
import { extractToolDetail, extractToolPath, type ToolDetail } from "./tool-detail.js";
import {
  readV4SessionHeader,
  writeFoundationRecords,
  writeSessionHeader,
  type ForkPurpose,
  type SessionModelOverride,
  type ExternalOrigin,
} from "./session-records.js";
import {
  appendConfigEvent,
  buildEffectiveConfig,
  roleFileInfoOf,
} from "./config-events.js";
import { loadInstructionAsset } from "./instruction-assets.js";
import {
  appendRunRecord,
  findSessionRun,
  latestRunSnapshots,
  runInterruptionCause,
  runOutcome,
  type InterruptionCause,
  type HumanInputNeeded,
  type RunRecord,
} from "./run-records.js";
import type {
  SessionMetrics,
  SessionSnapshot,
  TurnRecovery,
  TranscriptMessage,
  TranscriptWindow,
  TurnRows,
  ActiveSubagentDispatch,
  EndedSubagentDispatch,
  SubagentDispatchOutcome,
  QuestionRequestInput,
  QuestionRequestPayload,
  QuestionResolution,
  RespondQuestionPayload,
} from "./websocket-protocol.js";
import {
  pageBefore,
  transcriptWindow,
  turnRows,
} from "../frontend/src/lib/transcriptWindow.js";
import { selectRows, viewToLines, type ViewSelection } from "../frontend/src/lib/sessionView.js";
import { createHistoryTools, type HistoryBridge } from "./history-tools.js";
import type { LocalHistory } from "./local-history.js";
import { createDocumentTool } from "./document-tool.js";
import { TRANSCRIPT_PAGE_MAX, TRANSCRIPT_TAIL_ROWS } from "./limits.js";
import { continueAgentTurnAfterModelSwitch } from "../core/model-switch.js";
import { AGENT_MAIL_TAG } from "../core/agent-mail-frame.js";
import { approvalFromResult, type Approver } from "../core/approval-ask.js";
import { classifyShellFailure, type ShellFailureKind } from "../shared/shell-outcome.js";
import {
  appendAgentMail,
  formatEnvelopeForContext,
  markAgentMailDelivered,
  readAgentMail,
  undeliveredAgentMail,
  type AgentMailEnvelope,
} from "./agent-mail.js";
import { AgentMailDelivery, type MailAssignment } from "./agent-mail-delivery.js";
import { describeChildOutcome, type ChildOutcome } from "./child-outcome.js";
import {
  clampSubagentMode,
  spawnedSessionId,
  subagentActionFromResult,
  agentReferencesFromResult,
  type AgentMessageResult,
  type SubagentResultDetails,
  inheritsSmartApproval,
  createAgentTeamTools,
  LEAD_DELEGATION_PROMPT_SECTION,
  SUBAGENT_PROMPT_SECTION,
  type AgentTeamBridge,
  type SpawnSubagentOptions,
} from "./agent-team.js";
import {
  formatSubagentConfigForPrompt,
  modelReferenceIdentity,
  readSubagentConfig,
  subagentModelCandidates,
  type SubagentConfig,
  THINKING_LEVELS,
} from "./subagent-config.js";

export class SessionBusyError extends Error {
  readonly code = "session_busy";

  constructor(sessionId: string) {
    super(`Session is busy: ${sessionId}`);
  }
}

export interface SessionServiceConfig {
  history?: LocalHistory;
  dataDir: string;
  assetPaths: AgentAssetPaths;
  kbDir: string;
  rolePresetsDir: string;
  soulDir: string;
  legacySoulPath: string | null;
  modelProvider?: string;
  modelId?: string;
  modelsPath?: string;
  authPath?: string;
  runtimeApiKey?: string;
  thinkingLevel?: ThinkingLevel;
  resourceDiscovery: ResourceDiscoveryMode;
  skillsDir?: string;
  trustedReadRoots?: string[];
  instructionsDir?: string;
  runLabel: string | null;
  testBatch: string | null;
  trashItem?: (absolutePath: string) => Promise<void>;
  resolveRuntimeModelConfig?: () => RuntimeModelConfig;
  /**
   * Per-mode user-enabled external skill paths (spec §6.1). Read at every
   * session open so settings changes apply on reload without touching
   * running sessions.
   */
  resolveExternalSkillPaths?: () => string[];
  /**
   * Inline Pi extension factories loaded into every session (M4 policy
   * layer, tests). The only extension entry point — ambient discovery
   * stays off (spec §3.4/§4.2).
   */
  extensionFactories?: ExtensionFactory[];
}

interface RuntimeModelConfig {
  thinkingLevel?: ThinkingLevel;
  modelProvider?: string;
  modelId?: string;
  modelsPath?: string;
  authPath?: string;
  runtimeApiKey?: string;
}

export interface SessionSelectors {
  rolePresetSlug: string | null;
  /** True when the active role is this conversation's saved role-file snapshot. */
  rolePresetFromFile?: boolean;
  /** True when the active app context is this conversation's saved ALTTHEORY.md snapshot. */
  appContextFromFile?: boolean;
  kbDomain: string;
  soulSlug: string | null;
  customInstructionRef?: string | null;
}

export interface SessionCreationMetadata {
  /**
   * Work/Native workspace (spec §5.1). primaryDir replaces the default session
   * workspace as Pi's cwd. Local app form only — the server layer gates this.
   */
  workspace?: {
    primaryDir?: string;
  } | null;
  externalOrigin?: ExternalOrigin;
  createdViaExternal?: true;
  /** Explicit conversation title (external creation): written as ui-alias.json
   *  at birth so the first auto-title respects it and lists can tell runs apart. */
  title?: string;
  /** Path to a temporary role file (external creation): snapshotted into the
   *  session records at birth and used in the real Role prompt layer. */
  roleFile?: string;
  /** Records folder whose saved role-file snapshot a child inherits when the
   *  parent conversation uses a temporary role file. */
  roleFileFromRecordsDir?: string;
  /** Path to a session-level ALTTHEORY.md file, snapshotted at birth. */
  appContextFile?: string;
  /** Session-level Skill candidate selection (temporary dev directories, exclusions, only/none). */
  skillSelection?: SessionSkillSelectionInput;
  /** Parent records folder whose saved app context and Skill selection the child inherits. */
  experimentFromRecordsDir?: string;
  modelOverride?: SessionModelOverride | null;
  subagentExecution?: {
    agentType: string;
    modelChain: SessionModelOverride[];
  } | null;
  /** Internal child relationship used by fresh-context children. */
  forkedFrom?: { sessionId: string; purpose: ForkPurpose } | null;
  /** Internal mode override used when a fresh child inherits its parent mode. */
  mode?: AltMode;
  /**
   * Full Access (v1.4.8): apply to the newly assembled session runtime when
   * true. Only valid with a work-capable `mode`; rejected otherwise.
   */
  fullAccess?: boolean;
  /** Smart approval at birth (inherited or chosen); dormant under read-only. */
  smartApproval?: SmartApprovalSetting;
  /** Scoped automatic execution (Path B + Direction 2): zero-popup policy. */
  scopedAuto?: boolean;
  /** Allow package installs (pip/npm/etc.) in scoped-auto mode. */
  allowInstalls?: boolean;
  /** Extra writable folders explicitly opened for this session. */
  extraWritableDirs?: string[];
  /** Explicitly activate Lab tools at session birth (never allowed for background/subagent sessions). */
  labToolsEnabled?: boolean;
  /** Pre-populated native Pi conversation history (real fork or edited context). */
  seedHistory?: SessionSeedHistory;
}

export type { ForkPurpose, SessionModelOverride };

export interface RunHandle {
  ids: {
    sessionId: string;
    branchId: string;
    turnId: string;
    revisionId: string;
    runId: string;
  };
  completion: Promise<void>;
  abort(): Promise<void>;
}

/** What the conversation list shows for one conversation (sessionActivity). */
export type ListActivity = "running" | "awaiting-approval" | "failed" | "idle";

/**
 * A change to what the list shows (WP-4): a conversation's activity moved,
 * or the list itself changed (created, deleted, restored, renamed, promoted).
 */
export interface ActivityEvent {
  sessionId: string;
  status: ListActivity;
  listChanged?: true;
  subagentDispatch?: ActiveSubagentDispatch | null;
  endedSubagentDispatch?: EndedSubagentDispatch;
}

/** Events that can move a conversation's list activity. */
const ACTIVITY_EVENTS = new Set<SessionServiceEvent["type"]>([
  "snapshot",
  "session_updated",
  "run_completed",
  "run_failed",
  "approval_requested",
  "approval_resolved",
]);

export type SessionServiceEvent =
  | { type: "snapshot"; payload: SessionSnapshot }
  | { type: "assistant_delta"; payload: { text: string } }
  | { type: "thinking_delta"; payload: { text: string } }
  | {
      type: "run_phase";
      payload: {
        phase:
          | "connecting"
          | "processing"
          | "thinking"
          | "tool"
          | "compacting"
          | "retrying"
          | "awaiting-user"
          | "idle"
          | "error";
        retry?: {
          attempt: number;
          maxAttempts: number;
          delayMs: number;
          /** True when the attempt Pi is dropping produced visible text — the only case a lost-content line may claim. */
          droppedPartialText?: boolean;
        };
      };
    }
  | {
      type: "tool_started";
      payload: {
        toolName: string;
        callId: string;
        parentToolCallId?: string;
        preparing?: true;
        path?: string | null;
        detail?: ToolDetail;
        input?: string;
        agentRefs?: AgentReference[];
      };
    }
  | { type: "tool_updated"; payload: { callId: string; parentToolCallId?: string; text?: string } }
  | { type: "tool_finished"; payload: { callId: string; parentToolCallId?: string; success: boolean; shellFailure?: ShellFailureKind; output?: string; approval?: TranscriptMessage["approval"]; subagentAction?: TranscriptMessage["subagentAction"]; agentRefs?: AgentReference[]; nestedCalls?: NestedToolCall[]; backgroundCommandId?: string } }
  | { type: "background_command_updated"; payload: { sessionId: string; command: BackgroundCommandSnapshot } }
  | { type: "scheduled_messages_updated"; payload: { sessionId: string; items: ScheduledMessageRecord[] } }
  | {
      type: "run_completed";
      payload: { snapshot: SessionSnapshot; runId: string } & TurnRows;
    }
  | { type: "session_updated"; payload: SessionSnapshot }
  | {
      type: "run_failed";
      payload: { failure: Failure; snapshot: SessionSnapshot; runId: string } & TurnRows;
    }
  | { type: "user_steered"; payload: { text: string } }
  /** Pi's prompt queue changed (card 11); `restored` (+ its staged paths) = what Stop handed back. */
  | {
      type: "queue_updated";
      payload: {
        steering: string[];
        followUp: string[];
        jumping?: null;
        restored?: string[];
        restoredAttachments?: string[];
        /** One hand-back, however many windows show it: a draft takes it once. */
        restoredId?: string;
      };
    }
  | { type: "session_transcript"; payload: TranscriptWindow }
  | { type: "session_metrics"; payload: SessionMetrics }
  | { type: "session_metadata"; payload: AssemblyManifest }
  | {
      type: "approval_requested";
      payload: ApprovalRequest & { sessionId: string };
    }
  | {
      type: "approval_resolved";
      payload: {
        sessionId: string;
        approvalId: string;
        resolution: ApprovalResolution;
      };
    }
  | {
      type: "question_requested";
      payload: QuestionRequestPayload;
    }
  | {
      type: "question_resolved";
      payload: {
        sessionId: string;
        questionId: string;
        resolution: QuestionResolution;
      };
    }
  | {
      type: "extension_notice";
      payload: { message: string; level: "info" | "warning" | "error"; failure?: Failure };
    }
  /**
   * A spawned subagent child was accepted and started. Emitted on the parent
   * so its windows can surface the child immediately, before any durable
   * catalog artifact exists.
   */
  | {
      type: "related_session_created";
      payload: { sessionId: string; purpose: "subagent" };
    };

/** What a run reports after settle(): nothing (interrupted), done, or its failure. */
type RunOutcomeEvent = null | "completed" | { failure: Failure };

/** Provider error text is never evidence that the user intentionally stopped. */
function classifyRunEnd(
  stateError: string | undefined | null,
  triggerError: unknown,
  pendingError: unknown,
  interruptionCause: InterruptionCause | null,
) {
  const finalError = stateError ?? (pendingError instanceof Error
    ? pendingError.message
    : pendingError ? String(pendingError) : null);
  const interrupted = interruptionCause !== null || isTypedAbortError(triggerError) || isTypedAbortError(pendingError);
  const status: "interrupted" | "failed" | "completed" = interrupted
    ? "interrupted"
    : finalError || triggerError || pendingError ? "failed" : "completed";
  return { finalError, status, cause: interrupted ? interruptionCause ?? "unknown" as const : null };
}

interface QueuedUserEntry {
  /** The text the queue holds (Pi expands /skill: and prompt templates before enqueueing). */
  text: string;
  /** Staged paths queued with this message. */
  attachments: string[];
  /** Proactive-guidance switch carried by this message, when the client sent one. */
  guidance?: boolean;
  /** Pi's async queue call is still in flight; a delivery may race its expansion. */
  pendingWrite?: boolean;
}

interface ManagedSession {
  session: AgentSession;
  manifest: AssemblyManifest;
  getAltMode: () => AltMode;
  setAltMode: (mode: AltMode) => Promise<void>;
  getActiveOptionalTools: () => string[];
  setOptionalToolsActive: (toolNames: string[], active: boolean) => boolean;
  setKbDomain: Awaited<ReturnType<typeof createAltTheorySession>>["setKbDomain"];
  holdReadOnly: (held: boolean) => void;
  getRuntimeMode: () => RuntimeMode;
  setRuntimeMode: (mode: RuntimeMode) => Promise<void>;
  setNativePiScanAltSkills: (enabled: boolean) => Promise<void>;
  getFullAccess: () => boolean;
  setFullAccess: (enabled: boolean) => void;
  getSmartApproval: () => SmartApprovalSetting;
  setSmartApproval: (value: SmartApprovalSetting) => void;
  getScopedAuto: () => boolean;
  isScopedAutoEffective: () => boolean;
  getAllowInstalls: () => boolean;
  /** Reviewer and dialog for this conversation's approvals (core/approval-ask.ts). */
  approver: Approver;
  /** Full Access in force (dormant under read-only). */
  isFullAccessEffective: () => boolean;
  getReadableRoots: () => Root[];
  /** Smart approval in force (not under Full or read-only). */
  isSmartApprovalEffective: () => boolean;
  /** Read-only in force, including a switch waiting for the turn to end. */
  mediatesReadOnly: () => boolean;
  /** The conversation's security-audit.jsonl sink. */
  recordAudit: (entry: SecurityAuditEntry) => void;
  getWorkspace: () => { primaryDir: string };
  /** "Allow for this conversation" grants (records/approvals.json). */
  getGrants: () => string[];
  addGrant: (key: string, replacing?: string) => void;
  approvalBridge: ApprovalBridge;
  questionBridge: QuestionBridge;
  selectors: SessionSelectors;
  openedFrom: "new" | "existing";
  resumeWarnings: string[];
  counters: SessionCounters;
  transcript: TranscriptMessage[];
  /** mtime fingerprint of the files the transcript projection reads; null = re-read. */
  transcriptStamp: string | null;
  internalUnsubscribe: () => void;
  /** Phase + deferred switches + Pi queue mirror (card 1 / card 11). */
  runState: RunState;
  /**
   * The most recent run's completion, finishRun included and never
   * rejecting. Interrupt-and-send awaits it after a stop so the stopped
   * run's final events (run_failed) land before the next message starts.
   */
  runSettlement: Promise<void> | null;
  /** Last run_phase sent, cleared by any other event but a thinking delta. */
  lastRunPhase?: string;
  /** File calls already shown while Pi streams this assistant message. */
  preparingToolCalls?: Set<string>;
  /** The thinking resolver's answer for the current model (card 3). */
  thinking: ResolvedThinking;
  nextTurnIndex: number;
  nextRevisionIndex: number;
  nextRunIndex: number;
  branchId: string;
  pendingRunWork: Promise<void> | null;
  /** Set when this session is a subagent child: its lead conversation's id. */
  subagentParentId: string | null;
  subagentModelChain: SessionModelOverride[];
  /**
   * subagents.json as normalized when this session was assembled. The lead
   * prompt and every spawn validation inside this open session read this
   * snapshot; a settings change applies to newly assembled or reopened
   * sessions, never to an already-open one.
   */
  subagentConfig: SubagentConfig;
  /** In-flight turn buffered for late joiners (v1.4.3); null when idle. */
  liveRun: LiveRun | null;
  unattendedRun?: { runId: string; humanInput?: HumanInputNeeded };
  /** Whether the current run has a channel that can show and answer question cards. */
  questionChannel: boolean;
  /** Structured cause for the in-flight turn when Alt asks Pi to stop it. */
  pendingInterruptionCause: InterruptionCause | null;
  /**
   * A retract is taking Pi's queue apart and putting it back (card 11
   * follow-up); the empty queue it passes through is not a delivery.
   */
  retractingQueue: boolean;
  /**
   * Per-entry metadata for user messages in Pi's queues, in queue order: Pi's
   * queue keeps only (already expanded) strings, and duplicate texts may carry
   * different attachments or guidance choices. Entries live here until the
   * message is delivered, cleared, or retracted.
   */
  queuedEntries: { steer: QueuedUserEntry[]; followUp: QueuedUserEntry[] };
  /** Direct prompt selected from Pi's queue; confirm its bubble at user message_start. */
  pendingInterruptSendText: string | null;
  /**
   * Awaits in flight on an idle instance (settle's appliers, a replacement's
   * assembly, auto-title): the runtime must stay. Written only by withHold.
   */
  hold: number;
  /** When it last became idle and unwatched: open, last detach, settle. */
  idleSince: number;
}

/** What a reclaimed conversation's silent reopen restores as it was. */
interface ReclaimedRuntime {
  selectors: SessionSelectors;
  openedFrom: "new" | "existing";
  resumeWarnings: string[];
  counters: SessionCounters;
  branchId: string;
}

/** Background subagent runs allowed at once; further first-runs queue FIFO. */
const SUBAGENT_CONCURRENCY = 10;
/** Messages each way one approval allows between two conversations (owner 2026-10-12: default starting point). */
const PEER_MESSAGE_ALLOWANCE = 5;
/** The role an /agent-designer conversation starts with (agent-assets/role-presets). */
export const AGENT_DESIGNER_ROLE = "role-agent-designer";
/** Legacy alias kept for compatibility with older callers and tests. */
export const ADVISOR_ROLE = AGENT_DESIGNER_ROLE;
export const PEER_ALLOW_MESSAGES = "Allow 5 messages each way";
export const PEER_ALLOW_ALWAYS = "Always allow between these conversations";

/** Release the tool caller while work it already started settles independently. */
async function waitUnlessAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  let subscription!: ReturnType<typeof addAbortListener>;
  const stopped = new Promise<never>((_, reject) => {
    subscription = addAbortListener(signal, () => reject(signal.reason));
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    subscription[Symbol.dispose]();
  }
}

/**
 * Whether the Pi agent's trailing message is an assistant with visible text
 * (thinking does not count). Read at auto_retry_start, which Pi emits before
 * dropping that assistant from state — after that the fact is gone.
 */
function trailingAssistantHasText(managed: ManagedSession): boolean {
  const last = managed.session.agent.state.messages.at(-1) as
    | { role?: unknown; content?: unknown }
    | undefined;
  if (!last || last.role !== "assistant") return false;
  const content = last.content;
  if (typeof content === "string") return content.trim().length > 0;
  if (!Array.isArray(content)) return false;
  return content.some(
    (part) =>
      part && typeof part === "object" && (part as { type?: unknown }).type === "text" &&
      String((part as { text?: unknown }).text ?? "").trim().length > 0,
  );
}

/**
 * An already-typed upstream abort signal (Pi aborts surface as
 * AbortError-named rejections). Interruption is classified from this or from
 * Alt's explicit interruption cause — never from error text, which lets a
 * provider/transport message containing "interrupt" masquerade as a stop.
 */
function isTypedAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** Agent-team mail rides Pi's queue too; only the user's own texts are shown as queued. */
function isUserQueueText(text: string): boolean {
  return !text.startsWith(`<${AGENT_MAIL_TAG}`);
}

export class SessionService implements AgentTeamBridge, HistoryBridge, QuestionHost {
  private readonly sessions = new Map<string, ManagedSession>();
  /**
   * Current proactive-guidance switch per conversation (conversation guidance,
   * 2026-12). In memory only: each prompt carries the client's value, and a
   * missing entry means off. Background events and subagents never write it.
   */
  private readonly proactiveGuidanceBySession = new Map<string, boolean>();

  setCodexImageLogin(connected: boolean): void {
    for (const { session } of this.sessions.values()) {
      setCodexImageToolAvailable(session, connected);
    }
  }
  /**
   * Subscribers per logical conversation id, not per managed instance: an
   * instance swap (asset switch, deferred switch at settle, folder re-point)
   * is internal, so every window keeps receiving without re-attaching.
   */
  private readonly listeners = new Map<
    string,
    Set<(event: SessionServiceEvent) => void>
  >();
  private readonly activityListeners = new Set<(event: ActivityEvent) => void>();
  private readonly activeSubagentDispatches = new Map<string, ActiveSubagentDispatch & MailAssignment>();
  /** The non-idle activity last told to the lists, per conversation. */
  private readonly lastActivity = new Map<string, Exclude<ListActivity, "idle">>();
  private readonly approvalListeners = new Set<
    (event: Extract<SessionServiceEvent, { type: "approval_requested" | "approval_resolved" }>) => void
  >();
  private runningSubagentRuns = 0;
  private readonly subagentQueue: Array<{ childId: string; start: () => void }> =
    [];
  private readonly queuedSubagentIds = new Set<string>();
  private readonly pendingSubagentSpawns = new Set<{ parentId: string; controller: AbortController }>();
  private readonly stoppingAgentGroups = new Set<Set<string>>();
  private readonly queueJumps = new Map<string, { text: string; fragments: string[]; cancelled?: boolean }>();
  private readonly mailDelivery = new AgentMailDelivery(
    (mail, wake) => this.deliverEnvelope(mail.to, mail, wake),
    (id) => this.sessionAlias(id),
  );
  private mailClosing = false;
  /** Cold opens in flight: concurrent opens of one id share one runtime. */
  private readonly opening = new Map<string, Promise<ManagedSession>>();
  /** Conversations whose runtime was released while idle (WP 2.1). */
  private readonly reclaimed = new Map<string, ReclaimedRuntime>();

  isLoaded(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  /** Trash sweep guard — never delete a conversation that is open. */
  isOpen(sessionId: string): boolean {
    const managed = this.sessions.get(sessionId);
    return Boolean(
      managed &&
        ((this.listeners.get(sessionId)?.size ?? 0) > 0 ||
          !managed.runState.isIdle()),
    );
  }

  readonly commandOutputLifecycle: CommandOutputLifecycle;
  readonly backgroundCommands: BackgroundCommandManager;

  private extraLeadToolsProvider?: () => ToolDefinition[];
  private scheduledMessagesProvider?: (sessionId: string) => ScheduledMessageRecord[];

  setExtraLeadToolsProvider(provider: () => ToolDefinition[]): void {
    this.extraLeadToolsProvider = provider;
  }

  setScheduledMessagesProvider(provider: (sessionId: string) => ScheduledMessageRecord[]): void {
    this.scheduledMessagesProvider = provider;
  }

  emitScheduledMessages(sessionId: string, items: ScheduledMessageRecord[]): void {
    const managed = this.sessions.get(sessionId);
    if (!managed) return;
    this.emit(managed, {
      type: "scheduled_messages_updated",
      payload: { sessionId, items },
    });
  }

  /**
   * Lightweight lookup of the latest continuable breakpoint runId for a session
   * (used when creating a scheduled continue so stale breakpoints are detected).
   */
  latestContinuableRunId(sessionId: string): string | null {
    const managed = this.sessions.get(sessionId);
    if (managed) {
      return this.latestContinuableRun(managed)?.runId ?? null;
    }
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs || readDeletedSessionRecord(dirs.recordsDir)) return null;
    const latest = latestRunSnapshots(dirs.recordsDir)
      .filter(
        (run) =>
          run.userEntryId &&
          run.status !== "deleted" &&
          run.status !== "superseded",
      )
      .at(-1);
    if (!latest?.userEntryId || !["failed", "interrupted"].includes(runOutcome(latest) ?? "")) {
      return null;
    }
    return latest.runId;
  }

  /**
   * Deliver a due scheduled message to its target conversation without stealing
   * UI focus. Reopens unloaded sessions via existing recovery, sends directly if
   * idle, or queues as follow-up if busy.
   */
  async deliverScheduledMessage(
    item: ScheduledMessageRecord,
    fallbackSelectors: SessionSelectors,
  ): Promise<void> {
    // Lightweight per-session deletion check for both loaded and unloaded sessions.
    const dirs = getSessionDirs(this.config.dataDir, item.sessionId);
    if (!dirs || readDeletedSessionRecord(dirs.recordsDir)) {
      throw new Error(t("Conversation was deleted or could not be reopened."));
    }
    if (!this.sessions.has(item.sessionId)) {
      await this.openSession(item.sessionId, fallbackSelectors);
    }
    if (item.continueFromBreakpoint && !item.text.trim()) {
      if (this.isRunning(item.sessionId)) {
        throw new Error(t("Conversation is currently busy; scheduled continue was skipped."));
      }
      const managed = this.requireSession(item.sessionId);
      const latest = this.latestContinuableRun(managed);
      if (!latest) {
        throw new Error(t("Nothing to continue — the interrupted turn has already finished or been superseded."));
      }
      if (item.targetRunId && latest.runId !== item.targetRunId) {
        throw new Error(t("Skipped scheduled continue — the original interrupted turn is no longer the latest breakpoint."));
      }
      this.continueLatestFromBreakpoint(item.sessionId, item.proactiveGuidance);
      return;
    }
    const missingAttachments = (item.attachments ?? []).filter((p) => !item.text.includes(p));
    const outgoingText = missingAttachments.length
      ? buildOutgoingPrompt(item.text, missingAttachments)
      : item.text;
    if (this.isRunning(item.sessionId)) {
      await this.queuePrompt(
        item.sessionId,
        outgoingText,
        item.attachments,
        "followUp",
        item.proactiveGuidance,
      );
      return;
    }
    this.runPrompt(
      item.sessionId,
      outgoingText,
      item.attachments,
      undefined,
      false,
      item.proactiveGuidance,
      true,
    );
  }

  /**
   * Activates optional lead tools (e.g. Lab management tools) on an existing
   * foreground conversation and persists the opt-in on its session header so
   * continuing in the main window or reopening keeps the capability.
   * Refuses background/tested sessions and subagents.
   */
  enableLabTools(sessionId: string): boolean {
    if (!this.extraLeadToolsProvider) return false;
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs) return false;
    const header = readV4SessionHeader(dirs.recordsDir);
    if (header?.externalOrigin?.listVisibility === "background") return false;
    if (header?.forkedFrom?.purpose === "subagent") return false;
    if (header && !header.labToolsEnabled) {
      writeSessionHeader(dirs.recordsDir, { ...header, labToolsEnabled: true });
    }
    const managed = this.sessions.get(sessionId);
    if (managed) {
      const names = this.extraLeadToolsProvider().map((tool) => tool.name);
      managed.setOptionalToolsActive(names, true);
    }
    return true;
  }

  getActiveToolNames(sessionId: string): string[] {
    const managed = this.sessions.get(sessionId);
    return managed ? managed.session.getActiveToolNames() : [];
  }

  constructor(private readonly config: SessionServiceConfig) {
    this.commandOutputLifecycle = createCommandOutputRegistry({ dataDir: config.dataDir });
    this.backgroundCommands = new BackgroundCommandManager({
      outputLifecycle: this.commandOutputLifecycle,
    });
    this.backgroundCommands.subscribe((event) => {
      const managed = this.sessions.get(event.command.sessionId);
      if (!managed) return;
      this.emit(managed, {
        type: "background_command_updated",
        payload: { sessionId: event.command.sessionId, command: event.command },
      });
      if (event.type === "completed") {
        const statusLabel =
          event.command.status === "completed"
            ? t("Background command completed (exit {code}).", { code: String(event.command.exitCode ?? 0) })
            : event.command.status === "stopped"
              ? t("Background command stopped.")
              : t("Background command failed (exit {code}).", { code: String(event.command.exitCode ?? "?") });
        this.emit(managed, {
          type: "extension_notice",
          payload: {
            message: statusLabel,
            level: event.command.status === "failed" ? "warning" : "info",
          },
        });
      }
    });
  }

  private resolveRuntimeModelConfig(): RuntimeModelConfig {
    return (
      this.config.resolveRuntimeModelConfig?.() ?? {
        modelProvider: this.config.modelProvider,
        modelId: this.config.modelId,
        modelsPath: this.config.modelsPath,
        authPath: this.config.authPath,
        runtimeApiKey: this.config.runtimeApiKey,
      }
    );
  }

  /**
   * Model args for opening a session: a persisted per-session override (M7
   * §5b) wins over the deployment-global config. Only an explicit thinking
   * choice is passed here; the resolver settles the level once the session
   * and its model exist (applyThinking).
   */
  private modelArgsFor(
    override: SessionModelOverride | null | undefined,
  ): RuntimeModelConfig & { thinkingLevel?: ThinkingLevel } {
    let base: RuntimeModelConfig = {};
    if (!override) {
      base = this.resolveRuntimeModelConfig();
    } else {
      try {
        base = this.resolveRuntimeModelConfig();
      } catch {
        // A valid conversation choice must not be blocked by a stale global
        // default. The override is resolved by the session's model runtime.
      }
    }
    return {
      ...base,
      ...(override
        ? { modelProvider: override.provider, modelId: override.modelId }
        : {}),
      thinkingLevel: override ? override.thinkingLevel : base.thinkingLevel ?? this.config.thinkingLevel,
    };
  }

  private assertIdle(managed: ManagedSession): void {
    if (!managed.runState.isIdle()) {
      throw new SessionBusyError(managed.manifest.sessionId);
    }
  }

  /**
   * The one place a thinking level is decided for a live session: resolve
   * the choice against the model's supported levels, set it on Pi, record
   * provenance. `managed.thinking` is written before the Pi call so Pi's own
   * thinking_level_changed echo reads as ours; Pi's resulting level is then
   * the authority — if it still differs, the choice is reported as clamped.
   */
  private applyThinking(
    managed: ManagedSession,
    chosen: ThinkingLevel | undefined,
    model: Model<any> | undefined = managed.session.model,
    exactThinking = false,
  ): ResolvedThinking {
    const available =
      !exactThinking && model && !isNoModelPlaceholder(model) ? getSupportedThinkingLevels(model) : [];
    const resolved = resolveThinkingLevel(available, chosen, model?.id);
    managed.thinking = resolved;
    managed.session.setThinkingLevel(resolved.level);
    const actual = managed.session.thinkingLevel;
    managed.thinking =
      actual === resolved.level
        ? resolved
        : { chosen: chosen ?? resolved.level, level: actual, source: "clamped" };
    managed.manifest.effectiveThinking = managed.thinking;
    return managed.thinking;
  }

  /**
   * Switch the live model (user choice, deployment fallback, subagent chain)
   * — one rule: thinking resolved against the target (written before Pi's
   * own re-clamp during setModel), manifest + v0.4 header updated so the
   * chip shows the model in use.
   */
  private async switchLiveModel(
    managed: ManagedSession,
    resolved: Model<any>,
    override: SessionModelOverride | null,
    thinkingLevel = override?.thinkingLevel,
  ): Promise<void> {
    managed.thinking = resolveThinkingLevel(
      getSupportedThinkingLevels(resolved),
      thinkingLevel,
      resolved.id,
    );
    await managed.session.setModel(resolved);
    managed.manifest.provider = resolved.provider;
    managed.manifest.model = resolved.id;
    this.applyThinking(managed, thinkingLevel, resolved, override?.exactThinking);
    this.persistManifestModel(managed);
    this.writeHeaderModelOverride(managed, override);
  }

  private writeHeaderModelOverride(
    managed: ManagedSession,
    override: SessionModelOverride | null,
  ): void {
    const header = readV4SessionHeader(managed.manifest.recordsDir);
    if (!header) return;
    const { modelOverride: _dropped, ...rest } = header;
    writeSessionHeader(
      managed.manifest.recordsDir,
      override ? { ...rest, modelOverride: override } : rest,
    );
  }

  /**
   * The only idle transition (card 1): drain what was deferred while the turn
   * ran, through the same appliers the live path uses. A change that fails
   * to apply is reported, not lost silently. Returns the instance that owns
   * the conversation after settling — a deferred role/soul/instruction
   * switch replaces it.
   */
  private async settle(managed: ManagedSession): Promise<ManagedSession> {
    const drained = managed.runState.settle();
    // Idle from here, but the appliers below still need this runtime.
    const current = await this.withHold(managed, () => this.applyDrained(managed, drained));
    current.idleSince = Date.now();
    // The only idle transition is also the only "idle" the client hears
    // (v1.5.1 M1): nothing else hand-builds a done signal. The snapshot goes
    // out every time, applied switches or not — clients read run state from
    // snapshots only.
    this.emitRunPhase(current, "idle");
    this.emit(current, { type: "session_updated", payload: this.snapshot(current) });
    return current;
  }

  private async withHold<T>(managed: ManagedSession, work: () => Promise<T>): Promise<T> {
    managed.hold++;
    try {
      return await work();
    } finally {
      managed.hold--;
    }
  }

  private async applyDrained(
    managed: ManagedSession,
    drained: PendingChanges,
  ): Promise<ManagedSession> {
    // Assembly switches chosen mid-run apply by instance replacement, first
    // so the other deferred changes land on the replacement. Subscribers
    // follow the conversation id, so the events below reach every window.
    let current = managed;
    const assetPatch: Partial<SessionSelectors> = {};
    if (drained.rolePresetSlug !== undefined) {
      assetPatch.rolePresetSlug = drained.rolePresetSlug;
    }
    if (drained.rolePresetFromFile !== undefined) {
      assetPatch.rolePresetFromFile = drained.rolePresetFromFile;
    }
    if (drained.soulSlug !== undefined) {
      assetPatch.soulSlug = drained.soulSlug;
    }
    if (drained.customInstructionRef !== undefined) {
      assetPatch.customInstructionRef = drained.customInstructionRef;
    }
    if (Object.keys(assetPatch).length > 0) {
      try {
        const replacement = await this.replaceSession(
          managed.manifest.sessionId,
          { ...managed.selectors, ...assetPatch },
          "asset_selector_switch",
        );
        current = this.requireSession(replacement.sessionId);
        this.emit(current, { type: "session_metadata", payload: current.manifest });
      } catch (error) {
        // A partially-completed swap (instance registered, then the config
        // event write failed) already owns the session id; follow the map so
        // the events below flow from whichever instance is live.
        current = this.sessions.get(managed.manifest.sessionId) ?? managed;
        const failure = describeFailure(error, "asset_selector_switch");
        this.emit(current, {
          type: "extension_notice",
          payload: { message: failure.message, level: "error", failure },
        });
      }
    }
    const steps: Array<[keyof PendingChanges, () => Promise<void> | void]> = [
      ["mode", () => this.applyMode(current, drained.mode!)],
      ["fullAccess", () => this.applyFullAccess(current, drained.fullAccess!)],
      ["model", () => this.applyModel(current, drained.model!)],
      ["thinkingLevel", () => this.applyThinkingChoice(current, drained.thinkingLevel!)],
      ["kbDomain", () => this.applyKbDomain(current, drained.kbDomain!)],
      ["runtime", () => this.applyRuntime(current, drained.runtime!)],
    ];
    for (const [key, apply] of steps) {
      if (drained[key] === undefined) continue;
      try {
        await apply();
      } catch (error) {
        const failure = describeFailure(error, key);
        this.emit(current, {
          type: "extension_notice",
          payload: { message: failure.message, level: "error", failure },
        });
      }
    }
    return current;
  }

  /**
   * A setting changed (applied now or pending until the turn ends): every
   * window of the conversation gets the snapshot — clients read settings
   * and pending marks from snapshots only (M1).
   */
  private publish(managed: ManagedSession): SessionSnapshot {
    const snapshot = this.snapshot(managed);
    this.emit(managed, { type: "session_updated", payload: snapshot });
    return snapshot;
  }

  /** A new instance owns the conversation: its manifest and snapshot go out. */
  private publishReplacement(managed: ManagedSession): SessionSnapshot {
    this.emit(managed, { type: "session_metadata", payload: managed.manifest });
    return this.publish(managed);
  }

  /** A run owns the session from here; the client hears it at once. */
  private beginRun(managed: ManagedSession): void {
    managed.runSettlement = null;
    managed.runState.begin();
    this.emit(managed, { type: "session_updated", payload: this.snapshot(managed) });
  }

  private recordFailure(managed: ManagedSession, failure: Failure | null): boolean {
    const header = readV4SessionHeader(managed.manifest.recordsDir);
    if (!header || (!failure && !header.lastFailure)) return false;
    writeSessionHeader(managed.manifest.recordsDir, { ...header, lastFailure: failure });
    return true;
  }

  /**
   * Run end, both run paths: settle (idle), then the outcome. `run_completed`
   * goes out only here, after Pi's post-turn work (compaction check, queued
   * continuation) has finished — `agent_end` fires before that and must not
   * end the turn (see the compaction-timing research, 2026-09-05). The
   * events go through whatever instance settle() left owning the
   * conversation (a deferred asset switch replaces it).
   */
  private async finishRun(
    managed: ManagedSession,
    outcome: RunOutcomeEvent,
    userEntryId: string | null,
    runId: string,
  ): Promise<void> {
    if (outcome !== null) this.recordFailure(managed, outcome === "completed" ? null : outcome.failure);
    const current = await this.settle(managed);
    current.pendingInterruptionCause = null;
    managed.pendingInterruptSendText = null;
    current.pendingInterruptSendText = null;
    if (outcome === null) return;
    // The turn's end carries its settled rows, so a window swaps the stream
    // for them in one step instead of blanking and fetching (M1, D3). The
    // live-run bubble is over: it must not be appended to the durable rows.
    managed.liveRun = null;
    current.liveRun = null;
    // Read only when a window follows the conversation (background runs
    // skip the full detail read). The turn's own rows go: a window keeps
    // what it has above them (WP 2.2).
    const turn = turnRows(
      this.listeners.get(current.manifest.sessionId)?.size
        ? this.getTranscript(current.manifest.sessionId)
        : [],
      userEntryId,
    );
    turn.rows = this.withAgentDetails(current.manifest.sessionId, turn.rows);
    if (outcome === "completed") {
      this.emit(current, {
        type: "run_completed",
        payload: { snapshot: this.snapshot(current), runId, ...turn },
      });
      this.emit(current, { type: "session_metrics", payload: this.persistMetrics(current) });
      return;
    }
    // The snapshot is read here, after settle: while the run still owns the
    // session its recovery is null, and Continue would vanish.
    this.emit(current, {
      type: "run_failed",
      payload: { failure: outcome.failure, snapshot: this.snapshot(current), runId, ...turn },
    });
  }

  private persistManifestModel(managed: ManagedSession): void {
    writeJsonAtomic(
      join(managed.manifest.recordsDir, "assembly-manifest.json"),
      managed.manifest,
    );
    if (managed.openedFrom === "existing") {
      writeJsonAtomic(
        join(managed.manifest.recordsDir, "resume-manifest.json"),
        managed.manifest,
      );
    }
  }

  private syncManifestModelFromSession(managed: ManagedSession): void {
    const current = managed.session.model;
    if (!current) {
      return;
    }
    if (
      managed.manifest.provider === current.provider &&
      managed.manifest.model === current.id
    ) {
      return;
    }
    managed.manifest.provider = current.provider;
    managed.manifest.model = current.id;
    this.persistManifestModel(managed);
  }

  /**
   * Auto-name a conversation after its first real turn (v1.2.1). Best-effort:
   * runs once (only when no ui-alias.json exists — imports seed one, manual
   * renames create one), fires-and-forgets, and swallows all errors so a failed
   * title never disturbs the run. Model chain: pinned model (settings) → its
   * fallbacks → session model with thinking off → no write (frontend keeps the
   * first-words snippet). Each fallback is announced in the conversation.
   */
  private async maybeAutoTitle(managed: ManagedSession): Promise<void> {
    try {
      const aliasPath = join(managed.manifest.recordsDir, "ui-alias.json");
      if (existsSync(aliasPath)) return;

      const settings = readAppSettings(this.config.dataDir);
      if (settings.autoTitle?.enabled === false) return;

      // The current branch, not file order: a revised first turn names the
      // conversation by its new text.
      const firstUser = firstUserMessageText(
        managed.session.sessionManager.getBranch(),
      );
      if (!firstUser) return;

      // Naming defaults to thinking off; explicit effort choices still win.
      const refs = effectiveAutoTitleChain(settings).map((ref) =>
        modelReferenceIdentity(ref) === ref ? `${ref}:off` : ref,
      );
      const steps = this.auxiliaryChain(managed, refs, "off");
      const answer = await this.completeDownChain(
        managed,
        steps,
        { message: titlePrompt(firstUser), timeoutMs: 60_000, task: t("Auto-name") },
        cleanTitle,
      );
      const title = "value" in answer ? answer.value : null;
      if (!title) return; // leave the first-words snippet fallback in place

      // A manual rename may have landed while the model was thinking.
      if (existsSync(aliasPath)) return;
      writeJsonAtomic(aliasPath, {
        schemaVersion: 1,
        alias: title,
        updatedAt: new Date().toISOString(),
      });
      // The title lands after the turn ended: the lists hear it on its own.
      this.listChanged(managed.manifest.sessionId);
    } catch {
      // Best-effort; never disturb the run.
    }
  }

  async createSession(
    selectors: SessionSelectors,
    metadata: SessionCreationMetadata = {},
    signal?: AbortSignal,
  ): Promise<SessionSnapshot> {
    signal?.throwIfAborted();
    const runtimeModelConfig = this.modelArgsFor(metadata.modelOverride);
    const sessionId = allocateReadableSessionId(this.config.dataDir, {
      rolePresetSlug: selectors.rolePresetSlug,
      soulSlug: selectors.soulSlug,
      modelId: runtimeModelConfig.modelId,
    });
    const dirs = createSessionDirs(this.config.dataDir, sessionId);
    let managed: ManagedSession;
    try {
      managed = await this.createManagedFromDirs(dirs, selectors, metadata, runtimeModelConfig);
      if (signal?.aborted) {
        await this.disposeManaged(managed);
        signal.throwIfAborted();
      }
    } catch (error) {
      // A refused creation (unknown role/soul/model, missing folder) leaves
      // no half-made conversation behind.
      rmSync(dirs.sessionRoot, { recursive: true, force: true });
      throw error;
    }
    this.sessions.set(managed.manifest.sessionId, managed);
    appendConfigEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      branchId: managed.branchId,
      reason: "creation",
      effective: buildEffectiveConfig(managed.manifest),
      changedFields: [],
      warnings: [],
    });
    this.listChanged(managed.manifest.sessionId);
    return this.snapshot(managed);
  }

  async openSession(
    sessionId: string,
    fallbackSelectors: SessionSelectors,
  ): Promise<SessionSnapshot> {
    // A live session keeps its managed instance. Re-opening from disk would
    // stack a second runtime over the same files and orphan any in-flight
    // run — the multi-conversation UI switches freely between a live parent
    // and its children, so this path is now hot.
    const live = this.sessions.get(sessionId);
    if (live) {
      return this.snapshot(live);
    }
    // Concurrent cold opens of one id share one runtime (two would both
    // register, and the first would never be disposed).
    let opening = this.opening.get(sessionId);
    if (!opening) {
      opening = this.openFromDisk(sessionId, fallbackSelectors).finally(() =>
        this.opening.delete(sessionId),
      );
      this.opening.set(sessionId, opening);
    }
    return this.snapshot(await opening);
  }

  private async openFromDisk(
    sessionId: string,
    fallbackSelectors: SessionSelectors,
  ): Promise<ManagedSession> {
    const stash = this.reclaimed.get(sessionId);
    let managed: ManagedSession | null = null;
    if (stash) {
      try {
        managed = await this.reopenReclaimed(sessionId, stash);
      } catch (error) {
        // Anything unusual since the release (a vanished folder, model or
        // asset) takes the ordinary open with its warnings.
        console.warn(`Silent reopen of ${sessionId} fell back to a full open:`, error);
      }
    }
    managed ??= await this.createManagedFromExisting(sessionId, fallbackSelectors);
    this.reclaimed.delete(sessionId);
    this.sessions.set(managed.manifest.sessionId, managed);
    // Entering the managed map can itself change what the list shows (a
    // conversation whose last turn failed): tell the lists. A reclaimed one
    // kept its list state while it was out.
    if (!stash) this.noteActivity(managed);
    // Agent mail that arrived while this session was closed: inject it into
    // context (no turn — the user is present) and surface it in the
    // transcript as agent-team lines. Durable inbox -> nothing was lost.
    const undelivered = undeliveredAgentMail(managed.manifest.recordsDir);
    if (undelivered.length > 0) {
      for (const envelope of undelivered) {
        await managed.session.sendCustomMessage(
          {
            customType: "agent-team",
            content: formatEnvelopeForContext(
              envelope,
              this.agentMailLabel(envelope, managed),
            ),
            display: true,
            details: { from: envelope.from, event: envelope.event ?? null },
          },
          { triggerTurn: false },
        );
      }
      markAgentMailDelivered(managed.manifest.recordsDir);
    }
    return managed;
  }

  /**
   * Reopen a conversation whose idle runtime was released (WP 2.1): the same
   * runtime again, not a resume — no session events, no config event, no
   * manifest file, openedFrom / warnings / counters as they were. One
   * projection read feeds both the transcript and its stamp.
   */
  private async reopenReclaimed(
    sessionId: string,
    stash: ReclaimedRuntime,
  ): Promise<ManagedSession> {
    const sessionDirs = getSessionDirs(this.config.dataDir, sessionId);
    const detail = readSessionDetail(this.config.dataDir, sessionId);
    if (!sessionDirs || !detail) throw new Error(`Session files are missing: ${sessionId}`);
    const header = readV4SessionHeader(sessionDirs.recordsDir);
    if (!detail.pi.sessionFile && !(detail.manifest && canRestoreEmptyExternalSession(header, sessionDirs.recordsDir))) {
      throw new Error(`Session files are missing: ${sessionId}`);
    }
    const primaryDir = header?.workspace?.primaryDir;
    if (primaryDir && !statSync(primaryDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Main folder no longer exists: ${primaryDir}`);
    }
    const result = await openAltTheorySession({
      ...sessionDirs,
      ...(primaryDir ? { sessionCwd: primaryDir } : {}),
      sessionFile: detail.pi.sessionFile,
      originalManifest: detail.manifest,
      writeManifest: false,
      ...this.assemblyArgs({
        sessionId,
        selectors: stash.selectors,
        workspace: header?.workspace,
        modelArgs: this.modelArgsFor(header?.modelOverride),
        altMode: toAltMode(header?.mode),
        forkPurpose: header?.forkedFrom?.purpose ?? null,
        externalOrigin: header?.externalOrigin ?? null,
        labToolsEnabled: header?.labToolsEnabled,
        fullAccess: header?.fullAccess,
        smartApproval: header?.smartApproval,
        scopedAuto: header?.scopedAuto,
        allowInstalls: header?.allowInstalls,
        extraWritableDirs: header?.extraWritableDirs,
      }),
    });
    alignSessionManagerToLatestRun(
      result.session.sessionManager,
      latestRunSnapshots(result.manifest.recordsDir),
      "latest active run",
    );
    resyncAgentContext(result.session);
    result.manifest.openedFrom = stash.openedFrom;
    const managed = await this.createManaged({
      ...result,
      selectors: stash.selectors,
      subagentConfig: readSubagentConfig(this.config.dataDir).config,
      openedFrom: stash.openedFrom,
      resumeWarnings: stash.resumeWarnings,
      counters: stash.counters,
      transcript: detail.transcript,
      branchId: stash.branchId,
      writeManifest: false,
    });
    managed.transcriptStamp = this.transcriptStamp(managed);
    return managed;
  }

  /**
   * Release the runtimes nothing depends on (runtime-retention.ts decides):
   * dispose, leave the map, remember how to reopen silently. The list keeps
   * what it showed (a failed mark stays).
   */
  async reclaimIdleRuntimes(now = Date.now()): Promise<string[]> {
    // A lead waiting on a working subagent stays loaded: the one it reports to.
    const leadsOfActiveChildren = new Set(
      [...this.activeSubagentDispatches.values()].map((dispatch) => dispatch.replyToSessionId),
    );
    const views: RuntimeView[] = [...this.sessions.values()].map((managed) => {
      const sessionId = managed.manifest.sessionId;
      return {
        sessionId,
        listeners: this.listeners.get(sessionId)?.size ?? 0,
        idle: managed.runState.isIdle(),
        hold: managed.hold,
        pendingApprovals: managed.approvalBridge.listPending().length,
        queuedSubagent: this.queuedSubagentIds.has(sessionId),
        activeChildren: leadsOfActiveChildren.has(sessionId) || this.mailDelivery.hasPendingWake(sessionId),
        activeBackgroundCommands: this.backgroundCommands.activeCount(sessionId) > 0,
        idleSince: managed.idleSince,
        onDisk: Boolean(managed.session.sessionFile && existsSync(managed.session.sessionFile)) ||
          canRestoreEmptyExternalSession(readV4SessionHeader(managed.manifest.recordsDir), managed.manifest.recordsDir),
      };
    });
    const picked = pickReclaims(views, now);
    const released: ManagedSession[] = [];
    for (const sessionId of picked) {
      const managed = this.sessions.get(sessionId)!;
      this.sessions.delete(sessionId);
      this.reclaimed.set(sessionId, {
        selectors: { ...managed.selectors },
        openedFrom: managed.openedFrom,
        resumeWarnings: managed.resumeWarnings,
        counters: { ...managed.counters },
        branchId: managed.branchId,
      });
      released.push(managed);
    }
    await Promise.all(released.map((managed) => this.disposeManaged(managed)));
    return picked;
  }

  async replaceSession(
    sessionId: string,
    selectors: SessionSelectors,
    _abortReason: string,
  ): Promise<SessionSnapshot> {
    const previous = this.requireSession(sessionId);
    this.assertIdle(previous);
    if (
      selectors.rolePresetSlug !== previous.selectors.rolePresetSlug ||
      Boolean(selectors.rolePresetFromFile) !== Boolean(previous.selectors.rolePresetFromFile)
    ) {
      appendSessionEvent(previous.manifest.recordsDir, {
        sessionId: previous.manifest.sessionId,
        type: "role_preset_selected",
        details: {
          rolePresetSlug: selectors.rolePresetSlug,
          ...(selectors.rolePresetFromFile ? { rolePresetFile: true } : {}),
        },
      });
    }
    if (selectors.soulSlug !== previous.selectors.soulSlug) {
      appendSessionEvent(previous.manifest.recordsDir, {
        sessionId: previous.manifest.sessionId,
        type: "soul_selected",
        details: { soulSlug: selectors.soulSlug },
      });
    }
    const dirs = getSessionDirs(this.config.dataDir, previous.manifest.sessionId,);
    if (!dirs) {
      throw new Error(`Invalid session id: ${previous.manifest.sessionId}`);
    }

    // No history yet: the runtime is assembled afresh, from what the header
    // says this conversation is (it used to fall back to defaults and lose
    // mode, folder, parent and Full Access).
    const header = readV4SessionHeader(dirs.recordsDir);
    const replacement = await this.withHold(previous, () => this.hasSessionHistory(previous)
      ? this.createManagedFromExistingWithSelectors(
          previous.manifest.sessionId,
          selectors,
          previous,
        )
      : this.createManagedFromDirs(dirs, selectors, {
          mode: previous.getAltMode(),
          workspace: header?.workspace ?? null,
          forkedFrom: header?.forkedFrom ?? null,
          externalOrigin: header?.externalOrigin,
          modelOverride: header?.modelOverride ?? null,
          subagentExecution: header?.subagentExecution ?? null,
          fullAccess: header?.fullAccess,
          smartApproval: header?.smartApproval,
          scopedAuto: header?.scopedAuto,
          allowInstalls: header?.allowInstalls,
          extraWritableDirs: header?.extraWritableDirs,
        }));
    this.sessions.set(replacement.manifest.sessionId, replacement);
    await this.disposeManaged(previous);
    appendConfigEvent(replacement.manifest.recordsDir, {
      sessionId: replacement.manifest.sessionId,
      reason: "user_change",
      effective: buildEffectiveConfig(replacement.manifest),
      changedFields: configChangedFields(previous.selectors, selectors),
      warnings: [],
      branchId: replacement.branchId,
    });
    return this.snapshot(replacement);
  }

  /**
   * Role / soul / custom-instruction switch (busy-refusal cure, 2026-09-13):
   * idle → the pre-existing replacement swap; running → the choice defers on
   * the run state and settle() applies it when the whole turn (Pi's queued
   * continuation included) ends. Per field, null clears and the last choice
   * wins.
   */
  async switchAssetSelectors(
    sessionId: string,
    patch: {
      rolePresetSlug?: string | null;
      rolePresetFromFile?: boolean;
      soulSlug?: string | null;
      customInstructionRef?: string | null;
    },
  ): Promise<{ deferred: boolean; snapshot: SessionSnapshot }> {
    const managed = this.requireSession(sessionId);
    // Selecting a role preset (or none) leaves any file role; only an explicit
    // rolePresetFromFile=true restores the conversation's saved file role.
    const normalizedPatch = patch.rolePresetSlug !== undefined && patch.rolePresetFromFile === undefined
      ? { ...patch, rolePresetFromFile: false }
      : patch;
    let replacement: SessionSnapshot | null = null;
    await managed.runState.applyOrDefer(normalizedPatch, async () => {
      replacement = await this.replaceSession(
        sessionId,
        { ...managed.selectors, ...normalizedPatch },
        "asset_selector_switch",
      );
    });
    if (replacement) {
      // Every window of this conversation hears the new selectors.
      return { deferred: false, snapshot: this.publishReplacement(this.requireSession(sessionId)) };
    }
    return { deferred: true, snapshot: this.publish(managed) };
  }

  /** Re-snapshot this session's development Skill directories and rebuild its runtime. */
  async reloadSessionSkills(sessionId: string): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs) throw new Error(`Invalid session id: ${sessionId}`);
    const recordsDir = dirs.recordsDir;
    const planPath = join(recordsDir, SKILL_SELECTION_FILE);
    const previousPlan = existsSync(planPath) ? readFileSync(planPath) : null;
    const plan = readSkillSelectionPlan(recordsDir);
    if (plan) writeJsonAtomic(planPath, refreshSkillSelectionSnapshots(recordsDir, plan));
    const header = readV4SessionHeader(recordsDir);
    let replacement: ManagedSession | null = null;
    try {
      replacement = await this.withHold(managed, () => this.hasSessionHistory(managed)
        ? this.createManagedFromExistingWithSelectors(sessionId, managed.selectors, managed)
        : this.createManagedFromDirs(dirs, managed.selectors, {
            mode: managed.getAltMode(),
            workspace: header?.workspace ?? null,
            forkedFrom: header?.forkedFrom ?? null,
            externalOrigin: header?.externalOrigin,
            modelOverride: header?.modelOverride ?? null,
            subagentExecution: header?.subagentExecution ?? null,
            fullAccess: header?.fullAccess,
            smartApproval: header?.smartApproval,
            scopedAuto: header?.scopedAuto,
            allowInstalls: header?.allowInstalls,
            extraWritableDirs: header?.extraWritableDirs,
          }));
      const nextPlan = readSkillSelectionPlan(recordsDir);
      const selectionError = validateSkillSelectionAgainstManifest(recordsDir, nextPlan, replacement.manifest);
      if (selectionError) throw new Error(selectionError);
    } catch (error) {
      if (replacement) await this.disposeManaged(replacement);
      if (previousPlan) writeFileSync(planPath, previousPlan);
      else if (existsSync(planPath)) rmSync(planPath, { force: true });
      throw error;
    }
    this.sessions.set(sessionId, replacement);
    await this.disposeManaged(managed);
    const skills = replacement.manifest.skills ?? [];
    appendSessionEvent(recordsDir, {
      sessionId,
      type: "skills_reloaded",
      details: { skillCount: skills.length, skills: skills.map((skill) => skill.name).join(", ") },
    });
    appendConfigEvent(recordsDir, {
      sessionId,
      branchId: replacement.branchId,
      reason: "user_change",
      effective: buildEffectiveConfig(replacement.manifest),
      changedFields: ["skills"],
      warnings: [],
    });
    this.listChanged(sessionId);
    return this.publishReplacement(replacement);
  }

  /** The system prompt actually sent for one answer, plus provided/invoked/read Skill evidence. */
  systemPromptInfo(sessionId: string, query: SystemPromptQuery = {}): SystemPromptInfo | null {
    return readSessionSystemPromptInfo(this.config.dataDir, sessionId, query);
  }

  /**
   * Switch Alt Theory mode on the live session. Applies from the
   * next turn via Pi's own loader reload + active-tool swap; the session, its
   * conversation, and its Pi JSONL are untouched.
   */
  async switchMode(
    sessionId: string,
    mode: AltMode,
  ): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    managed.holdReadOnly(mode === "read-only");
    await managed.runState.applyOrDefer({ mode }, () => this.applyMode(managed, mode));
    return this.publish(managed);
  }

  private async applyMode(managed: ManagedSession, mode: AltMode): Promise<void> {
    const sessionId = managed.manifest.sessionId;
    if (managed.getAltMode() === mode) return;
    await managed.setAltMode(mode);
    managed.manifest.altMode = mode;
    const header = readV4SessionHeader(managed.manifest.recordsDir);
    if (header) {
      writeSessionHeader(managed.manifest.recordsDir, { ...header, mode });
    }
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId,
      type: "mode_selected",
      details: { mode },
    });
    appendConfigEvent(managed.manifest.recordsDir, {
      sessionId,
      branchId: managed.branchId,
      reason: "user_change",
      effective: buildEffectiveConfig(managed.manifest),
      changedFields: ["altMode"],
      warnings: [],
    });
  }

  /**
   * Full Access (v1.4.8; follows the conversation since M2): the permission
   * bypass lives in the session header, so reopening or restarting keeps it.
   * Enabling is deferred while a turn runs (dormant under read-only); the WS
   * layer rejects non-local servers.
   * Disabling is immediate and allowed during a run — the guard predicate is
   * live per tool call, and turning permissions down mid-run is always safe.
   */
  async setFullAccess(
    sessionId: string,
    enabled: boolean,
  ): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    if (!enabled) {
      // Off is immediate, and takes back an enable still waiting for the
      // turn to end — it must not come true (and persist) at settle.
      managed.runState.drop("fullAccess");
      this.applyFullAccess(managed, false);
    } else {
      await managed.runState.applyOrDefer({ fullAccess: true }, () =>
        this.applyFullAccess(managed, true),
      );
    }
    return this.publish(managed);
  }

  /**
   * Smart approval (2026-09-26): lives in the header like Full Access.
   * Applies at once in both directions — the reviewer only answers where
   * the user would otherwise be asked, so a mid-run switch is safe.
   */
  async setSmartApproval(
    sessionId: string,
    value: SmartApprovalSetting,
  ): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    // Ordinary and strict are both "on": compare the value, not on/off.
    if (managed.getSmartApproval() !== value) {
      managed.setSmartApproval(value);
      const { recordsDir } = managed.manifest;
      const header = readV4SessionHeader(recordsDir);
      if (header) {
        const next = { ...header };
        if (value) next.smartApproval = value;
        else delete next.smartApproval;
        writeSessionHeader(recordsDir, next);
      }
      appendSessionEvent(recordsDir, {
        sessionId,
        type: "smart_approval_changed",
        details: { enabled: value },
      });
    }
    return this.publish(managed);
  }

  /** Runtime, header and trace move together; a no-op leaves no trace. */
  private applyFullAccess(managed: ManagedSession, enabled: boolean): void {
    if (managed.getFullAccess() === enabled) return;
    managed.setFullAccess(enabled);
    const { recordsDir, sessionId } = managed.manifest;
    const header = readV4SessionHeader(recordsDir);
    if (header) {
      const next = { ...header };
      if (enabled) next.fullAccess = true;
      else delete next.fullAccess;
      writeSessionHeader(recordsDir, next);
    }
    appendSessionEvent(recordsDir, {
      sessionId,
      type: "full_access_changed",
      details: { enabled },
    });
  }

  /** Apply app-wide behavior settings to every open session. */
  async setRuntimeSettings(
    mode: RuntimeMode,
    nativePiScanAltSkills: boolean,
  ): Promise<void> {
    const runtime = { mode, nativePiScanAltSkills };
    await Promise.all(
      [...this.sessions.values()].map((managed) =>
        this.withHold(managed, () =>
          managed.runState.applyOrDefer({ runtime }, () =>
            this.applyRuntime(managed, runtime),
          ),
        ),
      ),
    );
  }

  private async applyRuntime(
    managed: ManagedSession,
    runtime: NonNullable<PendingChanges["runtime"]>,
  ): Promise<void> {
    await managed.setRuntimeMode(runtime.mode);
    await managed.setNativePiScanAltSkills(runtime.nativePiScanAltSkills);
  }

  /**
   * Re-point a session's working folder (M4). Header is the source of truth;
   * a live session is disposed and reopened so Pi's cwd and the security
   * boundary rebuild against the new folder — which also resets session
   * approval allowances (conservative: re-ask in the new context).
   * Legacy per-session additionalDirs are dropped for the same reason.
   * Returns null when the session was not live (header-only change; next
   * open picks it up).
   */
  async setSessionWorkspace(
    sessionId: string,
    primaryDir: string | null,
  ): Promise<SessionSnapshot | null> {
    const resolved = primaryDir ? resolve(primaryDir) : null;
    if (resolved) {
      const stat = statSync(resolved, { throwIfNoEntry: false });
      if (!stat?.isDirectory()) {
        throw new Error(`Main folder does not exist:${resolved}`);
      }
    }
    // Branches move with their conversation (owner decision 2026-07-24): one
    // re-point carries the whole fork family so a moved parent never strands
    // its branches in the old folder — and the list grouping stays truthful.
    // Family = the WHOLE tree from its structural root (owner 2026-08-05):
    // dragging a promoted branch used to miss its ancestors' subtrees and
    // leave part of the family behind in the old folder.
    // forkFamilyIds is summary-based and returns [] for a conversation the
    // catalog does not list yet (never finished a run) — fall back to the
    // session itself, or the busy check below would skip it.
    const family = forkFamilyIds(this.config.dataDir, sessionId);
    const members = family.length ? family : [sessionId];
    for (const id of members) {
      const member = this.sessions.get(id);
      if (member) this.assertIdle(member);
    }
    let target: SessionSnapshot | null = null;
    for (const id of members) {
      const snapshot = await this.repointOne(id, resolved);
      if (id === sessionId) target = snapshot;
    }
    return target;
  }

  /**
   * Change a project's main folder (v1.5.1, owner decision 2026-09-05): every
   * conversation of the project moves through the ordinary re-point path
   * (header rewrite, family together, live sessions disposed and reopened).
   * All of them must be idle — one running conversation refuses the change
   * with nothing written. The settings entry is updated last, so a failed
   * move leaves the project pointing where its conversations still are.
   */
  async repointProjectMainFolder(
    projectId: string,
    primaryDir: string,
  ): Promise<{ project: ProjectFolderSettings; movedCount: number }> {
    const settings = readAppSettings(this.config.dataDir);
    const project = settings.workingFolders?.projects.find(
      (entry) => entry.id === projectId,
    );
    if (!project) {
      throw new Error(`Unknown project: ${projectId}`);
    }
    const resolved = resolve(primaryDir);
    if (!statSync(resolved, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Main folder does not exist:${resolved}`);
    }
    if (samePath(project.primaryDir, resolved)) {
      return { project, movedCount: 0 };
    }
    // One pass over the session headers groups the project's conversations
    // into fork families (they share one folder by construction); any member
    // id carries its whole family through setSessionWorkspace. Header-based,
    // not list-based: a conversation that never finished a run still belongs
    // to the project it was started in.
    const sessionsRoot = resolveSessionsRoot(this.config.dataDir);
    const affected: string[] = [];
    if (existsSync(sessionsRoot)) {
      for (const entry of readdirSync(sessionsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const recordsDir =
          getSessionDirs(this.config.dataDir, entry.name)?.recordsDir;
        const header = recordsDir ? readV4SessionHeader(recordsDir) : null;
        if (
          header?.workspace &&
          samePath(header.workspace.primaryDir, project.primaryDir)
        ) {
          affected.push(header.sessionId);
        }
      }
    }
    const seen = new Set<string>();
    const familyHeads: string[] = [];
    for (const sessionId of affected) {
      if (seen.has(sessionId)) continue;
      // Same empty-family fallback as setSessionWorkspace: a conversation
      // missing from the catalog summaries still moves (and still counts
      // for the busy check) on its own.
      const family = forkFamilyIds(this.config.dataDir, sessionId);
      const members = family.length ? family : [sessionId];
      for (const id of members) seen.add(id);
      familyHeads.push(members[0]);
    }
    // Refuse before anything is written when any live member is working.
    for (const id of seen) {
      const member = this.sessions.get(id);
      if (member) this.assertIdle(member);
    }
    for (const head of familyHeads) {
      await this.setSessionWorkspace(head, resolved);
    }
    const updated: ProjectFolderSettings = { ...project, primaryDir: resolved };
    writeAppSettings(this.config.dataDir, {
      ...settings,
      workingFolders: {
        global: settings.workingFolders?.global ?? [],
        projects: (settings.workingFolders?.projects ?? []).map((entry) =>
          entry.id === project.id ? updated : entry,
        ),
      },
    });
    return { project: updated, movedCount: seen.size };
  }

  private async repointOne(
    sessionId: string,
    resolved: string | null,
  ): Promise<SessionSnapshot | null> {
    const live = this.sessions.get(sessionId);
    const recordsDir =
      live?.manifest.recordsDir ??
      getSessionDirs(this.config.dataDir, sessionId)?.recordsDir;
    if (!recordsDir || !existsSync(recordsDir)) {
      throw new Error(`Unknown session id: ${sessionId}`);
    }
    const header = readV4SessionHeader(recordsDir);
    if (!header) {
      throw new Error(`Session header missing: ${sessionId}`);
    }
    writeSessionHeader(recordsDir, {
      ...header,
      workspace: resolved
        ? { primaryDir: resolved }
        : undefined,
    });
    appendSessionEvent(recordsDir, {
      sessionId,
      type: "workspace_repointed",
      details: { primaryDir: resolved },
    });
    dropPathApprovals(recordsDir);
    if (!live) return null;
    const selectors = { ...live.selectors };
    this.sessions.delete(sessionId);
    await this.disposeManaged(live);
    let replacement: ManagedSession;
    try {
      replacement = await this.createManagedFromExisting(sessionId, selectors);
    } catch (error) {
      // Roll back so a failed reopen never leaves the conversation closed:
      // restore the previous header and reopen against the old folder.
      writeSessionHeader(recordsDir, header);
      appendSessionEvent(recordsDir, {
        sessionId,
        type: "workspace_repointed",
        details: {
          primaryDir: header.workspace?.primaryDir ?? null,
          rollback: true,
        },
      });
      replacement = await this.createManagedFromExisting(sessionId, selectors);
      this.sessions.set(sessionId, replacement);
      throw error;
    }
    this.sessions.set(sessionId, replacement);
    return this.publishReplacement(replacement);
  }

  /**
   * Resolve a pending extension approval dialog (spec §5.2). Unknown ids
   * return false (already resolved by timeout/abort, or never existed).
   */
  respondApproval(
    sessionId: string,
    approvalId: string,
    response: ApprovalResponse,
  ): boolean {
    const managed = this.requireSession(sessionId);
    return managed.approvalBridge.respond(approvalId, response);
  }

  /**
   * Resolve the pending ask_questions card with the user's answers, skip, or
   * closure. "missing" means another window answered or the run ended.
   */
  respondQuestion(
    sessionId: string,
    payload: RespondQuestionPayload,
  ): "ok" | "missing" | "invalid" {
    const managed = this.requireSession(sessionId);
    return managed.questionBridge.respond(payload);
  }

  listPendingQuestions(sessionId: string): QuestionRequestPayload[] {
    return this.sessions.get(sessionId)?.questionBridge.listPending() ?? [];
  }

  /** An ordinary user message during a pending card answers it by chat. */
  answerPendingQuestionByChat(sessionId: string, text: string): boolean {
    return this.sessions.get(sessionId)?.questionBridge.answerByChat(text) ?? false;
  }

  async askQuestions(
    sessionId: string,
    input: QuestionRequestInput,
    signal?: AbortSignal,
  ): Promise<QuestionOutcome> {
    const managed = this.requireSession(sessionId);
    if (managed.unattendedRun || managed.subagentParentId || !managed.questionChannel) {
      return { questionId: "", status: "unavailable" };
    }
    // Validate before the queue check so malformed requests still report their error.
    const normalized = normalizeQuestionInput(input);
    // A user steer already waiting will reach the model before another tool
    // call. Let it read that input first instead of blocking it behind a card.
    if (managed.session.getSteeringMessages().some(isUserQueueText)) {
      return { questionId: "", status: "deferred" };
    }
    return managed.questionBridge.ask(normalized, signal);
  }

  listPendingApprovals(): Array<ApprovalRequest & { sessionId: string }> {
    return [...this.sessions.entries()].flatMap(([sessionId, managed]) =>
      managed.approvalBridge
        .listPending()
        .map((request) => ({ ...request, sessionId })),
    );
  }

  attachApprovals(
    listener: (
      event: Extract<
        SessionServiceEvent,
        { type: "approval_requested" | "approval_resolved" }
      >,
    ) => void,
  ): () => void {
    this.approvalListeners.add(listener);
    return () => this.approvalListeners.delete(listener);
  }

  invokeSkill(
    sessionId: string,
    skillName: string,
    userText?: string,
    options: { attachments?: string[]; policyBounded?: boolean; proactiveGuidance?: boolean; questionChannel?: boolean } = {},
  ): RunHandle {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    const skill = managed.manifest.skills?.find(
      (candidate) => candidate.name === skillName,
    );
    if (!skill) {
      throw new Error(`Unknown Alt Theory skill: ${skillName}`);
    }
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId,
      type: "skill_invoked",
      details: { skillName, skillPath: skill.path },
    });
    return this.runPromptWithLineage(
      managed,
      `/skill:${skillName}${userText?.trim() ? ` ${userText.trim()}` : ""}`,
      options,
    );
  }

  /**
   * KB domain switch (busy-refusal cure, 2026-09-13): the in-place applier is
   * unchanged; only the idle gate moved — idle applies now, running defers to
   * settle. A bad domain fails at once either way.
   */
  async setKbDomain(sessionId: string, domain: string): Promise<SessionSnapshot> {
    if (domain !== KB_DISABLED_DOMAIN && !isKnownKbDomain(this.config.kbDir, domain)) {
      throw new Error(`Unknown KB domain: ${domain}`);
    }
    const managed = this.requireSession(sessionId);
    await managed.runState.applyOrDefer({ kbDomain: domain }, () =>
      this.applyKbDomain(managed, domain),
    );
    return this.publish(managed);
  }

  private applyKbDomain(managed: ManagedSession, domain: string): void {
    managed.selectors.kbDomain = domain;
    managed.setKbDomain(domain, selectedKbLibraries(this.config.kbDir, domain));
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "kb_selected",
      details: { kbDomain: domain },
    });
    appendConfigEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      reason: "user_change",
      effective: buildEffectiveConfig(managed.manifest),
      changedFields: ["kbDomain"],
      warnings: [],
      branchId: managed.branchId,
    });
  }

  runPrompt(
    sessionId: string, text: string, attachments?: string[], userSubagentAction?: "user-guidance",
    policyBounded = false, proactiveGuidance?: boolean, questionChannel = true,
  ): RunHandle {
    const managed = this.requireSession(sessionId);
    if (this.queueJumps.has(sessionId) && !userSubagentAction) throw new SessionBusyError(sessionId);
    this.mailDelivery.flushUserOperations(sessionId);
    // Imported sessions (session-import-source.json in the records dir) get
    // the imported-session-context skill on their first Alt Theory run, so
    // the agent learns what the import preserved and lost before continuing.
    if (
      existsSync(join(managed.manifest.recordsDir, "session-import-source.json"),) &&
      latestRunSnapshots(managed.manifest.recordsDir).length === 0 &&
      managed.manifest.skills?.some(
        (skill) => skill.name === "at-imported-session-context",
      )
    ) {
      return this.invokeSkill(sessionId, "at-imported-session-context", text, {
        attachments,
        policyBounded,
        proactiveGuidance,
        questionChannel,
      });
    }
    return this.runPromptWithLineage(managed, text, {
      attachments,
      userSubagentAction,
      policyBounded,
      proactiveGuidance,
      questionChannel,
    });
  }

  reviseLatest(sessionId: string, text: string): RunHandle {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    const latest = this.requireLatestActiveCompletedUserRun(managed, "revise");
    return this.reviseFromRun(managed, latest, text);
  }

  /** Run the latest user message again from its start, without a visible child. */
  async retryLatestFromStart(sessionId: string): Promise<RunHandle> {
    const previous = this.requireSession(sessionId);
    if (this.queueJumps.has(sessionId) || previous.runState.state() === "stopping") {
      throw new SessionBusyError(sessionId);
    }
    const dispatch = this.activeSubagentDispatches.get(sessionId);
    try {
      if (!previous.runState.isIdle()) {
        await this.abort(sessionId, "retry_latest", "user_continuation");
      }
      return this.retryLatestUserMessage(sessionId);
    } catch (error) {
      if (dispatch?.startedAt != null && this.sessions.get(sessionId)?.runState.isIdle()) {
        this.failSubagentDispatch(sessionId, dispatch.id, error);
      }
      throw error;
    }
  }

  private retryLatestUserMessage(sessionId: string): RunHandle {
    const managed = this.requireSession(sessionId);
    const entryId = this.latestUserEntryId(sessionId);
    if (!entryId) throw new Error("No latest user turn is available to retry");
    const entry = managed.session.sessionManager.getEntry(entryId) as
      | { type?: string; message?: { role?: string; content?: unknown } }
      | undefined;
    if (entry?.type !== "message" || entry.message?.role !== "user") {
      throw new Error("Latest user message is missing from Pi history");
    }
    const text = retryPromptFromStoredUserContent(
      contentToText(entry.message.content),
    );
    if (!text) throw new Error("Latest user message is empty");
    const skillName = text.match(/^\/skill:([^\s]+)/)?.[1];
    if (skillName) {
      const skill = managed.manifest.skills?.find(
        (candidate) => candidate.name === skillName,
      );
      if (!skill) throw new Error(`Unknown Alt Theory skill: ${skillName}`);
      appendSessionEvent(managed.manifest.recordsDir, {
        sessionId,
        type: "skill_invoked",
        details: { skillName, skillPath: skill.path },
      });
    }
    // `invokeSkill` also enters Pi through runPromptWithLineage(`/skill:…`).
    // Passing the reconstructed command here therefore re-runs the same skill
    // extension after reviseFromRun rewinds the old attempt.
    return this.reviseAt(sessionId, entryId, text, "user-retry");
  }

  latestUserEntryId(sessionId: string): string | null {
    return this.requireSession(sessionId).session.sessionManager.getBranch()
      .filter((entry) => entry.type === "message" && (entry.message as { role?: string }).role === "user")
      .at(-1)?.id ?? null;
  }

  private latestContinuableRun(
    managed: ManagedSession,
  ): (RunRecord & { userEntryId: string }) | null {
    const latest = latestRunSnapshots(managed.manifest.recordsDir)
      .filter(
        (run) =>
          run.branchId === managed.branchId &&
          run.userEntryId &&
          run.status !== "deleted" &&
          run.status !== "superseded",
      )
      .at(-1);
    if (!latest?.userEntryId || !["failed", "interrupted"].includes(runOutcome(latest) ?? "")) {
      return null;
    }
    return latest as RunRecord & { userEntryId: string };
  }

  continueLatestFromBreakpoint(sessionId: string, proactiveGuidance?: boolean): RunHandle {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    if (proactiveGuidance !== undefined) {
      this.proactiveGuidanceBySession.set(sessionId, proactiveGuidance);
    }
    const latest = this.latestContinuableRun(managed);
    if (!latest) {
      throw new Error("No incomplete latest turn is available to continue");
    }
    const userEntry = managed.session.sessionManager.getEntry(
      latest.userEntryId,
    ) as
      | { type?: string; message?: { role?: string; content?: unknown } }
      | undefined;
    if (userEntry?.type !== "message" || userEntry.message?.role !== "user") {
      throw new Error("Interrupted turn user message is missing from Pi history");
    }
    const text = stripSkillWrapper(
      contentToText(userEntry.message.content),
    ).trim();
    if (!text) {
      throw new Error("Interrupted turn has no user text");
    }
    return this.continueRunFromBreakpoint(
      managed,
      latest as RunRecord & { userEntryId: string },
    );
  }

  /**
   * Continue an incomplete attempt without creating a second user message.
   * The existing user entry stays on the active branch, and every completed
   * step of the failed attempt (tool calls, tool results, partial output)
   * is preserved: the replacement run adopts those entries and the agent
   * resumes from the break point instead of rerunning the whole turn.
   */
  private continueRunFromBreakpoint(
    managed: ManagedSession,
    run: RunRecord & { userEntryId: string },
  ): RunHandle {
    const sessionId = managed.manifest.sessionId;
    appendRunRecord(managed.manifest.recordsDir, {
      ...runRecordBody(run),
      status: "superseded",
      completedAt: new Date().toISOString(),
    });

    this.beginRun(managed);
    managed.pendingInterruptionCause = null;
    const revisionId = formatCounter("rev", managed.nextRevisionIndex++);
    const runId = formatCounter("run", managed.nextRunIndex++);
    const acceptedAt = new Date().toISOString();
    const beforeEntryIds = new Set(
      managed.session.sessionManager.getEntries().map((entry) => entry.id),
    );
    appendRunRecord(managed.manifest.recordsDir, {
      sessionId,
      branchId: managed.branchId,
      turnId: run.turnId,
      revisionId,
      runId,
      status: "accepted",
      piSessionFile: managed.session.sessionFile ?? null,
      userEntryId: run.userEntryId,
      // Adopt the failed attempt's entries so its completed work stays
      // active (visible and in context) while the superseded record hides
      // nothing that still belongs to this turn.
      assistantEntryIds: [...run.assistantEntryIds],
      supersedesRunId: run.runId,
      acceptedAt,
      completedAt: null,
    });
    // Publish only after the replacement run owns the same user entry;
    // otherwise run-record filtering briefly hides the user's retry prompt.
    this.publishCurrentBranchTranscript(managed);
    this.emitRunPhase(managed, "connecting");

    let outcome: RunOutcomeEvent = null;
    const completion = (async () => {
      let continueError: unknown = null;
      let pendingError: unknown = null;
      try {
        // Start through AgentSession so retry and compaction run for this attempt too.
        await managed.session.sendCustomMessage({
          customType: "alt-theory-continue",
          content: "The user selected Continue. Resume the unfinished request from the progress already made.",
          display: false,
        }, { triggerTurn: true });
      } catch (error) {
        continueError = error;
      }
      try {
        await this.waitForPendingRunWork(managed);
      } catch (error) {
        pendingError = error;
      }

      const attempt = projectTurnResult(managed.session.sessionManager.getEntries()
        .filter((entry) => !beforeEntryIds.has(entry.id)));
      const { finalError, status, cause } = classifyRunEnd(
        managed.session.state.errorMessage, continueError, pendingError, managed.pendingInterruptionCause,
      );
      appendRunRecord(managed.manifest.recordsDir, {
        sessionId,
        branchId: managed.branchId,
        turnId: run.turnId,
        revisionId,
        runId,
        status,
        interruptionCause: cause,
        piSessionFile: managed.session.sessionFile ?? null,
        userEntryId: run.userEntryId,
        assistantEntryIds: [...run.assistantEntryIds, ...attempt.assistantEntryIds],
        turnOutcome: attempt.turnOutcome,
        supersedesRunId: run.runId,
        acceptedAt,
        completedAt: new Date().toISOString(),
      });
      if (status !== "completed") {
        outcome = {
          failure: describeFailure(
            continueError ?? finalError ?? pendingError ?? "Continue failed",
            "run",
          ),
        };
        throw (
          continueError ??
          pendingError ??
          new Error(finalError ?? "Continue failed")
        );
      }
      outcome = "completed";
    })().finally(() => this.finishRun(managed, outcome, run.userEntryId, runId));
    managed.runSettlement = completion.catch(() => {});

    return {
      ids: {
        sessionId,
        branchId: managed.branchId,
        turnId: run.turnId,
        revisionId,
        runId,
      },
      completion,
      abort: () => this.abort(sessionId, "run_handle_abort"),
    };
  }

  /**
   * Rewind to ANY earlier completed user turn on the current branch and re-run
   * it with new text ("edit" in the UI). The target turn and every completed
   * turn after it are superseded; superseded entries stay in Pi's tree as
   * evidence, exactly like reviseLatest.
   */
  reviseAt(sessionId: string, userEntryId: string, text: string, userSubagentAction?: "user-retry"): RunHandle {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    if (
      !managed.session.sessionManager
        .getBranch()
        .some((entry) => entry.id === userEntryId)
    ) {
      throw new Error("Revise point must be in the current Pi conversation");
    }
    const allRuns = latestRunSnapshots(managed.manifest.recordsDir).filter(
      (run) => run.branchId === managed.branchId,
    );
    const target = allRuns.find(
      (run) =>
        run.userEntryId === userEntryId &&
        run.status !== "deleted" &&
        run.status !== "superseded",
    );
    if (target?.userEntryId) {
      // Rewinding rewrites everything after the target: later completed runs
      // on this branch are superseded alongside it.
      for (const run of allRuns.slice(allRuns.indexOf(target) + 1)) {
        if (
          !run.userEntryId ||
          run.status === "deleted" ||
          run.status === "superseded"
        ) {
          continue;
        }
        appendRunRecord(managed.manifest.recordsDir, {
          ...runRecordBody(run),
          status: "superseded",
          completedAt: new Date().toISOString(),
        });
      }
      return this.reviseFromRun(
        managed,
        target as RunRecord & { userEntryId: string },
        text,
        userSubagentAction,
      );
    }
    // Inherited turn (fork or import history): the entry predates this
    // session's own run records, so every local completed run comes after it —
    // supersede them all and rewind Pi directly.
    const userEntry = managed.session.sessionManager.getEntry(userEntryId) as
      | { parentId?: string; type?: string; message?: { role?: string } }
      | undefined;
    if (userEntry?.type !== "message" || userEntry.message?.role !== "user") {
      throw new Error("Revise point must be a user message");
    }
    for (const run of allRuns) {
      if (
        !run.userEntryId ||
        run.status === "deleted" ||
        run.status === "superseded"
      ) {
        continue;
      }
      appendRunRecord(managed.manifest.recordsDir, {
        ...runRecordBody(run),
        status: "superseded",
        completedAt: new Date().toISOString(),
      });
    }
    if (userEntry.parentId) {
      managed.session.sessionManager.branch(userEntry.parentId);
    } else {
      managed.session.sessionManager.resetLeaf();
    }
    resyncAgentContext(managed.session);
    this.publishCurrentBranchTranscript(managed, displayUserTextFromPrompt(text));
    return this.runPromptWithLineage(managed, text, { userSubagentAction });
  }

  private reviseFromRun(
    managed: ManagedSession,
    run: RunRecord & { userEntryId: string },
    text: string,
    userSubagentAction?: "user-retry",
  ): RunHandle {
    const userEntry = managed.session.sessionManager.getEntry(run.userEntryId);
    if (!userEntry) {
      throw new Error("User entry is missing from Pi history");
    }
    if (userEntry.parentId) {
      managed.session.sessionManager.branch(userEntry.parentId);
    } else {
      managed.session.sessionManager.resetLeaf();
    }
    resyncAgentContext(managed.session);
    appendRunRecord(managed.manifest.recordsDir, {
      ...runRecordBody(run),
      status: "superseded",
      completedAt: new Date().toISOString(),
    });
    this.publishCurrentBranchTranscript(managed, displayUserTextFromPrompt(text));
    return this.runPromptWithLineage(managed, text, {
      turnId: run.turnId,
      supersedesRunId: run.runId,
      userSubagentAction,
    });
  }

  deleteLatest(sessionId: string): SessionSnapshot {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    const latest = this.requireLatestActiveCompletedUserRun(managed, "delete");
    const userEntry = managed.session.sessionManager.getEntry(latest.userEntryId,);
    if (!userEntry) {
      throw new Error("Latest user entry is missing from Pi history");
    }
    if (userEntry.parentId) {
      managed.session.sessionManager.branch(userEntry.parentId);
    } else {
      managed.session.sessionManager.resetLeaf();
    }
    resyncAgentContext(managed.session);
    const activeLeafEntryId = managed.session.sessionManager.getLeafId() ?? null;
    appendRunRecord(managed.manifest.recordsDir, {
      ...runRecordBody(latest),
      status: "deleted",
      completedAt: new Date().toISOString(),
    });
    managed.transcript =
      readSessionDetail(this.config.dataDir, sessionId)?.transcript ??
      managed.transcript;
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId,
      type: "latest_turn_deleted",
      details: {
        branchId: managed.branchId,
        turnId: latest.turnId,
        runId: latest.runId,
        activeLeafEntryId,
      },
    });
    this.emit(managed, {
      type: "session_transcript",
      payload: this.displayTranscriptWindow(sessionId, this.visibleTranscript(managed)),
    });
    return this.publish(managed);
  }

  async forkSession(
    sessionId: string,
    purpose: Exclude<ForkPurpose, "ab-arm" | "advisor">,
    forkPointEntryId?: string | null,
    options?: { exactForkPoint?: boolean; allowEmpty?: boolean },
  ): Promise<SessionSnapshot> {
    if (!["fork", "side", "subagent"].includes(purpose)) {
      throw new Error(`Unsupported conversation purpose: ${purpose}`);
    }
    const previous = this.requireSession(sessionId);
    const mode = previous.getAltMode();
    const fullAccess = purpose === "fork" && previous.getFullAccess();
    const smartApproval = purpose === "fork"
      ? previous.getSmartApproval()
      : inheritsSmartApproval(previous, mode);
    let leafId = options?.exactForkPoint
      ? (forkPointEntryId ?? null)
      : (forkPointEntryId ?? previous.session.sessionManager.getLeafId());
    if (!leafId && !options?.allowEmpty) {
      throw new Error("Fork requires an existing conversation entry");
    }
    // "Branch from here" on a user message forks the COMPLETE turn: advance
    // the fork point to that run's last assistant entry so the child doesn't
    // end on a dangling user message.
    const leafEntry = leafId
      ? (previous.session.sessionManager.getEntry(leafId) as
          | { type?: string; message?: { role?: string } }
          | undefined)
      : undefined;
    if (
      !options?.exactForkPoint &&
      leafEntry?.type === "message" &&
      leafEntry.message?.role === "user"
    ) {
      // Advance to the last entry before the next user message on the active
      // path. Scanning the Pi branch (not run records) also covers inherited
      // fork/import history that has no local run records.
      const branch = previous.session.sessionManager.getBranch();
      const start = branch.findIndex((entry) => entry.id === leafId);
      if (start !== -1) {
        let end = branch.length - 1;
        for (let i = start + 1; i < branch.length; i += 1) {
          const entry = branch[i] as {
            type?: string;
            message?: { role?: string };
          };
          if (entry?.type === "message" && entry.message?.role === "user") {
            end = i - 1;
            break;
          }
        }
        leafId = branch[end].id;
      }
    }
    if (
      leafId &&
      !previous.session.sessionManager
        .getBranch()
        .some((entry) => entry.id === leafId)
    ) {
      throw new Error("Fork point must be in the current Pi conversation");
    }
    const forkSessionId = allocateReadableSessionId(this.config.dataDir, {
      rolePresetSlug: previous.selectors.rolePresetSlug,
      soulSlug: previous.selectors.soulSlug,
    });
    const forkDirs = createSessionDirs(this.config.dataDir, forkSessionId);
    // Build the child's session file by COPYING the parent's persisted path —
    // never via createBranchedSession, which is Pi's TUI extract-and-move: it
    // re-points the live parent's SessionManager at the new file, forcing a
    // dispose+restore of the parent that survives only one fork cycle. Copying
    // getBranch(leafId) keeps the parent untouched, so forking is N-repeatable
    // and non-kicking (BTW can fork a live parent).
    const parentManager = previous.session.sessionManager;
    const parentHeader = parentManager.getHeader();
    if (!parentHeader) {
      throw new Error("Fork requires a persisted parent session");
    }
    const forkTimestamp = new Date().toISOString();
    const forkPiId = randomUUID();
    const inheritedPromptCacheFamilyId =
      typeof (parentHeader as { promptCacheFamilyId?: unknown })
        .promptCacheFamilyId === "string"
        ? (parentHeader as { promptCacheFamilyId: string })
            .promptCacheFamilyId
        : parentHeader.id;
    const forkHeader = {
      ...parentHeader,
      id: forkPiId,
      timestamp: forkTimestamp,
      parentSession: parentManager.getSessionFile(),
      promptCacheFamilyId: clampPromptCacheKey(
        inheritedPromptCacheFamilyId,
      ),
    };
    // Same label handling as Pi's createBranchedSession: drop label entries
    // and re-chain parentIds so the retained path stays a valid chain.
    const forkPath: Array<Record<string, unknown>> = [];
    let forkParentId: string | null = null;
    for (const entry of leafId ? parentManager.getBranch(leafId) : []) {
      if (entry.type === "label") continue;
      forkPath.push({ ...entry, parentId: forkParentId });
      forkParentId = entry.id;
    }
    const copiedForkFile = join(
      forkDirs.piSessionDir,
      `${forkTimestamp.replace(/[:.]/g, "-")}_${forkPiId}.jsonl`,
    );
    let activated = false;
    // A workspace session's primary is the user's own project directory
    // (spec §5.1): the fork keeps pointing at it instead of copying it into
    // the data dir. Default sessions copy their session workspace as before.
    const sourceCwd = resolve(previous.session.sessionManager.getCwd());
    const externalPrimary = !isInsideDataDir(this.config.dataDir, sourceCwd);
    try {
      if (!externalPrimary) {
        rmSync(forkDirs.sessionCwd, { recursive: true, force: true });
        cpSync(sourceCwd, forkDirs.sessionCwd, {
          recursive: true,
        });
      }
      const forkEntries = [forkHeader, ...forkPath];
      writeFileSync(
        copiedForkFile,
        `${forkEntries.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
        "utf-8",
      );
      if (previous.selectors.rolePresetFromFile) {
        this.copyRoleFileSnapshot(previous.manifest.recordsDir, forkDirs.recordsDir);
      }
      copyExperimentEnvironment(previous.manifest.recordsDir, forkDirs.recordsDir);
      const result = await this.openManagedRuntime({
        sessionId: forkSessionId,
        sessionFile: copiedForkFile,
        sessionDirs: forkDirs,
        forkPurpose: purpose,
        selectors: previous.selectors,
        originalManifest: previous.manifest,
        branchId: "main",
        openedFrom: previous.openedFrom,
        resumeWarnings: previous.resumeWarnings,
        counters: previous.counters,
        transcript: previous.transcript,
        overrideSessionCwd: !externalPrimary,
        activeLeafEntryId: leafId,
        mode,
        fullAccess,
        smartApproval,
        ...(readV4SessionHeader(previous.manifest.recordsDir)?.workspace
          ? { workspace: previous.getWorkspace() }
          : {}),
        modelOverride:
          readV4SessionHeader(previous.manifest.recordsDir)?.modelOverride ??
          null,
      });
      writeJsonAtomic(
        join(result.manifest.recordsDir, "assembly-manifest.json"),
        result.manifest,
      );
      const sourceHeader = readV4SessionHeader(previous.manifest.recordsDir);
      writeFoundationRecords({
        sessionRoot: forkDirs.sessionRoot,
        recordsDir: forkDirs.recordsDir,
        manifest: result.manifest,
        mode,
        workspace: sourceHeader?.workspace
          ? result.manifest.workspace
          : null,
        forkedFrom: { sessionId, purpose },
        modelOverride: sourceHeader?.modelOverride ?? null,
        fullAccess,
        smartApproval,
      });
      copyMarks(previous.manifest.recordsDir, forkDirs.recordsDir);
      appendConfigEvent(result.manifest.recordsDir, {
        sessionId: result.manifest.sessionId,
        branchId: result.branchId,
        reason: "creation",
        effective: buildEffectiveConfig(result.manifest),
        changedFields: [],
        warnings: result.resumeWarnings,
      });
      activated = true;
      result.transcript =
        readSessionDetail(this.config.dataDir, forkSessionId)?.transcript ??
        result.transcript;
      this.sessions.set(forkSessionId, result);
      appendSessionEvent(result.manifest.recordsDir, {
        sessionId: forkSessionId,
        type: "session_forked_from",
        details: {
          sourceSessionId: sessionId,
          sourceBranchId: previous.branchId,
          forkPointEntryId: leafId,
          purpose,
        },
      });
      appendSessionEvent(previous.manifest.recordsDir, {
        sessionId,
        type: "session_forked",
        details: {
          forkSessionId,
          forkPointEntryId: leafId,
          purpose,
        },
      });
      // List labels: display-layer prefix only (e.g. "Branch 1 · …") — do not
      // rewrite ui-alias to a bare number token; that is a rename, not a prefix.
      this.listChanged(forkSessionId);
      return this.snapshot(result);
    } catch (error) {
      if (!activated && existsSync(forkDirs.sessionRoot)) {
        rmSync(forkDirs.sessionRoot, { recursive: true, force: true });
      }
      throw error;
    }
  }

  /** Create an idle comparison branch whose context ends before a user message. */
  async prepareRevisionBranch(
    sessionId: string,
    userEntryId: string,
  ): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    const entry = managed.session.sessionManager.getEntry(userEntryId) as
      | { id?: string; parentId?: string | null; type?: string; message?: { role?: string } }
      | undefined;
    if (
      entry?.type !== "message" ||
      entry.message?.role !== "user" ||
      !managed.session.sessionManager.getBranch().some((item) => item.id === userEntryId)
    ) {
      throw new Error("Edit comparison requires a user message in this conversation");
    }
    return this.forkSession(
      sessionId,
      "fork",
      entry.parentId ?? null,
      { exactForkPoint: true, allowEmpty: true },
    );
  }

  private runPromptWithLineage(
    managed: ManagedSession,
    text: string,
    options: {
      turnId?: string;
      supersedesRunId?: string | null;
      attachments?: string[];
      peerAssignment?: MailAssignment;
      dispatchId?: string;
      userSubagentAction?: "user-guidance" | "user-retry";
      policyBounded?: boolean;
      proactiveGuidance?: boolean;
      questionChannel?: boolean;
    } = {},
  ): RunHandle {
    const sessionId = managed.manifest.sessionId;
    this.assertIdle(managed);
    if (!managed.session.model || isNoModelPlaceholder(managed.session.model)) {
      throw new Error(
        "No model is selected. Choose a conversation model or configure one in Settings → Models.",
      );
    }
    if (options.proactiveGuidance !== undefined) {
      this.proactiveGuidanceBySession.set(sessionId, options.proactiveGuidance);
    }
    managed.questionChannel = options.questionChannel !== false;
    managed.pendingInterruptionCause = null;
    const recordsDir = managed.manifest.recordsDir;
    const captureOffset = systemPromptCaptureCount(recordsDir);
    const offeredSkills = (managed.manifest.skills ?? []).map((skill) => ({ ...skill }));
    const beforeEntryIds = new Set(
      managed.session.sessionManager.getEntries().map((entry) => entry.id),
    );
    managed.liveRun = {
      userText: displayUserTextFromPrompt(text),
      events: [],
      beforeEntryIds,
    };
    this.beginRun(managed);
    managed.counters.messageCount++;
    const turnId =
      options.turnId ?? formatCounter("turn", managed.nextTurnIndex++);
    const revisionId = formatCounter("rev", managed.nextRevisionIndex++);
    const runId = formatCounter("run", managed.nextRunIndex++);
    const unattendedRun = options.policyBounded
      ? { runId } as NonNullable<ManagedSession["unattendedRun"]>
      : undefined;
    managed.unattendedRun = unattendedRun;
    const acceptedAt = new Date().toISOString();

    const active = this.activeSubagentDispatches.get(sessionId);
    const dispatch = active && (
      options.dispatchId === active.id ||
      (options.userSubagentAction && active.startedAt !== null)
    ) ? active : undefined;
    const assignment: MailAssignment | undefined = dispatch
      ? { origin: dispatch.origin, replyToSessionId: dispatch.replyToSessionId }
      : options.peerAssignment;

    appendRunRecord(managed.manifest.recordsDir, {
      sessionId,
      branchId: managed.branchId,
      turnId,
      revisionId,
      runId,
      status: "accepted",
      ...(assignment && { mailAssignment: assignment }),
      piSessionFile: managed.session.sessionFile ?? null,
      userEntryId: null,
      assistantEntryIds: [],
      supersedesRunId: options.supersedesRunId ?? null,
      acceptedAt,
      completedAt: null,
    });

    if (dispatch && dispatch.startedAt === null) {
      this.activeSubagentDispatches.set(sessionId, { ...dispatch, startedAt: Date.parse(acceptedAt) });
      this.noteActivity(managed, true);
    }
    this.emitRunPhase(managed, "connecting");

    if (dispatch && options.userSubagentAction === "user-retry") {
      this.notifyUserSubagentAction(managed, "user-retry");
    }

    let outcome: RunOutcomeEvent = null;
    let dispatchOutcome: SubagentDispatchOutcome = "failed";
    let userEntryId: string | null = null;
    const completion = (async () => {
      let promptError: unknown = null;
      let pendingError: unknown = null;
      // Image attachments (v1.2.1 D): staged image paths are sent as real
      // ImageContent to a model that declares image input; the paths also stay
      // in the prompt text (Attachments: …), so a text-only model still gets the
      // filename and simply says it cannot read the image — never a hard error.
      const images = imageAttachmentsFor(options.attachments, managed.session.model,);
      try {
        await managed.session.prompt(text, images.length ? { images } : undefined,);
      } catch (error) {
        promptError = error;
      }

      try {
        await this.waitForPendingRunWork(managed);
      } catch (error) {
        pendingError = error;
      }

      const entries = managed.session.sessionManager
        .getEntries()
        .filter((entry) => !beforeEntryIds.has(entry.id));
      userEntryId =
        entries.find(
          (entry) =>
            entry.type === "message" &&
            (entry.message as { role?: string }).role === "user",
        )?.id ?? null;
      const skillUsage = collectRunSkillUsage(entries, offeredSkills, text, managed.manifest.sessionCwd);
      const seenPromptHashes = new Set<string>();
      const systemPrompts: SystemPromptCaptureRef[] = [];
      for (const ref of readSystemPromptCapturesSince(recordsDir, captureOffset)) {
        if (seenPromptHashes.has(ref.sha256)) continue;
        seenPromptHashes.add(ref.sha256);
        systemPrompts.push(ref);
      }
      const runEvidence = {
        evidenceVersion: 1 as const,
        offeredSkills: skillUsage.offered,
        invokedSkills: skillUsage.invoked,
        readSkills: skillUsage.read,
        systemPrompts,
      };
      const { assistantEntryIds, turnOutcome, text: answer } = projectTurnResult(entries);
      const { finalError, status, cause } = classifyRunEnd(
        managed.session.state.errorMessage, promptError, pendingError, managed.pendingInterruptionCause,
      );
      if (status !== "completed") {
        dispatchOutcome = status === "interrupted" ? "stopped" : "failed";
        appendRunRecord(managed.manifest.recordsDir, {
          sessionId,
          branchId: managed.branchId,
          turnId,
          revisionId,
          runId,
          status,
          ...(unattendedRun?.humanInput ? { humanInput: unattendedRun.humanInput } : {}),
          interruptionCause: cause,
          piSessionFile: managed.session.sessionFile ?? null,
          userEntryId,
          assistantEntryIds,
          turnOutcome,
          supersedesRunId: options.supersedesRunId ?? null,
          acceptedAt,
          completedAt: new Date().toISOString(),
          ...runEvidence,
        });
        outcome = {
          failure: describeFailure(
            unattendedRun?.humanInput
              ? `Stopped for your input: ${unattendedRun.humanInput.title}`
              : finalError ?? promptError ?? pendingError ?? "Run failed",
            "run",
          ),
        };
        if (assignment) {
          const report = describeChildOutcome(
            { status, interruptionCause: cause },
            { error: finalError ?? String(promptError ?? pendingError ?? "unknown error"), peer: assignment.origin === "peer-message" },
          );
          if (report) this.deliverMailOutcome(managed, assignment, report);
        }
        throw ( promptError ?? pendingError ?? new Error(finalError ?? "Run failed")
        );
      }

      appendRunRecord(managed.manifest.recordsDir, {
        sessionId,
        branchId: managed.branchId,
        turnId,
        revisionId,
        runId,
        status: "completed",
        piSessionFile: managed.session.sessionFile ?? null,
        userEntryId,
        assistantEntryIds,
        turnOutcome,
        supersedesRunId: options.supersedesRunId ?? null,
        acceptedAt,
        completedAt: new Date().toISOString(),
        ...runEvidence,
      });
      dispatchOutcome = "completed";

      if (dispatch) {
        const outcome = describeChildOutcome({ status: "completed" }, { answer });
        if (outcome) this.deliverMailOutcome(managed, dispatch, outcome);
      }

      // Auto-name the conversation once, after its first real turn (v1.2.1).
      // Fire-and-forget: title generation must never affect the run. It fires
      // after settle, on whichever instance owns the session then — a
      // deferred asset switch replaces (and disposes) the instance inside
      // finishRun, and the old instance's model runtime would die mid-call.
      outcome = "completed";
    })().finally(async () => {
      if (dispatch && managed.pendingInterruptionCause !== "user_continuation") {
        this.endSubagentDispatch(sessionId, dispatch.id, dispatchOutcome);
      }
      await this.finishRun(managed, outcome, userEntryId, runId);
      if (managed.unattendedRun === unattendedRun) managed.unattendedRun = undefined;
      if (outcome !== "completed") return;
      const live = this.sessions.get(managed.manifest.sessionId);
      if (live) void this.withHold(live, () => this.maybeAutoTitle(live));
    });
    managed.runSettlement = completion.catch(() => {});

    return {
      ids: {
        sessionId,
        branchId: managed.branchId,
        turnId,
        revisionId,
        runId,
      },
      completion,
      abort: () => this.abort(sessionId, "run_handle_abort"),
    };
  }

  private async waitForPendingRunWork(managed: ManagedSession): Promise<void> {
    while (managed.pendingRunWork) {
      const pending = managed.pendingRunWork;
      try {
        await pending;
      } finally {
        if (managed.pendingRunWork === pending) {
          managed.pendingRunWork = null;
        }
      }
    }
  }

  isRunning(sessionId: string): boolean {
    return !this.requireSession(sessionId).runState.isIdle();
  }

  /**
   * Pi owns the queue (card 11): a message sent while a turn runs joins Pi's
   * steering queue (delivered before the next LLM call — the product rule
   * "queued = next API call") or its follow-up queue. The bubble is shown
   * when Pi starts a user turn with the text (queued-user message_start →
   * user_steered).
   */
  /** Take the matching queue metadata (exact text first, else the oldest unresolved entry). */
  private takeQueuedEntry(
    list: QueuedUserEntry[],
    text: string,
  ): QueuedUserEntry | undefined {
    let index = list.findIndex((entry) => entry.text === text);
    if (index < 0) index = 0;
    return index < list.length ? list.splice(index, 1)[0] : undefined;
  }

  /** The metadata for the queued user message Pi just delivered (steer precedes follow-up). */
  private takeDeliveredQueuedEntry(
    managed: ManagedSession,
    text: string,
  ): QueuedUserEntry | undefined {
    const exact = (list: QueuedUserEntry[]) =>
      list.findIndex((entry) => entry.text === text);
    for (const kind of ["steer", "followUp"] as const) {
      const list = managed.queuedEntries[kind];
      const index = exact(list);
      if (index >= 0) return list.splice(index, 1)[0];
    }
    // A delivery can interleave while Pi's async queue call is still expanding
    // the text: claim the oldest entry still being written.
    for (const kind of ["steer", "followUp"] as const) {
      const list = managed.queuedEntries[kind];
      const index = list.findIndex((entry) => entry.pendingWrite === true);
      if (index >= 0) return list.splice(index, 1)[0];
    }
    return undefined;
  }

  /** Pair Pi's queued user texts with their metadata entries, claiming each entry once. */
  private pairQueuedEntries(
    managed: ManagedSession,
    kind: "steer" | "followUp",
    texts: string[],
    claimed: Set<QueuedUserEntry>,
  ): Array<QueuedUserEntry | undefined> {
    const pool = managed.queuedEntries[kind];
    return texts.map((text) => {
      if (!isUserQueueText(text)) return undefined;
      let match = pool.find((entry) => !claimed.has(entry) && entry.text === text);
      if (!match) match = pool.find((entry) => !claimed.has(entry));
      if (match) claimed.add(match);
      return match;
    });
  }

  /** Remove an entry from its ordered metadata list when a queue operation drops it. */
  private dropQueuedEntry(
    list: QueuedUserEntry[],
    entry: QueuedUserEntry,
  ): void {
    const index = list.indexOf(entry);
    if (index >= 0) list.splice(index, 1);
  }

  async queuePrompt(
    sessionId: string,
    text: string,
    attachments: string[] | undefined,
    deliverAs: "steer" | "followUp",
    proactiveGuidance?: boolean,
  ): Promise<void> {
    const managed = this.requireSession(sessionId);
    if (managed.runState.state() === "stopping") throw new SessionBusyError(sessionId);
    this.mailDelivery.flushUserOperations(sessionId);
    const images = imageAttachmentsFor(attachments, managed.session.model);
    const imageArgs = images.length ? images : undefined;
    const kind = deliverAs === "followUp" ? "followUp" : "steer";
    const list = managed.queuedEntries[kind];
    // Recorded before the queue call: a delivery that interleaves after it
    // must find the entry. Pi expands /skill: and prompt templates inside its
    // queue call, so the actual queued text is read back from the queue below.
    const entry: QueuedUserEntry = {
      text,
      attachments: [...(attachments ?? [])],
      ...(proactiveGuidance !== undefined ? { guidance: proactiveGuidance } : {}),
      pendingWrite: true,
    };
    list.push(entry);
    let delivered: unknown;
    try {
      delivered = deliverAs === "followUp"
        ? await managed.session.followUp(text, imageArgs)
        : await managed.session.steer(text, imageArgs);
    } catch (error) {
      this.dropQueuedEntry(list, entry);
      throw error;
    }
    if (delivered === "handled") {
      this.dropQueuedEntry(list, entry);
      return;
    }
    if (!list.includes(entry)) return;
    const queue = deliverAs === "followUp"
      ? managed.session.getFollowUpMessages()
      : managed.session.getSteeringMessages();
    const tail = queue[queue.length - 1];
    if (typeof tail === "string") entry.text = tail;
    entry.pendingWrite = false;
  }

  /**
   * Take one text out of Pi's queue and hand it back with the attachments it
   * was queued with (card 11 follow-up). Pi has no per-entry API, so the queue
   * is cleared and every other string re-queued in its original order and
   * kind, each with its own attachments replayed. The run is not touched.
   *
   * Matched by text, not by index: Pi may have handed the entry to the model
   * between the mirrored `queue_update` and this call, and a stale index
   * would drop the wrong message. A miss is `not_found`.
   *
   * A re-queue that fails does not fail the retract: each remaining entry is
   * attempted on its own (one throw cannot abandon the suffix), the call
   * still resolves, and Pi's queue — mirrored in the `finally` — is the
   * truth about what survived.
   */
  async retractQueued(
    sessionId: string,
    text: string,
  ): Promise<{ text: string; attachments: string[] }> {
    const managed = this.requireSession(sessionId);
    if (managed.retractingQueue || this.queueJumps.has(sessionId)) {
      throw new SessionBusyError(sessionId);
    }
    const steering = [...managed.session.getSteeringMessages()];
    const followUp = [...managed.session.getFollowUpMessages()];
    const inSteering = steering.indexOf(text);
    const inFollowUp = inSteering < 0 ? followUp.indexOf(text) : -1;
    if (inSteering < 0 && inFollowUp < 0) {
      const failure: Failure = {
        operation: "retract_queued",
        kind: "not_found",
        message: "That message is no longer queued.",
        retryable: false,
      };
      throw failure;
    }
    const claimed = new Set<QueuedUserEntry>();
    // Pair the queue before removing the retracted occurrence so duplicate
    // texts keep their own attachments and guidance choices.
    const steeringMeta = this.pairQueuedEntries(managed, "steer", steering, claimed);
    const followUpMeta = this.pairQueuedEntries(managed, "followUp", followUp, claimed);
    const retractedMeta = inSteering >= 0 ? steeringMeta[inSteering] : followUpMeta[inFollowUp];
    if (inSteering >= 0) steering.splice(inSteering, 1);
    else followUp.splice(inFollowUp, 1);
    const attachments = retractedMeta?.attachments ?? [];
    if (retractedMeta) {
      this.dropQueuedEntry(
        managed.queuedEntries[inSteering >= 0 ? "steer" : "followUp"],
        retractedMeta,
      );
    }
    managed.retractingQueue = true;
    try {
      managed.session.clearQueue();
      const replayClaimed = new Set<QueuedUserEntry>();
      const replay = async (kind: "steer" | "followUp", entries: string[]) => {
        const metas = this.pairQueuedEntries(managed, kind, entries, replayClaimed);
        for (let index = 0; index < entries.length; index += 1) {
          const entry = entries[index];
          const images = imageAttachmentsFor(metas[index]?.attachments, managed.session.model);
          const imageArgs = images.length ? images : undefined;
          try {
            if (kind === "steer") await managed.session.steer(entry, imageArgs);
            else await managed.session.followUp(entry, imageArgs);
          } catch (error) {
            console.warn("[retract_queued] re-queuing an entry failed", error);
          }
        }
      };
      await replay("steer", steering);
      await replay("followUp", followUp);
    } finally {
      managed.retractingQueue = false;
      // Mirror Pi's real queue, not the intended one: a re-queue that threw
      // must not leave the client showing a queue that does not exist.
      managed.runState.queue = {
        steering: managed.session.getSteeringMessages().filter(isUserQueueText),
        followUp: managed.session.getFollowUpMessages().filter(isUserQueueText),
      };
      // A re-queued entry consumed mid-restore bubbles through its own user
      // message_start (it is still tracked as queued); nothing is inferred
      // from queue membership here.
      this.emit(managed, {
        type: "queue_updated",
        payload: managed.runState.queue,
      });
    }
    return { text, attachments };
  }

  async stopAgents(scope: "current" | "family" | "all", sessionId = ""): Promise<void> {
    const family = scope === "family" ? new Set(familyMemberIds(this.config.dataDir, sessionId)) : null;
    const targets = new Set<string>();
    for (const [id, managed] of this.sessions) {
      if (scope === "all" || (family ? managed.subagentParentId && family.has(id) : id === sessionId)) {
        targets.add(id);
      }
    }
    for (const spawn of this.pendingSubagentSpawns) {
      if (scope === "all" || (family ? family.has(spawn.parentId) : spawn.parentId === sessionId)) {
        spawn.controller.abort();
      }
    }

    if (scope !== "current") this.stoppingAgentGroups.add(targets);
    try {
      // Remove queued work before any of the running subagents can free a slot.
      for (const id of targets) {
        this.cancelQueuedSubagent(id, true);
      }
      const results = await Promise.allSettled([...targets].map(async (id) => {
        const managed = this.sessions.get(id);
        if (!managed || managed.runState.isIdle()) return;
        await this.abort(id, "user_stop", "user_abort");
      }));
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    } finally {
      this.stoppingAgentGroups.delete(targets);
    }
  }

  async abort(
    sessionId: string,
    reason?: string,
    interruptionCause: InterruptionCause = "unknown",
  ): Promise<void> {
    const managed = this.requireSession(sessionId);
    managed.questionBridge.cancelAll();
    const settlement = managed.runSettlement;
    if (managed.runState.state() === "stopping") {
      if (interruptionCause !== "user_continuation") {
        const jump = this.queueJumps.get(sessionId);
        if (jump) {
          jump.cancelled = true;
          managed.pendingInterruptionCause = interruptionCause;
          if (interruptionCause === "user_abort") this.notifyUserSubagentStop(managed);
        }
      }
      await settlement;
      return;
    }
    managed.pendingInterruptionCause = interruptionCause;
    managed.runState.stopping();
    this.emit(managed, { type: "session_updated", payload: this.snapshot(managed) });
    if (interruptionCause === "user_abort") this.notifyUserSubagentStop(managed);
    // Unsent queued messages go back to the editor whole: the text and the
    // paths staged with it (round 1 dropped the staged paths — that loss is
    // the bug this fixes).
    const cleared = managed.session.clearQueue();
    const claimed = new Set<QueuedUserEntry>();
    const steeringMeta = this.pairQueuedEntries(managed, "steer", cleared.steering, claimed);
    const followUpMeta = this.pairQueuedEntries(managed, "followUp", cleared.followUp, claimed);
    const restoredEntries = [...cleared.steering, ...cleared.followUp]
      .map((entryText, index) => ({
        entryText,
        meta: index < cleared.steering.length
          ? steeringMeta[index]
          : followUpMeta[index - cleared.steering.length],
      }))
      .filter(({ entryText }) => isUserQueueText(entryText));
    const restored = restoredEntries.map(({ entryText }) => entryText);
    const restoredAttachments = restoredEntries.flatMap(({ meta }) => meta?.attachments ?? []);
    managed.queuedEntries.steer.length = 0;
    managed.queuedEntries.followUp.length = 0;
    managed.runState.queue = { steering: [], followUp: [] };
    if (restored.length > 0) {
      this.emit(managed, {
        type: "queue_updated",
        payload: {
          steering: [],
          followUp: [],
          restored,
          ...(restoredAttachments.length > 0 ? { restoredAttachments } : {}),
          restoredId: randomUUID(),
        },
      });
    }
    try {
      await managed.session.abort();
    } catch (error) {
      if (managed.runState.state() === "stopping") {
        managed.pendingInterruptionCause = null;
        managed.runState.begin();
        this.emit(managed, { type: "session_updated", payload: this.snapshot(managed) });
      }
      throw error;
    }
    if (settlement) await settlement;
    else if (!managed.runState.isIdle()) await this.settle(managed);
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "run_aborted",
      details: reason ? { reason } : undefined,
    });
  }

  private restoreQueuedDraft(managed: ManagedSession, items: { text: string; attachments: string[] }[]): void {
    if (items.length === 0) return;
    const restoredAttachments = items.flatMap(({ attachments }) => attachments);
    this.emit(managed, {
      type: "queue_updated",
      payload: {
        ...managed.runState.queue,
        restored: items.map(({ text }) => text),
        ...(restoredAttachments.length ? { restoredAttachments } : {}),
        restoredId: randomUUID(),
      },
    });
  }

  /**
   * Interrupt-and-send (pre-1.5 behavior restored, WP part 2 2026-09-13):
   * stop the current answer, send the selected queued message as the next
   * real message, and put the other queued user messages behind it as
   * follow-ups. Unread Mail keeps its steering priority and order, including
   * Mail arriving while the old run settles. Drain the queue here before
   * invoking the shared Stop implementation. A selection Pi already took into the current turn
   * is no longer retractable: nothing is stopped or re-sent, and the
   * delivery events finish the card-to-bubble transition on their own.
   */
  async interruptAndSend(sessionId: string, text: string): Promise<void> {
    const managed = this.requireSession(sessionId);
    if (this.queueJumps.has(sessionId) || managed.retractingQueue || managed.runState.state() === "stopping") return;
    const steering = [...managed.session.getSteeringMessages()];
    const followUp = [...managed.session.getFollowUpMessages()];
    const inSteering = steering.indexOf(text);
    const inFollowUp = inSteering < 0 ? followUp.indexOf(text) : -1;
    if (inSteering < 0 && inFollowUp < 0) return;
    const currentGuidance = this.proactiveGuidanceBySession.get(sessionId) === true;
    const claimed = new Set<QueuedUserEntry>();
    const steeringMeta = this.pairQueuedEntries(managed, "steer", steering, claimed);
    const followUpMeta = this.pairQueuedEntries(managed, "followUp", followUp, claimed);
    const selectedMeta = inSteering >= 0 ? steeringMeta[inSteering] : followUpMeta[inFollowUp];
    if (inSteering >= 0) steering.splice(inSteering, 1);
    else followUp.splice(inFollowUp, 1);
    const selectedAttachments = selectedMeta?.attachments ?? [];
    const selectedGuidance = selectedMeta?.guidance ?? currentGuidance;
    const remaining = [...steering, ...followUp];
    const remainingMeta = inSteering >= 0
      ? [...steeringMeta.filter((_, index) => index !== inSteering), ...followUpMeta]
      : [...steeringMeta, ...followUpMeta.filter((_, index) => index !== inFollowUp)];
    const rest = remaining
      .map((entry, index) => ({
        text: entry,
        attachments: remainingMeta[index]?.attachments ?? [],
        guidance: remainingMeta[index]?.guidance ?? currentGuidance,
      }))
      .filter(({ text: entry }) => isUserQueueText(entry));
    const mail = remaining.filter((entry) => !isUserQueueText(entry));
    const restoreAll = [{ text, attachments: selectedAttachments }, ...rest];
    const dispatchId = this.activeSubagentDispatches.get(sessionId)?.id;
    this.notifyUserSubagentAction(managed, "user-guidance");
    this.queueJumps.set(sessionId, { text, fragments: mail });
    let started = false;
    managed.retractingQueue = true;
    try {
      // One clear of Pi's queue; the mirror catches up with the re-queues.
      managed.session.clearQueue();
      managed.queuedEntries.steer.length = 0;
      managed.queuedEntries.followUp.length = 0;
      managed.runState.queue = { steering: [], followUp: [] };
      await this.abort(sessionId, "interrupt_send_now", "user_continuation");
      if (this.queueJumps.get(sessionId)?.cancelled) {
        const live = this.sessions.get(sessionId);
        if (live) this.restoreQueuedDraft(live, restoreAll);
        return;
      }
      // A deferred selector switch may have replaced the managed runtime at
      // settle(); mark the instance that will actually receive message_start.
      this.requireSession(sessionId).pendingInterruptSendText = text;
      this.runPrompt(sessionId, text, selectedAttachments, "user-guidance", false, selectedGuidance);
      started = true;
    } catch (error) {
      managed.pendingInterruptSendText = null;
      // Nothing taken out may be lost: if the stop or the selected
      // message's start failed, hand everything back to the editor the
      // way plain Stop would, then report the failure.
      const live = this.requireSession(sessionId);
      if (dispatchId && live.runState.isIdle()) {
        this.failSubagentDispatch(sessionId, dispatchId, error);
      }
      live.pendingInterruptSendText = null;
      this.restoreQueuedDraft(live, restoreAll);
      throw error;
    } finally {
      managed.retractingQueue = false;
      try {
        const restore: typeof rest = [];
        // A failed handoff already restored the entire queue in the catch above.
        if (started) {
          for (const item of rest) {
            try {
              await this.queuePrompt(sessionId, item.text, item.attachments, "followUp", item.guidance);
            } catch {
              restore.push(item);
            }
          }
        }
        const live = this.sessions.get(sessionId);
        if (live) this.restoreQueuedDraft(live, restore);
        // Drain last so mail received during the stop or re-queue is kept.
        // Steering still precedes the restored follow-ups.
        for (const fragment of mail) {
          const target = this.sessions.get(sessionId);
          if (!target) break;
          await this.deliverWakeMail(target, fragment);
        }
      } finally {
        this.queueJumps.delete(sessionId);
        const live = this.sessions.get(sessionId);
        if (live) this.emit(live, {
          type: "queue_updated", payload: { ...live.runState.queue, jumping: null },
        });
      }
    }
  }

  /**
   * One shared post-compaction projection for every trigger (manual,
   * threshold, overflow): the boundary just landed on the live branch, so
   * rebuild the transcript from in-memory state (a disk re-read can briefly
   * lag and omit the marker) and republish metrics — Pi reports context
   * usage as unknown after compaction until the next real model usage, so
   * the stale pre-compaction percentage clears here instead of persisting.
   */
  private publishCompactionBoundary(managed: ManagedSession): void {
    managed.transcript = buildTranscriptFromEntries(
      managed.session.sessionManager.getBranch(),
    );
    this.emit(managed, {
      type: "session_transcript",
      payload: this.displayTranscriptWindow(managed.manifest.sessionId, managed.transcript),
    });
    this.emit(managed, {
      type: "session_metrics",
      payload: this.persistMetrics(managed),
    });
  }

  /**
   * Manual compaction as a run. The refusal (busy, unknown session) throws
   * synchronously; once the run has begun the returned promise carries the
   * outcome — so a caller can acknowledge the start before the end.
   */
  compact(sessionId: string): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    this.assertIdle(managed);
    this.beginRun(managed);
    const completion = this.runCompaction(managed);
    managed.runSettlement = completion.then(() => {}, () => {});
    return completion;
  }

  private async runCompaction(managed: ManagedSession): Promise<SessionSnapshot> {
    const leafBeforeCompact = managed.session.sessionManager.getLeafId();
    this.emitRunPhase(managed, "compacting");
    try {
      await managed.session.compact();
      // The compaction_end agent event already published the boundary through
      // the shared path; publish again so a stubbed compact() (tests) and any
      // projection ordering race cannot leave the UI without the marker.
      this.publishCompactionBoundary(managed);
      this.recordFailure(managed, null);
      return this.snapshot(managed);
    } catch (error) {
      this.recordFailure(managed, describeFailure(error, "compact"));
      if (
        leafBeforeCompact &&
        managed.session.sessionManager.getEntry(leafBeforeCompact)
      ) {
        managed.session.sessionManager.branch(leafBeforeCompact);
        resyncAgentContext(managed.session);
      }
      throw error;
    } finally {
      await this.settle(managed);
    }
  }

  attach(
    sessionId: string,
    listener: (event: SessionServiceEvent) => void,
  ): () => void {
    this.requireSession(sessionId);
    let set = this.listeners.get(sessionId);
    if (!set) this.listeners.set(sessionId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.listeners.get(sessionId) === set) {
        this.listeners.delete(sessionId);
        const managed = this.sessions.get(sessionId);
        if (managed) managed.idleSince = Date.now();
      }
    };
  }

  getSnapshot(sessionId: string): SessionSnapshot {
    return this.snapshot(this.requireSession(sessionId));
  }

  getAgentRun(sessionId: string, runId?: string, includeResult = false) {
    const managed = this.sessions.get(sessionId);
    const recordsDir = managed?.manifest.recordsDir ?? getSessionDirs(this.config.dataDir, sessionId)?.recordsDir;
    if (!recordsDir) return null;
    const unattended = managed?.unattendedRun;
    const latest = findSessionRun(recordsDir, runId, managed?.branchId);
    if (!latest) return null;
    const humanInput = latest.humanInput ?? (unattended?.runId === latest.runId ? unattended.humanInput : undefined);
    const entryId = latest.turnOutcome?.finalAssistantEntryId;
    let result: string | null = null;
    if (includeResult && entryId && latest.turnOutcome?.hasFinalText) {
      const entry = managed?.session.sessionManager.getEntry(entryId)
        ?? readHistoryEntry(this.config.dataDir, sessionId, entryId);
      if (entry) result = projectTurnResult([entry]).text || null;
    }
    return {
      runId: latest.runId,
      turnOutcome: latest.turnOutcome,
      ...(includeResult ? { result } : {}),
      turnId: latest.turnId,
      acceptedAt: latest.acceptedAt,
      completedAt: latest.completedAt,
      status: humanInput ? "needs_human_input" as const : latest.status,
      ...(humanInput ? { humanInput } : {}),
    };
  }

  runningSessionIds(): string[] {
    return [...this.sessions.entries()]
      .filter(([, managed]) => !managed.runState.isIdle())
      .map(([sessionId]) => sessionId);
  }

  /**
   * Per-session run state for the sessions list (alpha.3). Running sessions
   * you are not looking at used to signal nothing but a badge; a session that
   * stops for an approval, or fails, needs to be visible from anywhere.
   */
  sessionActivity(): Map<string, Exclude<ListActivity, "idle">> {
    const activity = new Map<string, Exclude<ListActivity, "idle">>();
    for (const [sessionId, managed] of this.sessions) {
      const status = this.activityOf(managed);
      if (status !== "idle") activity.set(sessionId, status);
    }
    // A released runtime was idle; what the lists last heard (failed) stands.
    for (const sessionId of this.reclaimed.keys()) {
      const status = this.lastActivity.get(sessionId);
      if (status) activity.set(sessionId, status);
    }
    return activity;
  }

  subagentDispatches(): ReadonlyMap<string, ActiveSubagentDispatch> {
    return this.activeSubagentDispatches;
  }

  private activityOf(managed: ManagedSession): ListActivity {
    const running = !managed.runState.isIdle() ||
      this.activeSubagentDispatches.get(managed.manifest.sessionId)?.startedAt != null;
    if (running && managed.approvalBridge.listPending().length > 0) return "awaiting-approval";
    if (running) return "running";
    return this.latestRecoveryState(managed)?.outcome === "failed" ? "failed" : "idle";
  }

  /**
   * Every window's conversation list hears activity changes (WP-4): no
   * polling. The WS layer filters by the same summary-level access as
   * GET /api/sessions.
   */
  attachActivity(listener: (event: ActivityEvent) => void): () => void {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  /** The list itself changed for this conversation (created, deleted, restored, renamed, promoted). */
  listChanged(sessionId: string): void {
    const managed = this.sessions.get(sessionId);
    const status = managed
      ? this.activityOf(managed)
      : (this.reclaimed.has(sessionId) && this.lastActivity.get(sessionId)) || "idle";
    // What the lists are told is the baseline the next change compares with.
    if (status === "idle") this.lastActivity.delete(sessionId);
    else this.lastActivity.set(sessionId, status);
    const dispatch = this.activeSubagentDispatches.get(sessionId);
    const event: ActivityEvent = { sessionId, status, listChanged: true, ...(dispatch && { subagentDispatch: dispatch }) };
    for (const listener of this.activityListeners) listener(event);
  }

  /** Tell the lists when a conversation's activity moved; silent otherwise. */
  private noteActivity(managed: ManagedSession, dispatchChanged = false, endedSubagentDispatch?: EndedSubagentDispatch): void {
    const sessionId = managed.manifest.sessionId;
    const status = this.activityOf(managed);
    if (!dispatchChanged && (this.lastActivity.get(sessionId) ?? "idle") === status) return;
    if (status === "idle") this.lastActivity.delete(sessionId);
    else this.lastActivity.set(sessionId, status);
    const event: ActivityEvent = { sessionId, status };
    if (dispatchChanged) event.subagentDispatch = this.activeSubagentDispatches.get(sessionId) ?? null;
    if (endedSubagentDispatch) event.endedSubagentDispatch = endedSubagentDispatch;
    for (const listener of this.activityListeners) listener(event);
  }

  getManifest(sessionId: string): AssemblyManifest {
    return this.requireSession(sessionId).manifest;
  }

  classifyDroppedFiles(
    paths: string[], sessionId: string | null, draftFullAccess: boolean,
  ): Array<"reference" | "copy" | "blocked"> {
    const managed = sessionId ? this.requireSession(sessionId) : null;
    const full = managed?.isFullAccessEffective() ?? draftFullAccess;
    return paths.map((path) => {
      if (!isAbsolute(path)) return "copy";
      if (full) return "reference";
      const check = verdict(path, "read", { readable: [] });
      if (check.outcome === "sensitive") return "blocked";
      return "reference";
    });
  }

  getMetrics(sessionId: string): SessionMetrics {
    return this.buildMetrics(this.requireSession(sessionId));
  }

  getTranscript(sessionId: string): TranscriptMessage[] {
    const managed = this.requireSession(sessionId);
    const stamp = this.transcriptStamp(managed);
    if (stamp === null || stamp !== managed.transcriptStamp) {
      managed.transcript =
        readSessionDetail(this.config.dataDir, sessionId)?.transcript ??
        managed.transcript;
      managed.transcriptStamp = stamp;
    }
    return this.visibleTranscript(managed);
  }

  /** What a window opens with: the tail of the displayable rows (WP 2.2). */
  getTranscriptWindow(sessionId: string): TranscriptWindow {
    return this.displayTranscriptWindow(sessionId, this.getTranscript(sessionId));
  }

  private displayTranscriptWindow(sessionId: string, rows: TranscriptMessage[]): TranscriptWindow {
    const window = transcriptWindow(rows, TRANSCRIPT_TAIL_ROWS);
    return { ...window, messages: this.withAgentDetails(sessionId, window.messages) };
  }

  private withAgentDetails(sessionId: string, rows: TranscriptMessage[]): TranscriptMessage[] {
    const children = new Map<string, Map<string, SubagentDispatchOutcome>>();
    let related: ReturnType<SessionService["subagentChildren"]> | undefined;
    let inbox: AgentMailEnvelope[] | undefined;
    return rows.map((row) => {
      const mail = row.mail;
      if (mail && !mail.sessionId && mail.from !== "user") {
        inbox ??= readAgentMail(this.requireSession(sessionId).manifest.recordsDir);
        const senders = new Set(inbox.filter((entry) => entry.body === mail.body &&
          (entry.event ?? null) === mail.event && entry.from !== "user").map((entry) => entry.from));
        if (senders.size === 1) return { ...row, mail: { ...mail, sessionId: [...senders][0] } };
      }
      if (row.agentRefs?.some((ref) => !ref.sessionId) && row.toolName !== "spawn_agent") {
        related ??= this.subagentChildren(sessionId);
        row = { ...row, agentRefs: row.agentRefs.map((ref) => {
          if (ref.sessionId) return ref;
          const matches = related?.filter((child) => child.sessionId === ref.label ||
            child.alias?.toLowerCase() === ref.label.trim().toLowerCase());
          return matches?.length === 1 ? { ...ref, sessionId: matches[0].sessionId } : ref;
        }) };
      }
      const action = row.subagentAction;
      if (!action?.dispatchId) return row;
      let outcomes = children.get(action.sessionId);
      if (!outcomes) {
        const dirs = getSessionDirs(this.config.dataDir, action.sessionId);
        outcomes = dirs ? readSubagentDispatchOutcomes(dirs.recordsDir) : new Map();
        children.set(action.sessionId, outcomes);
      }
      const outcome = outcomes.get(action.dispatchId);
      return outcome ? { ...row, subagentAction: { ...action, outcome } } : row;
    });
  }

  /** Rows above the stable row `before`, or null when it is not one of them. */
  getTranscriptPage(sessionId: string, before: string, limit = TRANSCRIPT_PAGE_MAX, from?: string) {
    const page = pageBefore(
      this.getTranscript(sessionId),
      before,
      Math.max(1, Math.min(limit, TRANSCRIPT_PAGE_MAX)),
      from,
    );
    return page && { ...page, messages: this.withAgentDetails(sessionId, page.messages) };
  }

  /**
   * Fingerprint of the two files the transcript projection is derived from
   * (perf backlog item 2): the full re-read now happens only when one of
   * them actually changed underneath the open session.
   */
  private transcriptStamp(managed: ManagedSession): string | null {
    try {
      const sessionFile = managed.session.sessionFile;
      if (!sessionFile) return null;
      const runs = join(managed.manifest.recordsDir, "runs.jsonl");
      const runsMtime = existsSync(runs) ? statSync(runs).mtimeMs : 0;
      return `${statSync(sessionFile).mtimeMs}/${runsMtime}`;
    } catch {
      return null;
    }
  }

  /**
   * The transcript clients may display right now. Durable run projection can
   * briefly omit a replacement prompt while its prior run is superseded and
   * the new Pi user entry has not landed yet; the live/pending display text
   * closes that window for every pane without changing durable history.
   */
  private visibleTranscript(
    managed: ManagedSession,
    pendingUserText: string | null = managed.liveRun?.userText ?? null,
  ): TranscriptMessage[] {
    const beforeEntryIds = managed.liveRun?.beforeEntryIds;
    // While a run is in flight, Pi incrementally flushes the turn's user and
    // intermediate tool/assistant entries to disk. Excluding entries written
    // after the run started prevents them from appearing above the live replay
    // (and prevents `live-user` from being appended a second time after an
    // intermediate assistant row).
    const messages = beforeEntryIds
      ? managed.transcript.filter((row) => {
          const entryId =
            row.entryId ??
            (row.rowId && !row.rowId.startsWith("row-") && row.rowId.includes(":")
              ? row.rowId.slice(0, row.rowId.indexOf(":"))
              : null);
          return !entryId || beforeEntryIds.has(entryId);
        })
      : [...managed.transcript];
    const last = messages.at(-1);
    if (
      pendingUserText &&
      !(last?.role === "user" && last.text === pendingUserText)
    ) {
      messages.push({
        role: "user",
        text: pendingUserText,
        timestamp: null,
        rowId: "live-user",
      });
    }
    return messages;
  }

  private publishCurrentBranchTranscript(
    managed: ManagedSession,
    pendingUserText: string | null = null,
  ): void {
    managed.transcript =
      readSessionDetail(this.config.dataDir, managed.manifest.sessionId)
        ?.transcript ??
      buildTranscriptFromEntries(managed.session.sessionManager.getBranch());
    this.emit(managed, {
      type: "session_transcript",
      payload: this.displayTranscriptWindow(managed.manifest.sessionId, this.visibleTranscript(managed, pendingUserText)),
    });
  }

  getSelectors(sessionId: string): SessionSelectors {
    return { ...this.requireSession(sessionId).selectors };
  }

  /** A deferred effort follows whichever model is active when the run settles. */
  async setSessionThinking(sessionId: string, thinkingLevel: ThinkingLevel): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    await managed.runState.applyOrDefer({ thinkingLevel }, () => this.applyThinkingChoice(managed, thinkingLevel));
    return this.publish(managed);
  }

  private applyThinkingChoice(managed: ManagedSession, thinkingLevel: ThinkingLevel) {
    const model = managed.session.model;
    if (!model || isNoModelPlaceholder(model)) throw new Error("Choose a conversation model first.");
    return this.applyModel(managed, { provider: model.provider, modelId: model.id, thinkingLevel });
  }

  /**
   * Per-session model choice (M7 §5b). Persists to the v0.4 header and, when
   * the model is resolvable in the live registry, switches the running
   * session immediately (same mechanism as the fallback chain); otherwise it
   * applies on next open. null clears back to the deployment-global config.
   */
  async setSessionModel(
    sessionId: string,
    override: SessionModelOverride | null,
  ): Promise<SessionSnapshot> {
    const managed = this.requireSession(sessionId);
    managed.runState.drop("thinkingLevel");
    await managed.runState.applyOrDefer({ model: override }, () =>
      this.applyModel(managed, override),
    );
    return this.publish(managed);
  }

  private async applyModel(
    managed: ManagedSession,
    override: SessionModelOverride | null,
  ): Promise<void> {
    const sessionId = managed.manifest.sessionId;
    if (!readV4SessionHeader(managed.manifest.recordsDir)) {
      throw new Error("v0.4 session header is required");
    }
    const base = override ? null : this.modelArgsFor(null);
    const target = override
      ? { provider: override.provider, modelId: override.modelId }
      : base?.modelProvider && base.modelId
        ? { provider: base.modelProvider, modelId: base.modelId }
        : null;
    const resolved = target
      ? managed.session.modelRuntime.getModel(target.provider, target.modelId)
      : undefined;
    const applied = Boolean(resolved);
    if (resolved) {
      await this.switchLiveModel(managed, resolved, override, base?.thinkingLevel ?? override?.thinkingLevel);
    } else {
      // Saved for the next open; the running model keeps its level, resolved
      // against the current model so a choice is never silently replaced.
      this.writeHeaderModelOverride(managed, override);
      this.applyThinking(managed, override?.thinkingLevel);
      this.persistManifestModel(managed);
    }
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId,
      type: "model_override_changed",
      details: { override, appliedLive: applied },
    });
    const notice = override
      ? applied
        ? `Conversation model: ${override.provider}/${override.modelId}${
            override.thinkingLevel ? ` (${override.thinkingLevel} thinking)` : ""
          }.`
        : `Conversation model saved: ${override.provider}/${override.modelId}. It will be resolved when this conversation reopens.`
      : applied
        ? `Using default model: ${managed.manifest.provider}/${managed.manifest.model}.`
        : "Conversation model override cleared; the app default will be resolved when this conversation reopens.";
    this.emit(managed, {
      type: "extension_notice",
      payload: { message: notice, level: "info" },
    });
  }

  flushPendingAgentMailOnExit(): void {
    this.mailClosing = true;
    this.mailDelivery.flushAll();
  }

  async disposeAll(): Promise<void> {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    this.flushPendingAgentMailOnExit();
    await Promise.all(sessions.map(async (managed) => {
      const running = managed.session.isStreaming;
      if (running) managed.pendingInterruptionCause ??= "process_exit";
      await this.disposeManaged(managed);
      if (running) await managed.runSettlement;
    }));
    this.mailDelivery.flushAll();
  }

  /**
   * Ordinary and spawned conversations can delegate; spawned conversations
   * also get message_parent. The
   * subagent prompt section is formatted from the caller's config snapshot
   * (read once per assembly) so it cannot diverge from spawn validation.
   */
  /**
   * The ONE session-assembly resolver (card 6): every open path — create,
   * reopen, replace with new selectors, openManagedRuntime — reads its inputs
   * where it holds them and gets the same config from here. A new assembly
   * input lands once. Callers add only what names the session on disk
   * (dirs, cwd, Pi file, original manifest).
   */
  private assemblyArgs(input: {
    sessionId: string;
    selectors: SessionSelectors;
    /** Persisted working folder; null / undefined = the managed workspace. */
    workspace: { primaryDir?: string | null } | null | undefined;
    modelArgs: RuntimeModelConfig & { thinkingLevel?: ThinkingLevel };
    altMode: AltMode;
    forkPurpose: ForkPurpose | null | undefined;
    /** Caller-held external origin (needed at birth before session.json exists). */
    externalOrigin?: ExternalOrigin | null;
    /** Persisted or requested Lab tools opt-in. */
    labToolsEnabled?: boolean;
    /** The header's Full Access; absent (fork, child) = off. */
    fullAccess?: boolean;
    /** The header's smart approval; absent = off. */
    smartApproval?: SmartApprovalSetting;
    /** The header's scoped-auto policy; absent = off. */
    scopedAuto?: boolean;
    /** Allow package installs in scoped-auto mode. */
    allowInstalls?: boolean;
    /** Extra writable folders opened for this session. */
    extraWritableDirs?: string[];
  }) {
    const appSettings = readAppSettings(this.config.dataDir);
    const subagentConfig = readSubagentConfig(this.config.dataDir).config;
    const instruction = this.resolveOptionalInstruction(
      input.selectors.customInstructionRef,
    );
    const roleFile = input.selectors.rolePresetFromFile
      ? this.resolveRoleFileForAssembly(input.sessionId)
      : null;
    const primaryDir = input.workspace?.primaryDir ?? null;
    const sessionDirs = getSessionDirs(this.config.dataDir, input.sessionId);
    const recordsDir = sessionDirs?.recordsDir;
    const appContextSnapshot = input.selectors.appContextFromFile && recordsDir
      ? readAppContextSnapshot(recordsDir)
      : null;
    const skillSelection = recordsDir ? readSkillSelectionForAssembly(recordsDir) : null;
    return {
      // Read live: a tick on the Working folders page applies to open
      // conversations at their next root check.
      readFolderPolicy: () =>
        folderPolicyFor(readAppSettings(this.config.dataDir), primaryDir),
      appContextPath: appContextSnapshot?.path ?? this.config.assetPaths.appContextPath,
      appContextFile: appContextSnapshot
        ? { displayName: appContextSnapshot.displayName, originPath: appContextSnapshot.originPath }
        : null,
      soulPath: this.resolveOptionalSoulPath(input.selectors.soulSlug),
      soulSlug: input.selectors.soulSlug,
      rolePresetPath: roleFile
        ? roleFile.path
        : this.resolveOptionalRolePresetPath(input.selectors.rolePresetSlug),
      rolePresetSlug: roleFile ? null : input.selectors.rolePresetSlug,
      rolePresetFile: roleFile
        ? { displayName: roleFile.displayName, originPath: roleFile.originPath }
        : null,
      customInstructionPath: instruction?.path ?? null,
      customInstructionRef: instruction?.ref ?? null,
      kbDir: this.config.kbDir,
      kbLibraries: selectedKbLibraries(this.config.kbDir, input.selectors.kbDomain),
      kbReadableDirs: () => listKbLibraries(this.config.kbDir).map((library) => library.dir),
      kbEditableDirs: () =>
        listKbLibraries(this.config.kbDir)
          .filter((library) => library.source === "added")
          .map((library) => library.dir),
      kbDomain: input.selectors.kbDomain,
      piPromptTemplatesDir: this.config.assetPaths.piPromptTemplatesDir,
      ...input.modelArgs,
      altMode: input.altMode,
      fullAccess: input.fullAccess === true,
      smartApproval: input.smartApproval ?? false,
      scopedAuto: input.scopedAuto === true,
      allowInstalls: input.allowInstalls === true,
      ...(input.extraWritableDirs?.length ? { extraWritableDirs: input.extraWritableDirs } : {}),
      reviewAction: (
        request: ReviewRequest,
        context: { toolCallId: string; priorDenials: number; signal?: AbortSignal },
      ) =>
        this.reviewAction(input.sessionId, request, context),
      runtimeMode: appSettings.runtimeMode ?? "alt-theory",
      trimmedPiBasePrompt: appSettings.experimentTrimmedPiPrompt === true,
      modelHooks: appSettings.modelHooks !== false,
      readProactiveGuidance: () => this.proactiveGuidanceBySession.get(input.sessionId) === true,
      nativePiScanAltSkills: appSettings.nativePiScanAltSkills !== false,
      resourceDiscovery: this.config.resourceDiscovery,
      skillsDir: this.config.skillsDir,
      skillSelection,
      trustedReadRoots: this.config.trustedReadRoots,
      dataDir: this.config.dataDir,
      commandOutputLifecycle: this.commandOutputLifecycle,
      backgroundCommands: this.backgroundCommands,
      canManageBackgroundCommandSession: (targetSessionId: string) =>
        this.canManageSessionCommands(input.sessionId, targetSessionId),
      readCommandAllowlist: () =>
        readAppSettings(this.config.dataDir).commandAllowlist ?? [],
      runLabel: this.config.runLabel,
      testBatch: this.config.testBatch,
      ...(this.config.trashItem ? { trashItem: this.config.trashItem } : {}),
      externalSkillPaths: this.config.resolveExternalSkillPaths?.(),
      skillPrecedence: appSettings.skillPrecedence,
      extensionFactories: [
        ...(this.config.extensionFactories ?? []),
        this.compactionModelExtension(input.sessionId),
      ],
      ...this.agentTeamArgsFor(
        input.sessionId,
        input.forkPurpose,
        subagentConfig,
        input.selectors,
        input.externalOrigin,
        input.labToolsEnabled,
      ),
    };
  }

  private compactionModelExtension(sessionId: string): ExtensionFactory {
    return (pi) => {
      pi.on("session_before_compact", async (event, ctx) => {
        const selected = effectiveCompactionModel(readAppSettings(this.config.dataDir));
        const managed = this.sessions.get(sessionId);
        if (!selected || !managed || !ctx.model) return;
        const runtime = managed.session.modelRuntime;
        // Pi owns the current model's routing and retry behavior. Only override
        // its summary call when the dedicated model successfully completes it.
        const [step] = buildAuxiliaryChain(runtime, [selected]);
        if (!step || (step.model.provider === ctx.model.provider && step.model.id === ctx.model.id)) return;
        const result = await runAuxiliaryChain([step], ({ model }) => compactWithPi(
          event.preparation, model, undefined, commandCodeSessionHeaders(model.baseUrl, sessionId), event.customInstructions,
          AbortSignal.any([event.signal, AbortSignal.timeout(60_000)]),
          undefined, (selectedModel, context, options) => runtime.streamSimple(selectedModel, context, options),
        ), { signal: event.signal });
        if ("value" in result) return { compaction: result.value };
        if (!event.signal.aborted) this.announceAuxiliaryFallback(
          managed, t("Compaction"), step.label, `${ctx.model.provider}/${ctx.model.id}`, result.failure,
        );
      });
    };
  }

  private isAgentDesignerRole(rolePresetSlug: string | null | undefined): boolean {
    return (
      rolePresetSlug === AGENT_DESIGNER_ROLE ||
      rolePresetSlug === `${AGENT_DESIGNER_ROLE}-latest` ||
      rolePresetSlug === "agent-designer"
    );
  }

  private agentTeamArgsFor(
    sessionId: string,
    purpose: ForkPurpose | null | undefined,
    subagentConfig: SubagentConfig,
    selectors?: SessionSelectors,
    externalOrigin?: ExternalOrigin | null,
    labToolsEnabled?: boolean,
  ): {
    extraTools: ToolDefinition[];
    optionalExtraTools?: ToolDefinition[];
    activeOptionalExtraTools?: string[];
    extraPromptSections: string[];
  } {
    const roleIds = listRolePresets(this.config.rolePresetsDir).map(
      (asset) => asset.slug,
    );
    const historyTools = createHistoryTools(this, sessionId, this.config.dataDir, this.config.history);
    const documentTool = createDocumentTool(() => {
      const managed = this.requireSession(sessionId);
      const dirs = getSessionDirs(this.config.dataDir, sessionId)!;
      return { cwd: managed.manifest.sessionCwd, extractedDir: join(dirs.sessionCwd, "extracted") };
    });
    if (purpose === "subagent") {
      return {
        extraTools: [...createAgentTeamTools(this, sessionId, "subagent", roleIds), ...historyTools, documentTool],
        extraPromptSections: [
          SUBAGENT_PROMPT_SECTION,
          LEAD_DELEGATION_PROMPT_SECTION,
          formatSubagentConfigForPrompt(subagentConfig, roleIds),
        ],
      };
    }
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    const header = dirs ? readV4SessionHeader(dirs.recordsDir) : null;
    const effectiveOrigin = externalOrigin ?? header?.externalOrigin;
    const isBackground = effectiveOrigin?.listVisibility === "background";
    // Background/tested sessions never even register Lab management tools.
    const optionalExtraTools = !isBackground && this.extraLeadToolsProvider ? this.extraLeadToolsProvider() : [];
    const shouldActivateLabTools =
      !isBackground &&
      optionalExtraTools.length > 0 &&
      Boolean(
        labToolsEnabled ||
          header?.labToolsEnabled ||
          this.isAgentDesignerRole(selectors?.rolePresetSlug) ||
          effectiveOrigin?.client === "alt-theory-lab",
      );
    return {
      extraTools: [
        ...createAgentTeamTools(this, sessionId, "lead", roleIds),
        ...historyTools,
        documentTool,
        createQuestionTool(this, sessionId),
      ],
      ...(optionalExtraTools.length > 0
        ? {
            optionalExtraTools,
            activeOptionalExtraTools: shouldActivateLabTools ? optionalExtraTools.map((tool) => tool.name) : [],
          }
        : {}),
      extraPromptSections: [
        LEAD_DELEGATION_PROMPT_SECTION,
        formatSubagentConfigForPrompt(subagentConfig, roleIds),
      ],
    };
  }

  private async createManagedFromDirs(
    sessionDirs: SessionDirectories,
    selectors: SessionSelectors,
    metadata: SessionCreationMetadata = {},
    runtimeModelConfig = this.resolveRuntimeModelConfig(),
  ): Promise<ManagedSession> {
    let activeSelectors = selectors;
    if (metadata.roleFile !== undefined) {
      if (selectors.rolePresetSlug) {
        throw new Error("Choose a role preset or a role file, not both.");
      }
      this.writeRoleFileSnapshot(sessionDirs.recordsDir, metadata.roleFile);
      activeSelectors = { ...selectors, rolePresetSlug: null, rolePresetFromFile: true };
    } else if (selectors.rolePresetSlug) {
      // An explicit role preset always wins over an inherited file-role flag.
      activeSelectors = { ...selectors, rolePresetFromFile: false };
      this.resolveOptionalRolePresetPath(selectors.rolePresetSlug);
    } else {
      if (selectors.rolePresetFromFile && metadata.roleFileFromRecordsDir) {
        this.copyRoleFileSnapshot(metadata.roleFileFromRecordsDir, sessionDirs.recordsDir);
      }
      this.resolveOptionalRolePresetPath(null);
    }
    if (metadata.appContextFile !== undefined) {
      writeAppContextSnapshot(sessionDirs.recordsDir, metadata.appContextFile);
      activeSelectors = { ...activeSelectors, appContextFromFile: true };
    } else if (activeSelectors.appContextFromFile && metadata.experimentFromRecordsDir) {
      copyAppContextSnapshot(metadata.experimentFromRecordsDir, sessionDirs.recordsDir);
      if (!readAppContextSnapshot(sessionDirs.recordsDir)) {
        activeSelectors = { ...activeSelectors, appContextFromFile: false };
      }
    }
    prepareCreatedSkillSelection(
      sessionDirs.recordsDir,
      metadata.skillSelection,
      metadata.experimentFromRecordsDir,
    );
    const soulPath = this.resolveOptionalSoulPath(selectors.soulSlug);
    const instruction = this.resolveOptionalInstruction(
      selectors.customInstructionRef,
    );
    // Workspace (spec §5.1): the primary directory replaces the default
    // session workspace as Pi's cwd. The session's own workspace dir stays
    // as the Alt writable root (writeDir), untouched.
    const primaryDir = metadata.workspace?.primaryDir
      ? resolve(metadata.workspace.primaryDir)
      : null;
    if (primaryDir && !statSync(primaryDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Main folder does not exist:${primaryDir}`,);
    }
    const appSettings = readAppSettings(this.config.dataDir);
    const subagentConfig = readSubagentConfig(this.config.dataDir).config;
    const isBackgroundCreate = metadata.externalOrigin?.listVisibility === "background";
    const isSubagentCreate = metadata.forkedFrom?.purpose === "subagent";
    const initialLabToolsEnabled =
      !isBackgroundCreate &&
      !isSubagentCreate &&
      Boolean(
        metadata.labToolsEnabled ||
          this.isAgentDesignerRole(activeSelectors.rolePresetSlug) ||
          metadata.externalOrigin?.client === "alt-theory-lab",
      );
    const assembly = this.assemblyArgs({
      sessionId: sessionDirs.sessionId,
      selectors: activeSelectors,
      workspace: metadata.workspace,
      modelArgs: {
        ...runtimeModelConfig,
        ...(metadata.modelOverride
          ? {
              modelProvider: metadata.modelOverride.provider,
              modelId: metadata.modelOverride.modelId,
            }
          : {}),
        thinkingLevel: runtimeModelConfig.thinkingLevel ?? this.config.thinkingLevel,
      },
      altMode:
        metadata.mode ??
        defaultSessionPermission(appSettings).mode,
      forkPurpose: metadata.forkedFrom?.purpose ?? null,
      externalOrigin: metadata.externalOrigin ?? null,
      labToolsEnabled: initialLabToolsEnabled,
      fullAccess: metadata.fullAccess,
      smartApproval: metadata.smartApproval,
      scopedAuto: metadata.scopedAuto,
      allowInstalls: metadata.allowInstalls,
      extraWritableDirs: metadata.extraWritableDirs,
    });
    const hasSeedHistory = Boolean(metadata.seedHistory && metadata.seedHistory.entries.length > 0);
    let result: Awaited<ReturnType<typeof createAltTheorySession>>;
    if (hasSeedHistory) {
      const seeded = writeSeededPiSessionFile({
        piSessionDir: sessionDirs.piSessionDir,
        cwd: primaryDir ?? sessionDirs.sessionCwd,
        seedHistory: metadata.seedHistory!,
      });
      result = await openAltTheorySession({
        ...sessionDirs,
        ...(primaryDir ? { sessionCwd: primaryDir } : {}),
        sessionFile: seeded.sessionFile,
        overrideSessionCwd: !primaryDir,
        ...assembly,
      });
      if (seeded.leafId) {
        alignSessionManagerLeaf(
          result.session.sessionManager,
          seeded.leafId,
          "seeded history leaf",
        );
        resyncAgentContext(result.session);
      }
      writeJsonAtomic(join(result.manifest.recordsDir, "assembly-manifest.json"), result.manifest);
    } else {
      result = await createAltTheorySession({
        ...sessionDirs,
        ...(primaryDir ? { sessionCwd: primaryDir } : {}),
        ...assembly,
      });
    }
    const skillSelectionPlan = readSkillSelectionPlan(sessionDirs.recordsDir);
    if (skillSelectionPlan) {
      const selectionError = validateSkillSelectionAgainstManifest(
        sessionDirs.recordsDir,
        skillSelectionPlan,
        result.manifest,
      );
      if (selectionError) {
        result.session.dispose();
        throw new Error(selectionError);
      }
    }
    writeFoundationRecords({
      sessionRoot: sessionDirs.sessionRoot,
      recordsDir: sessionDirs.recordsDir,
      manifest: result.manifest,
      mode: result.getAltMode(),
      workspace: metadata.workspace ? result.manifest.workspace : null,
      forkedFrom: metadata.forkedFrom ?? null,
      externalOrigin: metadata.externalOrigin,
      createdViaExternal: metadata.createdViaExternal,
      modelOverride: metadata.modelOverride ?? null,
      fullAccess: metadata.fullAccess,
      smartApproval: metadata.smartApproval,
      scopedAuto: metadata.scopedAuto,
      allowInstalls: metadata.allowInstalls,
      extraWritableDirs: metadata.extraWritableDirs,
      ...(initialLabToolsEnabled ? { labToolsEnabled: true } : {}),
      subagentExecution: metadata.subagentExecution ?? null,
    });
    if (metadata.title) {
      writeJsonAtomic(join(sessionDirs.recordsDir, "ui-alias.json"), {
        schemaVersion: 1,
        alias: metadata.title,
        updatedAt: new Date().toISOString(),
      });
    }

    const seededTranscript = hasSeedHistory
      ? readVisibleTranscript(this.config.dataDir, sessionDirs.sessionId)
      : [];
    const managed = await this.createManaged({
      ...result,
      selectors: activeSelectors,
      subagentConfig,
      openedFrom: "new",
      resumeWarnings: [],
      counters: { messageCount: seededTranscript.length, toolCallCount: 0, turnCount: 0 },
      transcript: seededTranscript,
    });
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "session_created",
      details: {
        kbDomain: activeSelectors.kbDomain,
        rolePresetSlug: activeSelectors.rolePresetSlug,
        ...(activeSelectors.rolePresetFromFile ? { rolePresetFile: true } : {}),
        soulSlug: activeSelectors.soulSlug,
        model: managed.manifest.model,
        provider: managed.manifest.provider,
        fullAccess: metadata.fullAccess === true,
      },
    });
    return managed;
  }

  /**
   * Change a related child's conversation-list membership while KEEPING its
   * purpose, so the list can say where it came from ("From subagent", "From BTW").
   */
  setSessionListed(sessionId: string, listed: boolean): SessionSnapshot | null {
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs) throw new Error(`Unknown session id: ${sessionId}`);
    const header = readV4SessionHeader(dirs.recordsDir);
    if (header?.externalOrigin && !header.forkedFrom) {
      writeSessionHeader(dirs.recordsDir, {
        ...header,
        externalOrigin: { ...header.externalOrigin, listVisibility: listed ? "visible" : "background" },
      });
      const live = this.sessions.get(sessionId);
      return live ? this.snapshot(live) : null;
    }
    if (!header?.forkedFrom) {
      throw new Error("Only a related child can change list membership");
    }
    if (
      !(["side", "subagent", "advisor"] as ForkPurpose[]).includes(
        header.forkedFrom.purpose,
      )
    ) {
      throw new Error("This related conversation is always in the list");
    }
    const previousPurpose = header.forkedFrom.purpose;
    writeSessionHeader(dirs.recordsDir, {
      ...header,
      forkedFrom: { ...header.forkedFrom, listed },
    });
    appendSessionEvent(dirs.recordsDir, {
      sessionId,
      type: listed ? "related_session_promoted" : "related_session_unlisted",
      details: { previousPurpose, purpose: previousPurpose, listed },
    });
    const live = this.sessions.get(sessionId);
    return live ? this.snapshot(live) : null;
  }

  /**
   * Role swap (v1.4 M4b): make this conversation the fork tree's listed
   * representative; the current representative steps down. Lineage never
   * changes. Works in both directions (promote a branch / re-list a
   * delisted ancestor).
   */
  promoteToMainline(sessionId: string): { delistedSessionId: string | null } {
    const result = promoteToMainlineRecords(this.config.dataDir, sessionId);
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (dirs) {
      appendSessionEvent(dirs.recordsDir, {
        sessionId,
        type: "mainline_promoted",
        details: { delistedSessionId: result.delistedSessionId },
      });
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Agent team (alpha.5 M2) — AgentTeamBridge implementation.
  //
  // Children are real sessions (forkedFrom purpose "subagent") on the same
  // substrate as side children: durable records, run lineage, M0
  // break-point continuity, the right-rail shell, promotion, and direct user
  // messaging all come for free. This block adds only: spawn, addressed
  // envelopes (agent-mail.jsonl), and wake delivery.
  // -------------------------------------------------------------------------

  /**
   * An auxiliary task's model chain (smart-approval ruling I): the configured
   * references in order, then — as the last level — the conversation's own
   * model at `finalThinking` when it is not already in the chain.
   * References use the subagent syntax (`inherit[:level]`,
   * `provider/model[:level]`); one that no longer resolves is skipped.
   */
  private auxiliaryChain(
    managed: ManagedSession,
    references: string[],
    finalThinking: ThinkingLevel | null,
  ): AuxiliaryStep[] {
    const candidates: Array<AuxiliaryModel | null> = [];
    for (const reference of finalThinking ? [...references, `inherit:${finalThinking}`] : references) {
      try {
        candidates.push(this.resolveSubagentModelReference(managed, reference));
      } catch {
        // The chain moves on when a reference no longer resolves.
      }
    }
    return buildAuxiliaryChain(managed.session.modelRuntime, candidates);
  }

  private announceAuxiliaryFallback(managed: ManagedSession, task: string, failed: string, next: string, reason: string): void {
    this.emit(managed, {
      type: "extension_notice",
      payload: {
        message: t("{task}: {failed} did not answer ({reason}); trying {next}.", { task, failed, reason, next }),
        level: "warning",
      },
    });
  }

  /**
   * Run one auxiliary completion down its chain. Every fallback is announced
   * in the conversation (ruling I); the first answer `accept` takes wins.
   */
  private async completeDownChain<T>(
    managed: ManagedSession,
    steps: AuxiliaryStep[],
    request: { systemPrompt?: string; message: string; timeoutMs: number; signal?: AbortSignal; task: string },
    accept: (text: string) => T | null,
  ): Promise<{ value: T; step: AuxiliaryStep } | { failure: string }> {
    return runAuxiliaryChain(steps, async (step) => {
        const sessionId = managed.manifest.sessionId;
        const headers = /^https:\/\/opencode\.ai\//i.test(step.model.baseUrl)
          ? { "x-opencode-session": sessionId }
          : commandCodeSessionHeaders(step.model.baseUrl, sessionId);
        const reply = await managed.session.modelRuntime.completeSimple(
          step.model,
          {
            ...(request.systemPrompt ? { systemPrompt: request.systemPrompt } : {}),
            messages: [{ role: "user", content: request.message, timestamp: Date.now() }],
          },
          {
            // "off" is the absence of a reasoning request.
            ...(step.thinkingLevel && step.thinkingLevel !== "off" ? { reasoning: step.thinkingLevel } : {}),
            maxTokens: 4096,
            maxRetries: 0,
            timeoutMs: request.timeoutMs,
            ...(headers ? { sessionId, headers } : {}),
            ...(request.signal ? { signal: request.signal } : {}),
          },
        );
        if (reply.stopReason === "error" || reply.stopReason === "aborted") {
          throw new Error(reply.errorMessage || reply.stopReason);
        }
        const text = (reply.content ?? [])
          .filter((part): part is { type: "text"; text: string } => part?.type === "text")
          .map((part) => part.text)
          .join("\n");
        const value = accept(text);
        if (value === null) throw new Error("the answer could not be read");
        return value;
    }, {
      signal: request.signal,
      onFallback: (failed, next, reason) => this.announceAuxiliaryFallback(managed, request.task, failed, next, reason),
    });
  }

  /** Smart approval's reviewer for one action (the security extension calls this). */
  private async reviewAction(
    sessionId: string,
    request: ReviewRequest,
    context: { toolCallId: string; priorDenials: number; signal?: AbortSignal },
  ): Promise<ReviewVerdict> {
    const managed = this.sessions.get(sessionId);
    if (!managed) return { outcome: "unavailable", reason: "the conversation is not open" };
    const settings = readAppSettings(this.config.dataDir);
    const steps = this.auxiliaryChain(
      managed,
      effectiveReviewerChain(settings),
      "low",
    );
    const message = reviewerMessage(request, {
      leadEntries: this.leadEntries(managed),
      priorDenials: context.priorDenials,
    });
    const result = await this.completeDownChain(
      managed,
      steps,
      {
        systemPrompt: REVIEWER_SYSTEM_PROMPT,
        message,
        timeoutMs: 60_000,
        signal: context.signal,
        task: t("Smart approval"),
      },
      parseReviewReply,
    );
    if ("failure" in result) return { outcome: "unavailable", reason: result.failure };
    return { ...result.value, model: result.step.label, reviewChars: message.length };
  }

  /** Plain-language explanation of an approval-gated command via the lightweight helper model. */
  async explainCommand(
    sessionId: string,
    command: string,
    context?: { reason?: string; lang?: string },
  ): Promise<{ explanation: string; model: string }> {
    const managed = this.sessions.get(sessionId);
    if (!managed) throw new Error("Conversation is not open");
    const settings = readAppSettings(this.config.dataDir);
    const steps = this.auxiliaryChain(managed, effectiveExplainChain(settings), "low");
    const langHint = context?.lang?.startsWith("zh-Hant")
      ? "Reply in concise Traditional Chinese (Hong Kong)."
      : context?.lang?.startsWith("zh")
        ? "Reply in concise Simplified Chinese."
        : "Reply in concise plain English.";
    const prompt = [
      "Explain what the following command does in 2-3 short plain sentences for a non-programmer researcher.",
      "State clearly: (1) which files or folders it reads, writes, or deletes, (2) whether any deletion/overwrite is permanent (not sent to Trash), and (3) whether it accesses the network.",
      "Do not give advice, do not add markdown headings or bullet lists, and do not mention shell syntax jargon.",
      langHint,
      ...(context?.reason ? [`Approval trigger: ${context.reason}`] : []),
      "",
      "Command:",
      command.slice(0, 6000),
    ].join("\n");
    const result = await this.completeDownChain(
      managed,
      steps,
      { message: prompt, timeoutMs: 30_000, task: t("Explain command") },
      (raw) => raw.trim() || null,
    );
    if ("failure" in result) throw new Error(result.failure);
    return { explanation: result.value, model: result.step.label };
  }

  /**
   * Read-only snapshot of an open session's effective LLM context for ephemeral
   * sampling (e.g. composer suggestions). Never mutates session state, appends
   * entries, or starts a tool process.
   */
  getEphemeralSamplingSnapshot(sessionId: string): EphemeralSamplingSnapshot | null {
    const managed = this.sessions.get(sessionId);
    if (!managed) return null;
    const header = managed.session.sessionManager.getHeader() as
      | { id?: string; promptCacheFamilyId?: unknown }
      | undefined;
    const promptCacheFamilyId =
      typeof header?.promptCacheFamilyId === "string" && header.promptCacheFamilyId.trim()
        ? header.promptCacheFamilyId.trim()
        : (header?.id ?? managed.manifest.sessionId);

    // Find the latest visible assistant reply after the last user turn.
    let lastAssistantRowId: string | null = null;
    let lastAssistantStopReason: string | null = null;
    for (let i = managed.transcript.length - 1; i >= 0; i--) {
      const row = managed.transcript[i];
      if (!row) continue;
      if (row.role === "user") break;
      if (row.role === "assistant" && row.text.trim().length > 0) {
        lastAssistantRowId = row.rowId ?? row.entryId ?? null;
        lastAssistantStopReason = row.stopReason ?? null;
        break;
      }
    }

    const forcedSystemPrompt = (
      managed.session as unknown as {
        _runSystemPromptOptions?: { forceSystemPrompt?: string };
      }
    )._runSystemPromptOptions?.forceSystemPrompt;
    const rawSystemPrompt = forcedSystemPrompt ?? managed.session.agent.state.systemPrompt ?? "";
    const systemPrompt =
      managed.getRuntimeMode() === "alt-theory" &&
      managed.getAltMode() === "read-only" &&
      managed.manifest.sessionCwd === managed.manifest.writeDir
        ? omitIncidentalCwd(rawSystemPrompt)
        : rawSystemPrompt;

    const tools = (managed.session.agent.state.tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));

    return {
      sessionId: managed.manifest.sessionId,
      promptCacheFamilyId,
      model: managed.session.model ?? null,
      modelRuntime: managed.session.modelRuntime,
      systemPrompt,
      forcedSystemPrompt,
      messages: [...managed.session.agent.state.messages],
      tools,
      proactiveGuidanceEnabled:
        managed.getRuntimeMode() === "alt-theory" &&
        this.proactiveGuidanceBySession.get(sessionId) === true,
      isRunning: !managed.runState.isIdle(),
      hasPendingApproval: managed.approvalBridge.listPending().length > 0,
      hasPendingQuestion: managed.questionBridge.listPending().length > 0,
      lastAssistantRowId,
      lastAssistantStopReason,
    };
  }

  /**
   * A subagent's root conversation's entries, where the user's own words are
   * (Codex worker-thread practice). Each hop follows whom the subagent
   * reports to, so a task from a branch is reviewed against the branch.
   */
  private leadEntries(managed: ManagedSession): unknown[] | null {
    let lead = managed;
    for (let depth = 0; depth < 8; depth++) {
      const leadId = this.subagentReplyTarget(lead);
      if (!leadId) break;
      const next = this.sessions.get(leadId);
      if (!next) return null;
      lead = next;
    }
    if (lead === managed) return null;
    return lead.session.sessionManager.getBranch();
  }

  private resolveSubagentModelReference(
    parent: ManagedSession,
    reference: string,
  ): SessionModelOverride | null {
    if (modelReferenceIdentity(reference) === "inherit") {
      const model = parent.session.model;
      if (!model) throw new Error("The lead conversation has no model to inherit");
      if (isNoModelPlaceholder(model)) return null;
      const suffix = reference.startsWith("inherit:")
        ? reference.slice("inherit:".length)
        : null;
      return {
        provider: model.provider,
        modelId: model.id,
        thinkingLevel:
          suffix && THINKING_LEVELS.includes(suffix as (typeof THINKING_LEVELS)[number])
            ? (suffix as ThinkingLevel)
            : parent.thinking.level,
      };
    }
    const resolved = resolveCliModel({
      cliModel: reference,
      modelRuntime: parent.session.modelRuntime,
    });
    if (!resolved.model) {
      throw new Error(resolved.error ?? `Could not resolve ${reference}`);
    }
    return {
      provider: resolved.model.provider,
      modelId: resolved.model.id,
      ...(resolved.thinkingLevel
        ? { thinkingLevel: resolved.thinkingLevel }
        : {}),
    };
  }

  /**
   * /advisor: a fresh conversation beside `sourceId` — no history copied, it
   * reads the source with the history tools — in the source's family, with
   * the advisor role and the source's permission, folder and model. The
   * client sends its first message (the source's Session ID and the user's
   * words), like any seeded BTW.
   */
  async createAdvisorSession(sourceId: string): Promise<SessionSnapshot> {
    const source = this.requireSession(sourceId);
    const header = readV4SessionHeader(source.manifest.recordsDir);
    const mode = source.getAltMode();
    const advisor = await this.createSession({ ...source.selectors, rolePresetSlug: ADVISOR_ROLE, rolePresetFromFile: false }, {
      workspace: header?.workspace ?? null,
      modelOverride: header?.modelOverride ?? null,
      forkedFrom: { sessionId: sourceId, purpose: "advisor" },
      mode,
      smartApproval: inheritsSmartApproval(source, mode),
      experimentFromRecordsDir: source.manifest.recordsDir,
    });
    writeJsonAtomic(join(this.requireSession(advisor.sessionId).manifest.recordsDir, "ui-alias.json"), {
      schemaVersion: 1,
      alias: "Agent Designer",
      updatedAt: new Date().toISOString(),
    });
    return advisor;
  }

  async spawnSubagent(
    parentSessionId: string,
    options: SpawnSubagentOptions,
    signal?: AbortSignal,
  ): Promise<{ report: string; sessionId: string; dispatchId: string }> {
    signal?.throwIfAborted();
    const parent = this.requireSession(parentSessionId);
    const header = readV4SessionHeader(parent.manifest.recordsDir);
    const mode = clampSubagentMode(parent.getAltMode(), options.permission);
    const requestedRole = options.role?.trim() || undefined;
    if (
      requestedRole &&
      !resolveRolePresetSlug(this.config.rolePresetsDir, requestedRole)
    ) {
      throwFailure(
        "spawn_agent",
        "not_found",
        `Unknown role "${requestedRole}"`,
      );
    }
    const selectors = requestedRole
      ? { ...parent.selectors, rolePresetSlug: requestedRole, rolePresetFromFile: false }
      : parent.selectors;
    const inheritRoleFileFrom = !requestedRole && parent.selectors.rolePresetFromFile
      ? parent.manifest.recordsDir
      : undefined;

    // Validate against the parent's assembled snapshot, not the current file:
    // within one open conversation, prompt candidates and spawn validation
    // cannot diverge (v1.4.7 managed-session configuration boundary).
    const config = parent.subagentConfig;
    const agentType = options.agentType ?? config.defaultAgent;
    const preset = config.agents.find((agent) => agent.id === agentType);
    if (!preset) {
      throw new Error(
        `Unknown agent type "${agentType}". Available: ${config.agents.map((agent) => agent.id).join(", ")}`,
      );
    }
    const overrideId = options.model && modelReferenceIdentity(options.model);
    if (
      overrideId &&
      !subagentModelCandidates(config).includes(overrideId) &&
      !this.configuredModels(parent).some(
        (model) => `${model.provider}/${model.id}` === overrideId,
      )
    ) {
      throw new Error(
        `Model override "${options.model}" is not configured.`,
      );
    }
    const modelChain: SessionModelOverride[] = [];
    const warnings: string[] = [];
    for (const reference of [
      options.model ?? preset.model,
      ...preset.fallbackModels,
    ]) {
      try {
        const resolved = this.resolveSubagentModelReference(parent, reference);
        if (resolved &&
          !modelChain.some(
            (entry) =>
              entry.provider === resolved.provider &&
              entry.modelId === resolved.modelId &&
              entry.thinkingLevel === resolved.thinkingLevel,
          )
        ) {
          modelChain.push(
            reference === options.model && resolved.thinkingLevel !== undefined
              ? { ...resolved, exactThinking: true }
              : resolved,
          );
        }
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
      }
    }
    const modelOverride = modelChain[0];
    if (!modelOverride && !isNoModelPlaceholder(parent.session.model)) {
      throw new Error(`No model in subagent preset "${agentType}" could be resolved.`);
    }

    const spawn = { parentId: parentSessionId, controller: new AbortController() };
    this.pendingSubagentSpawns.add(spawn);
    const spawnSignal = signal ? AbortSignal.any([signal, spawn.controller.signal]) : spawn.controller.signal;
    const creating = this.createSession(selectors, {
      workspace: header?.workspace ?? null,
      modelOverride: modelOverride ?? null,
      subagentExecution: { agentType, modelChain },
      forkedFrom: { sessionId: parentSessionId, purpose: "subagent" },
      mode,
      smartApproval: inheritsSmartApproval(parent, mode),
      scopedAuto: parent.getScopedAuto(),
      allowInstalls: parent.getAllowInstalls(),
      ...(header?.extraWritableDirs?.length ? { extraWritableDirs: header.extraWritableDirs } : {}),
      experimentFromRecordsDir: parent.manifest.recordsDir,
      ...(inheritRoleFileFrom ? { roleFileFromRecordsDir: inheritRoleFileFrom } : {}),
    }, spawnSignal).finally(() => this.pendingSubagentSpawns.delete(spawn));
    const child = await waitUnlessAborted(creating, spawnSignal);
    const childManaged = this.requireSession(child.sessionId);
    // Prefer a human name when given. Default is English "Subagent N" (space),
    // not "subagent-N". List UI still prefixes siblings as "Subagent N · …".
    const priorSubagents = this.subagentChildren(parentSessionId).filter(
      (w) => w.sessionId !== child.sessionId,
    );
    const label =
      options.name?.trim() || `Subagent ${priorSubagents.length + 1}`;
    writeJsonAtomic(join(childManaged.manifest.recordsDir, "ui-alias.json"), {
      schemaVersion: 1,
      alias: label,
      updatedAt: new Date().toISOString(),
    });
    appendSessionEvent(parent.manifest.recordsDir, {
      sessionId: parentSessionId,
      type: "subagent_spawned",
      details: { childSessionId: child.sessionId, label, mode },
    });
    appendAgentMail(parent.manifest.recordsDir, {
      at: new Date().toISOString(),
      from: child.sessionId,
      to: parentSessionId,
      kind: "lifecycle",
      event: "spawned",
      body: `Subagent "${label}" spawned.`,
      delivered: true,
    });

    // The task is the lead's first mail: the child, the transcript and smart
    // approval's reviewer all see it as the lead's words, like every later one.
    const task: AgentMailEnvelope = {
      at: new Date().toISOString(),
      from: parentSessionId,
      to: child.sessionId,
      kind: "message",
      body: options.message.trim(),
      delivered: true,
    };
    appendAgentMail(childManaged.manifest.recordsDir, task);
    const started = this.startSubagentRun(
      child.sessionId,
      formatEnvelopeForContext(task, "lead"),
      parentSessionId,
    );
    // Birth push only — no receipt, no catalog special case. Visibility rides
    // on the accepted run record runPromptWithLineage writes before the model
    // call, so the child is listed the moment its run starts, under the same
    // durable-evidence rule as every other session.
    this.emit(parent, {
      type: "related_session_created",
      payload: { sessionId: child.sessionId, purpose: "subagent" },
    });
    const report = [
      `Spawned subagent "${label}" (session ${child.sessionId}, ${agentType}, ${mode === "read-only" ? "read-only" : "ask"} permission, ${modelOverride ? `model ${modelOverride.provider}/${modelOverride.modelId}${modelOverride.thinkingLevel ? `:${modelOverride.thinkingLevel}` : ""}` : "no model selected"}).`,
      started.status === "queued"
        ? `It is queued behind ${SUBAGENT_CONCURRENCY} running subagents and starts automatically.`
        : started.status === "failed" ? "It could not start." : "It is working in the background.",
      "Its completion will arrive in this conversation automatically; keep working meanwhile.",
      warnings.length ? `Skipped unavailable configured models: ${warnings.join("; ")}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return { report, sessionId: child.sessionId, dispatchId: started.id };
  }

  /**
   * send_to_agent: one of this conversation's subagents (name or Session ID),
   * or any other conversation by the Session ID the user gave. A lead and
   * its own subagents — spawned, or inherited along a branch's path — talk
   * freely in both directions; every other pair needs the user's approval
   * first (owner 2026-10-12), checked by approvePeerMessage.
   */
  async sendToAgent(
    fromId: string,
    agent: string,
    message: string,
    signal?: AbortSignal,
    toolCallId = "",
  ): Promise<AgentMessageResult> {
    signal?.throwIfAborted();
    const needle = agent.trim();
    const from = this.requireSession(fromId);
    if (needle === this.subagentReplyTarget(from)) {
      throw new Error('Use message_parent with kind="update" or kind="blocker" to message your lead.');
    }
    const children = this.subagentChildren(fromId);
    // A Session ID wins over a name, so a subagent named like another
    // conversation's ID never takes that conversation's mail.
    const own =
      children.find((child) => child.sessionId === needle) ??
      children.find((child) => child.alias?.toLowerCase() === needle.toLowerCase());
    if (own) return this.messageSubagent(fromId, own.sessionId, message, signal);
    if (needle === fromId) {
      throw new Error("That Session ID belongs to this conversation itself.");
    }
    const summary = listSessionSummaries(this.config.dataDir).sessions.find(
      (item) => item.sessionId === needle,
    );
    // A brand-new conversation is live before it is listed; one in Trash is
    // gone even while its runtime is still loaded.
    if (summary?.deletedAt || (!summary && !this.sessions.has(needle))) {
      throw new Error(
        `Unknown agent "${agent}". Use one of your subagents (list_agents), or a conversation's Session ID that the user gave you.`,
      );
    }
    if (!this.sessions.get(needle)) await waitUnlessAborted(this.openSession(needle, from.selectors), signal);
    const target = this.requireSession(needle);
    const label = this.sessionAlias(needle) ?? needle;
    // One rule both ways: the target counts this conversation among its own
    // subagents (a subagent writing to a lead), else it is another
    // conversation.
    const peer = !this.subagentChildren(needle).some((child) => child.sessionId === fromId);
    if (peer) {
      // A refusal is the tool's error, like a blocked command's.
      const refused = await this.approvePeerMessage(from, target, label, message, signal, toolCallId);
      if (refused) throw new Error(refused);
    }
    // The approval may have taken minutes: the target's runtime may have been
    // released or replaced meanwhile, so look it up again.
    if (!this.sessions.get(needle)) await waitUnlessAborted(this.openSession(needle, from.selectors), signal);
    signal?.throwIfAborted();
    const idle = this.requireSession(needle).runState.isIdle() && !this.queuedSubagentIds.has(needle);
    this.mailDelivery.send({
      at: new Date().toISOString(),
      from: fromId,
      to: needle,
      kind: "message",
      body: message,
      ...(peer ? { peer: true } : {}),
    });
    return {
      report: idle ? `Delivered to ${label}; it is acting on your message now.`
        : `Delivered to ${label}; it sees your message at its next step.`,
      details: { sessionId: needle, label },
    };
  }

  private peerContactGrants(from: ManagedSession, targetId: string, theirs: string[]) {
    const fromId = from.manifest.sessionId;
    const mine = from.getGrants();
    // An approval on either side covers both directions.
    const always = mine.includes(`contact:${targetId}`) || theirs.includes(`contact:${fromId}`);
    const since = [
      ...mine.filter((key) => key.startsWith(`mail:${targetId}@`)),
      ...theirs.filter((key) => key.startsWith(`mail:${fromId}@`)),
    ].map((key) => key.slice(key.lastIndexOf("@") + 1)).sort().at(-1);
    return { always, since };
  }

  /**
   * A message to another conversation (not a lead/subagent pair): Full
   * Access sends; otherwise a standing "always" or an unspent allowance
   * sends, and anything else asks — smart approval's reviewer, else the
   * user. Returns the refusal the agent reads, or null to send. Grants live
   * with the approving conversation's "Allow for this conversation" grants,
   * so they last like those and are cleared with them.
   */
  private async approvePeerMessage(
    from: ManagedSession,
    target: ManagedSession,
    label: string,
    message: string,
    signal: AbortSignal | undefined,
    toolCallId: string,
  ): Promise<string | null> {
    if (from.isFullAccessEffective()) return null;
    const fromId = from.manifest.sessionId;
    const targetId = target.manifest.sessionId;
    // Read-only keeps no conversation-wide grants and honours none, the
    // other side's included: every message is asked one at a time.
    const readOnly = from.mediatesReadOnly();
    const audit = (action: SecurityAuditEntry["action"], detail: string) =>
      from.recordAudit({
        timestamp: new Date().toISOString(),
        toolName: "send_to_agent",
        toolCallId,
        action,
        rule: "peer_message",
        detail: `${targetId}: ${detail}`,
      });
    const { always, since } = this.peerContactGrants(from, targetId, target.getGrants());
    const spent = since
      ? readAgentMail(target.manifest.recordsDir).filter(
          (envelope) => envelope.kind === "message" && envelope.peer && envelope.from === fromId && envelope.at >= since,
        ).length >= PEER_MESSAGE_ALLOWANCE
      : false;
    if (!readOnly) {
      if (always) {
        audit("session-allowance", "always allowed");
        return null;
      }
      if (since && !spent) {
        audit("session-allowance", `within the allowance granted ${since}`);
        return null;
      }
    }
    const allowMessages = () =>
      from.addGrant(`mail:${targetId}@${new Date().toISOString()}`, `mail:${targetId}@`);
    let title = `Message another conversation: ${label} (${targetId})\n${clip(message, 600)}`;
    if (from.isSmartApprovalEffective() && from.approver.canReview) {
      // A reviewer allow grants the allowance, as the user's own would:
      // within it the replies never ask either side (owner 2026-10-13).
      const verdict = await from.approver.review({
        rule: "peer_message",
        toolCallId,
        signal,
        toolName: "send_to_agent",
        input: { agent: targetId, message },
        cwd: from.getWorkspace().primaryDir,
        title,
        entries: from.session.sessionManager.getBranch(),
        readableFile: () => null,
      });
      if (verdict.outcome === "allow") {
        allowMessages();
        return null;
      }
      if (verdict.outcome === "deny") return verdict.text;
      title = `Smart approval unavailable: ${verdict.reason}\n${title}`;
    }
    const ended = await from.approver.ask(
      (dialogTitle, choices, dialog) => from.approvalBridge.uiContext.select(dialogTitle, choices, dialog),
      title,
      readOnly ? [APPROVAL_ALLOW_ONCE, APPROVAL_DENY] : [PEER_ALLOW_MESSAGES, PEER_ALLOW_ALWAYS, APPROVAL_DENY],
      signal,
    );
    if ("stopped" in ended) return "The message was not sent: the run was stopped.";
    if ("timedOut" in ended) {
      audit("blocked", "approval timed out");
      if (spent) {
        // The allowance ran out and nobody answered: the other side should
        // not wait for a reply that cannot come (owner 2026-10-12).
        this.mailDelivery.send({
          at: new Date().toISOString(),
          from: fromId,
          to: targetId,
          kind: "lifecycle",
          event: "undelivered",
          body: `${this.sessionAlias(fromId) ?? fromId} (Session ID ${fromId}) could not send you a message: its allowed messages to you are used up, and the user did not answer the approval in time.`,
        });
      }
      return `The message was not sent: ${ended.timedOut}${
        spent ? ` ${label} was told that your allowed messages are used up.` : ""
      }`;
    }
    const choice = ended.answered;
    if (choice === APPROVAL_ALLOW_ONCE) {
      audit("approved-once", "one message");
      return null;
    }
    if (choice === PEER_ALLOW_MESSAGES) {
      allowMessages();
      audit("approved-session", `${PEER_MESSAGE_ALLOWANCE} messages each way`);
      return null;
    }
    if (choice === PEER_ALLOW_ALWAYS) {
      from.addGrant(`contact:${targetId}`);
      audit("approved-session", "always");
      return null;
    }
    audit("blocked", "declined by the user");
    return "The user declined this message; it was not sent.";
  }

  private async messageSubagent(
    parentSessionId: string,
    childId: string,
    message: string,
    signal?: AbortSignal,
  ): Promise<AgentMessageResult> {
    if (!this.sessions.get(childId)) {
      const parent = this.requireSession(parentSessionId);
      await waitUnlessAborted(this.openSession(childId, parent.selectors), signal);
    }
    signal?.throwIfAborted();
    const child = this.requireSession(childId);
    const details = { sessionId: childId, label: this.sessionAlias(childId) ?? undefined };
    const envelope: AgentMailEnvelope = {
      at: new Date().toISOString(),
      from: parentSessionId,
      to: childId,
      kind: "message",
      body: message,
      delivered: true,
    };
    appendAgentMail(child.manifest.recordsDir, envelope);
    // A branch sharing this subagent is a lead too; name it so the subagent
    // can tell its leads apart.
    const fragment = formatEnvelopeForContext(
      envelope,
      child.subagentParentId === parentSessionId
        ? "lead"
        : `lead ${this.sessionAlias(parentSessionId) ?? parentSessionId}`,
    );
    if (!child.runState.isIdle()) {
      await child.session.steer(fragment);
      return { report: "Delivered: the subagent sees your message at its next step.", details };
    }
    // A message to an idle subagent always acts (owner 2026-08-07: the old
    // opt-in start_turn left messages lying unread — removed).
    if (!this.queuedSubagentIds.has(childId) && !this.activeSubagentDispatches.has(childId)) {
      const started = this.startSubagentRun(childId, fragment, parentSessionId);
      return {
        report: started.status === "queued"
          ? "The subagent is queued; it acts on your message when a slot frees up."
          : started.status === "failed" ? "The subagent could not start." : "The subagent is acting on your message now.",
        details: { ...details, dispatchId: started.id },
      };
    }
    // The message joins the pending dispatch, including during a user retry.
    await child.session.sendCustomMessage(
      {
        customType: "agent-team",
        content: fragment,
        display: true,
        details: { from: parentSessionId },
      },
      { triggerTurn: false },
    );
    return { report: "Queued: the subagent sees your message with its next turn.", details };
  }

  /**
   * Who may read a conversation's history (history tools): this one and its
   * family freely — a branch already carries its parent's history, a
   * subagent is the user's own thread. Any other needs the user: their own
   * words in this conversation name its Session ID, or they approve here
   * (Full Access reads; read-only asks each time). `"*"` = every conversation.
   */
  async authorizeHistory(fromId: string, targetId: string, signal: AbortSignal | undefined, toolCallId: string): Promise<string | null> {
    const from = this.requireSession(fromId);
    const external = targetId.startsWith("external:");
    const all = targetId === "*" || targetId === "external:*";
    if (!all && !external) {
      const summary = readSessionAccessSummary(this.config.dataDir, targetId);
      if (!summary || summary.deletedAt) return `No conversation with Session ID ${targetId}.`;
      if (targetId === fromId || familyMemberIds(this.config.dataDir, fromId).includes(targetId)) return null;
    }
    if (from.isFullAccessEffective()) return null;
    const key = `history:${targetId}`;
    const readOnly = from.mediatesReadOnly();
    if (!readOnly && (from.getGrants().includes(key) || (external && from.getGrants().includes("history:external:*")))) return null;
    const namedTarget = external ? targetId.slice("external:".length) : targetId;
    if (!all && userNamedSessionId(from.session.sessionManager.getBranch(), namedTarget)) return null;
    const audit = (action: SecurityAuditEntry["action"], detail: string) =>
      from.recordAudit({ timestamp: new Date().toISOString(), toolName: "history", toolCallId, action, rule: "history_read", detail: `${targetId}: ${detail}` });
    const title = external
      ? all ? "Search conversations across local apps and Alt Theory" : `Read another app's conversation (${namedTarget})`
      : all
      ? "Search and list all conversations"
      : `Read another conversation: ${this.sessionAlias(targetId) ?? targetId} (${targetId})`;
    const ended = await from.approver.ask(
      (dialogTitle, choices, dialog) => from.approvalBridge.uiContext.select(dialogTitle, choices, dialog),
      title,
      readOnly ? [APPROVAL_ALLOW_ONCE, APPROVAL_DENY] : [APPROVAL_ALLOW_SESSION, APPROVAL_ALLOW_ONCE, APPROVAL_DENY],
      signal,
    );
    if ("stopped" in ended) return "Not read: the run was stopped.";
    if ("timedOut" in ended) {
      audit("blocked", "approval timed out");
      return `Not read: ${ended.timedOut}`;
    }
    if (ended.answered === APPROVAL_ALLOW_ONCE) {
      audit("approved-once", "one read");
      return null;
    }
    if (ended.answered === APPROVAL_ALLOW_SESSION) {
      from.addGrant(key);
      audit("approved-session", "reads allowed for this conversation");
      return null;
    }
    audit("blocked", "declined by the user");
    return all
      ? "The user declined reading other conversations. This conversation and its family stay readable."
      : "The user declined reading that conversation. Ask the user for what you need from it.";
  }

  /** An export lands inside this conversation's working folder, never under read-only. */
  historyExportPath(fromId: string, path: string): string | Error {
    const from = this.requireSession(fromId);
    if (from.mediatesReadOnly()) return new Error("this conversation is read-only.");
    const primaryDir = from.getWorkspace().primaryDir;
    const target = resolve(primaryDir, path);
    if (!target.toLowerCase().endsWith(".md")) return new Error("save_to must name a .md file.");
    if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() ||
      verdict(target, "write", { writable: [{ path: primaryDir, reason: "cwd" }] }).outcome !== "inside") {
      return new Error(`save_to must be inside the working folder ${primaryDir}.`);
    }
    return target;
  }

  /**
   * An exact Session ID wins over a child alias, even if that ID is ineligible.
   * Both tools use this lookup; neither opens or runs a target.
   */
  private agentObserver(fromId: string) {
    const from = this.requireSession(fromId);
    const children = this.subagentChildren(fromId);
    const childIds = new Set(children.map((child) => child.sessionId));
    let received: AgentMailEnvelope[] | undefined;

    return (reference: string): { id: string; isChild: boolean } | null => {
      const needle = reference.trim();
      const summary = readSessionAccessSummary(this.config.dataDir, needle);
      const exact = summary || this.sessions.has(needle) || childIds.has(needle);
      const id = exact ? needle : children.find((child) => child.alias?.toLowerCase() === needle.toLowerCase())?.sessionId;
      if (!id || id === fromId) return null;
      const target = id === needle ? summary : readSessionAccessSummary(this.config.dataDir, id);
      if (target?.deletedAt || (!target && !this.sessions.has(id))) return null;

      if (childIds.has(id)) return { id, isChild: true };
      if (from.isFullAccessEffective() || from.subagentParentId === id ||
          (from.subagentParentId && this.subagentsSpawnedOnPath(id).has(fromId))) {
        return { id, isChild: false };
      }

      const dirs = getSessionDirs(this.config.dataDir, id);
      if (!dirs) return null;
      const hasMessageFrom = (mail: AgentMailEnvelope[], sender: string, recipient: string) =>
        mail.some((entry) => entry.kind === "message" && entry.from === sender && entry.to === recipient);
      received ??= readAgentMail(from.manifest.recordsDir);
      if (hasMessageFrom(received, id, fromId) || hasMessageFrom(readAgentMail(dirs.recordsDir), fromId, id)) {
        return { id, isChild: false };
      }

      if (from.mediatesReadOnly()) return null;
      const theirs = this.sessions.get(id)?.getGrants() ?? readConversationApprovals(dirs.recordsDir).keys;
      const { always, since } = this.peerContactGrants(from, id, theirs);
      // Without a successfully sent message to this target, the allowance is unspent.
      return always || since ? { id, isChild: false } : null;
    };
  }

  async checkAgent(fromId: string, agent: string, verbose: boolean): Promise<string> {
    const target = this.agentObserver(fromId)(agent);
    if (!target) throw new Error(`Cannot check agent "${agent}". Use a subagent name or the Session ID of an agent you can message or have communicated with.`);
    const lines = [this.agentStatusLine(target.id)];
    if (!target.isChild) return lines[0];
    const transcript = readVisibleTranscript(this.config.dataDir, target.id);
    if (verbose) {
      const { rows } = selectRows(transcript, CHECK_AGENT_TAIL);
      lines.push(...viewToLines(rows));
    } else {
      const last = selectRows(transcript, CHECK_AGENT_LAST_OUTPUT).rows[0];
      lines.push(`last output: ${last?.text.trim() || "(the subagent has produced no text answer yet)"}`);
    }
    return lines.join("\n");
  }

  agentToolReferences(fromId: string, tool: string, args: unknown): AgentReference[] {
    const refs = requestedAgentReferences(tool, args);
    if (tool === "spawn_agent") return refs;
    const named = (id: string) => ({ sessionId: id, label: this.sessionAlias(id) ?? id });
    if (tool === "message_parent") {
      const lead = this.subagentReplyTarget(this.requireSession(fromId));
      return lead ? [named(lead)] : [];
    }
    const children = this.subagentChildren(fromId);
    if (tool === "list_agents") return children.map((child) => named(child.sessionId));
    const observe = tool === "check_agent" || tool === "wait_for_agents" ? this.agentObserver(fromId) : undefined;
    if (tool === "wait_for_agents" && !refs.length && observe) {
      return [...this.sessions.keys()].filter((id) => this.agentIsActive(id) && observe(id)).map(named);
    }
    return refs.map((ref) => {
      const needle = ref.label.trim();
      const child = children.find((candidate) => candidate.sessionId === needle)
        ?? children.find((candidate) => candidate.alias?.toLowerCase() === needle.toLowerCase());
      const id = observe ? observe(needle)?.id : child?.sessionId;
      return id ? named(id) : ref;
    });
  }

  async waitForAgents(
    fromId: string,
    agents: string[] | null,
    timeoutS: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const observe = this.agentObserver(fromId);
    const watched = new Set<string>();
    if (agents?.length) {
      for (const agent of agents) {
        const target = observe(agent);
        if (!target) throw new Error(`Cannot wait for agent "${agent}". Use a subagent name or the Session ID of an agent you can message or have communicated with.`);
        watched.add(target.id);
      }
    } else {
      for (const id of this.sessions.keys()) {
        if (this.agentIsActive(id) && observe(id)) watched.add(id);
      }
    }
    if (!watched.size) return "No running agents to wait for.";
    const initiallyActive = [...watched].filter((id) => this.agentIsActive(id));
    const deadline = Date.now() + timeoutS * 1000;
    // Stop cancels this wait without changing any target's run.
    while (
      Date.now() < deadline &&
      initiallyActive.length > 0 &&
      initiallyActive.every((id) => this.agentIsActive(id)) &&
      !signal?.aborted
    ) {
      try {
        await sleep(Math.min(300, Math.max(0, deadline - Date.now())), undefined, { signal });
      } catch (error) {
        if (!signal?.aborted) throw error;
      }
    }
    const lines = [...watched].map((id) => this.agentStatusLine(id));
    if (signal?.aborted) lines.unshift("Wait cut short by the user's stop. Watched agents keep running.");
    return lines.join("\n");
  }

  private cancelQueuedSubagent(childId: string, userStopped = false): boolean {
    if (!this.queuedSubagentIds.delete(childId)) return false;
    const queued = this.subagentQueue.findIndex((entry) => entry.childId === childId);
    if (queued >= 0) this.subagentQueue.splice(queued, 1);
    const dispatch = this.activeSubagentDispatches.get(childId);
    if (dispatch) {
      if (userStopped) this.notifyUserSubagentStop(this.requireSession(childId));
      this.endSubagentDispatch(childId, dispatch.id, "stopped");
    }
    return true;
  }

  async interruptSubagent(
    parentSessionId: string,
    agent: string,
    signal?: AbortSignal,
  ): Promise<string> {
    signal?.throwIfAborted();
    const childId = this.resolveSubagentId(parentSessionId, agent);
    if (this.cancelQueuedSubagent(childId)) {
      return "Removed from the queue before it started. Use send_to_agent to give it a task later.";
    }
    const child = this.sessions.get(childId);
    if (!child || child.runState.isIdle()) {
      return "The subagent is not running; nothing to interrupt.";
    }
    await waitUnlessAborted(this.abort(childId, "interrupt_agent", "lead_abort"), signal);
    return "Interrupted. The subagent's completed work is kept; message it with send_to_agent to continue.";
  }

  private configuredModels(managed: ManagedSession) {
    const runtime = managed.session.modelRuntime;
    return [...runtime.getModels()].filter((model) => runtime.hasConfiguredAuth(model.provider));
  }

  listModels(sessionId: string, query?: string): string {
    const terms = query?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const rows = this.configuredModels(this.requireSession(sessionId)).flatMap((model) => {
      const id = `${model.provider}/${model.id}`;
      const searchable = `${id} ${model.name}`.toLowerCase();
      if (!terms.every((term) => searchable.includes(term))) return [];
      const levels = getSupportedThinkingLevels(model);
      return [levels.length ? `${id} [${levels.join(", ")}]` : id];
    });
    return rows.join("\n") || "No configured models match.";
  }

  async listSubagents(parentSessionId: string): Promise<string> {
    const children = this.subagentChildren(parentSessionId);
    if (children.length === 0) {
      return "No subagents in this conversation. Use spawn_agent to delegate a task.";
    }
    return children
      .map((child) => this.agentStatusLine(child.sessionId))
      .join("\n");
  }

  async messageParent(
    childSessionId: string,
    message: string,
    kind: "update" | "blocker",
  ): Promise<string> {
    const child = this.requireSession(childSessionId);
    const parentId = this.subagentReplyTarget(child);
    if (!parentId) {
      throw new Error("This conversation has no lead conversation to message");
    }
    if (kind !== "update" && kind !== "blocker") {
      throw new Error('Specify kind="update" or kind="blocker".');
    }
    this.mailDelivery.send({
      at: new Date().toISOString(),
      from: childSessionId,
      to: parentId,
      kind: "message",
      event: kind === "blocker" ? "input-requested" : "progress-update",
      body: message,
    }, kind === "update" ? "update" : "message");
    return kind === "blocker"
      ? "Blocker sent to the lead conversation. Continue any work that does not depend on the answer."
      : "Update sent to the lead conversation.";
  }

  /**
   * The subagents a session can address, with their display aliases: its own
   * children plus any subagent whose spawn result sits on its active path — a
   * branch shares the subagents its source spawned before the fork point,
   * because its copied transcript already names them. This is the rule of
   * one step, not a settled boundary (owner 2026-09-29): user-granted access
   * to other conversations' agents is expected to widen it later.
   * Live sessions count too: a just-spawned subagent has no persisted turn
   * yet, so the durable catalog (which filters empty sessions) cannot be the
   * only source.
   */
  canManageSessionCommands(callerSessionId: string, targetSessionId: string): boolean {
    if (callerSessionId === targetSessionId) return true;
    const visited = new Set<string>([callerSessionId]);
    const queue = [callerSessionId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const child of this.subagentChildren(current)) {
        if (child.sessionId === targetSessionId) return true;
        if (!visited.has(child.sessionId)) {
          visited.add(child.sessionId);
          queue.push(child.sessionId);
        }
      }
    }
    return false;
  }

  private subagentChildren(
    parentSessionId: string,
  ): Array<{ sessionId: string; alias: string | null }> {
    const onPath = this.subagentsSpawnedOnPath(parentSessionId);
    const ids = new Set<string>();
    for (const [sessionId, managed] of this.sessions) {
      if (
        managed.subagentParentId === parentSessionId ||
        (managed.subagentParentId && onPath.has(sessionId))
      ) {
        ids.add(sessionId);
      }
    }
    for (const summary of listSessionSummaries(this.config.dataDir).sessions) {
      if (
        summary.forkedFrom?.purpose === "subagent" &&
        !summary.deletedAt &&
        (summary.forkedFrom.sessionId === parentSessionId ||
          onPath.has(summary.sessionId))
      ) {
        ids.add(summary.sessionId);
      }
    }
    return [...ids].map((sessionId) => ({
      sessionId,
      alias: this.sessionAlias(sessionId),
    }));
  }

  /**
   * Session ids named by spawn_agent results on a session's active Pi path;
   * the path survives compaction, so a branch keeps its subagents after one.
   * The id is the result's details; results written before 2026-10-12 carry
   * it only in the report text.
   */
  private subagentsSpawnedOnPath(sessionId: string): Set<string> {
    const ids = new Set<string>();
    const managed = this.sessions.get(sessionId);
    if (!managed) return ids;
    for (const entry of managed.session.sessionManager.getBranch()) {
      const message = (
        entry as {
          message?: { role?: string; toolName?: string; content?: unknown; details?: Partial<SubagentResultDetails> };
        }
      ).message;
      if (message?.role !== "toolResult" || message.toolName !== "spawn_agent") continue;
      const id = message.details?.sessionId ?? spawnedSessionId(contentToText(message.content));
      if (id) ids.add(id);
    }
    return ids;
  }

  private resolveSubagentId(parentSessionId: string, agent: string): string {
    const needle = agent.trim();
    const children = this.subagentChildren(parentSessionId);
    const match =
      children.find((child) => child.sessionId === needle) ??
      children.find(
        (child) => child.alias?.toLowerCase() === needle.toLowerCase(),
      );
    if (!match) {
      throw new Error(
        `Unknown subagent "${agent}". Use list_agents to see this conversation's subagents.`,
      );
    }
    return match.sessionId;
  }

  private sessionAlias(sessionId: string): string | null {
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs) return null;
    try {
      const raw = JSON.parse(
        readFileSync(join(dirs.recordsDir, "ui-alias.json"), "utf-8"),
      ) as { alias?: unknown };
      return typeof raw.alias === "string" ? raw.alias : null;
    } catch {
      return null;
    }
  }

  private agentIsActive(sessionId: string): boolean {
    if (this.queuedSubagentIds.has(sessionId)) return true;
    const managed = this.sessions.get(sessionId);
    return Boolean(managed && !managed.runState.isIdle());
  }

  private agentStatusLine(sessionId: string): string {
    const alias = this.sessionAlias(sessionId) ?? sessionId;
    let status = "idle";
    if (this.queuedSubagentIds.has(sessionId)) {
      status = "queued";
    } else if (this.agentIsActive(sessionId)) {
      status = "running";
    } else {
      const dirs = getSessionDirs(this.config.dataDir, sessionId);
      const latest = dirs
        ? latestRunSnapshots(dirs.recordsDir).at(-1)
        : undefined;
      status = (latest && describeChildOutcome(latest)?.statusWord) ?? "idle";
    }
    return `${alias} (${sessionId}): ${status}`;
  }

  /** Final answer text of a subagent's latest completed turn. */
  /**
   * Start (or queue) a subagent turn. Background subagent turns are capped at
   * SUBAGENT_CONCURRENCY; excess first-runs start FIFO as slots free up.
   */
  private startSubagentRun(
    childId: string,
    prompt: string,
    replyToSessionId: string,
  ): { id: string; status: "started" | "queued" | "failed" } {
    const dispatchId = randomUUID();
    const assignment: MailAssignment = { origin: "subagent-task", replyToSessionId };
    this.activeSubagentDispatches.set(childId, { id: dispatchId, startedAt: null, ...assignment });
    const start = () => {
      this.queuedSubagentIds.delete(childId);
      let handle: RunHandle;
      try {
        handle = this.runPromptWithLineage(this.requireSession(childId), prompt, {
          dispatchId,
        });
      } catch (error) {
        this.failSubagentDispatch(childId, dispatchId, error);
        return false;
      }
      this.runningSubagentRuns += 1;
      void handle.completion
        .catch(() => {})
        .finally(() => {
          this.runningSubagentRuns -= 1;
          this.drainSubagentQueue();
        });
      return true;
    };
    if (this.runningSubagentRuns >= SUBAGENT_CONCURRENCY) {
      this.queuedSubagentIds.add(childId);
      this.subagentQueue.push({ childId, start });
      this.noteActivity(this.requireSession(childId), true);
      return { id: dispatchId, status: "queued" };
    }
    return { id: dispatchId, status: start() ? "started" : "failed" };
  }

  private failSubagentDispatch(sessionId: string, dispatchId: string, error: unknown): void {
    const dispatch = this.activeSubagentDispatches.get(sessionId);
    if (dispatch?.id !== dispatchId) return;
    this.endSubagentDispatch(sessionId, dispatchId, "failed");
    const child = this.sessions.get(sessionId);
    if (!child) return;
    const outcome = describeChildOutcome(
      { status: "failed" },
      { error: "could not start: " + (error instanceof Error ? error.message : String(error)) },
    );
    if (outcome) this.deliverMailOutcome(child, dispatch, outcome);
  }

  private endSubagentDispatch(sessionId: string, dispatchId: string, outcome: SubagentDispatchOutcome): void {
    if (this.activeSubagentDispatches.get(sessionId)?.id !== dispatchId) return;
    this.activeSubagentDispatches.delete(sessionId);
    const managed = this.sessions.get(sessionId);
    if (!managed) return;
    try {
      appendSessionEvent(managed.manifest.recordsDir, {
        sessionId, type: "subagent_dispatch_ended", details: { dispatchId, outcome },
      });
    } catch (error) {
      console.warn("Could not record the end of a subagent dispatch", error);
    }
    this.noteActivity(managed, true, { id: dispatchId, outcome });
  }

  private drainSubagentQueue(): void {
    while (
      this.runningSubagentRuns < SUBAGENT_CONCURRENCY &&
      this.subagentQueue.length > 0
    ) {
      this.subagentQueue.shift()?.start();
    }
  }

  /**
   * Where a subagent can explicitly report with message_parent: the lead that
   * last gave it a task through send_to_agent — a branch sharing the
   * subagent, say — else the lead that spawned it (this step's rule, owner
   * 2026-09-29). Read from the child's own inbox, so it holds across
   * restarts. Mail from the child's own subagents is skipped: those are
   * reports to it, not tasks.
   */
  private subagentReplyTarget(child: ManagedSession): string | null {
    const spawner = child.subagentParentId;
    if (!spawner) return null;
    const childId = child.manifest.sessionId;
    const tasks = readAgentMail(child.manifest.recordsDir).filter(
      (envelope) =>
        envelope.kind === "message" &&
        !envelope.event &&
        !envelope.peer &&
        envelope.from !== "user" &&
        envelope.from !== childId,
    );
    if (tasks.length === 0) return spawner;
    // Listed = alive: a lead in Trash or purged no longer takes replies.
    const listed = new Map(
      listSessionSummaries(this.config.dataDir).sessions.map((summary) => [
        summary.sessionId,
        summary,
      ]),
    );
    for (const envelope of [...tasks].reverse()) {
      const sender = listed.get(envelope.from);
      if (!sender) continue;
      const own =
        sender.forkedFrom?.purpose === "subagent" &&
        sender.forkedFrom.sessionId === childId;
      if (!own) return envelope.from;
    }
    return spawner;
  }

  private notifyUserSubagentStop(child: ManagedSession): void {
    const outcome = describeChildOutcome({ status: "interrupted", interruptionCause: "user_abort" });
    if (outcome) this.queueSubagentNotice(child, outcome);
  }

  private notifyUserSubagentAction(
    child: ManagedSession,
    event: "user-guidance" | "user-retry",
  ): void {
    const action = event === "user-retry"
      ? "The user is retrying this subagent's turn."
      : "The user sent new guidance directly to this subagent and may be adjusting its task.";
    this.queueSubagentNotice(child, {
      event,
      body: `${action} Normally no action is needed from you. Await its subsequent result.`,
    });
  }

  private queueSubagentNotice(
    child: ManagedSession,
    notice: Pick<AgentMailEnvelope, "event" | "cause" | "body">,
  ): void {
    const dispatch = this.activeSubagentDispatches.get(child.manifest.sessionId);
    if (!dispatch) return;
    this.mailDelivery.send({
      at: new Date().toISOString(), from: child.manifest.sessionId, to: dispatch.replyToSessionId,
      kind: "lifecycle", ...notice,
    }, "user-operation");
  }

  private deliverMailOutcome(child: ManagedSession, assignment: MailAssignment, outcome: ChildOutcome): void {
    this.mailDelivery.send({
      at: new Date().toISOString(),
      from: child.manifest.sessionId,
      to: assignment.replyToSessionId,
      kind: "lifecycle",
      event: outcome.event,
      cause: outcome.cause,
      body: outcome.body,
      ...(assignment.origin === "peer-message" && { peer: true }),
    }, "outcome");
  }

  /**
   * Wake-and-deliver (design record, "Wake and delivery"):
   * - receiver running -> steer (seen at its next step boundary);
   * - receiver open and idle -> a notification turn through the normal
   *   run-record path, so lineage stays truthful and a failed wake still
   *   leaves a visible failed-run line;
   * - receiver closed -> the envelope stays undelivered in its durable inbox
   *   and is injected into context on next open (openSession).
   */
  private deliverEnvelope(
    targetSessionId: string,
    envelope: Omit<AgentMailEnvelope, "delivered">,
    wake: boolean,
  ): void {
    const dirs = getSessionDirs(this.config.dataDir, targetSessionId);
    if (!dirs || !existsSync(dirs.recordsDir)) return;
    const target = this.mailClosing ? undefined : this.sessions.get(targetSessionId);
    if (!target) {
      appendAgentMail(dirs.recordsDir, { ...envelope, delivered: false });
      return;
    }
    // ponytail: delivered is recorded before the async steer/turn settles;
    // the envelope itself is durable either way.
    appendAgentMail(dirs.recordsDir, { ...envelope, delivered: true });
    const fragment = formatEnvelopeForContext(
      { ...envelope, delivered: true },
      this.agentMailLabel(envelope, target),
    );
    // A plain Stop also keeps incoming mail in context after clearing Pi's queue.
    const handoff = this.queueJumps.get(targetSessionId);
    const groupStopping = target.runState.isIdle() &&
      [...this.stoppingAgentGroups].some((group) => group.has(targetSessionId));
    if (!wake || this.queuedSubagentIds.has(targetSessionId) || groupStopping ||
      (!handoff && target.runState.state() === "stopping")) {
      void target.session
        .sendCustomMessage(
          { customType: "agent-team", content: fragment, display: true, details: { from: envelope.from, event: envelope.event ?? null } },
          { triggerTurn: false },
        )
        .catch(() => {});
      return;
    }
    if (handoff) {
      handoff.fragments.push(fragment);
      return;
    }
    const assignment: MailAssignment | undefined = envelope.peer && envelope.kind === "message"
      ? { origin: "peer-message", replyToSessionId: envelope.from }
      : undefined;
    void this.deliverWakeMail(target, fragment, assignment);
  }

  private async deliverWakeMail(target: ManagedSession, fragment: string, peerAssignment?: MailAssignment): Promise<void> {
    if (!target.runState.isIdle()) {
      await target.session.steer(fragment).catch(() => {});
      return;
    }
    try {
      const handle = this.runPromptWithLineage(target, fragment, { peerAssignment });
      void handle.completion.catch(() => {});
    } catch (error) {
      if (error instanceof SessionBusyError) {
        await target.session.steer(fragment).catch(() => {});
      } else if (peerAssignment) {
        const outcome = describeChildOutcome({ status: "failed" }, { error: String(error), peer: true });
        if (outcome) this.deliverMailOutcome(target, peerAssignment, outcome);
      }
    }
  }

  private agentMailLabel(
    envelope: Pick<AgentMailEnvelope, "from" | "peer">,
    target: ManagedSession,
  ): string {
    const { from } = envelope;
    if (from === "user" || from === "system") return from;
    if (target.subagentParentId === from) return "lead";
    const alias = this.sessionAlias(from) ?? from;
    // Another conversation: its Session ID is the address to answer with.
    return envelope.peer ? `${alias} (Session ID ${from})` : alias;
  }

  private async createManagedFromExisting(
    sessionId: string,
    fallbackSelectors: SessionSelectors,
  ): Promise<ManagedSession> {
    const root = getSessionRootForRequest(this.config.dataDir, sessionId);
    if (root.status === "invalid") {
      throw new Error(`Invalid session id: ${sessionId}`);
    }
    if (root.status === "missing") {
      throw new Error(`Unknown session id: ${sessionId}`);
    }

    const detail = readSessionDetail(this.config.dataDir, sessionId);
    const sessionDirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!sessionDirs) {
      throw new Error(`Invalid session id: ${sessionId}`);
    }

    const persistedHeader = readV4SessionHeader(sessionDirs.recordsDir);
    if (!detail || (!detail.pi.sessionFile && !(detail.manifest && canRestoreEmptyExternalSession(persistedHeader, sessionDirs.recordsDir)))) {
      throw new Error(`Session cannot be opened because Pi JSONL is missing: ${sessionId}`);
    }
    const effectiveConfig = detail.effectiveConfig;
    const effectiveCustomInstructionRef =
      effectiveConfig?.customInstruction?.ref ?? null;
    const manifestRole = detail.manifest?.rolePreset;
    const persistedRoleFile = manifestRole?.source === "file";
    const savedRoleFileReady = persistedRoleFile &&
      existsSync(join(sessionDirs.recordsDir, ROLE_FILE_SNAPSHOT_NAME));
    const activeRolePresetFromFile = persistedRoleFile && savedRoleFileReady;
    const requestedRoleSlug = activeRolePresetFromFile
      ? null
      : effectiveConfig?.rolePresetSlug ?? manifestRole?.slug ?? null;
    const activeRolePresetSlug = activeRolePresetFromFile
      ? null
      : this.activeOptionalSlug(
          requestedRoleSlug,
          fallbackSelectors.rolePresetSlug,
          (slug) => this.resolveOptionalRolePresetPath(slug),
        );
    const persistedAppContextFile = detail.manifest?.appContext?.source === "file";
    const savedAppContextReady = persistedAppContextFile &&
      existsSync(join(sessionDirs.recordsDir, APP_CONTEXT_SNAPSHOT_NAME));
    const activeAppContextFromFile = persistedAppContextFile && savedAppContextReady;
    const importedWithoutSoul =
      existsSync(join(sessionDirs.recordsDir, "session-import-source.json")) &&
      (effectiveConfig?.soulSlug ?? detail.manifest?.soul?.slug) == null;
    const requestedSoulSlug = importedWithoutSoul
      ? fallbackSelectors.soulSlug
      : effectiveConfig?.soulSlug ?? detail.manifest?.soul?.slug;
    const activeSoulSlug = this.activeOptionalSlug(
      requestedSoulSlug,
      fallbackSelectors.soulSlug,
      (slug) => this.resolveOptionalSoulPath(slug),
    );
    // Pre-release compat policy: assets referenced by old sessions may vanish
    // between alpha builds. Falling back is fine; doing it silently is not —
    // surface every substitution as a resume warning in the conversation.
    const assetWarnings: string[] = [];
    if (persistedAppContextFile && !savedAppContextReady) {
      assetWarnings.push(
        `This conversation's saved ALTTHEORY.md "${detail.manifest?.appContext?.displayName ?? APP_CONTEXT_SNAPSHOT_NAME}" is missing — continuing with the app's default ALTTHEORY.md.`,
      );
    }
    const selectionPlan = readSkillSelectionPlan(sessionDirs.recordsDir);
    if (selectionPlan) {
      for (const input of missingSkillSnapshotInputs(sessionDirs.recordsDir, selectionPlan)) {
        assetWarnings.push(
          `This conversation's saved Skill snapshot for "${input}" is missing — that Skill is unavailable.`,
        );
      }
    }
    if (persistedRoleFile && !savedRoleFileReady) {
      assetWarnings.push(
        `This conversation's saved role file "${manifestRole?.displayName ?? ROLE_FILE_SNAPSHOT_NAME}" is missing — continuing with ${
          activeRolePresetSlug ? `"${activeRolePresetSlug}"` : "no role"
        }.`,
      );
    }
    if (
      typeof requestedRoleSlug === "string" &&
      activeRolePresetSlug !== requestedRoleSlug
    ) {
      assetWarnings.push(
        `This conversation's original role "${requestedRoleSlug}" is not in this build — continuing with ${
          activeRolePresetSlug ? `"${activeRolePresetSlug}"` : "no role"
        }.`,
      );
    }
    if (
      typeof requestedSoulSlug === "string" &&
      activeSoulSlug !== requestedSoulSlug
    ) {
      assetWarnings.push(
        `This conversation's original soul "${requestedSoulSlug}" is not in this build — continuing with ${
          activeSoulSlug ? `"${activeSoulSlug}"` : "no soul"
        }.`,
      );
    }
    const originalDomain =
      effectiveConfig?.kbDomain ??
      detail.manifest?.kb?.domain ??
      detail.manifest?.kbDomain ??
      null;
    const activeDomain =
      originalDomain === KB_DISABLED_DOMAIN
        ? KB_DISABLED_DOMAIN
        : originalDomain && isKnownKbDomain(this.config.kbDir, originalDomain)
          ? originalDomain
          : fallbackSelectors.kbDomain;
    if (originalDomain && activeDomain !== originalDomain) {
      assetWarnings.push(
        `This conversation's original knowledge domain "${originalDomain}" is not in this build — continuing with "${activeDomain}".`,
      );
    }
    const activeInstructionRef = this.activeInstructionRef(
      effectiveCustomInstructionRef ?? detail.manifest?.customInstruction?.ref,
      fallbackSelectors.customInstructionRef,
    );
    const persistedMode = toAltMode(persistedHeader?.mode);
    const subagentConfig = readSubagentConfig(this.config.dataDir).config;

    // Stale-workspace recovery (v1.2.1): the recorded working folder can vanish
    // between sessions (rename / merge / delete). Don't point Pi's cwd at a dead
    // path — open without a workspace and surface a visible notice so the user
    // can re-point (drag onto a folder / folder selector) or continue without.
    // The persisted header is NOT mutated; the old path stays until the user acts.
    const persistedPrimaryDir = persistedHeader?.workspace?.primaryDir ?? null;
    const workspaceMissing =
      !!persistedPrimaryDir &&
      !statSync(persistedPrimaryDir, { throwIfNoEntry: false })?.isDirectory();
    if (workspaceMissing) {
      assetWarnings.push(
        `This conversation's main folder "${persistedPrimaryDir}" no longer exists — continuing without one. Drag the conversation onto a project, or use the folder selector, to keep working there.`,
      );
    }

    const openArgs = {
      ...sessionDirs,
      // Workspace sessions keep their user-chosen primary directory as cwd
      // across reopen (spec §5.1); default sessions keep the data-dir one.
      ...(persistedHeader?.workspace && !workspaceMissing
        ? { sessionCwd: persistedHeader.workspace.primaryDir }
        : {}),
      sessionFile: detail.pi.sessionFile,
      originalManifest: detail.manifest,
      ...this.assemblyArgs({
        sessionId,
        selectors: {
          ...fallbackSelectors,
          soulSlug: activeSoulSlug,
          rolePresetSlug: activeRolePresetSlug,
          rolePresetFromFile: activeRolePresetFromFile,
          appContextFromFile: activeAppContextFromFile,
          customInstructionRef: activeInstructionRef,
          kbDomain: activeDomain,
        },
        workspace: workspaceMissing ? null : persistedHeader?.workspace,
        modelArgs: this.modelArgsFor(persistedHeader?.modelOverride),
        altMode: persistedMode,
        forkPurpose: persistedHeader?.forkedFrom?.purpose ?? null,
        externalOrigin: persistedHeader?.externalOrigin ?? null,
        labToolsEnabled: persistedHeader?.labToolsEnabled,
        fullAccess: persistedHeader?.fullAccess,
        smartApproval: persistedHeader?.smartApproval,
      }),
    };
    // Model-on-resume recovery (v1.2.1 item 2): a per-session model override can
    // point at a model that's since been removed from config — core then throws
    // "Unknown model" and the reopen fails. Don't block: fall back to the default
    // model and surface a visible notice. The stale override stays in the header
    // (not mutated) so if the model returns, a later reopen restores it.
    let result;
    try {
      result = await openAltTheorySession(openArgs);
    } catch (err) {
      const override = persistedHeader?.modelOverride;
      if (!override || !isUnknownModelError(err)) throw err;
      const fallback = this.modelArgsFor(null);
      assetWarnings.push(
        `The model this conversation used (${override.provider}/${override.modelId}) is no longer available — switched to ${
          fallback.modelId ?? "the default model"
        }. Your next message will use it; you can pick another model any time.`,
      );
      const {
        modelProvider: _staleProvider,
        modelId: _staleModel,
        ...openArgsWithoutStaleModel
      } = openArgs;
      result = await openAltTheorySession({
        ...openArgsWithoutStaleModel,
        ...fallback,
      });
    }
    const staleRun = latestRunSnapshots(result.manifest.recordsDir)
      .filter((run) => run.branchId === "main")
      .at(-1);
    const reconciledRuns = reconcileInterruptedRunOnOpen(
      result.session.sessionManager,
      result.manifest.recordsDir,
      "main",
    );
    alignSessionManagerToLatestRun(
      result.session.sessionManager,
      reconciledRuns,
      "latest active run",
    );
    resyncAgentContext(result.session);

    const managed = await this.createManaged({
      ...result,
      selectors: {
        rolePresetSlug: activeRolePresetSlug,
        rolePresetFromFile: activeRolePresetFromFile,
        appContextFromFile: activeAppContextFromFile,
        kbDomain: activeDomain,
        soulSlug: activeSoulSlug,
        customInstructionRef: activeInstructionRef,
      },
      subagentConfig,
      openedFrom: "existing",
      resumeWarnings: [...assetWarnings, ...result.resumeWarnings],
      counters: {
        messageCount: detail.metrics?.messageCount ?? 0,
        toolCallCount: detail.metrics?.toolCallCount ?? 0,
        turnCount: detail.metrics?.turnCount ?? 0,
      },
      transcript: buildTranscriptFromEntries(
        result.session.sessionManager.getBranch(),
      ),
      branchId: "main",
    });
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "session_opened_existing",
      details: {
        requestedSessionId: sessionId,
        kbDomain: activeDomain,
        rolePresetSlug: activeRolePresetSlug,
        ...(activeRolePresetFromFile ? { rolePresetFile: true } : {}),
        soulSlug: activeSoulSlug,
        warningCount: managed.resumeWarnings.length,
      },
    });
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "session_resumed",
      details: {
        model: managed.manifest.model,
        provider: managed.manifest.provider,
      },
    });
    if (managed.resumeWarnings.length > 0) {
      appendSessionEvent(managed.manifest.recordsDir, {
        sessionId: managed.manifest.sessionId,
        type: "resume_warning",
        details: {
          warningCount: managed.resumeWarnings.length,
          warnings: managed.resumeWarnings.join(" | "),
        },
      });
    }
    const fallbackChangedFields = configChangedFields(
      {
        rolePresetSlug: activeRolePresetFromFile
          ? null
          : effectiveConfig?.rolePresetSlug ??
            detail.manifest?.rolePreset?.slug ??
            null,
        rolePresetFromFile: persistedRoleFile,
        kbDomain: originalDomain ?? fallbackSelectors.kbDomain,
        soulSlug:
          effectiveConfig?.soulSlug ?? detail.manifest?.soul?.slug ?? null,
        customInstructionRef:
          effectiveCustomInstructionRef ??
          detail.manifest?.customInstruction?.ref ??
          null,
      },
      managed.selectors,
    );
    if (fallbackChangedFields.length > 0) {
      appendConfigEvent(managed.manifest.recordsDir, {
        sessionId: managed.manifest.sessionId,
        reason: "resume_fallback",
        effective: buildEffectiveConfig(managed.manifest),
        changedFields: fallbackChangedFields,
        warnings: managed.resumeWarnings,
        branchId: managed.branchId,
      });
    }
    // Reconciliation reports to the sender recorded when this run started.
    const reconciled =
      staleRun?.status === "accepted"
        ? reconciledRuns.find((run) => run.runId === staleRun.runId)
        : undefined;
    if (reconciled?.mailAssignment) {
      const assignment = reconciled.mailAssignment;
      const outcome = describeChildOutcome(reconciled, { peer: assignment.origin === "peer-message" });
      if (outcome) this.deliverMailOutcome(managed, assignment, outcome);
    }
    return managed;
  }

  private async createManagedFromExistingWithSelectors(
    sessionId: string,
    selectors: SessionSelectors,
    previous: ManagedSession,
  ): Promise<ManagedSession> {
    const detail = readSessionDetail(this.config.dataDir, sessionId);
    const sessionFile = detail?.pi.sessionFile ?? previous.session.sessionFile;
    if (!sessionFile) {
      throw new Error(
        `Session cannot be reconfigured because Pi JSONL is missing: ${sessionId}`,
      );
    }
    const sessionDirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!sessionDirs) {
      throw new Error(`Invalid session id: ${sessionId}`);
    }

    const activeSessionDirs = {
      ...sessionDirs,
      sessionCwd: previous.manifest.sessionCwd ?? sessionDirs.sessionCwd,
    };
    const persistedMode = previous.getAltMode();
    const replacedHeader = readV4SessionHeader(sessionDirs.recordsDir);
    const subagentConfig = readSubagentConfig(this.config.dataDir).config;
    const result = await openAltTheorySession({
      ...activeSessionDirs,
      sessionFile,
      originalManifest: detail?.manifest ?? previous.manifest,
      ...this.assemblyArgs({
        sessionId: previous.manifest.sessionId,
        selectors,
        workspace: previous.getWorkspace(),
        modelArgs: this.modelArgsFor(replacedHeader?.modelOverride),
        altMode: persistedMode,
        forkPurpose: replacedHeader?.forkedFrom?.purpose ?? null,
        externalOrigin: replacedHeader?.externalOrigin ?? null,
        labToolsEnabled: replacedHeader?.labToolsEnabled,
        fullAccess: replacedHeader?.fullAccess,
        smartApproval: replacedHeader?.smartApproval,
      }),
      overrideSessionCwd: true,
    });
    if (detail) {
      alignSessionManagerToLatestRun(
        result.session.sessionManager,
        latestRunSnapshots(result.manifest.recordsDir),
        "latest active run",
      );
      resyncAgentContext(result.session);
    }

    return await this.createManaged({
      ...result,
      selectors,
      subagentConfig,
      openedFrom: previous.openedFrom,
      resumeWarnings: result.resumeWarnings,
      counters: previous.counters,
      transcript: previous.transcript,
      branchId: previous.branchId,
    });
  }

  private async openManagedRuntime(args: {
    sessionId: string;
    sessionFile: string;
    sessionDirs: SessionDirectories;
    selectors: SessionSelectors;
    originalManifest: AssemblyManifest;
    branchId: string;
    openedFrom: "new" | "existing";
    resumeWarnings: string[];
    counters: SessionCounters;
    transcript: TranscriptMessage[];
    overrideSessionCwd: boolean;
    activeLeafEntryId?: string | null;
    mode?: AltMode;
    workspace?: { primaryDir: string };
    modelOverride?: SessionModelOverride | null;
    /** Fork flows call this before the child's header exists on disk. */
    forkPurpose?: ForkPurpose;
    fullAccess?: boolean;
    smartApproval?: SmartApprovalSetting;
    scopedAuto?: boolean;
    allowInstalls?: boolean;
    extraWritableDirs?: string[];
  }): Promise<ManagedSession> {
    const persistedHeader = readV4SessionHeader(args.sessionDirs.recordsDir);
    const persistedMode = args.mode ?? toAltMode(persistedHeader?.mode);
    const subagentConfig = readSubagentConfig(this.config.dataDir).config;
    const persistedWorkspace = args.workspace ?? persistedHeader?.workspace;
    const modelOverride = args.modelOverride ?? persistedHeader?.modelOverride;
    const result = await openAltTheorySession({
      ...args.sessionDirs,
      // Workspace sessions keep their primary directory as cwd unless the
      // caller forces the data-dir workspace (copy-based forks).
      ...(persistedWorkspace && !args.overrideSessionCwd
        ? { sessionCwd: persistedWorkspace.primaryDir }
        : {}),
      sessionId: args.sessionId,
      sessionFile: args.sessionFile,
      originalManifest: args.originalManifest,
      overrideSessionCwd: args.overrideSessionCwd,
      ...this.assemblyArgs({
        sessionId: args.sessionId,
        selectors: args.selectors,
        workspace: persistedWorkspace,
        modelArgs: this.modelArgsFor(modelOverride),
        altMode: persistedMode,
        forkPurpose: args.forkPurpose ?? persistedHeader?.forkedFrom?.purpose ?? null,
        externalOrigin: persistedHeader?.externalOrigin ?? null,
        labToolsEnabled: persistedHeader?.labToolsEnabled,
        fullAccess: args.fullAccess ?? persistedHeader?.fullAccess,
        smartApproval: args.smartApproval ?? persistedHeader?.smartApproval,
        scopedAuto: args.scopedAuto ?? persistedHeader?.scopedAuto,
        allowInstalls: args.allowInstalls ?? persistedHeader?.allowInstalls,
        extraWritableDirs: args.extraWritableDirs ?? persistedHeader?.extraWritableDirs,
      }),
    });
    if ("activeLeafEntryId" in args) {
      alignSessionManagerLeaf(
        result.session.sessionManager,
        args.activeLeafEntryId ?? null,
        `current Pi leaf for ${args.branchId}`,
      );
      resyncAgentContext(result.session);
    }
    return await this.createManaged({
      ...result,
      selectors: args.selectors,
      subagentConfig,
      openedFrom: args.openedFrom,
      resumeWarnings: args.resumeWarnings,
      counters: args.counters,
      transcript: args.transcript,
      branchId: args.branchId,
      modelOverride,
    });
  }

  private async createManaged(args: {
    session: AgentSession;
    manifest: AssemblyManifest;
    getAltMode: () => AltMode;
    setAltMode: (mode: AltMode) => Promise<void>;
    getActiveOptionalTools: () => string[];
    setOptionalToolsActive: (toolNames: string[], active: boolean) => boolean;
    setKbDomain: ManagedSession["setKbDomain"];
    holdReadOnly: (held: boolean) => void;
    getRuntimeMode: () => RuntimeMode;
    setRuntimeMode: (mode: RuntimeMode) => Promise<void>;
    setNativePiScanAltSkills: (enabled: boolean) => Promise<void>;
    getFullAccess: () => boolean;
    setFullAccess: (enabled: boolean) => void;
    getSmartApproval: () => SmartApprovalSetting;
    setSmartApproval: (value: SmartApprovalSetting) => void;
    getScopedAuto: () => boolean;
    isScopedAutoEffective: () => boolean;
    getAllowInstalls: () => boolean;
    approver: Approver;
    isFullAccessEffective: () => boolean;
    getReadableRoots: () => Root[];
    isSmartApprovalEffective: () => boolean;
    mediatesReadOnly: () => boolean;
    recordAudit: (entry: SecurityAuditEntry) => void;
    getWorkspace: () => { primaryDir: string };
    getGrants: () => string[];
    addGrant: (key: string, replacing?: string) => void;
    selectors: SessionSelectors;
    subagentConfig: SubagentConfig;
    openedFrom: "new" | "existing";
    resumeWarnings: string[];
    counters: SessionCounters;
    transcript: TranscriptMessage[];
    branchId?: string;
    writeManifest?: boolean;
    /** Caller-held override. Fork has no child header yet; reopen falls back to disk. */
    modelOverride?: SessionModelOverride | null;
  }): Promise<ManagedSession> {
    const { modelOverride, writeManifest = true, ...sessionArgs } = args;
    const persistedRuns = latestRunSnapshots(sessionArgs.manifest.recordsDir);
    const approvalBridge = new ApprovalBridge({
      skipRequest: ({ kind, title, message, options }) => {
        const run = managed.unattendedRun;
        if (!run) return false;
        if (!run.humanInput) {
          run.humanInput = { kind, title, message, options };
          // Signal the running Pi call immediately. It settles after this request
          // returns, so awaiting abort here would wait on the dialog itself.
          void this.abort(managed.manifest.sessionId, title, "needs_human_input")
            .catch((error) => console.warn("Could not stop an unattended run:", error));
          this.publish(managed);
        }
        return true;
      },
      onRequest: (request) => {
        this.emitRunPhase(managed, "awaiting-user");
        const event = {
          type: "approval_requested" as const,
          payload: { ...request, sessionId: managed.manifest.sessionId },
        };
        this.emit(managed, event);
        for (const listener of this.approvalListeners) listener(event);
      },
      onResolve: (approvalId, resolution) => {
        const event = {
          type: "approval_resolved",
          payload: {
            sessionId: managed.manifest.sessionId,
            approvalId,
            resolution,
          },
        } as const;
        this.emit(managed, event);
        for (const listener of this.approvalListeners) listener(event);
        this.emitRunPhase(managed, managed.runState.isIdle() ? "idle" : "processing");
      },
      onNotify: (message, level) =>
        this.emit(managed, {
          type: "extension_notice",
          payload: { message, level },
        }),
    });
    const questionBridge = new QuestionBridge(sessionArgs.manifest.sessionId, {
      onRequest: (request) => {
        this.emitRunPhase(managed, "awaiting-user");
        this.emit(managed, { type: "question_requested", payload: request });
      },
      onResolve: (questionId, resolution) => {
        this.emit(managed, {
          type: "question_resolved",
          payload: { sessionId: managed.manifest.sessionId, questionId, resolution },
        });
        this.emitRunPhase(managed, managed.runState.isIdle() ? "idle" : "processing");
      },
    });
    const header = readV4SessionHeader(sessionArgs.manifest.recordsDir);
    const headerForkedFrom = header?.forkedFrom;
    const managed: ManagedSession = {
      ...sessionArgs,
      approvalBridge,
      questionBridge,
      transcriptStamp: null,
      liveRun: null,
      pendingInterruptionCause: null,
      questionChannel: true,
      retractingQueue: false,
      queuedEntries: { steer: [], followUp: [] },
      pendingInterruptSendText: null,
      internalUnsubscribe: () => {},
      runState: new RunState(),
      thinking: { level: args.session.thinkingLevel, source: "model-default" },
      subagentParentId:
        headerForkedFrom?.purpose === "subagent"
          ? headerForkedFrom.sessionId
          : null,
      subagentModelChain: header?.subagentExecution?.modelChain ?? [],
      nextTurnIndex: Math.max(
        1,
        args.counters.turnCount + 1,
        maxCounter(persistedRuns.map((run) => run.turnId), "turn",) + 1,
      ),
      nextRevisionIndex:
        maxCounter(persistedRuns.map((run) => run.revisionId), "rev",) + 1,
      nextRunIndex:
        maxCounter(persistedRuns.map((run) => run.runId), "run",) + 1,
      branchId: args.branchId ?? "main",
      pendingRunWork: null,
      runSettlement: null,
      hold: 0,
      idleSince: Date.now(),
    };
    // Resolve the thinking level against the live model now that both exist.
    // Fork has no child header yet; use the caller-held override first (same
    // object modelArgsFor already used). Reopen still reads the on-disk header.
    this.applyThinking(
      managed,
      (modelOverride ?? header?.modelOverride)
        ? (modelOverride ?? header?.modelOverride)?.thinkingLevel
        : this.resolveRuntimeModelConfig().thinkingLevel ?? this.config.thinkingLevel,
      undefined,
      (modelOverride ?? header?.modelOverride)?.exactThinking,
    );
    if (writeManifest) this.persistManifestModel(managed);
    managed.internalUnsubscribe = managed.session.subscribe((event) =>
      this.handleAgentEvent(managed, event),
    );
    // Approval bridge (spec §5.2): hand Pi extensions a dialog-capable UI
    // context backed by the web UI. Bound before the session is returned so
    // extension mediation is in place before any prompt can run.
    await managed.session.bindExtensions({
      uiContext: approvalBridge.uiContext,
      mode: "rpc",
    });
    return managed;
  }

  private requireLatestActiveCompletedUserRun(
    managed: ManagedSession,
    action: "revise" | "delete",
  ): RunRecord & { userEntryId: string } {
    const allRuns = latestRunSnapshots(managed.manifest.recordsDir).filter(
      (run) => run.branchId === managed.branchId,
    );
    // Entry IDs whose runs are deleted or superseded remain in Pi's persisted tree
    // for evidence, but no longer count as active transcript turns — unless an
    // active run also claims the entry (a break-point retry adopts the failed
    // run's user entry; that turn must stay revisable).
    const activeUserEntryIds = new Set(
      allRuns
        .filter(
          (run) => run.status !== "deleted" && run.status !== "superseded",
        )
        .map((run) => run.userEntryId)
        .filter(Boolean) as string[],
    );
    const inactiveUserEntryIds = new Set(
      (
        allRuns
          .filter((run) => run.status === "deleted" || run.status === "superseded",)
          .map((run) => run.userEntryId)
          .filter(Boolean) as string[]
      ).filter((entryId) => !activeUserEntryIds.has(entryId)),
    );
    const latest = allRuns
      .filter((run) => run.status === "completed" && run.userEntryId)
      .at(-1);
    if (!latest?.userEntryId) {
      throw new Error(`No completed latest user turn is available to ${action}`,);
    }
    const activeUserEntries = managed.session.sessionManager
      .getBranch()
      .filter(
        (entry) =>
          entry.type === "message" &&
          (entry.message as { role?: string }).role === "user" &&
          !inactiveUserEntryIds.has(entry.id),
      );
    if (activeUserEntries.at(-1)?.id !== latest.userEntryId) {
      throw new Error(
        `Only the current latest user turn can be ${action === "revise" ? "revised" : "deleted"}`,
      );
    }
    return latest as RunRecord & { userEntryId: string };
  }

  private async finalizeRunFailure(managed: ManagedSession): Promise<void> {
    let error = managed.session.state.errorMessage;
    if (!error) {
      return;
    }
    try {
      if (await this.tryModelFallback(managed, error)) {
        return;
      }
    } catch (fallbackError) {
      error =
        fallbackError instanceof Error
          ? fallbackError.message
          : String(fallbackError);
      managed.session.state.errorMessage = error;
    }
    appendSessionEvent(managed.manifest.recordsDir, {
      sessionId: managed.manifest.sessionId,
      type: "run_failed",
      details: { error },
    });
    this.emitRunPhase(managed, "error");
    // The run owner emits run_failed after its terminal run mapping is durable,
    // so transcript refresh and recovery actions cannot race an accepted record.
  }

  /** A failed turn recovers only through a subagent's preset model chain. */
  private async tryModelFallback(
    managed: ManagedSession,
    error: string,
  ): Promise<boolean> {
    if (managed.pendingInterruptionCause || !managed.subagentParentId || managed.subagentModelChain.length === 0) {
      return false;
    }
    return this.trySubagentModelFallback(managed, error);
  }

  /**
   * Whether a subagent child has already become alive — produced valid
   * assistant text or executed a tool. Thinking-only output does not count.
   * Derived from the live branch, so a reopened child derives it from its
   * persisted history without extra schema (v1.4.7 initial-spawn gate).
   */
  private subagentHasProducedWork(managed: ManagedSession): boolean {
    for (const entry of managed.session.sessionManager.getBranch()) {
      if (entry.type !== "message") continue;
      const message = entry.message as {
        role?: string;
        content?: unknown;
      };
      if (message.role === "toolResult") return true;
      if (
        message.role === "assistant" &&
        Array.isArray(message.content) &&
        (message.content as Array<{ type?: string; text?: string }>).some(
          (part) =>
            part.type === "text" &&
            typeof part.text === "string" &&
            part.text.trim().length > 0,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  private async trySubagentModelFallback(
    managed: ManagedSession,
    error: string,
  ): Promise<boolean> {
    const current = managed.session.model;
    if (!current) return false;
    // The preset chain exists only to recover an initial spawn whose selected
    // model cannot start the child. Once the child is alive, later turns are
    // ordinary session turns and must not re-enter the chain; a model that is
    // not in the chain is not "before index zero" either.
    if (this.subagentHasProducedWork(managed)) return false;
    const currentIndex = managed.subagentModelChain.findIndex(
      (entry) =>
        entry.provider === current.provider &&
        entry.modelId === current.id &&
        (entry.thinkingLevel === undefined ||
          entry.thinkingLevel === (managed.thinking.chosen ?? managed.thinking.level)),
    );
    if (currentIndex < 0) return false;
    for (
      let index = currentIndex + 1;
      index < managed.subagentModelChain.length;
      index++
    ) {
      const next = managed.subagentModelChain[index];
      const resolved = managed.session.modelRuntime.getModel(
        next.provider,
        next.modelId,
      );
      if (!resolved) continue;
      await this.switchLiveModel(managed, resolved, { ...next });
      if (managed.pendingInterruptionCause) return false;
      appendSessionEvent(managed.manifest.recordsDir, {
        sessionId: managed.manifest.sessionId,
        type: "model_fallback",
        details: {
          fromModel: `${current.provider}/${current.id}`,
          toModel: `${next.provider}/${next.modelId}`,
          thinkingLevel: next.thinkingLevel ?? null,
          ruleId: "subagent-preset",
          error,
        },
      });
      this.emit(managed, {
        type: "extension_notice",
        payload: {
          message: `Subagent fallback: ${current.provider}/${current.id} → ${next.provider}/${next.modelId}${next.thinkingLevel ? `:${next.thinkingLevel}` : ""}.`,
          level: "info",
        },
      });
      await continueAgentTurnAfterModelSwitch(managed.session);
      return true;
    }
    return false;
  }

  private handleAgentEvent(
    managed: ManagedSession,
    event: AgentSessionEvent,
  ): void {
    switch (event.type) {
      case "agent_start":
        this.emitRunPhase(managed, "processing");
        this.emit(managed, {
          type: "snapshot",
          payload: this.snapshot(managed, { status: "running" }),
        });
        break;
      case "message_update": {
        const assistantEvent = event.assistantMessageEvent;
        if (assistantEvent?.type === "thinking_delta") {
          this.emitRunPhase(managed, "thinking");
          this.emit(managed, {
            type: "thinking_delta",
            payload: { text: assistantEvent.delta ?? "" },
          });
        } else if (assistantEvent?.type === "text_delta") {
          this.emit(managed, {
            type: "assistant_delta",
            payload: { text: assistantEvent.delta ?? "" },
          });
        } else if (assistantEvent?.type === "toolcall_start" || assistantEvent?.type === "toolcall_delta") {
          const call = assistantEvent.partial.content[assistantEvent.contentIndex];
          if (call?.type === "toolCall" && call.id && (call.name === "write" || call.name === "edit")) {
            const shown = managed.preparingToolCalls ??= new Set();
            if (!shown.has(call.id)) {
              shown.add(call.id);
              this.emit(managed, {
                type: "tool_started",
                payload: { toolName: call.name, callId: call.id, preparing: true },
              });
            }
          }
        }
        break;
      }
      case "message_end":
        if (this.sessions.get(managed.manifest.sessionId) !== managed) break;
        // Pi writes its own history. Like the app's run records, a persisted
        // message can move the row's display snippet or recent-activity time.
        noteSessionCatalogChange(managed.manifest.recordsDir);
        if (event.message.role === "assistant" &&
          event.message.stopReason !== "error" && event.message.stopReason !== "aborted" &&
          this.recordFailure(managed, null)) {
          this.emit(managed, { type: "session_updated", payload: this.snapshot(managed) });
        }
        break;
      case "tool_execution_start": {
        const args = (event as { args?: unknown }).args;
        const parentToolCallId = (event as { parentToolCallId?: string }).parentToolCallId;
        const nestedArgsPreview = parentToolCallId && !isAgentTool(event.toolName) && args !== undefined
          ? (() => {
              try {
                const raw = JSON.stringify(args) ?? "";
                return raw.length > 200 ? `${raw.slice(0, 197)}...` : raw;
              } catch {
                return undefined;
              }
            })()
          : undefined;
        this.emitRunPhase(managed, "tool");
        this.emit(managed, {
          type: "tool_started",
          payload: {
            toolName: event.toolName,
            callId: event.toolCallId,
            ...(parentToolCallId ? { parentToolCallId } : {}),
            path: extractToolPathFromEvent(event),
            detail: extractToolDetail(event.toolName, args) ?? undefined,
            ...(isAgentTool(event.toolName)
              ? {
                  input: JSON.stringify(args, null, 2),
                  agentRefs: this.agentToolReferences(managed.manifest.sessionId, event.toolName, args),
                }
              : nestedArgsPreview
                ? { input: nestedArgsPreview }
                : {}),
          },
        });
        break;
      }
      case "tool_execution_update": {
        const parentToolCallId = (event as { parentToolCallId?: string }).parentToolCallId;
        this.emit(managed, {
          type: "tool_updated",
          payload: {
            callId: event.toolCallId,
            ...(parentToolCallId ? { parentToolCallId } : {}),
            text: lastOutputLine(event.partialResult),
          },
        });
        break;
      }
      case "tool_execution_end": {
        managed.counters.toolCallCount++;
        const parentToolCallId = (event as { parentToolCallId?: string }).parentToolCallId;
        const text = contentToText(event.result.content);
        const shellFailure = classifyShellFailure(event.toolName, event.isError, text);
        const subagentAction = !event.isError
          ? subagentActionFromResult(event.toolName, event.result.details, text) : undefined;
        const agentRefs = !event.isError ? agentReferencesFromResult(event.toolName, event.result.details, text) : [];
        const nestedCalls = nestedCallsFromDetails(event.result.details, (callId) =>
          this.backgroundCommands.findByToolCallId(callId)?.id,
        );
        const backgroundCommandId = backgroundCommandIdFromDetails(event.result.details);
        const output = isAgentTool(event.toolName)
          ? text
          : parentToolCallId && event.isError && text
            ? (text.length > 500 ? `${text.slice(0, 497)}...` : text)
            : undefined;
        const question = event.toolName === "ask_questions"
          ? questionCardFromDetails(event.result.details)
          : undefined;
        this.emit(managed, {
          type: "tool_finished",
          payload: { callId: event.toolCallId,
            ...(parentToolCallId ? { parentToolCallId } : {}),
            success: !event.isError,
            ...(shellFailure ? { shellFailure } : {}),
            ...(output !== undefined ? { output } : {}),
            approval: approvalFromResult(event.result.details, event.isError, text),
            ...(subagentAction ? { subagentAction } : {}),
            ...(agentRefs.length ? { agentRefs } : {}),
            ...(nestedCalls?.length ? { nestedCalls } : {}),
            ...(backgroundCommandId ? { backgroundCommandId } : {}),
            ...(question ? { question } : {}),
          },
        });
        if (!parentToolCallId && !managed.runState.isIdle()) {
          this.emitRunPhase(managed, "processing");
        }
        break;
      }
      case "auto_retry_start":
        // Pi is waiting out a transient provider error before resuming the
        // turn from the last completed step. Completed tool calls stay in
        // context; only the dropped stream's partial message is regenerated.
        // Pi emits this before removing that assistant from state, so its
        // trailing message is still readable here — whether it had visible
        // text is the difference between a claimable loss and silence.
        this.emitRunPhase(managed, "retrying", {
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          delayMs: event.delayMs,
          droppedPartialText: trailingAssistantHasText(managed),
        });
        break;
      case "compaction_start":
        this.emitRunPhase(managed, "compacting");
        break;
      case "compaction_end": {
        // Compaction events are the state authority (manual, threshold,
        // overflow). Only a completed, non-aborted boundary (result present)
        // is published; an aborted or failed compaction left no boundary.
        if (!event.aborted && !event.errorMessage && event.result) {
          this.publishCompactionBoundary(managed);
        }
        // The run is not over: Pi either retries the turn or hands control
        // back to the prompt call, whose settle() says idle.
        this.emitRunPhase(managed, "processing");
        break;
      }
      case "queue_update": {
        const next = {
          steering: event.steering.filter(isUserQueueText),
          followUp: event.followUp.filter(isUserQueueText),
        };
        managed.runState.queue = next;
        // abort() clears the queue itself and reports the restored texts.
        if (managed.runState.state() === "stopping") break;
        // A retract passes through an empty queue on its way back: nothing
        // was delivered and no half-torn-down queue reaches the client.
        if (managed.retractingQueue) break;
        // Disappearance from the queue proves nothing (retract and Stop also
        // remove entries), so this event only mirrors the cards. The
        // delivery bubble is the queued user message_start below.
        this.emit(managed, { type: "queue_updated", payload: next });
        break;
      }
      case "message_start": {
        if (event.message.role === "assistant") managed.preparingToolCalls?.clear();
        // The one true delivery signal for a queued message (WP part 2,
        // 2026-09-13): Pi started a user turn with it. Only texts still
        // tracked as queued count — normal sends and already-retracted or
        // Stop-cleared texts have no entry and raise no bubble.
        if ((event.message as { role?: string }).role !== "user") break;
        const text = contentToText(
          (event.message as { content?: unknown }).content,
        );
        if (managed.pendingInterruptSendText === text) {
          managed.pendingInterruptSendText = null;
          this.emit(managed, { type: "user_steered", payload: { text } });
        } else {
          const queued = this.takeDeliveredQueuedEntry(managed, text);
          if (queued) {
            // A queued message becomes active when Pi consumes it, not when it
            // was queued: apply its guidance choice to this and later calls.
            if (queued.guidance !== undefined) {
              this.proactiveGuidanceBySession.set(
                managed.manifest.sessionId,
                queued.guidance === true,
              );
            }
            this.emit(managed, { type: "user_steered", payload: { text } });
          }
        }
        break;
      }
      case "thinking_level_changed":
        // Pi clamped (or otherwise moved) the level behind our back: keep the
        // user's choice, report the level in use.
        if (event.level !== managed.thinking.level) {
          managed.thinking = {
            chosen: managed.thinking.chosen ?? managed.thinking.level,
            level: event.level,
            source: "clamped",
          };
          managed.manifest.effectiveThinking = managed.thinking;
          this.persistManifestModel(managed);
          this.emit(managed, { type: "session_updated", payload: this.snapshot(managed) });
        }
        break;
      case "agent_end": {
        if (event.willRetry) {
          // Pi auto-retries this error and emits another agent_end afterwards;
          // finalizing now would double-handle the failure.
          break;
        }
        const error = managed.session.state.errorMessage;
        if (error) {
          const pending = this.finalizeRunFailure(managed);
          managed.pendingRunWork = pending;
          void pending.catch(() => {});
        } else {
          this.syncManifestModelFromSession(managed);
          managed.counters.turnCount++;
          this.persistMetrics(managed);
          appendSessionEvent(managed.manifest.recordsDir, {
            sessionId: managed.manifest.sessionId,
            type: "run_completed",
            details: {
              turnCount: managed.counters.turnCount,
              toolCallCount: managed.counters.toolCallCount,
            },
          });
          // Not the end of the turn: Pi's post-turn compaction check and any
          // queued continuation still run. finishRun() reports completion.
        }
        break;
      }
    }
  }

  private emitRunPhase(
    managed: ManagedSession,
    phase:
      | "connecting"
      | "processing"
      | "thinking"
      | "tool"
      | "compacting"
      | "retrying"
      | "awaiting-user"
      | "idle"
      | "error",
    retry?: {
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      droppedPartialText?: boolean;
    },
  ): void {
    // Thinking deltas would otherwise send one per token (perf plan WP 1.4).
    // Only a repeat with nothing but thinking in between is dropped: other
    // events move the client's activity (text, tools, transcript resets).
    if (!retry && managed.lastRunPhase === phase) return;
    managed.lastRunPhase = phase;
    this.emit(managed, {
      type: "run_phase",
      payload: retry ? { phase, retry } : { phase },
    });
  }

  private emit(managed: ManagedSession, event: SessionServiceEvent): void {
    if (event.type !== "run_phase" && event.type !== "thinking_delta") {
      managed.lastRunPhase = undefined;
    }
    // Late-joiner replay: every event of the in-flight turn passes through
    // here, so this one intercept keeps the buffer complete by construction.
    if (event.type === "run_completed" || event.type === "run_failed") {
      managed.liveRun = null;
    } else if (managed.liveRun) {
      appendLiveRunEvent(managed.liveRun, event);
    }
    // Only the instance that owns the conversation now speaks for it; a
    // replaced instance's trailing events are dropped.
    const sessionId = managed.manifest.sessionId;
    if (this.sessions.get(sessionId) !== managed) return;
    for (const listener of this.listeners.get(sessionId) ?? []) {
      listener(event);
    }
    if (ACTIVITY_EVENTS.has(event.type)) this.noteActivity(managed);
  }

  /** The in-flight turn's prompt + buffered stream, for attach replay. */
  getLiveRun(sessionId: string): LiveRun | null {
    const managed = this.sessions.get(sessionId);
    if (!managed || !managed.liveRun) return null;
    if (managed.runState.isIdle()) return null;
    return managed.liveRun;
  }

  private snapshot(
    managed: ManagedSession,
    overrides?: Partial<SessionSnapshot>,
  ): SessionSnapshot {
    const header = readV4SessionHeader(managed.manifest.recordsDir);
    const jumping = this.queueJumps.get(managed.manifest.sessionId)?.text;
    const roleFile = roleFileInfoOf(managed.manifest);
    const savedRoleFile = this.savedRoleFileInfo(managed.manifest.recordsDir);
    return {
      sessionId: managed.manifest.sessionId,
      status: managed.runState.state(),
      pending: managed.runState.pendingChanges(),
      thinking: managed.thinking,
      queue: jumping ? { ...managed.runState.queue, jumping } : managed.runState.queue,
      currentDomain: managed.selectors.kbDomain,
      rolePresetSlug: managed.selectors.rolePresetSlug,
      ...(roleFile ? { rolePresetFile: roleFile } : {}),
      ...(savedRoleFile ? { savedRolePresetFile: savedRoleFile } : {}),
      soulSlug: managed.selectors.soulSlug,
      customInstructionRef: managed.selectors.customInstructionRef ?? null,
      mode: managed.getAltMode(),
      fullAccess: managed.getFullAccess(),
      smartApproval: managed.getSmartApproval(),
      modelOverride: header?.modelOverride ?? null,
      currentModel: managed.session.model && !isNoModelPlaceholder(managed.session.model)
        ? {
            provider: managed.session.model.provider,
            modelId: managed.session.model.id,
          }
        : undefined,
      externalOrigin: header?.externalOrigin,
      workspace: managed.getWorkspace(),
      workspacePrimaryDir: header?.workspace?.primaryDir ?? null,
      openedFrom: managed.openedFrom,
      resumeWarnings: managed.resumeWarnings,
      messageCount: managed.counters.messageCount,
      recovery: this.latestRecoveryState(managed),
      lastFailure: header?.lastFailure ?? null,
      backgroundCommands: this.backgroundCommands.list(managed.manifest.sessionId),
      scheduledMessages: this.scheduledMessagesProvider?.(managed.manifest.sessionId) ?? [],
      ...overrides,
    };
  }

  private latestRecoveryState(managed: ManagedSession): TurnRecovery | null {
    if (!managed.runState.isIdle()) return null;
    const latest = this.latestContinuableRun(managed);
    if (!latest) return null;
    const outcome = runOutcome(latest);
    if (outcome !== "interrupted" && outcome !== "failed") return null;
    const interruptionCause = runInterruptionCause(latest);
    return {
      outcome,
      interruptionCause,
      userEntryId: latest.userEntryId,
      canContinue: true,
      canRetryFromStart: true,
    };
  }

  private buildMetrics(managed: ManagedSession): SessionMetrics {
    return buildSessionMetrics(managed.session, managed.counters);
  }

  private persistMetrics(managed: ManagedSession): SessionMetrics {
    const metrics = this.buildMetrics(managed);
    persistSessionMetrics(managed.manifest.recordsDir, metrics);
    return metrics;
  }

  private hasSessionHistory(managed: ManagedSession): boolean {
    try {
      const context = managed.session.sessionManager.buildSessionContext();
      return Array.isArray(context.messages) && context.messages.length > 0;
    } catch {
      return Boolean(
        managed.session.sessionFile && existsSync(managed.session.sessionFile),
      );
    }
  }

  private async disposeManaged(managed: ManagedSession): Promise<void> {
    managed.questionBridge.cancelAll();
    managed.internalUnsubscribe();
    managed.approvalBridge.disposeAll();
    if (managed.session.isStreaming) {
      await managed.session.abort();
    }
    managed.session.dispose();
  }

  private requireSession(sessionId: string): ManagedSession {
    const managed = this.sessions.get(sessionId);
    if (!managed) {
      throw new Error(`Unknown managed session: ${sessionId}`);
    }
    return managed;
  }


  private resolveOptionalRolePresetPath(slug: string | null): string | null {
    if (!slug) return null;
    const path = resolveRolePresetSlug(this.config.rolePresetsDir, slug);
    if (!path) {
      throw new Error(`Unknown role preset slug: ${slug}`);
    }
    return path;
  }

  private resolveRoleFileForAssembly(sessionId: string) {
    const dirs = getSessionDirs(this.config.dataDir, sessionId);
    if (!dirs) throw new Error(`Invalid session id: ${sessionId}`);
    const snapshotPath = join(dirs.recordsDir, ROLE_FILE_SNAPSHOT_NAME);
    if (!existsSync(snapshotPath)) {
      throw new Error("The saved role file for this conversation is missing.");
    }
    const meta = readRoleFileMeta(dirs.recordsDir);
    return {
      path: snapshotPath,
      displayName: meta?.displayName ?? ROLE_FILE_SNAPSHOT_NAME,
      originPath: meta?.originPath ?? null,
    };
  }

  private writeRoleFileSnapshot(recordsDir: string, sourcePath: string): void {
    const resolved = resolve(sourcePath);
    const stats = statSync(resolved, { throwIfNoEntry: false });
    if (!stats?.isFile()) throw new Error(`Role file not found: ${resolved}`);
    const content = readFileSync(resolved);
    if (!content.toString("utf-8").trim()) {
      throw new Error(`Role file is empty: ${resolved}`);
    }
    writeFileSync(join(recordsDir, ROLE_FILE_SNAPSHOT_NAME), content);
    writeJsonAtomic(join(recordsDir, ROLE_FILE_META_NAME), {
      schemaVersion: 1,
      displayName: basename(resolved),
      originPath: resolved,
      sha256: createHash("sha256").update(content).digest("hex"),
      importedAt: new Date().toISOString(),
    });
  }

  private savedRoleFileInfo(recordsDir: string): RolePresetFileInfo | null {
    const snapshotPath = join(recordsDir, ROLE_FILE_SNAPSHOT_NAME);
    if (!existsSync(snapshotPath)) return null;
    const meta = readRoleFileMeta(recordsDir);
    if (!meta) return null;
    return {
      displayName: meta.displayName,
      sha256: meta.sha256,
      path: ROLE_FILE_SNAPSHOT_NAME,
    };
  }

  private copyRoleFileSnapshot(fromRecordsDir: string, toRecordsDir: string): void {
    const snapshotPath = join(fromRecordsDir, ROLE_FILE_SNAPSHOT_NAME);
    if (!existsSync(snapshotPath)) return;
    writeFileSync(join(toRecordsDir, ROLE_FILE_SNAPSHOT_NAME), readFileSync(snapshotPath));
    const metaPath = join(fromRecordsDir, ROLE_FILE_META_NAME);
    if (existsSync(metaPath)) {
      writeFileSync(join(toRecordsDir, ROLE_FILE_META_NAME), readFileSync(metaPath));
    }
  }

  private resolveOptionalSoulPath(slug: string | null): string | null {
    if (!slug) return null;
    const path = resolveSoulSlug(
      this.config.soulDir,
      slug,
      this.config.legacySoulPath,
    );
    if (!path) {
      throw new Error(`Unknown soul slug: ${slug}`);
    }
    return path;
  }

  private resolveOptionalInstruction(ref: string | null | undefined) {
    return ref
      ? loadInstructionAsset(
          this.config.instructionsDir ??
            this.config.assetPaths.instructionsDir ??
            `${this.config.assetPaths.rootDir}/instructions`,
          ref,
        )
      : null;
  }

  private activeInstructionRef(
    original: string | null | undefined,
    fallback: string | null | undefined,
  ): string | null {
    if (original === null) return null;
    if (original) {
      try {
        this.resolveOptionalInstruction(original);
        return original;
      } catch {
        // Fall through to the current selector fallback.
      }
    }
    return fallback ?? null;
  }

  private activeOptionalSlug(
    original: string | null | undefined,
    fallback: string | null,
    resolvePath: (slug: string | null) => string | null,
  ): string | null {
    if (original === null) return null;
    if (typeof original === "string") {
      try {
        if (resolvePath(original)) return original;
      } catch {
        // Fall through to the current selector fallback.
      }
    }
    return fallback;
  }
}

/** Turn Pi's persisted expanded skill body back into the invocation it came from. */
export function retryPromptFromStoredUserContent(content: string): string {
  const trimmed = content.trim();
  const skill = trimmed.match(
    /^<skill\b[^>]*\bname="([^"]+)"[^>]*>[\s\S]*?<\/skill>\s*([\s\S]*)$/,
  );
  if (!skill) return trimmed;
  const args = skill[2].trim();
  return `/skill:${skill[1]}${args ? ` ${args}` : ""}`;
}

/** Keep the invocation editable while Pi expands its body for the model. */
export function displayUserTextFromPrompt(prompt: string): string | null {
  return retryPromptFromStoredUserContent(prompt).trim() || null;
}

/** check_agent's view of a subagent: its last six rows, 300 characters each. */
const CHECK_AGENT_TAIL: ViewSelection = {
  range: { last: 6 },
  kinds: ["user", "assistant", "tool", "toolResult", "mail", "system"],
  maxChars: { user: 300, assistant: 300, toolResult: 300, mail: 300, system: 300 },
};
/** check_agent's short answer: the subagent's last answer text, 800 characters. */
const CHECK_AGENT_LAST_OUTPUT: ViewSelection = {
  range: { last: 1 },
  kinds: ["assistant"],
  maxChars: { assistant: 800 },
};

/** The user's own words on this branch name `sessionId` (whole ID; mail and tool output do not count). */
function userNamedSessionId(entries: unknown[], sessionId: string): boolean {
  const named = new RegExp(`(?<![\\w-])${sessionId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
  return buildTranscriptFromEntries(entries).some((row) => row.role === "user" && named.test(row.text));
}

function clip(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}

function formatCounter(prefix: string, value: number): string {
  return `${prefix}-${String(value).padStart(6, "0")}`;
}

function maxCounter(values: string[], prefix: string): number {
  return values.reduce((max, value) => {
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(value);
    return match ? Math.max(max, Number.parseInt(match[1], 10)) : max;
  }, 0);
}

function runRecordBody(
  record: RunRecord,
): Omit<RunRecord, "schemaVersion" | "recordType" | "status"> {
  const {
    schemaVersion: _schemaVersion,
    recordType: _recordType,
    status: _status,
    ...body
  } = record;
  return body;
}

type ReopenSessionEntry = {
  id: string;
  type?: string;
  timestamp?: string | number;
  message?: { role?: string; timestamp?: string | number };
};

/**
 * A process crash can leave a run at `accepted` after Pi has already flushed
 * part of that turn to its append-only JSONL. Reconcile that durable tail
 * before run-based leaf alignment; otherwise reopen deliberately rewinds to
 * the previous terminal run and hides completed work from the transcript and
 * the next model call.
 */
function reconcileInterruptedRunOnOpen(
  sessionManager: { getBranch(): ReadonlyArray<ReopenSessionEntry> },
  recordsDir: string,
  branchId: string,
  completedAt = new Date().toISOString(),
): RunRecord[] {
  const latestRuns = latestRunSnapshots(recordsDir);
  const stale = latestRuns
    .filter((run) => run.branchId === branchId)
    .at(-1);
  if (stale?.status !== "accepted") return latestRuns;

  const branch = sessionManager.getBranch();
  const previousRuns = latestRuns.filter((run) => run.runId !== stale.runId);
  const anchorIds = [
    ...[...stale.assistantEntryIds].reverse(),
    stale.userEntryId,
    latestActiveLeafEntryId(previousRuns),
  ].filter((value): value is string => Boolean(value));
  const anchorIndex = Math.max(
    -1,
    ...anchorIds.map((id) => branch.findIndex((entry) => entry.id === id)),
  );
  const acceptedAtMs = Date.parse(stale.acceptedAt);
  const appended =
    anchorIndex >= 0
      ? branch.slice(anchorIndex + 1)
      : branch.filter((entry) => {
          const timestamp = entry.timestamp ?? entry.message?.timestamp;
          const value =
            typeof timestamp === "number"
              ? timestamp
              : typeof timestamp === "string"
                ? Date.parse(timestamp)
                : Number.NaN;
          return Number.isFinite(value) && value >= acceptedAtMs - 1_000;
        });
  const userEntryId =
    stale.userEntryId ??
    appended.find(
      (entry) => entry.type === "message" && entry.message?.role === "user",
    )?.id ??
    null;
  const assistantEntryIds = [
    ...new Set([
      ...stale.assistantEntryIds,
      ...appended
        .filter(
          (entry) =>
            entry.type === "message" && entry.message?.role === "assistant",
        )
        .map((entry) => entry.id),
    ]),
  ];

  appendRunRecord(recordsDir, {
    ...runRecordBody(stale),
    status: "interrupted",
    interruptionCause: "process_exit",
    userEntryId,
    assistantEntryIds,
    completedAt,
  });
  return latestRunSnapshots(recordsDir);
}

/**
 * Pi's own tree navigation always follows `branch()` with a rebuild of
 * `agent.state.messages` from the new leaf path. Alt must do the same after
 * every branch/resetLeaf/leaf-align on a LIVE session, or the model keeps
 * receiving the pre-branch context (stale edited/deleted turns).
 */
/** After moving the Pi leaf, bring the session's live context to the new
 *  leaf (Pi 0.87 builds requests from the file, but a continue or the next
 *  prompt starts from this live state). */
function resyncAgentContext(session: { refreshContext(): void }): void {
  session.refreshContext();
}

function alignSessionManagerLeaf(
  sessionManager: {
    branch(entryId: string): void;
    getEntry(entryId: string): unknown;
    getEntries(): ReadonlyArray<unknown>;
    getLeafId(): string | null;
    resetLeaf(): void;
  },
  activeLeafEntryId: string | null,
  context: string,
): void {
  if (!activeLeafEntryId) {
    sessionManager.resetLeaf();
    return;
  }
  if (!sessionManager.getEntry(activeLeafEntryId)) {
    throw new Error(
      `Cannot restore ${context}: active leaf is missing from Pi history`,
    );
  }
  sessionManager.branch(activeLeafEntryId);
  extendLeafPastRunRecords(sessionManager);
}

function alignSessionManagerToLatestRun(
  sessionManager: {
    branch(entryId: string): void;
    getEntry(entryId: string): unknown;
    getEntries(): ReadonlyArray<unknown>;
    getLeafId(): string | null;
    resetLeaf(): void;
  },
  latestRuns: RunRecord[],
  context: string,
): void {
  // Imported sessions have valid Pi history before Alt Theory has produced a
  // run record. SessionManager.open() already points at that history's final
  // entry. A failed/aborted first run has no active entry mapping either, so
  // it must not be mistaken for an intentional deletion that resets history.
  if (latestRuns.length === 0) return;
  const activeLeafEntryId = latestActiveLeafEntryId(latestRuns);
  if (
    !activeLeafEntryId &&
    !latestRuns.some((run) => run.status === "deleted")
  ) {
    return;
  }
  alignSessionManagerLeaf(
    sessionManager,
    activeLeafEntryId,
    context,
  );
}

interface RoleFileMeta {
  displayName: string;
  originPath: string | null;
  sha256: string | null;
}

function readRoleFileMeta(recordsDir: string): RoleFileMeta | null {
  try {
    const parsed = JSON.parse(
      readFileSync(join(recordsDir, ROLE_FILE_META_NAME), "utf-8"),
    ) as Partial<RoleFileMeta> & { schemaVersion?: unknown };
    if (!parsed || typeof parsed.displayName !== "string" || !parsed.displayName.trim()) return null;
    return {
      displayName: parsed.displayName,
      originPath: typeof parsed.originPath === "string" ? parsed.originPath : null,
      sha256: typeof parsed.sha256 === "string" ? parsed.sha256 : null,
    };
  } catch {
    return null;
  }
}

function configChangedFields(
  before: SessionSelectors,
  after: SessionSelectors,
): string[] {
  const fields: string[] = [];
  if (before.kbDomain !== after.kbDomain) fields.push("kbDomain");
  if (before.rolePresetSlug !== after.rolePresetSlug) {
    fields.push("rolePresetSlug");
  }
  if (Boolean(before.rolePresetFromFile) !== Boolean(after.rolePresetFromFile)) {
    fields.push("rolePresetFile");
  }
  if (before.soulSlug !== after.soulSlug) fields.push("soulSlug");
  if (
    (before.customInstructionRef ?? null) !==
    (after.customInstructionRef ?? null)
  ) {
    fields.push("customInstructionRef");
  }
  return fields;
}

/**
 * The last non-empty line of a tool's partial result (Pi's bash tool sends
 * the accumulated output snapshot, already throttled) — the one line a
 * running command row can show.
 */
function lastOutputLine(partialResult: unknown): string | undefined {
  const content = (partialResult as { content?: unknown })?.content;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .map((part) => (part as { type?: string; text?: string })?.type === "text" ? (part as { text?: string }).text ?? "" : "")
    .join("");
  const line = text.trimEnd().split("\n").pop()?.trim();
  return line ? line.slice(0, 200) : undefined;
}

function extractToolPathFromEvent(event: AgentSessionEvent): string | null {
  return extractToolPath((event as { args?: unknown }).args);
}

/** Whether a session cwd lives inside the app data dir (a managed session
 * workspace) as opposed to a user project directory (spec §5.1 primary). */
function isInsideDataDir(dataDir: string, target: string): boolean {
  return isPathInside(dataDir, target);
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

/** Build ImageContent blocks from staged attachment paths (v1.2.1 D). Returns
 *  [] unless the model declares image input — a text-only model keeps only the
 *  filename mention in the prompt, so nothing hard-fails. Non-image files and
 *  unreadable paths are skipped (they remain text mentions). */
export function imageAttachmentsFor(
  paths: string[] | undefined,
  model: Model<any> | undefined,
): ImageContent[] {
  if (!paths?.length || !model?.input?.includes("image")) return [];
  const out: ImageContent[] = [];
  for (const path of paths) {
    const mimeType = IMAGE_MIME_BY_EXT[extname(path).toLowerCase()];
    if (!mimeType) continue;
    try {
      out.push({ type: "image", data: readFileSync(path).toString("base64"), mimeType, });
    } catch {
      // Unreadable (e.g. deleted) — leave it as the text mention.
    }
  }
  return out;
}

/** True when core rejected the requested model as unresolvable (removed from
 *  config). Matches the message thrown by createAltTheorySession. */
export function isUnknownModelError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("Unknown model");
}

// --- Auto-title helpers (v1.2.1) -------------------------------------------

/** The auto-title request: a bare completion, no app system prompt, no tools. */
function titlePrompt(firstUser: string): string {
  return (
    "Give a short title for a conversation that begins with " +
    "the message below. Reply in the same language as the message. " +
    "Use 8–12 characters for a Chinese title, or 4–6 words and at most 40 characters for an English title. " +
    "Reply with only the title — no quotes, no trailing punctuation.\n\n" +
    firstUser.slice(0, 2000)
  );
}

/** First genuine user message text; skill invocations strip to empty and are
 *  skipped so a title is never built from a skill wrapper. */
function firstUserMessageText(entries: unknown[]): string {
  for (const entry of entries) {
    const e = entry as {
      type?: string;
      message?: { role?: string; content?: unknown };
    };
    if (e.type !== "message" || e.message?.role !== "user") continue;
    const text = stripSkillWrapper(contentToText(e.message.content)).trim();
    if (text) return text;
  }
  return "";
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === "string"
          ? part
          : part && typeof part === "object" && "text" in part
            ? String((part as { text?: unknown }).text ?? "")
            : "",
      )
      .filter(Boolean)
      .join("\n");
  }
  if (content && typeof content === "object" && "text" in content) {
    return String((content as { text?: unknown }).text ?? "");
  }
  return "";
}

/** Normalize the model's automatic title. User-chosen names do not pass through here. */
export function cleanTitle(raw: string): string | null {
  let t = (raw.split(/\r?\n/)[0] ?? "").trim();
  t = t
    .replace(/^["'“”\s]+/, "")
    .replace(/["'“”.\s]+$/, "")
    .trim();
  if (!t) return null;
  if (/\p{Script=Han}/u.test(t) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(t)) {
    return Array.from(t).slice(0, 12).join("").trim();
  }
  const latin = /\p{Script=Latin}/u.test(t) &&
    !/[^\P{L}\p{Script=Latin}]/u.test(t);
  const words = t.split(/\s+/);
  const wordLimit = latin ? 6 : 8;
  if (words.length > wordLimit) t = words.slice(0, wordLimit).join(" ");
  t = Array.from(t).slice(0, latin ? 40 : 60).join("").trimEnd();
  return t || null;
}
