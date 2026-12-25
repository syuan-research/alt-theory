/**
 * Alt Theory Core Layer
 *
 * Provides `createAltTheorySession(config)` — the unified API for all Alt Theory frontends.
 * Handles: system prompt assembly, role-preset injection, KB path binding, tool selection.
 *
 * @module alt-theory-core
 */

import {
  createAgentSession,
  createCodemodeExtension,
  createWriteToolDefinition,
  DefaultResourceLoader,
  type ExtensionFactory,
  getAgentDir,
  loadProjectContextFiles,
  loadSkills,
  loadSkillsFromDir,
  ModelRuntime,
  type ResourceDiagnostic,
  SessionManager,
  SettingsManager,
  type Skill,
  type ToolDefinition,
  type WriteOperations,
} from "@earendil-works/pi-coding-agent";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai/compat";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { mkdir, writeFile } from "fs/promises";
import { dirname, join, resolve, sep } from "path";
import { createApprover } from "./approval-ask.js";
import { CODEX_IMAGE_TOOL, createCodexImageTool, hasCodexImageLogin } from "./codex-image.js";
import { commandCodeSessionHeaders } from "./command-code-headers.js";
import {
  createSecurityExtension,
  type SecurityAuditEntry,
  type SecurityExtensionOptions,
} from "./security-extension.js";
import { createSessionShellTool, selectSessionShell } from "./session-shell.js";
import type { CommandOutputLifecycle } from "./command-output-lifecycle.js";
import {
  COMMAND_MANAGE_TOOL,
  createCommandManageTool,
  type BackgroundCommandManager,
} from "./background-command-manager.js";
import { osTrashItem } from "./os-trash.js";
import { createMoveToTrashToolDefinition, MOVE_TO_TRASH_TOOL } from "./trash-tool.js";
import {
  assertWritablePath,
  canonicalPathKey,
  isPathInside,
} from "./path-verdict.js";
import {
  sessionRoots,
  type Root,
  type SessionRootsInput,
} from "./root-policy.js";
import { createTurnContinuityExtension } from "./turn-continuity.js";
import {
  createPromptCacheContinuityExtension,
  createSystemHeadExtension,
} from "./prompt-cache-continuity.js";
import { createModelRemindersExtension } from "./model-reminders.js";
import { createProactiveGuidanceExtension } from "./proactive-guidance.js";
import { captureSystemPrompt, extractSystemPromptText } from "./system-prompt-capture.js";
import { createWebAccessToolDefinitions } from "./web-access-tools.js";
import {
  APP_SETTINGS_FILE,
  writeJsonAtomic,
  type SessionDirectories,
} from "./data-dir.js";
import {
  emptyFileRef,
  fileRef,
  readRequiredTextAsset,
  workspaceSkillDirectories,
  type LoadedAssetFileRef,
} from "./agent-assets.js";
import { formatKbPrompt, KB_DISABLED_DOMAIN, type KbLibrary } from "./kb-metadata.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AssemblyManifest {
  sessionId: string;
  createdAt: string;
  openedFrom?: "new" | "existing";
  resumedFrom?: {
    sessionId: string | null;
    createdAt: string | null;
    rolePresetSlug: string | null;
    kbDomain: string | null;
    provider: string | null;
    model: string | null;
  };
  resumeWarnings?: string[];
  appContext: LoadedAssetFileRef & {
    /** Set when the session uses its own saved ALTTHEORY.md snapshot. */
    source?: "file";
    displayName?: string;
    originPath?: string | null;
  };
  soul: LoadedAssetFileRef & {
    slug: string | null;
  };
  rolePreset: LoadedAssetFileRef & {
    slug: string | null;
    /** Set when the role is a session-owned snapshot of an external file. */
    source?: "file";
    /** Source file name shown to the user (file roles). */
    displayName?: string;
    /** Source path the snapshot was taken from (provenance, file roles). */
    originPath?: string | null;
  };
  customInstruction: LoadedAssetFileRef & {
    ref: string | null;
    /** This layer is an optional per-session extra; absent is the normal
     *  state, not a missing asset (owner decision 2026-07-23). */
    optional: true;
  };
  skills: Array<{
    name: string;
    path: string;
    sha256: string | null;
    /**
     * alt-theory = bundled; external = user-enabled via settings; workspace =
     * project skills from a work-capable session (spec §5.1). Ambient
     * dev-debug merges are deliberately not recorded: they are a
     * machine-dependent debug posture, not session provenance.
     */
    source: "alt-theory" | "external" | "workspace" | "session";
  }>;
  piAdapter: {
    promptTemplatesDir: string | null;
    promptTemplatesExist: boolean;
  };
  kbDomain: string;
  kb: {
    rootDir: string;
    domain: string;
    domainPath: string | null;
    domainExists: boolean;
    libraries: Array<{ slug: string; name: string; dir: string }>;
  };
  sessionCwd: string;
  /**
   * Work/Native workspace (spec §5.1): the primary working directory is the
   * session cwd. Companion folders belong to the project (app settings),
   * read live through the folder-policy reader — not recorded per session.
   */
  workspace: {
    primaryDir: string;
  };
  piSessionDir: string;
  piSessionFile: string | null;
  recordsDir: string;
  writeDir: string | null;
  writableRoots: string[];
  model: string | null;
  provider: string | null;
  effectiveThinking?: import("../web-server/thinking-level.js").ResolvedThinking;
  altMode: AltMode;
  resourceDiscovery: {
    mode: ResourceDiscoveryMode;
    skillsDir: string | null;
  };
  runLabel: string | null;
  testBatch: string | null;
}

export type ResourceDiscoveryMode = "clean" | "internal" | "dev-debug";
export type RuntimeMode = "alt-theory" | "native-pi";
/**
 * Per-session tool mode behind the permission control: "read-only" (no
 * shell; every agent write or edit asks once) or "work". The UI's three
 * permission modes are read-only / work (Ask) / work + Full Access.
 */
export type AltMode = "read-only" | "work";
/** Smart approval as a conversation stores it: off, on, or the strict profile. */
export type SmartApprovalSetting = boolean | "strict";

/** A stored mode as the runtime reads it: anything but "read-only" is work. */
export function toAltMode(value: unknown): AltMode {
  return value === "read-only" ? "read-only" : "work";
}
export { KB_DISABLED_DOMAIN } from "./kb-metadata.js";

export interface AltTheorySkillSelection {
  mode: "default" | "only" | "none";
  /** Absolute session snapshot directories overlaid on the default candidate set. */
  dirs: string[];
  /** Sources for `only` mode: snapshotted directories or installed Skill names. */
  only: Array<{ kind: "dir"; dir: string } | { kind: "name"; name: string }>;
  exclude: string[];
  snapshotRoots: string[];
}

export interface AltTheoryConfig extends SessionDirectories {
  /** Application/session context loaded into the system prompt */
  appContextPath: string;
  /** Present when appContextPath is this session's saved ALTTHEORY.md snapshot. */
  appContextFile?: { displayName: string; originPath?: string | null } | null;
  /** Session-level Skill candidate selection; absent = the default set. */
  skillSelection?: AltTheorySkillSelection | null;
  /** Durable agent stance/personality seed */
  soulPath?: string | null;
  /** Durable agent stance/personality seed slug */
  soulSlug?: string | null;
  /** Agent role/style preset file */
  rolePresetPath?: string | null;
  /** Agent role/style preset slug */
  rolePresetSlug?: string | null;
  /** Present when rolePresetPath is a session-owned snapshot of an external file. */
  rolePresetFile?: {
    displayName: string;
    originPath: string | null;
  } | null;
  /** Optional independent text instruction asset */
  customInstructionPath?: string | null;
  /** Stable reference inside the configured instruction root */
  customInstructionRef?: string | null;
  /** KB root directory (search path for read-only/coding tools) */
  kbDir: string;
  /** Active KB domain recorded in the session manifest */
  kbDomain?: string;
  /** The knowledge bases this conversation's prompt names (empty when off). */
  kbLibraries?: KbLibrary[];
  /** Every registered knowledge base folder, read live: all readable without asking. */
  kbReadableDirs?: () => string[];
  /** User-added knowledge base folders, read live: one approval opens each for the conversation. */
  kbEditableDirs?: () => string[];
  /** Pi adapter prompt templates */
  piPromptTemplatesDir?: string;
  /** Optional custom Pi models.json path */
  modelsPath?: string;
  /** Optional Pi auth.json path; paired with modelsPath in local mode. */
  authPath?: string;
  /** Explicit provider/model selection */
  modelProvider?: string;
  modelId?: string;
  /** Runtime-only API key; never persisted by Alt Theory */
  runtimeApiKey?: string;
  thinkingLevel?: ThinkingLevel;
  writableAssetDir?: string;
  runLabel?: string | null;
  testBatch?: string | null;
  /** Optional OS Trash implementation (Electron injects shell.trashItem; defaults to osTrashItem). */
  trashItem?: (absolutePath: string) => Promise<void>;
  /** App-wide behavior runtime. Never persisted as a per-session override. */
  runtimeMode?: RuntimeMode;
  /** Per-session Alt Theory mode, preserved while Native Pi is active. */
  altMode?: AltMode;
  /** Native Pi keeps Pi discovery; this only adds Alt Theory's bundled skills. */
  nativePiScanAltSkills?: boolean;
  /**
   * Full Access this conversation holds (its header). Taken as-is, without
   * the enable check: in a mode that cannot use it the value is dormant.
   */
  fullAccess?: boolean;
  /**
   * Smart approval this conversation holds (its header): the reviewer model
   * answers where Ask would ask the user; "strict" also puts every command
   * beyond the narrow read-only fast pass to it. Effective only in work mode
   * without Full Access.
   */
  smartApproval?: SmartApprovalSetting;
  /**
   * Scoped automatic execution (Path B + Direction 2): zero-popup policy that
   * allows non-sensitive local reads anywhere and ordinary writes inside
   * writable roots, hard-denies out-of-scope writes/destructive git/uploads/installs,
   * and routes only static-parse-aborted shell commands to Smart Approval with
   * a no-popup hard-deny fallback.
   */
  scopedAuto?: boolean;
  /** Allow package installs (pip/npm/etc.) in scoped-auto mode (default false). */
  allowInstalls?: boolean;
  /** Extra writable folders explicitly opened for this session. */
  extraWritableDirs?: string[];
  /** The reviewer behind smart approval (session service: model chain, notices). */
  reviewAction?: SecurityExtensionOptions["reviewAction"];
  resourceDiscovery?: ResourceDiscoveryMode;
  skillsDir?: string;
  /** Read-only product/agent resource roots that should not prompt. */
  trustedReadRoots?: string[];
  /**
   * Alt Theory's data folder. The agent writes only its own workspace
   * there; other conversations and the app's records are refused.
   */
  dataDir?: string;
  /** The user's command-prefix allowlist (app settings), read live. */
  readCommandAllowlist?: () => string[];
  /** Overrides PowerShell parsing; defaults to native on Windows, light elsewhere. */
  parsePowerShell?: SecurityExtensionOptions["parsePowerShell"];
  /** The system temp folder's spellings; default: the OS temp folder (and /tmp outside Windows). */
  tempDirs?: string[];
  /** Shared lifecycle tracker for Alt Theory's own command temp output files. */
  commandOutputLifecycle?: CommandOutputLifecycle;
  /** Shared manager for background shell commands that yield control back to the model. */
  backgroundCommands?: BackgroundCommandManager;
  /** Predicate allowing a lead session to inspect/stop commands owned by its managed subagents. */
  canManageBackgroundCommandSession?: (targetSessionId: string) => boolean;
  /** Optional override for the initial shell wait window before yielding to background (ms). */
  defaultCommandYieldMs?: number;
  /**
   * User-enabled external skill paths (files or directories), resolved by the
   * app settings layer (spec §6.1). Snapshot at session open; settings
   * changes apply on session reload. External skills are never silently
   * enabled: an absent list means Alt bundled skills only.
   */
  externalSkillPaths?: string[];
  /** App setting (§6.1) deciding bundled-vs-user skill precedence in the prompt. */
  skillPrecedence?: "prefer-bundled" | "prefer-user" | "ask";
  /**
   * Working folders page (v1.5 part 2): the global folder list and the
   * project's companion folders, read live at every root check so a tick on
   * the page applies to open conversations too. Absent = none.
   */
  readFolderPolicy?: () => {
    globalFolders: Array<{ path: string; writable: boolean }>;
    projectSecondaryDirs: string[];
  };
  /**
   * Inline Pi extension factories, loaded explicitly by the app (M4 policy
   * layer, tests). Ambient extension discovery stays off in every mode
   * (noExtensions, spec §3.4/§4.2); this is the only extension entry point.
   */
  extensionFactories?: ExtensionFactory[];
  /**
   * Per-session custom tools active in both application runtimes (alpha.5 M2:
   * the agent-team tool surface). Unlike the web-access tools, these join
   * the active set — they carry their own policy in their implementations.
   */
  extraTools?: ToolDefinition[];
  /**
   * Optional per-session custom tools registered in Pi's tool registry but
   * kept inactive until explicitly activated (e.g. Lab tools on demand).
   */
  optionalExtraTools?: ToolDefinition[];
  /** Names of optionalExtraTools that start active on session open. */
  activeOptionalExtraTools?: string[];
  /** Extra semantic system-prompt sections (alpha.5 M2: delegation contract). */
  extraPromptSections?: string[];
  /**
   * Experiment arm (v1.4 round 1): in Alt Theory Work mode, strip the
   * "coding assistant" identity line and the "Be concise" style
   * directive from Pi's base prompt, leaving its tool facts intact.
   */
  trimmedPiBasePrompt?: boolean;
/** Per-model reminder sections; absent = enabled. */
  modelHooks?: boolean;
  /**
   * Live proactive-guidance switch for the lead agent (conversation guidance,
   * 2026-12). Absent / false leaves ordinary collaboration; the outgoing
   * context hook reads it on every LLM call.
   */
  readProactiveGuidance?: () => boolean;
}

/**
 * Bridges Pi's harness prompt to the Alt Theory sections in Work mode.
 * Verified assembly order (pi system-prompt.js): pi base → these appended
 * sections → project context files → skills list → cwd; the wording scopes
 * its claims to exactly that order.
 */
const WORK_MODE_PREFACE = [
  "## Alt Theory governs from here",
  "The harness description above is technical environment background: the tools and how to operate them. The Alt Theory sections that follow define who you are in this product — your behavior, priorities, and persona; material after them (project instructions, skills, working directory) is task context, not identity. Where the technical background pulls against these sections about how to act with the user, the Alt Theory sections govern.",
].join("\n");

/** Experiment arm (b): neutralize Pi's identity/style lines, keep tool facts. */
function trimPiBasePrompt(base: string): string {
  return base
    .replace(
      "You are a coding assistant running inside pi, a coding agent harness. Help users inspect files, run commands, and modify code.",
      "You are operating inside pi, an agent harness that provides your tools for reading files, executing commands, and editing or writing files. Who you are and how you work with the user are defined by the Alt Theory sections below.",
    )
    .replace("- Be concise in your responses\n", "");
}

/** Prompt text for the app-settings skill-precedence choice (default bundled). */
export function skillPrecedenceGuidance(
  precedence?: "prefer-bundled" | "prefer-user" | "ask"
): string {
  if (precedence === "prefer-user") {
    return "Choose skills by this preference before following their individual trigger instructions. Follow any skill the user explicitly requests. Otherwise, when a user-installed skill and an Alt Theory bundled skill (at- prefix) can do the same current task, prefer the user's skill. Use the bundled skill when no user-installed skill fits.";
  }
  if (precedence === "ask") {
    return "Choose skills by this preference before following their individual trigger instructions. Follow any skill the user explicitly requests. Otherwise, when a user-installed skill and an Alt Theory bundled skill (at- prefix) can do the same current task, name both and ask which to use.";
  }
  return "Choose skills by this preference before following their individual trigger instructions. Follow any skill the user explicitly requests. Otherwise, when a user-installed skill and an Alt Theory bundled skill (at- prefix) can do the same current task, prefer the bundled skill. Use the user's skill when no bundled skill fits.";
}

export interface AltTheoryOpenExistingConfig extends AltTheoryConfig {
  /** Null for a confirmed external session that has never run. */
  sessionFile: string | null;
  /** Original assembly manifest, when available, used for drift warnings */
  originalManifest?: AssemblyManifest | null;
  /** Override the Pi header cwd for a copied comparison workspace. */
  overrideSessionCwd?: boolean;
  /** false: leave resume-manifest.json as it is (a silent reopen). */
  writeManifest?: boolean;
}

/** Read-only permission: search tools stand in for the shell; writes ask each time. */
const READ_ONLY_TOOLS = ["read", "ls", "grep", "find", "edit", "write", MOVE_TO_TRASH_TOOL, "codemode"];
/** Bundled skills that need the shell, so read-only does not list them. */
const SHELL_BUNDLED_SKILLS = new Set(["at-web-search", "at-page-fetch", "at-doc-convert"]);

const READ_ONLY_PROMPT_SECTION = [
  "## Permission: Read-only",
  "The user chose read-only permission for this conversation. There is no shell. Every file write or edit asks the user for approval before it happens; a denied write is the user's choice, not an error to route around. Live web lookup is unavailable here. Attachments retain their original format; convert_document is a fallback when no usable document conversion capability is available.",
].join("\n");

const NO_MODEL_PROVIDER = "__alt_theory_no_model__";
const NO_MODEL_ID = "__no_model_selected__";
const NO_MODEL_PLACEHOLDER: Model<any> = {
  id: NO_MODEL_ID,
  name: "No model selected",
  api: "openai-completions",
  provider: NO_MODEL_PROVIDER,
  baseUrl: "http://127.0.0.1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 1,
  maxTokens: 1,
};

export function isNoModelPlaceholder(model: Model<any> | undefined): boolean {
  return model?.provider === NO_MODEL_PROVIDER && model.id === NO_MODEL_ID;
}

function activeToolsForMode(
  readOnly: boolean,
  shellTool: "bash" | "powershell",
  hasBackgroundCommands = false,
): string[] {
  return readOnly
    ? READ_ONLY_TOOLS
    : [
        "read",
        shellTool,
        ...(hasBackgroundCommands ? [COMMAND_MANAGE_TOOL] : []),
        "edit",
        "write",
        MOVE_TO_TRASH_TOOL,
        "codemode",
      ];
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

function createSessionManager(config: AltTheoryConfig): SessionManager {
  const manager = SessionManager.create(resolve(config.sessionCwd), resolve(config.piSessionDir));
  manager.newSession({ id: config.sessionId });
  return manager;
}

export async function createAltTheorySession(config: AltTheoryConfig) {
  return createAltTheorySessionWithManager(config, createSessionManager(config), {
    openedFrom: "new",
    manifestFileName: "assembly-manifest.json",
    originalManifest: null,
    initialWarnings: [],
  });
}

export function setCodexImageToolAvailable(
  session: Pick<Awaited<ReturnType<typeof createAgentSession>>["session"], "getActiveToolNames" | "getAllTools" | "setActiveToolsByName">,
  connected: boolean,
): void {
  if (!session.getAllTools().some(tool => tool.name === CODEX_IMAGE_TOOL)) return;
  const active = session.getActiveToolNames();
  if (active.includes(CODEX_IMAGE_TOOL) === connected) return;
  session.setActiveToolsByName(connected
    ? [...active, CODEX_IMAGE_TOOL]
    : active.filter(name => name !== CODEX_IMAGE_TOOL));
}

export async function openAltTheorySession(
  config: AltTheoryOpenExistingConfig
) {
  const sessionManager = config.sessionFile
    ? SessionManager.open(
        resolve(config.sessionFile),
        resolve(config.piSessionDir),
        config.overrideSessionCwd ? resolve(config.sessionCwd) : undefined,
      )
    : createSessionManager(config);
  return createAltTheorySessionWithManager(config, sessionManager, {
    openedFrom: "existing",
    // A released runtime reopening is not a resume: nothing is written.
    manifestFileName: config.writeManifest === false ? null : "resume-manifest.json",
    originalManifest: config.originalManifest ?? null,
    initialWarnings: [],
  });
}

async function createAltTheorySessionWithManager(
  config: AltTheoryConfig,
  sessionManager: SessionManager,
  openMode: {
    openedFrom: "new" | "existing";
    manifestFileName: string | null;
    originalManifest: AssemblyManifest | null;
    initialWarnings: string[];
  }
) {
  const {
    sessionId,
    sessionCwd,
    piSessionDir,
    recordsDir,
    writeDir,
    kbDir,
  } = config;

  // Resolve paths
  const cwd = resolve(sessionCwd);
  const resolvedPiSessionDir = resolve(piSessionDir);
  const resolvedWriteDir = resolve(writeDir);
  const resolvedRecordsDir = resolve(recordsDir);
  const resolvedKbDir = resolve(kbDir);
  const resolvedWritableAssetDir = resolve(
    config.writableAssetDir ?? "runs/local-assets"
  );
  const resolvedAppContextPath = resolve(config.appContextPath);
  const resolvedSoulPath = config.soulPath ? resolve(config.soulPath) : null;
  const resolvedRolePresetPath = config.rolePresetPath
    ? resolve(config.rolePresetPath)
    : null;
  const resolvedCustomInstructionPath = config.customInstructionPath
    ? resolve(config.customInstructionPath)
    : null;
  const resolvedPiPromptTemplatesDir = config.piPromptTemplatesDir
    ? resolve(config.piPromptTemplatesDir)
    : null;
  const agentDir = getAgentDir();
  const sessionHeader = sessionManager.getHeader() as
    | { id: string; promptCacheFamilyId?: unknown }
    | null;
  const promptCacheFamilyId =
    typeof sessionHeader?.promptCacheFamilyId === "string"
      ? sessionHeader.promptCacheFamilyId
      : (sessionHeader?.id ?? sessionId);
  const runtimeState = {
    runtimeMode: config.runtimeMode ?? ("alt-theory" as RuntimeMode),
    altMode: config.altMode ?? ("work" as AltMode),
    nativePiScanAltSkills: config.nativePiScanAltSkills !== false,
    // Full Access follows the conversation (M2, 2026-09-24): the session
    // service persists it in the header and hands it back on every assembly.
    fullAccess: config.fullAccess === true,
    smartApproval: (config.smartApproval === "strict" ? "strict" : config.smartApproval === true) as SmartApprovalSetting,
    scopedAuto: config.scopedAuto === true,
    allowInstalls: config.allowInstalls === true,
    // A switch to read-only waiting for the turn to end already mediates
    // like read-only (turning permissions down mid-run is always safe).
    readOnlyHeld: false,
  };
  const resourceDiscovery = config.resourceDiscovery ?? "dev-debug";
  const resolvedSkillsDir = config.skillsDir ? resolve(config.skillsDir) : null;

  // --- 1. Read semantic assets ---
  const appContextContent = readRequiredTextAsset(
    resolvedAppContextPath,
    "ALTTHEORY.md"
  );
  const soulContent = resolvedSoulPath
    ? readRequiredTextAsset(resolvedSoulPath, "soul")
    : null;
  const rolePresetContent = resolvedRolePresetPath
    ? readRequiredTextAsset(resolvedRolePresetPath, "role preset")
    : null;
  const customInstructionContent = resolvedCustomInstructionPath
    ? readRequiredTextAsset(resolvedCustomInstructionPath, "custom instruction")
    : null;

  // --- 2. Assemble prompt layers ---
  // Alt Theory owns its behavior assets. Native Pi is subtractive: Pi's base
  // prompt plus only app infrastructure instructions and Custom Instruction.
  const altSections: string[] = [];
  altSections.push(`## Alt Theory Application Context\n${appContextContent}`);
  if (soulContent) {
    altSections.push(`## Soul\n${soulContent}`);
  }
  if (rolePresetContent) {
    altSections.push(`## Role\n${rolePresetContent}`);
  }
  const kbDomain = config.kbDomain ?? "all";
  const kbLibraries = kbDomain === KB_DISABLED_DOMAIN ? [] : config.kbLibraries ?? [];
  const kbSettings = config.dataDir ? resolve(config.dataDir, APP_SETTINGS_FILE) : null;
  const initialKbPrompt = formatKbPrompt(kbLibraries, kbSettings);
  let currentKbPrompt = initialKbPrompt;
  altSections.push(`## Knowledge Base\n${initialKbPrompt}`);
  const describeKb = (domain: string, libraries: KbLibrary[]): AssemblyManifest["kb"] => ({
    rootDir: resolvedKbDir,
    domain,
    domainPath: domain === "all" || domain === KB_DISABLED_DOMAIN ? null : libraries[0]?.dir ?? null,
    domainExists: domain !== KB_DISABLED_DOMAIN && (domain === "all" || libraries.length > 0),
    libraries: libraries.map(({ slug, name, dir }) => ({ slug, name, dir })),
  });
  altSections.push(
    ["## Skill Precedence", skillPrecedenceGuidance(config.skillPrecedence)].join("\n")
  );
  const sharedSections: string[] = [];
  if (customInstructionContent) {
    sharedSections.push(`## Custom Instruction\n${customInstructionContent}`);
  }
  for (const section of config.extraPromptSections ?? []) {
    sharedSections.push(section);
  }
  const isReadOnly = () => runtimeState.altMode === "read-only";
  const mediatesReadOnly = () => isReadOnly() || runtimeState.readOnlyHeld;
  // Full Access stays stored across permission switches but is only
  // effective outside read-only; read-only keeps it dormant, not cleared.
  const isFullAccessEffective = () => runtimeState.fullAccess && !mediatesReadOnly();
  // Scoped-auto is a dedicated zero-popup policy; Full Access and read-only supersede it.
  const isScopedAutoEffective = () =>
    runtimeState.scopedAuto && !runtimeState.fullAccess && !mediatesReadOnly();
  // Full wins when both are stored; scoped-auto uses its own reviewer branch; read-only keeps all dormant.
  const isSmartApprovalEffective = () =>
    runtimeState.smartApproval !== false && !runtimeState.scopedAuto && !runtimeState.fullAccess && !mediatesReadOnly();
  // Session-scoped audit sink, shared by the security extension and the
  // approvals of messages to other conversations (session-service).
  const recordAudit = (entry: SecurityAuditEntry) =>
    appendFileSync(join(resolvedRecordsDir, "security-audit.jsonl"), `${JSON.stringify(entry)}\n`);
  // One approver for every approval of this conversation: commands and
  // files (security extension) and messages to other conversations.
  const approver = createApprover({
    reviewAction: config.reviewAction,
    audit: (entry) => recordAudit({ timestamp: new Date().toISOString(), ...entry }),
  });
  // Writable/readable roots are computed by the one root-policy module,
  // evaluated per call: the Alt writable roots plus the workspace (primary +
  // the project's companion folders, both read live from the folder policy).
  // Read-only keeps the same roots; the security extension asks before every
  // write there. Shared by the guarded write tool, the security extension,
  // and the assembly manifest.
  const altWritableRoots = [resolvedWriteDir, resolvedWritableAssetDir];
  // "Allow for this conversation" grants outlive the runtime (R1, perf plan
  // WP 2.1): reclaim, replacement and restart reopen with them.
  const approvals = readConversationApprovals(resolvedRecordsDir);
  const sessionAllowances = new Set(approvals.keys);
  const approvedWritableRoots = new Set(approvals.writableRoots);
  const saveApprovals = () =>
    writeJsonAtomic(join(resolvedRecordsDir, APPROVALS_FILE), {
      schemaVersion: 1,
      keys: [...sessionAllowances],
      writableRoots: [...approvedWritableRoots],
    });
  // Read-only "Allow once" outside the roots: one path, consumed by the
  // guarded write that follows the approval.
  const onceWritablePaths = new Set<string>();
  const projectSecondaryDirs = () =>
    config.readFolderPolicy?.().projectSecondaryDirs ?? [];
  const taskTempDirs = config.tempDirs ?? systemTempDirs();
  const configuredExtraWritableDirs = (config.extraWritableDirs ?? [])
    .map((dir) => dir.trim())
    .filter(Boolean)
    .map((dir) => resolve(dir));
  const sessionRootsForMode = (): { readable: Root[]; writable: Root[] } => {
    const folderPolicy = config.readFolderPolicy?.();
    return sessionRoots({
      writeDir: resolvedWriteDir,
      assetDir: resolvedWritableAssetDir,
      cwd,
      approvedDirs: [...approvedWritableRoots, ...configuredExtraWritableDirs],
      kbDir: resolvedKbDir,
      trustedReadRoots: [
        ...(config.trustedReadRoots ?? []),
        ...(config.kbReadableDirs?.() ?? kbLibraries.map((library) => library.dir)),
      ],
      skillsDir: resolvedSkillsDir,
      globalFolders: folderPolicy?.globalFolders ?? [],
      projectSecondaryDirs: folderPolicy?.projectSecondaryDirs ?? [],
      tempDirs: taskTempDirs,
    });
  };
  const writableRootsForMode = () => sessionRootsForMode().writable;
  // One scan of the skills root. Pi's loader already descends into
  // subdirectories, so optional skills are just skills that a packaged build
  // does not carry.
  const altTheorySkills =
    resourceDiscovery !== "clean" && resolvedSkillsDir
      ? loadSkillsFromDir({
          dir: resolvedSkillsDir,
          source: "alt-theory",
        })
      : { skills: [], diagnostics: [] };
  const bundledSkillsForMode = () =>
    isReadOnly()
      ? {
          skills: altTheorySkills.skills.filter(
            (skill) => !SHELL_BUNDLED_SKILLS.has(skill.name)
          ),
          diagnostics: altTheorySkills.diagnostics,
        }
      : altTheorySkills;
  // User-enabled external skills, snapshot at session open (spec §6.1).
  // Loaded through Pi's own resolver so files, directories, and skill
  // packages all behave exactly as they would in Pi.
  const externalSkills =
    resourceDiscovery !== "clean" && config.externalSkillPaths?.length
      ? loadSkills({
          cwd,
          agentDir,
          skillPaths: config.externalSkillPaths,
          includeDefaults: false,
        })
      : { skills: [], diagnostics: [] };
  // Project skills from the work-capable workspace (spec §5.1): the primary
  // directory and each of the project's companion folders contribute their
  // standard project skill locations. Re-read at every loader reload so
  // companions added on the Working folders page apply.
  const workspaceSkillRoots = () => workspaceSkillDirectories(cwd, projectSecondaryDirs());
  const loadWorkspaceSkills = () =>
    resourceDiscovery !== "clean"
      ? workspaceSkillRoots()
          .filter((dir) => existsSync(dir))
          .map((dir) => loadSkillsFromDir({ dir, source: "workspace" }))
          .reduce(mergeSkills, { skills: [], diagnostics: [] })
      : { skills: [], diagnostics: [] };

  const skillSelection = config.skillSelection ?? null;
  const sessionSkillDirSets = (skillSelection?.dirs ?? []).map((dir) =>
    loadSkillsFromDir({ dir, source: "session" }));
  const onlyDirSkillSets = new Map<string, ReturnType<typeof loadSkillsFromDir>>();
  for (const source of skillSelection?.only ?? []) {
    if (source.kind === "dir" && !onlyDirSkillSets.has(source.dir)) {
      onlyDirSkillSets.set(source.dir, loadSkillsFromDir({ dir: source.dir, source: "session" }));
    }
  }
  const applySkillSelection = (catalog: ReturnType<typeof mergeSkills>) => {
    if (!skillSelection) return catalog;
    if (skillSelection.mode === "none") return { skills: [], diagnostics: catalog.diagnostics };
    let selected: ReturnType<typeof mergeSkills> =
      skillSelection.mode === "only" ? { skills: [], diagnostics: [] } : catalog;
    if (skillSelection.mode === "only") {
      for (const source of skillSelection.only) {
        if (source.kind === "dir") {
          selected = mergeSkills(selected, onlyDirSkillSets.get(source.dir) ?? { skills: [], diagnostics: [] });
        } else {
          const match = catalog.skills.find((skill) => skill.name === source.name);
          if (match) selected = mergeSkills(selected, { skills: [match], diagnostics: [] });
        }
      }
    }
    for (const set of sessionSkillDirSets) selected = mergeSkills(selected, set);
    if (skillSelection.exclude.length > 0) {
      const excluded = new Set(skillSelection.exclude);
      selected = { ...selected, skills: selected.skills.filter((skill) => !excluded.has(skill.name)) };
    }
    return selected;
  };
  const settingsManager = SettingsManager.create(cwd);
  const commandShell = selectSessionShell(settingsManager.getShellPath());
  if (commandShell.tool === "bash" && commandShell.shellPath) {
    settingsManager.applyOverrides({ shellPath: commandShell.shellPath });
  }
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    additionalPromptTemplatePaths: resolvedPiPromptTemplatesDir
      ? [resolvedPiPromptTemplatesDir]
      : [],
    // Ambient extension discovery stays off: app infrastructure extensions are
    // explicit in both runtimes.
    // Only explicit factories load. The security extension registers last so
    // it evaluates tool input as finally mutated by earlier handlers — a
    // block from any handler short-circuits execution regardless of order.
    noExtensions: true,
    extensionFactories: [
      ...(config.extensionFactories ?? []),
      (pi) => {
        pi.on("before_agent_start", (_event, context) => {
          const policy = config.readFolderPolicy?.();
          const folders = [
            `Main folder / relative link base: ${cwd}`,
            ...(resolvedWriteDir !== cwd ? [`Conversation workspace: ${resolvedWriteDir}`] : []),
            ...(policy?.projectSecondaryDirs ?? []).map((path) => `Companion folder (read/write): ${resolve(path)}`),
            ...(policy?.globalFolders ?? []).map((folder) =>
              `Global folder (${folder.writable ? "read/write" : "read-only"}): ${resolve(folder.path)}`),
          ];
          const content = `Current folder context:\n${folders.join("\n")}`;
          const previous = [...context.sessionManager.buildContextEntries()].reverse().find((entry) =>
            entry.type === "custom_message" && entry.customType === "alt-theory-folders");
          if (previous?.type === "custom_message" && previous.content === content) return;
          // Append only when folders change, preserving the existing request prefix.
          return { message: {
            customType: "alt-theory-folders",
            content,
            display: false,
          } };
        });
        pi.on("before_provider_headers", (event, context) => {
          const baseUrl = context.model?.baseUrl;
          // Custom provider names bypass Pi's built-in OpenCode header wrapper.
          if (/^https:\/\/opencode\.ai\//i.test(baseUrl ?? "")) {
            event.headers["x-opencode-session"] = sessionId;
          } else {
            Object.assign(event.headers, commandCodeSessionHeaders(baseUrl, sessionId));
          }
        });
      },
      (pi) => {
        pi.on("before_agent_start", (_event, context) => {
          if (runtimeState.runtimeMode !== "alt-theory") return;
          const previous = [...context.sessionManager.buildContextEntries()].reverse().find((entry) =>
            entry.type === "custom_message" && entry.customType === "alt-theory-kb");
          const content = `Current knowledge-base selection (supersedes the previous selection):\n${currentKbPrompt}`;
          if (previous?.type === "custom_message" ? previous.content === content : currentKbPrompt === initialKbPrompt) return;
          return { message: { customType: "alt-theory-kb", content, display: false } };
        });
      },
      createModelRemindersExtension(
        () => runtimeState.runtimeMode === "alt-theory",
        config.modelHooks !== false,
      ),
      createProactiveGuidanceExtension(
        () => runtimeState.runtimeMode === "alt-theory" && config.readProactiveGuidance?.() === true,
      ),
      // Strips orphaned toolCall blocks from errored/aborted partial
      // assistant messages so preserved break-point context never sends a
      // tool_use without its tool_result (alpha.5 M0 continuity repair).
      (pi) => {
        pi.on("before_provider_request", (event, context) => {
          try {
            const payloadText = extractSystemPromptText((event as { payload?: unknown }).payload);
            const fallback = typeof context.getSystemPrompt === "function" ? context.getSystemPrompt() : "";
            const text = payloadText || fallback;
            if (!text.trim()) return;
            const model = (context as { model?: { id?: string; provider?: string; api?: string } }).model;
            captureSystemPrompt(resolvedRecordsDir, text, {
              model: model?.id ?? null,
              provider: model?.provider ?? null,
              api: model?.api ?? null,
            });
          } catch {
            // Capture is best-effort and must never break a model request.
          }
        });
      },
      createTurnContinuityExtension(),
      createSystemHeadExtension(),
      createPromptCacheContinuityExtension(
        promptCacheFamilyId,
        // ADR 0004 D3: without a project and without a shell, the copied
        // session cwd is incidental, so parent and branch share the prefix.
        () =>
          runtimeState.runtimeMode === "alt-theory" &&
          isReadOnly() &&
          cwd === resolvedWriteDir,
      ),
      createCodemodeExtension(),
      createSecurityExtension({
        sessionCwd: cwd,
        getWritableRoots: writableRootsForMode,
        getReadableRoots: () => sessionRootsForMode().readable,
        addWritableRoot: (root) => {
          approvedWritableRoots.add(resolve(root));
          saveApprovals();
        },
        sessionAllowances,
        onAllowance: saveApprovals,
        isReadOnly: mediatesReadOnly,
        allowWriteOnce: (path) => onceWritablePaths.add(path),
        recordAudit,
        isFullAccess: isFullAccessEffective,
        protectedDirs: config.dataDir ? [resolve(config.dataDir)] : [],
        settingsFile: config.dataDir ? resolve(config.dataDir, APP_SETTINGS_FILE) : undefined,
        getKbDirs: config.kbEditableDirs,
        getCommandAllowlist: config.readCommandAllowlist,
        isSmartApproval: isSmartApprovalEffective,
        isStrictSmartApproval: () => runtimeState.smartApproval === "strict",
        isScopedAuto: isScopedAutoEffective,
        allowInstalls: () => runtimeState.allowInstalls,
        approver,
        parsePowerShell: config.parsePowerShell,
        powerShellExecutable: commandShell.tool === "powershell" ? commandShell.executable : undefined,
      }),
    ],
    noContextFiles: resourceDiscovery !== "dev-debug",
    systemPromptOverride: (base) =>
      runtimeState.runtimeMode === "alt-theory" && config.trimmedPiBasePrompt
        ? trimPiBasePrompt(base)
        : base,
    skillsOverride: (current) => {
      if (resourceDiscovery === "clean") {
        return { skills: [], diagnostics: [] };
      }
      if (runtimeState.runtimeMode === "native-pi") {
        return !runtimeState.nativePiScanAltSkills
          ? current
          : mergeSkills(current, altTheorySkills);
      }
      const base = mergeSkills(
        mergeSkills(bundledSkillsForMode(), externalSkills),
        loadWorkspaceSkills()
      );
      const catalog = resourceDiscovery === "internal"
        ? base
        : mergeSkills(current, base);
      return applySkillSelection(catalog);
    },
    // Workspace context: the primary directory and Pi's own discovery
    // (global + ancestor AGENTS.md/CLAUDE.md chain); each of the project's
    // companion folders contributes its own context file.
    agentsFilesOverride: (base) => {
      const files = [...base.agentsFiles];
      const seen = new Set(files.map((file) => file.path));
      const add = (file: { path: string; content: string } | undefined) => {
        if (file && !seen.has(file.path)) {
          files.push(file);
          seen.add(file.path);
        }
      };
      for (const file of loadProjectContextFiles({ cwd, agentDir })) {
        add(file);
      }
      for (const dir of projectSecondaryDirs()) {
        add(readWorkspaceContextFile(dir));
      }
      return { agentsFiles: files };
    },
    appendSystemPromptOverride: (base: string[]) => [
      ...base,
      ...(runtimeState.runtimeMode === "native-pi"
        ? sharedSections
        : [WORK_MODE_PREFACE, ...altSections, ...sharedSections]),
      ...(isReadOnly() ? [READ_ONLY_PROMPT_SECTION] : []),
    ],
  });
  await loader.reload();

  // --- 3. Create session ---
  // Pi's cache warming (0.86+) stays off, as before the upgrade: Alt resumes
  // turns with agent.continue(), which never settles Pi's warmer, so it kept
  // sending billed refreshes every ~4.5 min for up to an hour. Set on this
  // instance only; the user's settings file is not written.
  settingsManager.getCacheWarmingMode = () => "off";
  settingsManager.applyOverrides({ retry: { maxRetries: 5 } });
  const sessionOpts: Parameters<typeof createAgentSession>[0] = {
    cwd,
    resourceLoader: loader,
    sessionManager,
    settingsManager,
  };

  // Pi otherwise waits while searching provider defaults. The inert model is
  // never sent: the app blocks prompts until the user chooses a real model.
  if (!config.modelProvider && !config.modelId) {
    sessionOpts.model = NO_MODEL_PLACEHOLDER;
  }

  if (config.modelProvider || config.modelId) {
    if (!config.modelProvider || !config.modelId) {
      throw new Error("modelProvider and modelId must be configured together");
    }
    const modelRuntime = await ModelRuntime.create({
      authPath: config.authPath ? resolve(config.authPath) : undefined,
      modelsPath: config.modelsPath ? resolve(config.modelsPath) : undefined,
    });
    if (config.runtimeApiKey) {
      // Offline by design in Pi 0.84: setRuntimeApiKey synchronizes without
      // network (the 0.82 allowNetwork:false option became the default).
      await modelRuntime.setRuntimeApiKey(
        config.modelProvider,
        config.runtimeApiKey
      );
    }
    const model = modelRuntime.getModel(config.modelProvider, config.modelId);
    if (!model) {
      const loadError = modelRuntime.getError();
      throw new Error(
        `Unknown model: ${config.modelProvider}/${config.modelId}${
          loadError ? ` (${loadError})` : ""
        }`
      );
    }
    sessionOpts.modelRuntime = modelRuntime;
    sessionOpts.model = model;
  }
  if (config.thinkingLevel) {
    sessionOpts.thinkingLevel = config.thinkingLevel;
  }

  // Keep the full Pi tool registry (no allowlist — an allowlist is a hard
  // registry filter for the session's lifetime, which would block a later
  // in-session mode switch). The per-mode restriction is the ACTIVE tool set,
  // applied below via setActiveToolsByName. The guarded write tool is always
  // registered so it shadows Pi's builtin write in every mode.
  await Promise.all(altWritableRoots.map((root) => mkdir(root, { recursive: true })));
  const guardedWrites = createGuardedWriteOperations(
    writableRootsForMode, isFullAccessEffective, onceWritablePaths,
  );
  const trashImpl = config.trashItem ?? osTrashItem;
  const guardedTrash = async (target: string): Promise<void> => {
    const key = canonicalPathKey(target);
    const allowedOnce = onceWritablePaths.has(key);
    if (!isFullAccessEffective() && !allowedOnce) {
      assertWritablePath(target, writableRootsForMode());
    }
    await trashImpl(target);
    onceWritablePaths.delete(key);
  };
  const imageAuthPath = config.authPath && resolve(config.authPath);
  const imageTool = imageAuthPath ? createCodexImageTool(imageAuthPath, async (path, bytes) => {
    await guardedWrites.mkdir(dirname(path));
    await guardedWrites.writeImage(path, bytes);
  }) : undefined;
  sessionOpts.customTools = [
    createSessionShellTool(cwd, commandShell, settingsManager.getShellCommandPrefix(), {
      outputLifecycle: config.commandOutputLifecycle,
      backgroundCommands: config.backgroundCommands,
      sessionId: config.sessionId,
      defaultYieldMs: config.defaultCommandYieldMs,
    }),
    ...(config.backgroundCommands
      ? [
          createCommandManageTool(config.backgroundCommands, config.sessionId, {
            canManageSession: config.canManageBackgroundCommandSession,
          }),
        ]
      : []),
    createWriteToolDefinition(cwd, {
      operations: guardedWrites,
    }),
    createMoveToTrashToolDefinition(cwd, guardedTrash),
    // Web-access tools ship DISABLED: registered here so the plumbing and
    // security-extension SSRF coverage exist, but absent from every mode's
    // active set (activeToolsForMode). Enablement is a post-1.3 decision.
    ...createWebAccessToolDefinitions(),
    ...(config.extraTools ?? []),
    ...(config.optionalExtraTools ?? []),
    ...(imageTool ? [imageTool] : []),
  ];

  // Extra tools (agent team) are shared application infrastructure.
  const extraToolNames = (config.extraTools ?? []).map((tool) => tool.name);
  const optionalExtraToolNames = new Set((config.optionalExtraTools ?? []).map((tool) => tool.name));
  const activeOptionalTools = new Set<string>(
    (config.activeOptionalExtraTools ?? []).filter((name) => optionalExtraToolNames.has(name)),
  );
  const activeTools = () => [
    ...activeToolsForMode(isReadOnly(), commandShell.tool, Boolean(config.backgroundCommands)),
    ...extraToolNames,
    ...Array.from(activeOptionalTools),
    ...(imageAuthPath && hasCodexImageLogin(imageAuthPath) ? [CODEX_IMAGE_TOOL] : []),
  ];

  const { session } = await createAgentSession(sessionOpts);
  session.setActiveToolsByName(activeTools());
  const createdAt = new Date().toISOString();
  if (openMode.openedFrom === "new") {
    session.sessionManager.appendCustomEntry("alt-theory-session-created", {
      createdAt,
    });
  }

  const sessionSnapshotRoots = (config.skillSelection?.snapshotRoots ?? []).map((root) => resolve(root));
  const externalPaths = new Set(
    externalSkills.skills.map((s) => resolve(s.filePath))
  );
  const manifest: AssemblyManifest = {
    sessionId: config.sessionId,
    createdAt,
    openedFrom: openMode.openedFrom,
    appContext: {
      ...fileRef(resolvedAppContextPath),
      ...(config.appContextFile && resolvedAppContextPath
        ? {
            source: "file" as const,
            displayName: config.appContextFile.displayName,
            originPath: config.appContextFile.originPath ?? null,
          }
        : {}),
    },
    soul: {
      ...(resolvedSoulPath ? fileRef(resolvedSoulPath) : emptyFileRef()),
      slug: config.soulSlug ?? null,
    },
    rolePreset: {
      ...(resolvedRolePresetPath
        ? fileRef(resolvedRolePresetPath)
        : emptyFileRef()),
      slug: config.rolePresetSlug ?? null,
      ...(config.rolePresetFile && resolvedRolePresetPath
        ? {
            source: "file" as const,
            displayName: config.rolePresetFile.displayName,
            originPath: config.rolePresetFile.originPath,
          }
        : {}),
    },
    customInstruction: {
      ...(resolvedCustomInstructionPath
        ? fileRef(resolvedCustomInstructionPath)
        : emptyFileRef()),
      ref: config.customInstructionRef ?? null,
      optional: true,
    },
    skills: loader
      .getSkills()
      .skills.flatMap((skill) => {
        const path = resolve(skill.filePath);
        const source =
          resolvedSkillsDir && isPathInside(resolvedSkillsDir, path)
            ? ("alt-theory" as const)
            : sessionSnapshotRoots.some((root) => isPathInside(root, path))
              ? ("session" as const)
              : externalPaths.has(path)
                ? ("external" as const)
                : workspaceSkillRoots().some((root) => isPathInside(root, path))
                  ? ("workspace" as const)
                  : null;
        if (!source) return [];
        return [
          {
            name: skill.name,
            path,
            sha256: fileRef(skill.filePath).sha256,
            source,
          },
        ];
      }),
    piAdapter: {
      promptTemplatesDir: resolvedPiPromptTemplatesDir,
      promptTemplatesExist: resolvedPiPromptTemplatesDir
        ? existsSync(resolvedPiPromptTemplatesDir)
        : false,
    },
    kbDomain,
    kb: describeKb(kbDomain, kbLibraries),
    sessionCwd: cwd,
    workspace: {
      primaryDir: cwd,
    },
    piSessionDir: resolvedPiSessionDir,
    piSessionFile: session.sessionFile ?? null,
    recordsDir: resolvedRecordsDir,
    writeDir: resolvedWriteDir,
    writableRoots: writableRootsForMode().map((root) => root.path),
    model: isNoModelPlaceholder(session.model) ? null : (session.model?.id ?? null),
    provider: isNoModelPlaceholder(session.model)
      ? null
      : (session.model?.provider ?? null),
    altMode: runtimeState.altMode,
    resourceDiscovery: {
      mode: resourceDiscovery,
      skillsDir: resolvedSkillsDir,
    },
    runLabel: config.runLabel ?? null,
    testBatch: config.testBatch ?? null,
  };

  const resumeWarnings =
    openMode.openedFrom === "existing"
      ? uniqueWarnings([
          ...openMode.initialWarnings,
          ...compareResumeManifest(
            openMode.originalManifest,
            manifest,
            sessionManager.getCwd(),
            cwd
          ),
        ])
      : [];
  if (openMode.openedFrom === "existing") {
    manifest.resumedFrom = summarizeOriginalManifest(openMode.originalManifest);
    manifest.resumeWarnings = resumeWarnings;
  }


  if (openMode.manifestFileName) {
    writeJsonAtomic(join(resolvedRecordsDir, openMode.manifestFileName), manifest);
  }

  return {
    session,
    manifest,
    resumeWarnings,
    setKbDomain: (domain: string, libraries: KbLibrary[]): void => {
      currentKbPrompt = formatKbPrompt(libraries, kbSettings);
      manifest.kbDomain = domain;
      manifest.kb = describeKb(domain, libraries);
    },
    getAltMode: () => runtimeState.altMode,
    setAltMode: async (next: AltMode): Promise<void> => {
      runtimeState.readOnlyHeld = false;
      if (next === runtimeState.altMode) return;
      // Going read-only takes back every conversation-wide grant.
      if (next === "read-only" && (sessionAllowances.size || approvedWritableRoots.size)) {
        sessionAllowances.clear();
        approvedWritableRoots.clear();
        saveApprovals();
      }
      runtimeState.altMode = next;
      manifest.altMode = next;
      await loader.reload();
      session.setActiveToolsByName(activeTools());
    },
    getActiveOptionalTools: (): string[] => Array.from(activeOptionalTools),
    setOptionalToolsActive: (toolNames: string[], active: boolean): boolean => {
      let changed = false;
      for (const name of toolNames) {
        if (!optionalExtraToolNames.has(name)) continue;
        if (active && !activeOptionalTools.has(name)) {
          activeOptionalTools.add(name);
          changed = true;
        } else if (!active && activeOptionalTools.has(name)) {
          activeOptionalTools.delete(name);
          changed = true;
        }
      }
      if (changed) {
        session.setActiveToolsByName(activeTools());
      }
      return changed;
    },
    getRuntimeMode: () => runtimeState.runtimeMode,
    setRuntimeMode: async (next: RuntimeMode): Promise<void> => {
      if (next === runtimeState.runtimeMode) return;
      runtimeState.runtimeMode = next;
      await loader.reload();
      session.setActiveToolsByName(activeTools());
    },
    setNativePiScanAltSkills: async (enabled: boolean): Promise<void> => {
      if (enabled === runtimeState.nativePiScanAltSkills) return;
      runtimeState.nativePiScanAltSkills = enabled;
      await loader.reload();
    },
    /** A pending switch to read-only mediates at once (see readOnlyHeld). */
    holdReadOnly: (held: boolean): void => {
      runtimeState.readOnlyHeld = held;
    },
    getFullAccess: () => runtimeState.fullAccess,
    isFullAccessEffective,
    getReadableRoots: () => sessionRootsForMode().readable,
    setFullAccess: (enabled: boolean): void => {
      // The server rejects non-local enables. Under read-only the value is
      // dormant (isFullAccessEffective), so the order of the two switches
      // behind one permission choice does not matter.
      runtimeState.fullAccess = enabled;
    },
    getSmartApproval: () => runtimeState.smartApproval,
    isSmartApprovalEffective,
    getScopedAuto: () => runtimeState.scopedAuto,
    isScopedAutoEffective,
    getAllowInstalls: () => runtimeState.allowInstalls,
    /** Read-only in force, including a switch waiting for the turn to end. */
    mediatesReadOnly,
    recordAudit,
    setSmartApproval: (value: SmartApprovalSetting): void => {
      runtimeState.smartApproval = value;
    },
    /** Reviewer and dialog for this conversation's approvals (approval-ask.ts). */
    approver,
    getWorkspace: () => ({
      primaryDir: cwd,
    }),
    /** This conversation's "Allow for this conversation" grant keys. */
    getGrants: (): string[] => [...sessionAllowances],
    /** Add a grant, dropping keys that start with `replacing` first, and persist it. */
    addGrant: (key: string, replacing?: string): void => {
      const next = withGrant([...sessionAllowances], key, replacing);
      sessionAllowances.clear();
      for (const item of next) sessionAllowances.add(item);
      saveApprovals();
    },
  };
}

const APPROVALS_FILE = "approvals.json";

export function readConversationApprovals(recordsDir: string): { keys: string[]; writableRoots: string[] } {
  try {
    const raw = JSON.parse(readFileSync(join(recordsDir, APPROVALS_FILE), "utf-8")) as {
      keys?: unknown;
      writableRoots?: unknown;
    };
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    return { keys: strings(raw.keys), writableRoots: strings(raw.writableRoots) };
  } catch {
    return { keys: [], writableRoots: [] };
  }
}

function withGrant(keys: string[], key: string, replacing?: string): string[] {
  return [...keys.filter((item) => !(replacing && item.startsWith(replacing)) && item !== key), key];
}

/**
 * A conversation moved to another main folder: grants that name a path
 * (folders it may write, reads outside, database files) do not follow it;
 * command grants do.
 */
export function dropPathApprovals(recordsDir: string): void {
  if (!existsSync(join(recordsDir, APPROVALS_FILE))) return;
  const { keys } = readConversationApprovals(recordsDir);
  writeJsonAtomic(join(recordsDir, APPROVALS_FILE), {
    schemaVersion: 1,
    keys: keys.filter((key) => !key.startsWith("read:") && !key.startsWith("db:")),
    writableRoots: [],
  });
}

/**
 * Read a companion folder's own context file (spec §5.1; v1.5.1: companions
 * belong to the project). Matches Pi's candidate names; unlike the primary
 * directory, companion folders do not climb their ancestor chain — the user
 * added this folder, not its parents.
 */
function readWorkspaceContextFile(
  dir: string
): { path: string; content: string } | undefined {
  for (const name of ["AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"]) {
    const path = join(dir, name);
    if (existsSync(path)) {
      return { path, content: readFileSync(path, "utf-8") };
    }
  }
  return undefined;
}

function summarizeOriginalManifest(
  manifest: AssemblyManifest | null
): AssemblyManifest["resumedFrom"] {
  if (!manifest) {
    return {
      sessionId: null,
      createdAt: null,
      rolePresetSlug: null,
      kbDomain: null,
      provider: null,
      model: null,
    };
  }
  return {
    sessionId: manifest.sessionId ?? null,
    createdAt: manifest.createdAt ?? null,
    rolePresetSlug: manifest.rolePreset?.slug ?? null,
    kbDomain: manifest.kb?.domain ?? manifest.kbDomain ?? null,
    provider: manifest.provider ?? null,
    model: manifest.model ?? null,
  };
}

function createGuardedWriteOperations(
  getWritableRoots: () => Root[],
  skipBoundaryCheck?: () => boolean,
  oncePaths?: Set<string>,
): WriteOperations & { writeImage(path: string, content: Buffer): Promise<void> } {
  const roots = () => getWritableRoots();
  // A read-only "Allow once" names one physical file (canonicalPathKey, so
  // a symlinked parent cannot redirect it): the file write must be exactly
  // it and consumes it; mkdir may create the folders on the way to it.
  const approvedOnce = (path: string, folder: boolean) => {
    const target = canonicalPathKey(path);
    for (const once of oncePaths ?? []) {
      if (once === target || (folder && once.startsWith(target + sep))) return true;
    }
    return false;
  };
  // Full Access skips only the writable-root assertion; the filesystem
  // operation itself is unchanged (v1.4.8).
  const assertWritable = (path: string, folder: boolean) => {
    if (skipBoundaryCheck?.() || approvedOnce(path, folder)) return;
    assertWritablePath(path, roots());
  };
  return {
    async mkdir(dir: string): Promise<void> {
      await assertWritable(dir, true);
      await mkdir(dir, { recursive: true });
    },
    async writeFile(path: string, content: string): Promise<void> {
      await assertWritable(path, false);
      oncePaths?.delete(canonicalPathKey(path));
      await writeFile(path, content, "utf-8");
    },
    async writeImage(path, content): Promise<void> {
      await assertWritable(path, false);
      oncePaths?.delete(canonicalPathKey(path));
      await writeFile(path, content, { flag: "wx" });
    },
  };
}

function mergeSkills(
  current: { skills: Skill[]; diagnostics: ResourceDiagnostic[] },
  altTheory: { skills: Skill[]; diagnostics: ResourceDiagnostic[] }
) {
  const byName = new Map(current.skills.map((skill) => [skill.name, skill]));
  for (const skill of altTheory.skills) {
    byName.set(skill.name, skill);
  }
  return {
    skills: [...byName.values()],
    diagnostics: [...current.diagnostics, ...altTheory.diagnostics],
  };
}

function compareResumeManifest(
  original: AssemblyManifest | null,
  active: AssemblyManifest,
  originalCwd: string,
  activeCwd: string
): string[] {
  const warnings: string[] = [];
  if (!original) {
    warnings.push("original assembly manifest is missing");
    return warnings;
  }

  compareField(
    warnings,
    "provider",
    original.provider ?? null,
    active.provider ?? null
  );
  compareField(warnings, "model", original.model ?? null, active.model ?? null);
  compareField(
    warnings,
    "role preset",
    original.rolePreset?.slug ?? null,
    active.rolePreset?.slug ?? null
  );
  compareField(
    warnings,
    "KB domain",
    original.kb?.domain ?? original.kbDomain ?? null,
    active.kb?.domain ?? active.kbDomain ?? null
  );
  compareField(
    warnings,
    "app context hash",
    original.appContext?.sha256 ?? null,
    active.appContext?.sha256 ?? null
  );
  compareField(
    warnings,
    "custom instruction hash",
    original.customInstruction?.sha256 ?? null,
    active.customInstruction?.sha256 ?? null
  );
  compareField(
    warnings,
    "soul hash",
    original.soul?.sha256 ?? null,
    active.soul?.sha256 ?? null
  );
  compareField(
    warnings,
    "role preset hash",
    original.rolePreset?.sha256 ?? null,
    active.rolePreset?.sha256 ?? null
  );

  if (resolve(originalCwd) !== resolve(activeCwd)) {
    warnings.push("session cwd differs from current session workspace");
  }

  return warnings;
}

function compareField(
  warnings: string[],
  label: string,
  original: string | null,
  active: string | null
) {
  if (original !== active) {
    warnings.push(`${label} differs from original session`);
  }
}

function uniqueWarnings(warnings: string[]): string[] {
  return [...new Set(warnings)];
}

/** The OS temp folder in each spelling a command may use (`/tmp`, `/private/tmp`, $TMPDIR). */
function systemTempDirs(): string[] {
  const spellings = [tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp"])];
  return [
    ...new Set(
      spellings.flatMap((path) => {
        try {
          return [resolve(path), realpathSync(path)];
        } catch {
          return [];
        }
      }),
    ),
  ];
}
