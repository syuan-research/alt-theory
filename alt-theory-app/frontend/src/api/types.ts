import type { AgentReference } from "../../../shared/agent-tool-inspection";
import type { RolePresetFileInfo } from "../../../shared/role-file";

export interface AppInfoResponse {
  app: {
    runtimeMode: RuntimeMode;
    nativePiScanAltSkills: boolean;
  };
  localConfig: ConfigStatus | null;
}

export interface DiscoveredAsset {
  slug: string;
  displayName: string;
  shortLabel?: string;
  userLabel?: string;
  description?: string;
  /** Absolute file path when backed by a single .md file (e.g., role presets). */
  path?: string;
  /** Present when the asset comes from a user-added location. */
  source?: "added";
}

export interface InstructionAsset {
  ref: string;
  displayName: string;
  size?: number;
}

export interface PromptAsset {
  id: string;
  name: string;
  description: string;
  body: string;
  path: string;
  source: "user-prompts" | "extra-folder";
  sourceLabel: string;
  updatedAt: string;
}

export interface TrashedPrompt {
  trashId: string;
  name: string;
  originalPath: string;
  trashedAt: string;
  preview: string;
}

export interface SteerSettings {
  buttons: string[] | null;
  layout: "single" | "two-row";
}

export interface DiscoveryLists {
  rolePresets: DiscoveredAsset[];
  souls: DiscoveredAsset[];
  kbDomains: DiscoveredAsset[];
  instructions: InstructionAsset[];
  skills: Array<{
    name: string;
    displayName?: string;
    description?: string;
    path?: string;
    folderPath?: string;
    files?: Array<{ relativePath: string; path: string }>;
    /** "alt-theory" = bundled skill; anything else is user/external. */
    source?: string;
    sourceLabel?: string;
    enabled?: boolean;
  }>;
  prompts: PromptAsset[];
}

export interface RecordIndexConfig {
  schemaVersion: 1;
  keywords: string[];
  regexes: string[];
  extraScanDirs: string[];
  pinnedPaths: string[];
  excludedPaths: string[];
  excludedDirs: string[];
}

export interface ProcessRecordEntry {
  path: string;
  name: string;
  relativePath: string;
  folderPath: string;
  projectId: string | null;
  projectName: string;
  updatedAt: string;
  pinned: boolean;
  matchedBy: string;
}

export interface ProjectRecordGroup {
  projectId: string | null;
  projectName: string;
  records: ProcessRecordEntry[];
}

export interface RecordIndexScanResult {
  config: RecordIndexConfig;
  records: ProcessRecordEntry[];
  groups: ProjectRecordGroup[];
  scannedAt: string;
  fromCache?: boolean;
}

/**
 * The server's new-conversation defaults (M2: the draft itself lives in the
 * client). `thinking` is the resolver's answer for `modelOverride`, or for
 * the default model when that is null (local mode only).
 */
export interface SessionDraftSnapshot {
  status: "draft";
  currentDomain: string;
  rolePresetSlug: string | null;
  soulSlug: string | null;
  customInstructionRef?: string | null;
  mode: AltMode;
  /** The default permission's Full Access (local only). */
  fullAccess: boolean;
  /** The default permission's smart approval (local only). */
  smartApproval?: boolean;
  modelOverride?: SessionModelOverride | null;
  thinking?: ResolvedThinking;
}

/**
 * What a new conversation is created with: the new-conversation draft's
 * settings, carried by the request that creates it (M2). Absent fields take
 * the server defaults; the server checks every present one.
 */
export interface NewConversationSettings {
  kbDomain?: string;
  rolePresetSlug?: string | null;
  /** Path to a temporary role file (external creation only). */
  roleFile?: string;
  /** Path to a session-level ALTTHEORY.md file (external creation only). */
  appContextFile?: string;
  /** Temporary Skill directories overlaid on the session's candidate set. */
  skillDirs?: string[];
  /** Session-local exclusion list (Skill names). */
  excludeSkills?: string[];
  /** Only these Skill directories/names are offered (later items win on name). */
  onlySkills?: string[];
  /** Offer no Skills at all for this session. */
  noSkills?: boolean;
  soulSlug?: string | null;
  customInstructionRef?: string | null;
  mode?: AltMode;
  modelOverride?: SessionModelOverride | null;
  workspacePrimaryDir?: string | null;
  fullAccess?: boolean;
  smartApproval?: SmartApprovalValue;
  /** Scoped automatic execution (Path B + Direction 2): zero-popup policy. */
  scopedAuto?: boolean;
  /** Allow package installs in scoped-auto mode (default false). */
  allowInstalls?: boolean;
  /** Extra writable folders explicitly opened for this session. */
  extraWritableDirs?: string[];
}

export interface SystemPromptVersion {
  sha256: string | null;
  source: "captured" | "history";
  at: string | null;
  model: string | null;
  provider: string | null;
  api: string | null;
  chars: number;
  text: string | null;
  missingReason?: string;
  note?: string;
}

export interface SystemPromptInfo {
  sessionId: string;
  runId: string | null;
  entryId: string | null;
  rowId: string | null;
  status: string | null;
  versions: SystemPromptVersion[];
  skills: {
    provided: Array<{ name: string; path: string; sha256?: string | null; source?: string | null }>;
    invoked: Array<{ name: string; path: string | null }>;
    read: Array<{ name: string; path: string | null; files: string[]; evidence: "explicit" | "read" }>;
  };
  missingReason: string | null;
}

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

/** Per-session model choice; absent = deployment-global model config. */
export interface SessionModelOverride {
  provider: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
}

/**
 * Stored per conversation behind the permission control: "read-only", or
 * "work" (Ask, or Full with Full Access on).
 */
export type AltMode = "read-only" | "work";
/**
 * The permission control's choices; "smart-strict" shows only with Settings'
 * advanced approval modes (or on a conversation that already uses it).
 */
export type Permission = "read-only" | "ask" | "smart" | "smart-strict" | "full";
/** Smart approval as a conversation stores it: off, on, or the strict profile (2026-10-12). */
export type SmartApprovalValue = boolean | "strict";
export type RuntimeMode = "alt-theory" | "native-pi";

export type InterruptionCause =
  | "user_abort"
  | "user_continuation"
  | "lead_abort"
  | "process_exit"
  | "needs_human_input"
  | "unknown";

export interface TurnRecovery {
  outcome: "interrupted" | "failed";
  interruptionCause?: InterruptionCause | null;
  userEntryId: string | null;
  canContinue: boolean;
  canRetryFromStart: boolean;
}

/** Mirror of core/failure.ts (the backend is the source; keep in step). */
export type FailureKind =
  | "network"
  | "auth"
  | "auth-refresh"
  | "rate-limit"
  | "provider"
  | "busy"
  | "aborted"
  | "not_found"
  | "unknown";

export interface Failure {
  /** What was being done: "run", or the WS request type that was refused. */
  operation: string;
  kind: FailureKind;
  /** The producer's original text, kept beside the plain wording. */
  message: string;
  retryable: boolean;
  /** True only when the failure carries concrete quota/usage-limit exhaustion evidence. */
  quotaExhausted?: boolean;
  /** Reliable ISO timestamp when quota is expected to reset, if known. */
  quotaResetAt?: string | null;
}

/** Switches accepted while a turn ran; they apply when it ends (v1.5). */
export interface PendingChanges {
  model?: SessionModelOverride | null;
  mode?: AltMode;
  fullAccess?: boolean;
  /** Assembly switches chosen mid-run (busy-refusal cure); null = cleared. */
  rolePresetSlug?: string | null;
  rolePresetFromFile?: boolean;
  soulSlug?: string | null;
  customInstructionRef?: string | null;
  kbDomain?: string;
}

/** The thinking resolver's answer: the level in use and where it came from. */
export interface ResolvedThinking {
  level: ThinkingLevel;
  source: "user" | "model-default" | "clamped";
  /** The user's choice; differs from `level` when clamped by the provider. */
  chosen?: ThinkingLevel;
}

export interface SessionSnapshot {
  lastFailure?: Failure | null;
  sessionId: string;
  externalOrigin?: SessionSummary["externalOrigin"];
  branchId?: string;
  /** The server's run phase; anything but idle means a run owns the session. */
  status: "idle" | "running" | "stopping" | "queued";
  pending?: PendingChanges;
  thinking?: ResolvedThinking;
  /** Pi's prompt queue for this session (steer = next API call). */
  queue?: { steering: string[]; followUp: string[]; jumping?: string };
  currentDomain: string;
  rolePresetSlug: string | null;
  /** Present when the active role is this conversation's saved role file. */
  rolePresetFile?: RolePresetFileInfo;
  /** The saved role file, also while another role is active (restorable). */
  savedRolePresetFile?: RolePresetFileInfo;
  soulSlug: string | null;
  customInstructionRef?: string | null;
  mode?: AltMode;
  /** Full Access (v1.4.8): in-memory session state; undefined = not reported. */
  fullAccess?: boolean;
  /** Smart approval (2026-09-26): the reviewer model answers approvals; "strict" reviews more. */
  smartApproval?: SmartApprovalValue;
  modelOverride?: SessionModelOverride | null;
  currentModel?: { provider: string; modelId: string };
  workspace?: { primaryDir: string } | null;
  /** The conversation's recorded main folder (header); null = independent. */
  workspacePrimaryDir?: string | null;
  openedFrom?: "new" | "existing";
  resumeWarnings?: string[];
  messageCount: number;
  recovery?: TurnRecovery | null;
  backgroundCommands?: import("../../../shared/background-commands").BackgroundCommandSnapshot[];
  scheduledMessages?: import("../../../shared/scheduled-messages").ScheduledMessageRecord[];
}

export interface SessionMetrics {
  turnCount: number;
  toolCallCount: number;
  messageCount: number;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost: number;
  contextUsage: {
    tokens: number | null;
    contextWindow: number;
    percent: number | null;
  } | null;
}

/** What a tool call did, for the expandable tool line (alpha.3). */
export type ToolDetailKind = "prose" | "diff" | "command" | "skill";

export interface ToolDetail {
  kind: ToolDetailKind;
  body: string;
  skillName?: string;
  passages?: { before: string; after: string }[];
}

export interface TranscriptMessage {
  attachmentOnly?: boolean;
  skill?: { name: string; content: string };
  role: "user" | "assistant" | "system" | "tool" | "other";
  text: string;
  timestamp: string | null;
  entryId?: string | null;
  /**
   * Stable display-row id from the server projection: entry id + block
   * ordinal (one entry can project to several rows sharing an entryId).
   */
  rowId?: string;
  thinking?: string;
  toolType?: "call" | "result";
  toolCallId?: string;
  toolName?: string;
  subagentAction?: SubagentAction;
  toolPath?: string | null;
  toolDetail?: ToolDetail;
  /** The call's arguments as JSON, cut to 200 characters (history readers). */
  toolInput?: string;
  agentRefs?: AgentReference[];
  nestedCalls?: import("../../../shared/nested-tool-calls").NestedToolCall[];
  backgroundCommandId?: string;
  success?: boolean;
  /** Distinguishes pre-execution blocks from runtime command errors/timeouts/aborts. */
  shellFailure?: import("../../../shared/shell-outcome").ShellFailureKind;
  /** Smart approval's verdict on this tool call (the reviewer model's). */
  approval?: import("../../../core/approval-ask").ApprovalRecord;
  truncated?: boolean;
  /** Non-message boundary markers rendered specially (e.g. context compaction). */
  marker?: "compaction" | "imported-context" | "agent-team";
  /** An agent-team row's sender label, event and body as delivered (`text` is the display line). */
  mail?: { from: string; event: string | null; body: string; sessionId?: string };
  sourceRole?: "system" | "developer";
  /**
   * Pi's stop reason, on every visible row of a stopped or failed attempt
   * (aborted/error — the whole message is filtered from the model's context)
   * or on the last text row of a length-truncated one (kept, just cut off).
   */
  stopReason?: "aborted" | "error" | "length";
  /** Resolved ask_questions card shown in place of the generic tool line. */
  question?: QuestionCardData;
}

/** A user row as the scrub rail shows it, loaded or not (WP 2.2). */
export interface TranscriptUserRow {
  rowId: string;
  preview: string;
  /** The turn's other rows (the answer and its tools), for what the rail marks. */
  replies?: string[];
  /** Number of compaction boundaries recorded immediately after this turn (before the next user turn). */
  compactedAfter?: number;
}

/** A conversation's opening rows: its tail, whether older rows exist, every user row. */
export interface TranscriptWindow {
  messages: TranscriptMessage[];
  hasMore: boolean;
  userRows: TranscriptUserRow[];
}

/** A finished turn's rows and the row just before them (null = the start). */
export interface TurnRows {
  rows: TranscriptMessage[];
  after: string | null;
}

/** What the conversation list shows for a conversation (server: sessionActivity). */
export type ListActivity = "idle" | "running" | "awaiting-approval" | "failed";

export interface SubagentAction {
  sessionId: string;
  label?: string;
  kind: "spawn" | "resume" | "message";
  dispatchId?: string;
  outcome?: SubagentDispatchOutcome;
}

export type SubagentDispatchOutcome = "completed" | "failed" | "stopped";
export interface EndedSubagentDispatch {
  id: string;
  outcome: SubagentDispatchOutcome;
}

/** Only queued or in-progress dispatches appear in activity. */
export interface ActiveSubagentDispatch {
  id: string;
  startedAt: number | null;
}

export interface SessionSummary {
  sessionId: string;
  alias?: string;
  snippet?: string;
  externalOrigin?: { client: string; listVisibility: "visible" | "background"; externalRef?: string };
  createdAt: string | null;
  updatedAt: string | null;
  deletedAt: string | null;
  trashDueAt?: string | null;
  /** Root that ceded its list spot to a promoted branch (M4b role swap). */
  delisted?: boolean;
  /** The session that took the spot (set with delisted). */
  delistedFor?: string;
  status: "available" | "incomplete" | "error";
  /** What the list shows; the client reads it from the pushed activity (WP-4). */
  runStatus?: ListActivity;
  rolePresetSlug: string | null;
  rolePresetFile?: RolePresetFileInfo;
  kbDomain: string | null;
  provider: string | null;
  model: string | null;
  thinkingLevel?: ThinkingLevel | null;
  contextUsage?: SessionMetrics["contextUsage"];
  messageCount: number | null;
  turnCount: number | null;
  hasManifest: boolean;
  hasSessionFile: boolean;
  recordModel: "v0.4" | "legacy-v0.3";
  warnings: string[];
  /** Fork lineage (M5 substrate); null = a root conversation. */
  forkedFrom: {
    sessionId: string;
    purpose: "fork" | "side" | "subagent" | "advisor";
    /** Added to the conversation list by the user, purpose kept (alpha.6). */
    listed?: boolean;
  } | null;
  /** Working folder (M4); null = default managed workspace. */
  workspacePrimaryDir: string | null;
  /** Subagent role preset recorded at spawn; absent for everything else. */
  agentType?: string;
  /** Ancestor ids, root first (server-derived, walks through Trash; a purged
   *  top still anchors the family key). Empty for roots. */
  lineagePath?: string[];
  /** Mechanical family name, e.g. "br1-btw2" (br/btw/h/sa/ab); null for roots. */
  lineageMarker?: string | null;
}

export interface EffectiveSessionConfig {
  rolePresetSlug: string | null;
  rolePresetFile?: RolePresetFileInfo;
  soulSlug: string | null;
  kbDomain: string;
  provider: string | null;
  model: string | null;
  customInstruction: {
    ref: string | null;
    path: string | null;
    sha256: string | null;
  };
}

export interface RunRecord {
  runId: string;
  status: string;
  branchId: string;
  turnId: string;
  revisionId: string;
}

export interface SessionDetailResponse {
  session: SessionSummary;
  sessionRoot?: string;
  transcript: TranscriptMessage[];
  transcriptPreview: TranscriptMessage[];
  warnings: string[];
  effectiveConfig?: EffectiveSessionConfig | null;
  runs?: RunRecord[];
}

/** Mirror of session-store.ts FileChange / ChangeGroup (card 7). */
export interface FileChange {
  path: string;
  resolvedPath: string;
  displayPath: string;
  added: number;
  removed: number;
  diff: string;
  contentRef?: { root: "workspace" | "working"; path: string; sessionId?: string };
  sessionIds: string[];
  touchedAt: string | null;
}

export interface ChangeGroup {
  title: string;
  path: string;
  role: "primary" | "companion" | "global" | "session" | "outside";
  capped: boolean;
  files: FileChange[];
}

export interface SessionChanges {
  groups: ChangeGroup[];
}

export type ApiType =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";

export interface ModelCompat {
  thinkingFormat?: string;
  supportsReasoningEffort?: boolean;
  requiresReasoningContentOnAssistantMessages?: boolean;
  maxTokensField?: string;
}

export interface ConfigModel {
  id: string;
  name?: string;
  reasoning?: boolean;
  thinkingLevels?: ThinkingLevel[];
  availableThinkingLevels?: ThinkingLevel[];
  thinkingLevelMap?: Partial<Record<ThinkingLevel, string | null>>;
  input?: ("text" | "image")[];
  contextWindow?: number;
  maxTokens?: number;
  compat?: ModelCompat;
  cost?: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  };
}

export interface ProviderView {
  name: string;
  baseUrl?: string;
  api?: ApiType;
  options?: Record<string, unknown>;
  keyState: "stored" | "oauth" | "env-set" | "env-missing" | "missing";
  hasKey: boolean;
  models: ConfigModel[];
  active: boolean;
  warning?: string;
}

export interface ConfigStatus {
  activeThinkingLevel?: ThinkingLevel;
  agentDir: string;
  anyUsable: boolean;
  activeUsable: boolean;
  activeIssue: string | null;
  activeProvider: string | null;
  activeModel: string | null;
}

// Mirrors the server's PROVIDER_AUTH_IDS — the single source of which
// subscription/OAuth providers Alt offers. The settings auth cards render
// whatever the status endpoint returns, so this union only types ids that
// appear in flow payloads.
export type ProviderAuthId =
  | "openrouter"
  | "xai"
  | "openai-codex"
  | "github-copilot"
  | "kimi-coding";

export type ProviderAuthEvent =
  | { type: "info"; message: string; links?: { url: string; label?: string }[] }
  | { type: "auth_url"; url: string; instructions?: string }
  | {
      type: "device_code";
      userCode: string;
      verificationUri: string;
      intervalSeconds?: number;
      expiresInSeconds?: number;
    }
  | { type: "progress"; message: string };

export interface ProviderAuthPrompt {
  id: string;
  type: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: readonly {
    id: string;
    label: string;
    description?: string;
  }[];
}

export type ProviderAuthMethod = "browser" | "device";

export interface ProviderAuthFlow {
  flowId: string;
  provider: ProviderAuthId;
  status: "running" | "connected" | "error" | "cancelled";
  events: ProviderAuthEvent[];
  prompt?: ProviderAuthPrompt;
  method?: ProviderAuthMethod;
  alternateMethod?: ProviderAuthMethod;
  error?: string;
}

export interface FetchModelsDraftInput {
  provider: string;
  baseUrl?: string;
  api?: ApiType;
  apiKey?: string;
  keyStorage?: "literal" | "env";
}

export interface FetchedModel extends ConfigModel {}

export interface UpsertProviderInput {
  baseUrl?: string;
  api?: ApiType;
  apiKey?: string;
  keyStorage?: "literal" | "env";
  options?: Record<string, unknown>;
  models: ConfigModel[];
}

export interface SessionTextFile {
  root: "records" | "workspace";
  path: string;
  size: number;
  updatedAt: string | null;
}

export interface SessionTextFileContent extends SessionTextFile {
  readOnlyReason?: "encoding" | "too_large";
  content: string;
  editable?: boolean;
  /** Working root only: the folder this address resolved to at load time;
   *  saves carry it back so a repointed folder refuses instead of writing
   *  the draft into the new folder. */
  folderPath?: string;
  /** True when the agent's sensitive-path guard hides this file from AI tools. */
  agentHidden?: boolean;
}

export interface WorkspaceFileEntry {
  path: string;
  size: number;
  updatedAt: string | null;
  kind: "text" | "binary-original" | "converted";
  stageable: boolean;
  downloadable: boolean;
  extractStatus?: "failed";
  extractError?: string | null;
  convertedPath?: string | null;
}

export interface WorkspaceUsage {
  sessionBytes: number;
  sessionQuotaBytes: number;
}

export interface WorkspaceFilesResponse {
  directories?: string[];
  files: WorkspaceFileEntry[];
  entries?: WorkspaceFileEntry[];
  usage: WorkspaceUsage;
  workingFolders?: WorkingFolderDescriptor[];
}

export interface WorkingFolderDescriptor {
  id: string;
  path: string;
  role: "primary" | "secondary" | "global";
  managed: boolean;
  available: boolean;
}

export interface WorkingTreeEntry {
  folderId: string;
  path: string;
  isDirectory: boolean;
  size: number | null;
  updatedAt: string | null;
  previewable: boolean;
  isSymbolicLink?: true;
}

export interface WorkingFoldersResponse {
  folders: WorkingFolderDescriptor[];
  workspacePath?: string;
}

export interface WorkingDirectoryResponse {
  folderId: string;
  path: string;
  entries: WorkingTreeEntry[];
  truncated?: boolean;
}

export interface WriteSessionFileInput {
  root: string;
  path: string;
  content: string;
  /** Load-time updatedAt; the server refuses with 409 if the file changed
   *  on disk since (save-conflict guard). */
  expectedUpdatedAt?: string;
  /** Load-time resolved path of the working folder (working root only);
   *  the server refuses with 409 if the address repointed since load. */
  expectedFolderPath?: string;
  /** Overwrite without the staleness check (conflict bar's Overwrite). */
  force?: boolean;
  /** Write an auto-named `name (conflict).ext` sibling instead. */
  conflictCopy?: boolean;
}

export interface UploadWorkspaceFileResult {
  originalPath: string;
  convertedPath: string | null;
  extractStatus: "ok" | "failed" | "not-needed";
  extractError?: string;
  entry: WorkspaceFileEntry;
}

export interface DeleteWorkspaceFileResult {
  deleted: string[];
}

export interface AssemblyManifest {
  sessionId?: string;
  kbDomain?: string;
  model?: string | null;
  provider?: string | null;
  sessionCwd?: string;
  piSessionDir?: string;
  piSessionFile?: string | null;
  recordsDir?: string;
  writeDir?: string | null;
  writableRoots?: string[];
  kb?: {
    rootDir?: string;
    domain?: string;
    domainPath?: string | null;
  };
  soul?: { slug?: string | null; path?: string | null };
  rolePreset?: { slug?: string | null; path?: string | null; source?: "file"; displayName?: string; originPath?: string | null };
  appContext?: { path?: string | null };
  piAdapter?: { promptTemplatesDir?: string | null };
}

/**
 * A client request. Any message may carry a requestId; the server then
 * answers it exactly once: `request_done` when accepted, or an `error` that
 * carries the same id (M1 request receipts).
 */
export type ClientMessage = ClientMessageBody & { requestId?: string };

export type ClientMessageBody =
  | {
      type: "prompt";
      payload: string;
      attachments?: string[];
      /** While a turn runs: steer = next API call (default), followUp = after the turn. */
      deliverAs?: "steer" | "followUp";
      /** From the new-conversation draft: the conversation this creates. */
      create?: NewConversationSettings;
      /** Whether proactive main-agent guidance is enabled for this turn. */
      proactiveGuidance?: boolean;
    }
  | { type: "abort" }
  /** Interrupt-and-send: stop the current answer, send this queued message next. */
  | { type: "send_queued_now"; payload: { text: string } }
  | { type: "continue_latest" }
  | { type: "compact" }
  | { type: "switch_kb"; payload: { domain: string } }
  | { type: "switch_role_preset"; payload: { rolePresetSlug: string | null; rolePresetFromFile?: boolean } }
  | { type: "switch_soul"; payload: { soulSlug: string | null } }
  | {
      type: "switch_instruction";
      payload: { customInstructionRef: string | null };
    }
  | {
      type: "invoke_skill";
      payload: { skillName: string; userText?: string };
      create?: NewConversationSettings;
    }
  | { type: "revise_latest"; payload: { text: string; entryId?: string } }
  | { type: "branch_revision"; payload: { text: string; entryId?: string } }
  | { type: "prepare_branch_revision"; payload: { entryId?: string } }
  | { type: "retry_latest" }
  | { type: "delete_latest" }
  | {
      type: "fork_session";
      payload: {
        purpose: "fork" | "side" | "subagent";
        forkPointEntryId?: string;
        sourceSessionId?: string;
      };
    }
  | {
      type: "create_related_session";
      payload: {
        /** advisor: a fresh conversation with the advisor role, no history copied. */
        purpose: "side" | "advisor";
        forkPointEntryId?: string;
      };
    }
  | { type: "switch_mode"; payload: { mode: AltMode } }
  | { type: "set_full_access"; payload: { enabled: boolean } }
  | { type: "set_smart_approval"; payload: { enabled: SmartApprovalValue } }
  | {
      type: "set_session_model";
      payload: { override: SessionModelOverride | null };
    }
  | { type: "new_session" }
  /** The defaults again, with the thinking level for the draft's model. */
  | { type: "describe_draft"; payload: { modelOverride: SessionModelOverride | null } }
  | { type: "open_session"; payload: { sessionId: string } }
  /**
   * Rows above the stable row `before`: a page of `limit`, or everything from
   * the row `from` ("start" = the first row) — a jump loads all of it (R2 a).
   * Without `before`, the tail again (a session_transcript).
   */
  | { type: "transcript_page"; payload: { before?: string; limit?: number; from?: string } }
  | { type: "get_session_metadata" }
  | { type: "get_session_metrics" }
  | {
      type: "respond_approval";
      payload: {
        approvalId: string;
        accept?: boolean;
        choice?: string | null;
        text?: string | null;
      };
    }
  /** Answers, skip, or closes the pending ask_questions card. */
  | { type: "respond_question"; payload: RespondQuestionPayload };

export interface ApprovalRequestPayload {
  sessionId: string;
  approvalId: string;
  kind: "confirm" | "select" | "input";
  title: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  timeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Structured questions (ask_questions / question card)
// ---------------------------------------------------------------------------

export interface QuestionOption {
  label: string;
  description?: string;
}

export interface QuestionDraftItem {
  question: string;
  why?: string;
  options?: QuestionOption[];
  multiple?: boolean;
}

export interface QuestionRequestItem extends QuestionDraftItem {
  id: string;
  options: QuestionOption[];
}

export interface QuestionRequestPayload {
  sessionId: string;
  questionId: string;
  title?: string;
  context?: string;
  questions: QuestionRequestItem[];
  createdAt: number;
}

export interface QuestionRequestInput {
  title?: string;
  context?: string;
  questions: QuestionDraftItem[];
}

export interface QuestionAnswer {
  id: string;
  selected: string[];
  other?: string;
}

export interface RespondQuestionPayload {
  questionId: string;
  skipped?: boolean;
  answers?: QuestionAnswer[];
  note?: string;
}

export type QuestionResolution = "answered" | "skipped" | "chat" | "cancelled";

/** A resolved question card kept in the transcript; pending = call seen, no result yet. */
export type QuestionCardStatus =
  | "pending"
  | "answered"
  | "skipped"
  | "chat"
  | "cancelled"
  | "unanswered";

/** The displayed question card content (the request that was shown). */
export interface QuestionCardRequest {
  title?: string;
  context?: string;
  questions: QuestionRequestItem[];
}

/** A question card as readable history: request plus the resolved state. */
export interface QuestionCardData {
  questionId: string;
  status: QuestionCardStatus;
  request: QuestionCardRequest;
  answers?: QuestionAnswer[];
  note?: string;
}

/** Structured details the ask_questions tool result carries. */
export interface QuestionToolDetails {
  questionId?: string;
  status?: string;
  request?: QuestionCardRequest;
  answers?: QuestionAnswer[];
  note?: string;
}

export type ServerMessage =
  | { type: "session_draft"; payload: SessionDraftSnapshot }
  | { type: "session_opened"; payload: SessionSnapshot }
  | { type: "session_updated"; payload: SessionSnapshot }
  | { type: "session_metadata"; payload: AssemblyManifest }
  | { type: "session_metrics"; payload: SessionMetrics }
  /** The rows changed from the start (open, rewind, compaction): the tail window. */
  | { type: "session_transcript"; payload: TranscriptWindow }
  /** Older rows, answering transcript_page. */
  | { type: "transcript_page"; payload: { before: string; messages: TranscriptMessage[]; hasMore: boolean } }
  | {
      type: "related_session_created";
      payload: { sessionId: string; purpose: "side" | "subagent" | "advisor" };
    }
  | {
      type: "branch_created";
      payload: { sessionId: string; sourceSessionId: string };
    }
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
          /** True when the dropped attempt produced visible text — the only case a lost-content line may claim. */
          droppedPartialText?: boolean;
        };
      };
    }
  | { type: "tool_started"; payload: { toolName: string; callId: string; parentToolCallId?: string; preparing?: true; path?: string | null; detail?: ToolDetail; input?: string; agentRefs?: AgentReference[] } }
  | { type: "tool_updated"; payload: { callId: string; parentToolCallId?: string; text?: string; progress?: number } }
  | { type: "tool_finished"; payload: { callId: string; parentToolCallId?: string; success: boolean; shellFailure?: import("../../../shared/shell-outcome").ShellFailureKind; output?: unknown; approval?: TranscriptMessage["approval"]; subagentAction?: SubagentAction; agentRefs?: AgentReference[]; nestedCalls?: import("../../../shared/nested-tool-calls").NestedToolCall[]; backgroundCommandId?: string; question?: QuestionCardData } }
  | { type: "background_command_updated"; payload: { sessionId: string; command: import("../../../shared/background-commands").BackgroundCommandSnapshot } }
  | { type: "scheduled_messages_updated"; payload: { sessionId: string; items: import("../../../shared/scheduled-messages").ScheduledMessageRecord[] } }
  /** The turn ended: the post-settle snapshot and the settled rows, applied together. */
  | { type: "run_completed"; payload: { snapshot: SessionSnapshot } & TurnRows }
  /** The run ended failed or stopped; the snapshot (read after settle) carries its recovery. */
  | {
      type: "run_failed";
      payload: { failure: Failure; snapshot: SessionSnapshot } & TurnRows;
    }
  /** A message steered into the running turn — broadcast so every pane
   *  (sender and late joiners) renders the bubble exactly once. */
  | { type: "user_steered"; payload: { text: string } }
  /** Pi's prompt queue changed; `restored` (+ its staged paths) = what Stop handed back. */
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
  | { type: "approval_snapshot"; payload: ApprovalRequestPayload[] }
  /** Every conversation the list may show that is not idle, on (re)connect. */
  | { type: "activity_snapshot"; payload: { activity: Record<string, ListActivity>; subagentDispatches?: Record<string, ActiveSubagentDispatch> } }
  /** One conversation's list activity moved, or the list itself changed. */
  | { type: "session_activity"; payload: { sessionId: string; status: ListActivity; listChanged?: true; subagentDispatch?: ActiveSubagentDispatch | null; endedSubagentDispatch?: EndedSubagentDispatch } }
  | { type: "approval_requested"; payload: ApprovalRequestPayload }
  | { type: "question_snapshot"; payload: QuestionRequestPayload[] }
  | { type: "question_requested"; payload: QuestionRequestPayload }
  | {
      type: "question_resolved";
      payload: { sessionId: string; questionId: string; resolution: QuestionResolution };
    }
  | {
      type: "approval_resolved";
      payload: {
        sessionId: string;
        approvalId: string;
        resolution: "responded" | "cancelled" | "timeout";
      };
    }
  | {
      type: "extension_notice";
      /** `code` names a notice the client words itself (in the UI language). */
      payload: { message: string; level: "info" | "warning" | "error"; failure?: Failure; code?: "compacted" };
    }
  /** The request with this id was accepted (see ClientMessage). */
  | { type: "request_done"; payload: { requestId: string } }
  | { type: "error"; payload: { failure: Failure; code?: string; requestId?: string } };

export interface ActiveToolState {
  callId: string;
  toolName: string;
  path?: string | null;
  detail?: ToolDetail | null;
  status: "preparing" | "running" | "finished" | "failed" | "pending";
  /** Last output line of a running command. */
  progressText?: string;
  success?: boolean;
  shellFailure?: import("../../../shared/shell-outcome").ShellFailureKind;
  approval?: TranscriptMessage["approval"];
  subagentAction?: SubagentAction;
  agentRefs?: AgentReference[];
  nestedCalls?: import("../../../shared/nested-tool-calls").NestedToolCall[];
  backgroundCommandId?: string;
  input?: string;
  result?: string;
  question?: QuestionCardData;
}

/** One chunk of the in-progress assistant turn, in arrival order. */
export type StreamPart =
  | { kind: "thinking"; text: string }
  | { kind: "text"; text: string }
  | { kind: "tool"; tool: ActiveToolState }
  /** In-stream status divider: the attempt Pi dropped on auto-retry. */
  | { kind: "notice"; notice: "retry-dropped" };

export interface SessionSelectors {
  currentDomain: string;
  rolePresetSlug: string | null;
  soulSlug: string | null;
  customInstructionRef: string | null;
  branchId: string;
}





