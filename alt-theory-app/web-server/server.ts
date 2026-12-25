import { createArtifactPreview } from "./artifact-preview.js";
/**
 * Alt Theory Web Server
 *
 * Express + WebSocket backend. Static discovery uses REST; live session state
 * is owned by SessionService and WebSocket connections attach as clients.
 */

import "dotenv/config";
import express, { type Response } from "express";
import multer from "multer";
import { randomUUID } from "crypto";
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from "fs";
import { createServer } from "http";
import { homedir } from "os";
import { basename, isAbsolute, join, resolve } from "path";
import { fileURLToPath } from "url";
import WebSocket, { WebSocketServer } from "ws";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import {
  toAltMode,
  type AltMode,
  type ResourceDiscoveryMode,
  type RuntimeMode,
  KB_DISABLED_DOMAIN,
} from "../core/alt-theory-core.js";
import { resolveDataDir, resolveSessionRoot } from "../core/data-dir.js";
import { ROLE_FILE_META_NAME, ROLE_FILE_SNAPSHOT_NAME } from "../shared/role-file.js";
import { DEFAULT_STEER_BUTTONS } from "../shared/steer.js";
import { isAgentSensitivePath, isPathInside, samePath } from "../core/path-verdict.js";
import {
  resolveAgentAssetPaths,
  workspaceSkillDirectories,
  type AgentAssetPaths,
} from "../core/agent-assets.js";
import {
  isKnownKbDomain,
  listKbDomains,
  listRolePresets,
  listSouls,
  resolveRolePresetSlug,
  resolveSoulSlug,
  setExtraAssetDirs,
} from "./asset-registry.js";
import { setBackendLang, t } from "./i18n.js";
import {
  toServerMessage,
  type ClientMessage,
  type NewConversationSettings,
  type ServerMessage,
} from "./websocket-protocol.js";
import {
  getSessionRootForRequest,
  familyMemberIds,
  listDeletedSessionSummaries,
  listSessionTextFiles,
  listSessionSummaries,
  retainSessionCatalog,
  getSessionCatalogStats,
  deleteKeptFiles,
  permanentDeletionFiles,
  permanentlyDeleteSession,
  restoreDeletedSession,
  readSessionTextFile,
  healFamilyInvariants,
  readSessionAccessSummary,
  readSessionDetail,
  readSessionChanges,
  type SessionSummary,
  sessionsAttachedToDeletion,
  softDeleteSession,
  softDeleteSessionFamily,
  sweepExpiredDeletedSessions,
  readToolResultText,
  readToolInputText,
  writeSessionTextFile,
} from "./session-store.js";
import { startCommandOutputSweep } from "../core/command-output-lifecycle.js";
import { fileKind, listConversationFiles } from "./conversation-files.js";
import {
  deleteWorkspaceFile,
  isWorkspaceDownloadAllowed,
  listWorkspaceFiles,
  missingAttachmentPaths,
  retryWorkspaceExtraction,
  uploadWorkspaceFile,
  createWorkingFolderTextFile,
  renameWorkingFolderFile,
  resolveWorkingTrashTarget,
  writeWorkingFolderTextFile,
} from "./workspace-files.js";
import { FileConflictError, readTextPreview, writeUserTextFile, type WriteTextFileOptions } from "./text-file-policy.js";
import {
  SessionService,
  type SessionModelOverride,
  type SessionSelectors,
  type SessionServiceEvent,
} from "./session-service.js";
import { resolveThinkingLevel, type ResolvedThinking } from "./thinking-level.js";
import { describeFailure } from "../core/failure.js";
import { listInstructionAssets } from "./instruction-assets.js";
import { sweepIdleRuntimes } from "./runtime-retention.js";
import {
  agentConfigDir,
  ConfigValidationError,
  testProviderConnectionFromDraft,
  deleteProvider,
  fetchProviderModels,
  fetchProviderModelsFromDraftResult,
  getRuntimeModelConfig,
  getModelRuntimePaths,
  getVerifiedConfigStatus,
  thinkingLevelsForModel,
  listProviders,
  setActive,
  upsertProvider,
  type ApiType,
  type RuntimeModelConfig,
} from "./config-store.js";
import { refreshModelsDevMetadata, setModelsDevSnapshotPath } from "./models-dev-metadata.js";
import { localAccess } from "./access-policy.js";
import { ensureLocalModeDefaults } from "./local-mode-paths.js";
import { getAgentDir, loadSkillsFromDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import {
  cancelProviderAuth,
  getProviderAuthFlow,
  isProviderAuthId,
  listProviderAuthStatus,
  logoutProviderAuth,
  respondToProviderAuth,
  startProviderAuth,
} from "./provider-auth.js";
import {
  IMPORT_HARNESSES,
  isImportHarness,
} from "./session-import-shared.js";
import {
  knownWorkspacesOf,
  readAppSettings,
  resolveExternalSkillPaths,
  defaultSessionPermission,
  folderPolicyFor,
  normalizeCommandAllowlist,
  normalizeModelChain,
  readCompactionModel,
  effectiveCompactionModel,
  PERMISSIONS,
  type Permission,
  writeAppSettings,
  AUTO_WORKSPACE,
  type AutoWorkspace,
  SKILL_PRECEDENCE_VALUES,
  type AppSettings,
  type ProjectFolderSettings,
  type SkillPrecedence,
} from "./app-settings.js";
import {
  createUserPrompt,
  discoverPrompts,
  importPromptFile,
  listTrashedPrompts,
  permanentlyDeleteTrashedPrompt,
  promptButtonId,
  restoreTrashedPrompt,
  trashUserPrompt,
  userPromptsDir,
} from "./prompt-store.js";
import {
  discoverSkillResources,
  resolveTrashableSkillDir,
  scanCommonSkillFolders,
} from "./resource-discovery.js";
import {
  getProcessRecords,
  saveRecordIndexConfig,
  scanProcessRecords,
  type RecordIndexConfig,
} from "./record-index.js";
import { stageAttachment } from "./attachment-staging.js";
import { externalAgentRoutes } from "./external-agent-routes.js";
import { LocalHistory } from "./local-history.js";
import { ownLocalAgentInstance, type LocalAgentMode } from "./instance-discovery.js";
import { AgentRequestError, createLocalAgentFacade } from "./local-agent-facade.js";
import { patchMarks, readMarks, writeMarks, readBookmarks, writeBookmark, readSessionAnnotations } from "./session-marks.js";
import { latestMessage, markedItems } from "./history-reading.js";
import { reviewerRecommendations } from "./reviewer-recommendations.js";
import {
  readSubagentConfig,
  subagentConfigPath,
  subagentModelCandidates,
  THINKING_LEVELS,
  writeSubagentConfig,
} from "./subagent-config.js";
import {
  describeWorkingFolders,
  type WorkingFileOwner,
  listWorkingFolderChildren,
  recentWorkingFiles,
  searchWorkingFolder,
  readWorkingFolderTextFile,
  resolveWorkingReadableFile,
} from "./workspace-files.js";
import { ExperimentService } from "./lab-store.js";
import { ProfileBridge } from "./profile-bridge.js";
import { LabRunner } from "./lab-runner.js";
import { createLabTools } from "./lab-tools.js";
import { createLabRoutes } from "./lab-routes.js";
import { ScheduledMessageService } from "./scheduled-message-service.js";
import { sampleComposerSuggestion } from "./composer-suggestions.js";

ensureLocalModeDefaults();

const RESOURCE_ROOT = resolve(
  process.env.ALT_THEORY_RESOURCE_ROOT ?? process.cwd(),
);
const PUBLIC_DIR = resolve(
  process.env.ALT_THEORY_PUBLIC_DIR ??
    resolve(RESOURCE_ROOT, "alt-theory-app/web-server/public-v6"),
);

// Points at the MUTABLE -latest asset by convention (agent-assets/README.md):
// the name is stable while its content evolves, so this constant never needs
// to change again — no config indirection required.
const DEFAULT_ROLE_PRESET_SLUG = "role-conceptual-theory-companion-latest";
const DEFAULT_SOUL_SLUG = "soul-latest";
const DEFAULT_INSTRUCTION_REF = "default.md";

export interface AltTheoryServerOptions {
  localAgentMode?: LocalAgentMode;
  appVersion?: string;
  rendererOrigins?: string[];
  agentAssetsDir?: string;
  appContextPath?: string;
  instructionsDir?: string;
  skillsDir?: string;
  soulDir?: string;
  soulPath?: string;
  dataDir?: string;
  kbDir?: string;
  rolePresetsDir?: string;
  piPromptTemplatesDir?: string;
  publicDir?: string;
  modelProvider?: string;
  modelId?: string;
  modelsPath?: string;
  authPath?: string;
  runtimeApiKey?: string;
  thinkingLevel?: ThinkingLevel;
  resourceDiscovery?: ResourceDiscoveryMode;
  runLabel?: string | null;
  testBatch?: string | null;
  /** Desktop host injects Electron shell.trashItem; headless falls back to OS Trash. */
  trashItem?: (absolutePath: string) => Promise<void>;
  /** Desktop host callback notified whenever active background commands or scheduled messages change. */
  onPendingWorkChange?: (summary: { activeCommands: number; pendingSchedules: number; preventSleep: boolean }) => void;
}

function parseResourceDiscoveryMode(
  value: string | undefined,
): ResourceDiscoveryMode {
  if (value === "clean" || value === "internal" || value === "dev-debug") {
    return value;
  }
  if (value) {
    console.warn(
      `Unknown ALT_THEORY_RESOURCE_DISCOVERY '${value}', using internal`,
    );
  }
  // internal = Alt bundled skills plus explicitly user-enabled externals.
  // dev-debug (ambient Pi merge + context files) is an explicit dev knob:
  // external skills are only ever enabled explicitly.
  return "internal";
}

export function createAltTheoryServer(options: AltTheoryServerOptions = {}) {
  const dataDir = resolve(options.dataDir ?? resolveDataDir());
  const localAgent = options.localAgentMode
    ? ownLocalAgentInstance(dataDir, options.localAgentMode, options.appVersion)
    : undefined;
  try {
    const server = assembleAltTheoryServer(options, dataDir, localAgent);
    localAgent?.bind(server.httpServer);
    return server;
  } catch (error) {
    localAgent?.close();
    throw error;
  }
}

function assembleAltTheoryServer(
  options: AltTheoryServerOptions,
  dataDir: string,
  localAgent: ReturnType<typeof ownLocalAgentInstance> | undefined,
) {
  const assetPaths: AgentAssetPaths = resolveAgentAssetPaths(RESOURCE_ROOT, {
    agentAssetsDir: options.agentAssetsDir,
    appContextPath: options.appContextPath,
    instructionsDir: options.instructionsDir,
    skillsDir: options.skillsDir,
    soulDir: options.soulDir,
    soulPath: options.soulPath,
    rolePresetsDir: options.rolePresetsDir,
    kbDir: options.kbDir,
    piPromptTemplatesDir: options.piPromptTemplatesDir,
    modelsPath: options.modelsPath,
  });
  // models.dev baseline for a first launch or no network (perf plan WP 1.6).
  setModelsDevSnapshotPath(join(assetPaths.rootDir, "model-presets", "models-dev-snapshot.json.gz"));
  const kbDir = assetPaths.kbDir;
  const rolePresetsDir = assetPaths.rolePresetsDir;
  // User-added asset locations (alpha.5, add-only): the data-dir upload
  // folder for roles is always scanned; Settings can add more directories.
  const userRolePresetsDir = resolve(dataDir, "role-presets");
  const applyExtraAssetDirs = () => {
    const settings = readAppSettings(dataDir);
    setExtraAssetDirs({
      roleDirs: [userRolePresetsDir, ...(settings.extraRolePresetDirs ?? [])],
      kbDirs: settings.extraKbDirs ?? [],
    });
  };
  applyExtraAssetDirs();
  setBackendLang(readAppSettings(dataDir).lang ?? null);
  const soulDir = assetPaths.soulDir;
  const legacySoulPath = assetPaths.soulPath;
  const publicDir = resolve(options.publicDir ?? PUBLIC_DIR);
  const modelProvider =
    options.modelProvider ?? process.env.ALT_THEORY_MODEL_PROVIDER;
  const modelId = options.modelId ?? process.env.ALT_THEORY_MODEL_ID;
  const modelsPath = assetPaths.modelsPath;
  const resourceDiscovery = parseResourceDiscoveryMode(
    options.resourceDiscovery ?? process.env.ALT_THEORY_RESOURCE_DISCOVERY,
  );
  const skillsDir =
    options.skillsDir ??
    process.env.ALT_THEORY_SKILLS_DIR ??
    (resourceDiscovery === "clean"
      ? undefined
      : ( assetPaths.skillsDir ?? resolve(assetPaths.rootDir, "skills")));
  const instructionsDir =
    options.instructionsDir ??
    assetPaths.instructionsDir ??
    resolve(assetPaths.rootDir, "instructions");
  const runLabel =
    options.runLabel ?? process.env.ALT_THEORY_RUN_LABEL ?? null;
  const testBatch =
    options.testBatch ?? process.env.ALT_THEORY_TEST_BATCH ?? null;
  // One owner on one machine sees everything (access-policy.ts). The hosted
  // study deployment's accounts, private content and retention were removed
  // on 2026-09-26; a multi-user deployment adapts at the policy.
  const access = localAccess;

  const discoverConfiguredSkills = () => {
    const discovered = discoverSkillResources({
      altSkillsDir: skillsDir,
      agentDir: getAgentDir(),
    });
    const externalPaths = discovered.skills
      .filter((skill) => skill.source !== "alt-theory")
      .map((skill) => skill.path);
    const enabled = new Set(
      resolveExternalSkillPaths(readAppSettings(dataDir), externalPaths),
    );
    return {
      ...discovered,
      skills: discovered.skills.map((skill) => ({
        ...skill,
        enabled: skill.source === "alt-theory" || enabled.has(skill.path),
      })),
    };
  };

  const app = express();
  const httpServer = createServer(app);
  const history = new LocalHistory({ dataDir });
  if (options.localAgentMode === "desktop") httpServer.once("listening", () => history.startBackground());
  httpServer.once("close", () => { void history.close(); });
  let shuttingDown = false;
  if (localAgent) {
    app.use((req, res, next) => {
      if (shuttingDown) {
        res.status(503).json({ error: "Alt Theory is shutting down." });
        return;
      }
      if (!localAgent.isLocal(req, options.rendererOrigins)) {
        res.status(403).json({ error: "Only this machine's Alt Theory origin is allowed." });
        return;
      }
      next();
    });
  }
  // Retain the warm session catalog BEFORE startup heal so heal, trash sweep,
  // and the first GET /api/sessions all share one pass + persistent disk cache.
  httpServer.once("close", retainSessionCatalog(dataDir));
  // One pass before any session opens: older builds could leave a fork tree
  // split across working folders or with no listed representative (v1.4.1).
  try {
    healFamilyInvariants(dataDir);
  } catch (error) {
    console.warn("[alt-theory] family-invariant heal failed:", error);
  }
  const wss = new WebSocketServer({
    server: httpServer,
    ...(localAgent ? { verifyClient: ({ req }) => !shuttingDown && localAgent.isLocal(req, options.rendererOrigins) } : {}),
  });
  // ws mirrors the HTTP server's bind errors. Let the launcher handle those
  // on the HTTP server so Electron can retry a busy preferred port.
  wss.on("error", (error) => {
    if (httpServer.listening) console.warn("Alt Theory WebSocket server error:", error);
  });
  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as WebSocket & { isAlive?: boolean };
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30_000);

  httpServer.on("close", () => {
    clearInterval(heartbeatInterval);
  });

  const workspaceUpload = multer({
    storage: multer.memoryStorage(),
    // Browsers send UTF-8 file names; multer's latin1 default mangles 论文.pdf.
    defParamCharset: "utf8",
    limits: { fileSize: 20 * 1024 * 1024 },
  });

  // The file-content save route carries up to a 1 MiB edit (JSON-escaped),
  // so it parses under its own larger limit before the global 600kb parser
  // would refuse it (body-parser skips already-parsed bodies).
  app.use(
    ["/api/sessions/:sessionId/files/content", "/api/draft/files/content"],
    express.json({ limit: "2mb" })
  );
  app.use(express.json({ limit: "600kb" }));
  // Vite content-hashes files under /assets/, so they are safe to cache
  // immutably (allowing Electron/Chromium to reuse V8 bytecode caches across
  // launches), while index.html and any unhashed files stay no-store.
  const assetsRoot = resolve(publicDir, "assets");
  app.use(
    express.static(publicDir, {
      etag: false,
      lastModified: false,
      setHeaders: (res, filePath) => {
        if (isPathInside(assetsRoot, filePath)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "no-store");
        }
      },
    }),
  );
  // --- Config GUI (Pi-native model/key management) ---
  // These routes manage this machine's own model keys: a multi-user
  // deployment must never expose them.
  app.get("/config", (_req, res) => {
    res.sendFile(resolve(publicDir, "index.html"));
  });
  app.get("/api/config/status", async (_req, res) => {
    res.json(await getVerifiedConfigStatus(agentConfigDir()));
  });
  // --- Resource discovery + external skill enablement (spec §6.1) ---
  app.get("/api/resources", (_req, res) => {
    const discovered = discoverConfiguredSkills();
    res.json({
      skills: discovered.skills,
      diagnostics: discovered.diagnostics,
      note: "Settings apply to new and reopened sessions, not running ones.",
    });
  });
  app.put("/api/resources/skills", (req, res) => {
    const body = req.body as { enabledPaths?: unknown };
    const parseList = (value: unknown): string[] | null =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : null;
    const current = readAppSettings(dataDir);
    const next = {
      ...current,
      skills: { work: { enabledPaths: parseList(body.enabledPaths) } },
    };
    writeAppSettings(dataDir, next);
    res.json({ ok: true, settings: next });
  });
  // Data folder location, for "reveal in file manager" (local mode; v1.2.1 #5).
  app.get("/api/local/data-folder", (_req, res) => {
    res.json({ dataDir });
  });

  // Docs location for the external-AI setup prompt (null when the install
  // ships no docs, and the prompt omits the line).
  app.get("/api/config/docs-root", (_req, res) => {
    const docsRoot = join(RESOURCE_ROOT, "docs");
    res.json({ docsRoot: existsSync(docsRoot) ? docsRoot : null });
  });

  // --- Auto-naming of conversations (v1.2.1) ---
  app.get("/api/settings/auto-title", (_req, res) => {
    const s = readAppSettings(dataDir).autoTitle;
    res.json({
      enabled: s?.enabled !== false,
      model: s?.model ?? null,
      fallbackModels: s?.fallbackModels ?? [],
    });
  });
  app.put("/api/settings/auto-title", (req, res) => {
    const body = req.body as { enabled?: unknown; model?: unknown; fallbackModels?: unknown };
    const raw = body.model as { provider?: unknown; modelId?: unknown; thinkingLevel?: unknown } | null;
    const model =
      raw && typeof raw.provider === "string" && typeof raw.modelId === "string"
        ? {
            provider: raw.provider,
            modelId: raw.modelId,
            ...(THINKING_LEVELS.includes(raw.thinkingLevel as (typeof THINKING_LEVELS)[number])
              ? { thinkingLevel: raw.thinkingLevel as (typeof THINKING_LEVELS)[number] }
              : {}),
          }
        : null;
    const fallbacks = normalizeModelChain({ model: "-", fallbackModels: body.fallbackModels ?? [] });
    if (!fallbacks) {
      res.status(400).json({ error: "Invalid fallback models" });
      return;
    }
    const current = readAppSettings(dataDir);
    const next = {
      ...current,
      autoTitle: {
        enabled: body.enabled !== false,
        model,
        ...(fallbacks.fallbackModels.length ? { fallbackModels: fallbacks.fallbackModels } : {}),
      },
    };
    writeAppSettings(dataDir, next);
    res.json({ ok: true, autoTitle: next.autoTitle });
  });
  app.get("/api/settings/reviewer-recommendations", async (_req, res) => {
    res.json(await reviewerRecommendations(join(assetPaths.rootDir, "model-presets")));
  });
  app.get("/api/settings/compaction-model", (_req, res) => {
    res.json({ model: readAppSettings(dataDir).compactionModel ?? null });
  });
  app.put("/api/settings/compaction-model", (req, res) => {
    const raw = (req.body as { model?: unknown } | undefined)?.model;
    const model = readCompactionModel(raw);
    if (raw !== null && !model) {
      res.status(400).json({ error: "Invalid compaction model" });
      return;
    }
    writeAppSettings(dataDir, { ...readAppSettings(dataDir), compactionModel: model });
    res.json({ model: model ?? null });
  });
  // Unified helper model (v2.4): single entry point for lightweight background tasks.
  const helperModelPayload = () => {
    const settings = readAppSettings(dataDir);
    const compactionMode = settings.compactionFollowMain
      ? "main"
      : settings.compactionModel
        ? "custom"
        : "helper";
    return {
      helperModel: settings.helperModel ?? null,
      autoTitleEnabled: settings.autoTitle?.enabled !== false,
      reviewerOverride: settings.approvalReviewer ?? null,
      compactionMode,
      compactionModel: settings.compactionModel ?? null,
      hintDismissed: settings.smartApprovalHintDismissed === true,
      showAllModes: settings.showAllApprovalModes === true,
    };
  };
  app.get("/api/settings/helper-model", (_req, res) => {
    res.json(helperModelPayload());
  });
  app.put("/api/settings/helper-model", (req, res) => {
    const body = (req.body ?? {}) as {
      helperModel?: unknown;
      autoTitleEnabled?: unknown;
      reviewerOverride?: unknown;
      compactionMode?: unknown;
      compactionModel?: unknown;
      hintDismissed?: unknown;
      showAllModes?: unknown;
    };
    const settings = readAppSettings(dataDir);
    if ("helperModel" in body) {
      const chain = body.helperModel === null ? null : normalizeModelChain(body.helperModel);
      if (body.helperModel !== null && !chain) {
        res.status(400).json({ error: "Invalid helper model chain" });
        return;
      }
      if (chain) settings.helperModel = chain;
      else delete settings.helperModel;
    }
    if (typeof body.autoTitleEnabled === "boolean") {
      settings.autoTitle = {
        enabled: body.autoTitleEnabled,
        model: settings.autoTitle?.model ?? null,
        ...(settings.autoTitle?.fallbackModels?.length
          ? { fallbackModels: settings.autoTitle.fallbackModels }
          : {}),
      };
    }
    if ("reviewerOverride" in body) {
      const chain = body.reviewerOverride === null ? null : normalizeModelChain(body.reviewerOverride);
      if (body.reviewerOverride !== null && !chain) {
        res.status(400).json({ error: "Invalid reviewer model chain" });
        return;
      }
      if (chain) settings.approvalReviewer = chain;
      else delete settings.approvalReviewer;
    }
    if (body.compactionMode === "helper") {
      delete settings.compactionFollowMain;
      delete settings.compactionModel;
    } else if (body.compactionMode === "main") {
      settings.compactionFollowMain = true;
      delete settings.compactionModel;
    } else if (body.compactionMode === "custom" || "compactionModel" in body) {
      const model = readCompactionModel(body.compactionModel);
      if (body.compactionModel !== null && !model) {
        res.status(400).json({ error: "Invalid compaction model" });
        return;
      }
      delete settings.compactionFollowMain;
      if (model) settings.compactionModel = model;
      else delete settings.compactionModel;
    }
    if (body.hintDismissed === true) settings.smartApprovalHintDismissed = true;
    if (typeof body.showAllModes === "boolean") {
      if (body.showAllModes) settings.showAllApprovalModes = true;
      else delete settings.showAllApprovalModes;
    }
    writeAppSettings(dataDir, settings);
    res.json(helperModelPayload());
  });
  app.post("/api/sessions/:sessionId/explain-command", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const body = (req.body ?? {}) as { command?: unknown; reason?: unknown; lang?: unknown };
    const command = typeof body.command === "string" ? body.command.trim() : "";
    if (!command) {
      res.status(400).json({ error: "Missing command" });
      return;
    }
    try {
      const result = await sessionService.explainCommand(sessionId, command, {
        reason: typeof body.reason === "string" ? body.reason : undefined,
        lang: typeof body.lang === "string" ? body.lang : undefined,
      });
      res.json(result);
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.post("/api/sessions/:sessionId/composer-suggestion", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const snapshot = sessionService.getEphemeralSamplingSnapshot(sessionId);
    if (!snapshot) {
      res.json({ suggestion: null, sourceReplyId: null, usage: null, skippedReason: "not_open" });
      return;
    }
    const body = (req.body ?? {}) as {
      sourceReplyId?: unknown;
      preferences?: { critique?: unknown; explore?: unknown; features?: unknown };
      avoid?: unknown;
      lang?: unknown;
    };
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onClose);
    try {
      const result = await sampleComposerSuggestion(
        snapshot,
        {
          sourceReplyId: typeof body.sourceReplyId === "string" ? body.sourceReplyId : null,
          preferences: body.preferences && typeof body.preferences === "object"
            ? {
                critique: body.preferences.critique === true,
                explore: body.preferences.explore === true,
                features: body.preferences.features === true,
              }
            : undefined,
          avoid: Array.isArray(body.avoid) ? body.avoid.filter((v): v is string => typeof v === "string") : undefined,
          lang: typeof body.lang === "string" ? body.lang : undefined,
        },
        { signal: abortController.signal },
      );
      if (!res.writableEnded) res.json(result);
    } catch {
      if (!res.writableEnded) {
        res.json({
          suggestion: null,
          sourceReplyId: snapshot.lastAssistantRowId,
          usage: null,
          skippedReason: abortController.signal.aborted ? "aborted" : "error",
        });
      }
    } finally {
      res.off("close", onClose);
    }
  });
  // Smart approval's reviewer (2026-09-26): null = auto (also reflects unified helperModel).
  app.get("/api/settings/approval-reviewer", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      reviewer: settings.approvalReviewer ?? settings.helperModel ?? null,
      reviewerOverride: settings.approvalReviewer ?? null,
      helperModel: settings.helperModel ?? null,
      hintDismissed: settings.smartApprovalHintDismissed === true,
      showAllModes: settings.showAllApprovalModes === true,
    });
  });
  app.put("/api/settings/approval-reviewer", (req, res) => {
    const body = req.body as { reviewer?: unknown; hintDismissed?: unknown; showAllModes?: unknown };
    const settings = readAppSettings(dataDir);
    if ("reviewer" in body) {
      const reviewer = body.reviewer === null ? null : normalizeModelChain(body.reviewer);
      if (body.reviewer !== null && !reviewer) {
        res.status(400).json({ error: "Invalid reviewer model chain" });
        return;
      }
      if (reviewer) settings.approvalReviewer = reviewer;
      else delete settings.approvalReviewer;
    }
    if (body.hintDismissed === true) settings.smartApprovalHintDismissed = true;
    if (typeof body.showAllModes === "boolean") {
      if (body.showAllModes) settings.showAllApprovalModes = true;
      else delete settings.showAllApprovalModes;
    }
    writeAppSettings(dataDir, settings);
    res.json({
      reviewer: settings.approvalReviewer ?? settings.helperModel ?? null,
      reviewerOverride: settings.approvalReviewer ?? null,
      helperModel: settings.helperModel ?? null,
      hintDismissed: settings.smartApprovalHintDismissed === true,
      showAllModes: settings.showAllApprovalModes === true,
    });
  });
  app.get("/api/settings/feature-previews", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      lab: settings.featurePreviews?.lab === true,
    });
  });
  app.put("/api/settings/feature-previews", (req, res) => {
    const body = (req.body ?? {}) as { lab?: unknown };
    const settings = readAppSettings(dataDir);
    const next = { ...(settings.featurePreviews ?? {}) };
    if (typeof body.lab === "boolean") {
      if (body.lab) next.lab = true;
      else delete next.lab;
    }
    if (Object.keys(next).length > 0) settings.featurePreviews = next;
    else delete settings.featurePreviews;
    writeAppSettings(dataDir, settings);
    res.json({
      lab: settings.featurePreviews?.lab === true,
    });
  });
  // Separate from app/Pi settings so a broken optional agent preset file can
  // never prevent Alt Theory from opening with general/inherit.
  app.get("/api/settings/subagents", (_req, res) => {
    const loaded = readSubagentConfig(dataDir);
    res.json({
      ...loaded,
      candidates: subagentModelCandidates(loaded.config),
      path: subagentConfigPath(dataDir),
    });
  });
  app.put("/api/settings/subagents", (req, res) => {
    try {
      const config = writeSubagentConfig(dataDir, req.body);
      res.json({
        ok: true,
        config,
        candidates: subagentModelCandidates(config),
        path: subagentConfigPath(dataDir),
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  // --- Bundled-vs-user skill precedence (v1.3.0-alpha.3) ---
  app.get("/api/settings/skill-precedence", (_req, res) => {
    res.json({
      precedence: readAppSettings(dataDir).skillPrecedence ?? "prefer-bundled",
    });
  });
  app.put("/api/settings/skill-precedence", (req, res) => {
    const value = (req.body as { precedence?: unknown }).precedence;
    if (!SKILL_PRECEDENCE_VALUES.includes(value as SkillPrecedence)) {
      res.status(400).json({ error: "Unknown skill precedence" });
      return;
    }
    writeAppSettings(dataDir, {
      ...readAppSettings(dataDir),
      skillPrecedence: value as SkillPrecedence,
    });
    res.json({ ok: true, precedence: value });
  });

  // --- User-added role/KB locations (v1.3.0-alpha.5, add/retarget/remove) ---
  const missingDirs = (dirs: string[]): string[] =>
    dirs.filter((dir) => !(statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false));
  app.get("/api/resources/scan-skill-folders", (_req, res) => {
    res.json({ candidates: scanCommonSkillFolders(getAgentDir()) });
  });
  app.get("/api/settings/asset-dirs", (_req, res) => {
    const settings = readAppSettings(dataDir);
    const extraKbDirs = settings.extraKbDirs ?? [];
    res.json({
      userRolePresetsDir,
      userPromptsDir: userPromptsDir(dataDir),
      defaultSkillDirs: [join(homedir(), ".agents", "skills"), join(getAgentDir(), "skills")],
      extraRolePresetDirs: settings.extraRolePresetDirs ?? [],
      extraKbDirs,
      extraPromptDirs: settings.extraPromptDirs ?? [],
      missingKbDirs: missingDirs(extraKbDirs),
      extraSkillDirs: SettingsManager.create(process.cwd(), getAgentDir()).getSkillPaths(),
    });
  });
  app.put("/api/settings/asset-dirs", async (req, res) => {
    const body = req.body as { roleDirs?: unknown; kbDirs?: unknown; skillDirs?: unknown; promptDirs?: unknown };
    const current = readAppSettings(dataDir);
    const normKey = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
    const clean = (value: unknown, previous: string[] = []): { dirs: string[] | null; missing?: string } => {
      if (!Array.isArray(value)) return { dirs: null };
      const prevSet = new Set(previous.map((entry) => normKey(resolve(entry.trim()))));
      const seen = new Set<string>();
      const out: string[] = [];
      for (const entry of value) {
        if (typeof entry !== "string" || !entry.trim()) continue;
        const resolved = resolve(entry.trim());
        const key = normKey(resolved);
        if (seen.has(key)) continue;
        // Keep previously registered paths even if temporarily missing on disk,
        // so editing or adding another folder never silently drops a moved one.
        if (!prevSet.has(key) && !(statSync(resolved, { throwIfNoEntry: false })?.isDirectory() ?? false)) {
          return { dirs: null, missing: entry.trim() };
        }
        seen.add(key);
        out.push(resolved);
      }
      return { dirs: out };
    };
    const roleCheck = clean(body.roleDirs, current.extraRolePresetDirs ?? []);
    if (roleCheck.missing) {
      res.status(400).json({ error: `Folder does not exist: ${roleCheck.missing}` });
      return;
    }
    const kbCheck = clean(body.kbDirs, current.extraKbDirs ?? []);
    if (kbCheck.missing) {
      res.status(400).json({ error: `Knowledge folder does not exist: ${kbCheck.missing}` });
      return;
    }
    const promptCheck = clean(body.promptDirs, current.extraPromptDirs ?? []);
    if (promptCheck.missing) {
      res.status(400).json({ error: `Prompt folder does not exist: ${promptCheck.missing}` });
      return;
    }
    const roleDirs = roleCheck.dirs;
    const kbDirs = kbCheck.dirs;
    const promptDirs = promptCheck.dirs;
    if (body.skillDirs !== undefined) {
      if (!Array.isArray(body.skillDirs) || body.skillDirs.some((value) => typeof value !== "string")) {
        res.status(400).json({ error: "Invalid skill folders" });
        return;
      }
      const manager = SettingsManager.create(process.cwd(), getAgentDir());
      const previous = manager.getSkillPaths();
      const paths = [...new Set((body.skillDirs as string[]).map((path) => previous.includes(path) ? path : resolve(path)))];
      if (paths.some((path) => !previous.includes(path) && !statSync(path, { throwIfNoEntry: false })?.isDirectory())) {
        res.status(400).json({ error: "Skill folder does not exist" });
        return;
      }
      manager.setSkillPaths(paths);
      await manager.flush();
    }
    writeAppSettings(dataDir, {
      ...current,
      ...(roleDirs ? { extraRolePresetDirs: roleDirs } : {}),
      ...(kbDirs ? { extraKbDirs: kbDirs } : {}),
      ...(promptDirs ? { extraPromptDirs: promptDirs } : {}),
    });
    applyExtraAssetDirs();
    const saved = readAppSettings(dataDir);
    const savedKbDirs = saved.extraKbDirs ?? [];
    res.json({
      ok: true,
      userPromptsDir: userPromptsDir(dataDir),
      extraRolePresetDirs: saved.extraRolePresetDirs ?? [],
      extraKbDirs: savedKbDirs,
      extraPromptDirs: saved.extraPromptDirs ?? [],
      missingKbDirs: missingDirs(savedKbDirs),
      extraSkillDirs: SettingsManager.create(process.cwd(), getAgentDir()).getSkillPaths(),
    });
  });

  // --- Steer bar configuration (migrated from localStorage into app-settings.json) ---
  app.get("/api/settings/steer", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      buttons: settings.steer?.buttons ?? null,
      layout: settings.steer?.layout ?? "single",
    });
  });
  app.put("/api/settings/steer", (req, res) => {
    const body = req.body as { buttons?: unknown; layout?: unknown };
    const current = readAppSettings(dataDir);
    const nextButtons = Array.isArray(body.buttons)
      ? [
          ...new Set(
            body.buttons
              .filter((entry): entry is string => typeof entry === "string")
              .map((entry) => entry.trim())
              .filter(Boolean),
          ),
        ]
      : (current.steer?.buttons ?? [...DEFAULT_STEER_BUTTONS]);
    const nextLayout: "single" | "two-row" =
      body.layout === "two-row" || body.layout === "single"
        ? body.layout
        : (current.steer?.layout ?? "single");
    const next = { ...current, steer: { buttons: nextButtons, layout: nextLayout, defaultsVersion: 2 } };
    writeAppSettings(dataDir, next);
    res.json({ ok: true, buttons: next.steer.buttons, layout: next.steer.layout });
  });

  // --- User-defined reusable prompts (~/.alt-theory/data/prompts/*.md) ---
  const pinPromptIfRequested = (promptName: string, pinToSteer: boolean) => {
    const current = readAppSettings(dataDir);
    if (!pinToSteer) return current.steer ?? null;
    const id = promptButtonId(promptName);
    const buttons = current.steer?.buttons ? [...current.steer.buttons] : [...DEFAULT_STEER_BUTTONS];
    if (!buttons.includes(id)) buttons.push(id);
    const steer = { buttons, layout: current.steer?.layout ?? ("single" as const), defaultsVersion: 2 };
    writeAppSettings(dataDir, { ...current, steer });
    return steer;
  };
  app.get("/api/prompts", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      userPromptsDir: userPromptsDir(dataDir),
      prompts: discoverPrompts(dataDir, settings.extraPromptDirs ?? []),
    });
  });
  app.post("/api/prompts", (req, res) => {
    const body = req.body as { name?: unknown; content?: unknown; pinToSteer?: unknown };
    if (typeof body?.name !== "string" && typeof body?.content !== "string") {
      res.status(400).json({ error: "name or content is required" });
      return;
    }
    try {
      const prompt = createUserPrompt(dataDir, {
        name: typeof body.name === "string" ? body.name : "",
        content: typeof body.content === "string" ? body.content : "",
      });
      const steer = pinPromptIfRequested(prompt.name, body.pinToSteer === true);
      res.status(201).json({ ok: true, prompt, steer });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.post("/api/prompts/import-file", (req, res) => {
    const body = req.body as { sourcePath?: unknown; pinToSteer?: unknown };
    if (typeof body?.sourcePath !== "string" || !body.sourcePath.trim()) {
      res.status(400).json({ error: "sourcePath is required" });
      return;
    }
    try {
      const prompt = importPromptFile(dataDir, body.sourcePath.trim());
      const steer = pinPromptIfRequested(prompt.name, body.pinToSteer !== false);
      res.status(201).json({ ok: true, prompt, steer });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.post("/api/prompts/import-text", (req, res) => {
    const body = req.body as { fileName?: unknown; content?: unknown; pinToSteer?: unknown };
    if (typeof body?.content !== "string") {
      res.status(400).json({ error: "content is required" });
      return;
    }
    try {
      const prompt = createUserPrompt(dataDir, {
        name: typeof body.fileName === "string" ? body.fileName : "Prompt",
        content: body.content,
      });
      const steer = pinPromptIfRequested(prompt.name, body.pinToSteer !== false);
      res.status(201).json({ ok: true, prompt, steer });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.delete("/api/prompts", (req, res) => {
    const path = typeof req.body?.path === "string"
      ? req.body.path
      : typeof req.query.path === "string"
        ? req.query.path
        : "";
    if (!path) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    try {
      const trashed = trashUserPrompt(dataDir, path);
      const current = readAppSettings(dataDir);
      let steer = current.steer ?? null;
      const id = promptButtonId(trashed.name);
      if (steer?.buttons.includes(id)) {
        steer = { ...steer, buttons: steer.buttons.filter((entry) => entry !== id) };
        writeAppSettings(dataDir, { ...current, steer });
      }
      res.json({ ok: true, trashed, steer });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.get("/api/prompts/trash", (_req, res) => {
    res.json({ items: listTrashedPrompts(dataDir) });
  });
  app.post("/api/prompts/trash/:trashId/restore", (req, res) => {
    try {
      const prompt = restoreTrashedPrompt(dataDir, req.params.trashId);
      res.json({ ok: true, prompt });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.delete("/api/prompts/trash/:trashId", (req, res) => {
    try {
      permanentlyDeleteTrashedPrompt(dataDir, req.params.trashId);
      res.json({ ok: true });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.get("/api/records", async (req, res) => {
    try {
      const force = req.query.force === "1" || req.query.force === "true";
      res.json(await getProcessRecords(dataDir, { force }));
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.put("/api/records/config", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<RecordIndexConfig>;
      saveRecordIndexConfig(dataDir, body);
      res.json(await scanProcessRecords(dataDir));
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  // Working folders page (v1.5.1): projects (id, name, main folder,
  // companions) and the global readable list with its Edit ticks. Applied
  // live through the session assembly's folder-policy reader. `available`
  // says whether a folder exists on disk right now — a project survives its
  // main folder going missing (snapshot / renamed-folder case); starting a
  // conversation in it is refused until the folder returns.
  const projectRows = (
    projects: ProjectFolderSettings[]
  ): Array<ProjectFolderSettings & { available: boolean }> =>
    projects.map((project) => ({
      ...project,
      available:
        statSync(project.primaryDir, { throwIfNoEntry: false })?.isDirectory() ??
        false,
    }));
  const workingFoldersResponse = (settings: AppSettings) => ({
    knownWorkspaces: knownWorkspacesOf(settings),
    ...(settings.workingFolders ?? { global: [], projects: [] }),
    projects: projectRows(settings.workingFolders?.projects ?? []),
  });
  app.get("/api/settings/working-folders", (_req, res) => {
    res.json(workingFoldersResponse(readAppSettings(dataDir)));
  });
  app.put("/api/settings/working-folders", (req, res) => {
    const body = req.body as {
      global?: unknown;
      projects?: Array<{
        id?: unknown;
        name?: unknown;
        primaryDir?: unknown;
        secondaryDirs?: unknown;
      }>;
    };
    const current = readAppSettings(dataDir);
    const existing = current.workingFolders ?? { global: [], projects: [] };
    const dir = (value: unknown): string | null =>
      typeof value === "string" && value.trim() && existsSync(resolve(value)) ? resolve(value) : null;
    const global = Array.isArray(body.global)
      ? (body.global as Array<{ path?: unknown; writable?: unknown; access?: unknown }>)
          .map((entry) => {
            const path = dir(entry?.path);
            if (!path) return null;
            const access: "index-only" | "read" | "read-write" =
              entry?.access === "index-only" ||
              entry?.access === "read" ||
              entry?.access === "read-write"
                ? entry.access
                : entry?.writable === true
                  ? "read-write"
                  : "read";
            return { path, writable: access === "read-write", access };
          })
          .filter(
            (entry): entry is { path: string; writable: boolean; access: "index-only" | "read" | "read-write" } =>
              entry !== null,
          )
      : existing.global;
    const projects = Array.isArray(body.projects)
      ? body.projects
          .map((entry): ProjectFolderSettings | null => {
            if (
              typeof entry?.primaryDir !== "string" ||
              !entry.primaryDir.trim()
            ) {
              return null;
            }
            // Companions dedupe case-insensitively (samePath) against each
            // other and the main folder; the main folder itself is not
            // existence-checked: a project whose main folder went missing
            // stays listed so the user can re-point it.
            const primaryDir = resolve(entry.primaryDir);
            const secondaryDirs: string[] = [];
            for (const candidate of (Array.isArray(entry.secondaryDirs)
              ? entry.secondaryDirs
              : []
            )
              .map(dir)
              .filter((path): path is string => path !== null)) {
              if (
                !samePath(candidate, primaryDir) &&
                !secondaryDirs.some((kept) => samePath(kept, candidate))
              ) {
                secondaryDirs.push(candidate);
              }
            }
            return {
              id:
                typeof entry.id === "string" && entry.id.trim()
                  ? entry.id
                  : randomUUID(),
              ...(typeof entry.name === "string" && entry.name.trim()
                ? { name: entry.name }
                : {}),
              primaryDir,
              secondaryDirs,
            };
          })
          .filter((entry): entry is ProjectFolderSettings => entry !== null)
      : existing.projects;
    writeAppSettings(dataDir, { ...current, workingFolders: { global, projects } });
    res.json(workingFoldersResponse(readAppSettings(dataDir)));
  });
  // Copy a picked .md file into the user's role folder — never touches the
  // bundled role-presets directory.
  app.post("/api/role-presets/upload", (req, res) => {
    const source = (req.body as { path?: unknown }).path;
    if (typeof source !== "string" || !source.trim()) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    const resolved = resolve(source.trim());
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      res.status(400).json({ error: "File not found" });
      return;
    }
    if (!resolved.toLowerCase().endsWith(".md")) {
      res.status(400).json({ error: "A role preset is a Markdown (.md) file" });
      return;
    }
    try {
      mkdirSync(userRolePresetsDir, { recursive: true });
      const target = resolve(userRolePresetsDir, basename(resolved));
      copyFileSync(resolved, target);
      res.json({ ok: true, slug: basename(resolved, ".md"), path: target });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // --- Behavior settings ---
  app.get("/api/settings/local-history", (_req, res) => {
    res.json({ searchExternalHistory: readAppSettings(dataDir).searchExternalHistory !== false });
  });
  app.put("/api/settings/local-history", (req, res) => {
    const enabled = req.body?.searchExternalHistory;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "searchExternalHistory must be true or false." });
      return;
    }
    const settings = readAppSettings(dataDir);
    settings.searchExternalHistory = enabled;
    writeAppSettings(dataDir, settings);
    history.configure();
    if (enabled) history.refresh();
    res.json({ searchExternalHistory: enabled });
  });
  app.get("/api/settings/session-list", (_req, res) => {
    res.json(
      readAppSettings(dataDir).sessionListSort ?? {
        folders: "name",
        conversations: "modified",
      },
    );
  });
  app.put("/api/settings/session-list", (req, res) => {
    const body = req.body as { folders?: unknown; conversations?: unknown };
    if (
      (body.folders !== "name" && body.folders !== "modified") ||
      (body.conversations !== "name" && body.conversations !== "modified")
    ) {
      res.status(400).json({ error: "Unknown session-list sort" });
      return;
    }
    const settings = readAppSettings(dataDir);
    settings.sessionListSort = {
      folders: body.folders,
      conversations: body.conversations,
    };
    writeAppSettings(dataDir, settings);
    res.json({ ok: true, ...settings.sessionListSort });
  });
  // Left-list pins and when a click opens another workspace (owner 2026-11-26).
  app.get("/api/settings/navigation", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({ pinnedSessions: settings.pinnedSessions ?? [], autoWorkspace: settings.autoWorkspace ?? "always" });
  });
  app.put("/api/settings/navigation", (req, res) => {
    const body = req.body as { pinnedSessions?: unknown; autoWorkspace?: unknown };
    const pins = body.pinnedSessions;
    if (
      (pins !== undefined && (!Array.isArray(pins) || pins.some((id) => typeof id !== "string" || !id))) ||
      (body.autoWorkspace !== undefined && !(AUTO_WORKSPACE as readonly unknown[]).includes(body.autoWorkspace))
    ) {
      res.status(400).json({ error: "Invalid navigation settings" });
      return;
    }
    const settings = readAppSettings(dataDir);
    if (pins !== undefined) settings.pinnedSessions = [...new Set(pins as string[])];
    if (body.autoWorkspace !== undefined) settings.autoWorkspace = body.autoWorkspace as AutoWorkspace;
    writeAppSettings(dataDir, settings);
    res.json({ pinnedSessions: settings.pinnedSessions ?? [], autoWorkspace: settings.autoWorkspace ?? "always" });
  });
  app.get("/api/settings/default-permission", (_req, res) => {
    res.json({ permission: readAppSettings(dataDir).defaultPermission ?? "smart" });
  });
  app.put("/api/settings/default-permission", (req, res) => {
    const permission = (req.body as { permission?: unknown }).permission as Permission;
    if (!PERMISSIONS.includes(permission)) {
      res.status(400).json({ error: "Unknown permission" });
      return;
    }
    const settings = readAppSettings(dataDir);
    settings.defaultPermission = permission;
    writeAppSettings(dataDir, settings);
    res.json({ ok: true, permission });
  });
  app.get("/api/settings/command-allowlist", (_req, res) => {
    res.json({ prefixes: readAppSettings(dataDir).commandAllowlist ?? [] });
  });
  app.put("/api/settings/command-allowlist", (req, res) => {
    const prefixes = (req.body as { prefixes?: unknown }).prefixes;
    if (!Array.isArray(prefixes)) {
      res.status(400).json({ error: "prefixes must be a list" });
      return;
    }
    const settings = readAppSettings(dataDir);
    settings.commandAllowlist = normalizeCommandAllowlist(prefixes);
    writeAppSettings(dataDir, settings);
    res.json({ ok: true, prefixes: settings.commandAllowlist });
  });
  app.get("/api/settings/model-hooks", (_req, res) => {
    res.json({ enabled: readAppSettings(dataDir).modelHooks !== false });
  });
  app.put("/api/settings/model-hooks", (req, res) => {
    const enabled = (req.body as { enabled?: unknown }).enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    const settings = readAppSettings(dataDir);
    if (enabled) delete settings.modelHooks;
    else settings.modelHooks = false;
    writeAppSettings(dataDir, settings);
    res.json({ ok: true, enabled });
  });
  app.get("/api/settings/runtime", (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      mode: settings.runtimeMode ?? "alt-theory",
      nativePiScanAltSkills: settings.nativePiScanAltSkills !== false,
    });
  });
  app.put("/api/settings/runtime", async (req, res) => {
    const body = req.body as {
      mode?: unknown;
      nativePiScanAltSkills?: unknown;
    };
    if (body.mode !== "alt-theory" && body.mode !== "native-pi") {
      res.status(400).json({ error: "Unknown runtime mode" });
      return;
    }
    if (typeof body.nativePiScanAltSkills !== "boolean") {
      res.status(400).json({ error: "nativePiScanAltSkills must be boolean" });
      return;
    }
    const settings = readAppSettings(dataDir);
    settings.runtimeMode = body.mode as RuntimeMode;
    settings.nativePiScanAltSkills = body.nativePiScanAltSkills;
    writeAppSettings(dataDir, settings);
    await sessionService.setRuntimeSettings(
      settings.runtimeMode,
      settings.nativePiScanAltSkills,
    );
    res.json({
      ok: true,
      mode: settings.runtimeMode,
      nativePiScanAltSkills: settings.nativePiScanAltSkills,
    });
  });

  // --- App language (v1.3.0-alpha.6) ---
  app.get("/api/settings/lang", (_req, res) => {
    res.json({ lang: readAppSettings(dataDir).lang ?? null });
  });
  app.put("/api/settings/lang", (req, res) => {
    const lang = (req.body as { lang?: unknown }).lang as
      | "auto"
      | "en"
      | "zh-Hans"
      | "zh-Hant-HK"
      | null
      | undefined;
    if (
      lang !== "auto" &&
      lang !== "en" &&
      lang !== "zh-Hans" &&
      lang !== "zh-Hant-HK" &&
      lang !== null
    ) {
      res.status(400).json({ error: "Unknown language" });
      return;
    }
    const settings = readAppSettings(dataDir);
    if (lang === null) delete settings.lang;
    else settings.lang = lang;
    writeAppSettings(dataDir, settings);
    setBackendLang(lang);
    res.json({ ok: true, lang });
  });

  app.get("/api/config/providers", (_req, res) => {
    // Answer from what is on disk and let models.dev catch up in the
    // background: awaiting a third-party host here made opening the model
    // settings page wait seconds on a stale cache or a slow network.
    void refreshModelsDevMetadata(agentConfigDir());
    res.json({ providers: listProviders(agentConfigDir()) });
  });
  app.get("/api/config/auth/providers", (_req, res) => {
    res.json({ providers: listProviderAuthStatus(agentConfigDir()) });
  });
  app.post("/api/config/auth/providers/:provider/login", (req, res) => {
    if (!isProviderAuthId(req.params.provider)) {
      res.status(400).json({ error: "Unsupported OAuth provider" });
      return;
    }
    const body = (req.body ?? {}) as { method?: unknown };
    const method = body.method === "device" ? "device" : "browser";
    const onConnected = req.params.provider === "openai-codex"
      ? () => sessionService.setCodexImageLogin(true)
      : undefined;
    res.status(202).json(startProviderAuth(agentConfigDir(), req.params.provider, onConnected, method));
  });
  app.post("/api/config/auth/providers/:provider/logout", async (req, res) => {
    if (!isProviderAuthId(req.params.provider)) {
      res.status(400).json({ error: "Unsupported OAuth provider" });
      return;
    }
    try {
      await logoutProviderAuth(agentConfigDir(), req.params.provider);
      if (req.params.provider === "openai-codex") sessionService.setCodexImageLogin(false);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  app.get("/api/config/auth/flows/:flowId", (req, res) => {
    const flow = getProviderAuthFlow(req.params.flowId);
    if (!flow) {
      res.status(404).json({ error: "Unknown auth flow" });
      return;
    }
    res.json(flow);
  });
  app.post("/api/config/auth/flows/:flowId/respond", (req, res) => {
    const body = req.body as { promptId?: unknown; value?: unknown };
    if (typeof body.promptId !== "string" || typeof body.value !== "string") {
      res.status(400).json({ error: "promptId and value are required" });
      return;
    }
    const flow = respondToProviderAuth(
      req.params.flowId,
      body.promptId,
      body.value,
    );
    if (!flow) {
      res.status(409).json({ error: "Auth prompt is no longer active" });
      return;
    }
    res.json(flow);
  });
  app.delete("/api/config/auth/flows/:flowId", (req, res) => {
    const flow = cancelProviderAuth(req.params.flowId);
    if (!flow) {
      res.status(404).json({ error: "Unknown auth flow" });
      return;
    }
    res.json(flow);
  });
  app.post("/api/config/fetch-models", async (req, res) => {
    const body = req.body as {
      provider?: unknown;
      baseUrl?: unknown;
      api?: unknown;
      apiKey?: unknown;
    };
    try {
      res.json({
        ...(await fetchProviderModelsFromDraftResult(agentConfigDir(), {
          provider: typeof body.provider === "string" ? body.provider : "",
          baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
          api: typeof body.api === "string" ? (body.api as ApiType) : undefined,
          apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
        })),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.post("/api/config/test-connection", async (req, res) => {
    const body = req.body as {
      provider?: unknown;
      baseUrl?: unknown;
      api?: unknown;
      apiKey?: unknown;
      keyStorage?: unknown;
      modelId?: unknown;
    };
    try {
      res.json(
        await testProviderConnectionFromDraft(agentConfigDir(), {
          provider: typeof body.provider === "string" ? body.provider : "",
          baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
          api: typeof body.api === "string" ? (body.api as ApiType) : undefined,
          apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
          keyStorage:
            body.keyStorage === "env" || body.keyStorage === "literal"
              ? body.keyStorage
              : undefined,
          modelId: typeof body.modelId === "string" ? body.modelId : undefined,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.post("/api/config/providers/:provider/fetch-models", async (req, res) => {
    try {
      res.json({
        models: await fetchProviderModels(agentConfigDir(), req.params.provider,),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.put("/api/config/providers/:provider", async (req, res) => {
    const provider = req.params.provider;
    const body = req.body as {
      baseUrl?: unknown;
      api?: unknown;
      apiKey?: unknown;
      keyStorage?: unknown;
      clearKey?: unknown;
      options?: unknown;
      models?: unknown;
    };
    try {
      const view = await upsertProvider(
        agentConfigDir(),
        {
          name: provider,
          baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
          api: typeof body.api === "string" ? (body.api as ApiType) : undefined,
          options:
            body.options &&
            typeof body.options === "object" &&
            !Array.isArray(body.options)
              ? (body.options as Record<string, unknown>)
              : undefined,
          apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
          models: Array.isArray(body.models) ? (body.models as never[]) : [],
        },
        {
          keyStorage:
            body.keyStorage === "env"
              ? "env"
              : body.keyStorage === "literal"
                ? "literal"
                : body.apiKey
                  ? "literal"
                  : undefined,
          clearKey: body.clearKey === true,
        },
      );
      res.json(view);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.delete("/api/config/providers/:provider", async (req, res) => {
    try {
      await
      deleteProvider(agentConfigDir(), req.params.provider);
      res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.put("/api/config/active", async (req, res) => {
    const body = req.body as { provider?: unknown; model?: unknown; thinkingLevel?: unknown };
    if (typeof body.provider !== "string" || typeof body.model !== "string") {
      res.status(400).json({ error: "provider and model are required" });
      return;
    }
    try {
      if (body.thinkingLevel !== undefined && !THINKING_LEVELS.includes(body.thinkingLevel as ThinkingLevel)) {
        res.status(400).json({ error: "Invalid thinking level" });
        return;
      }
      await setActive(agentConfigDir(), body.provider, body.model, body.thinkingLevel as ThinkingLevel | undefined);
      res.json(await getVerifiedConfigStatus(agentConfigDir()));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(error instanceof ConfigValidationError ? 400 : 500).json({
        error: message,
      });
    }
  });
  app.get("/api/role-presets", (_req, res) => {
    res.json({ rolePresets: listRolePresets(rolePresetsDir) });
  });
  app.get("/api/souls", (_req, res) => {
    res.json({ souls: listSouls(soulDir, legacySoulPath) });
  });
  function discoverDomains() {
    // Read live: the agent may have added a location to the settings file.
    applyExtraAssetDirs();
    const selectableDomains = [
      { slug: KB_DISABLED_DOMAIN, displayName: "No knowledge base" },
      { slug: "all", displayName: "All" },
      ...listKbDomains(kbDir),
    ].filter(
      (domain, index, allDomains) =>
        allDomains.findIndex((candidate) => candidate.slug === domain.slug) ===
        index,
    );
    return selectableDomains;
  }
  app.get("/api/kb-domains", (_req, res) => {
    res.json({ domains: discoverDomains() });
  });
  app.get("/api/instruction-assets", (_req, res) => {
    res.json({ instructions: listInstructionAssets(instructionsDir) });
  });
  function discoverSkillChoices() {
    // The chooser invokes a skill by name. Settings still list each installation by path.
    const byName = new Map<string, ReturnType<typeof discoverConfiguredSkills>["skills"][number]>();
    for (const skill of discoverConfiguredSkills().skills) {
      const current = byName.get(skill.name);
      if (!current || (!current.enabled && skill.enabled)) byName.set(skill.name, skill);
    }
    return [...byName.values()];
  }
  app.get("/api/skills", (_req, res) => {
    res.json({ skills: discoverSkillChoices() });
  });
  app.get("/api/app", async (_req, res) => {
    const settings = readAppSettings(dataDir);
    res.json({
      app: {
        runtimeMode: settings.runtimeMode ?? "alt-theory",
        nativePiScanAltSkills: settings.nativePiScanAltSkills !== false,
      },
      localConfig: await getVerifiedConfigStatus(agentConfigDir()),
    });
  });
  let sessionImportMod: Promise<typeof import("./session-import.js")> | null = null;
  const loadSessionImport = () => (sessionImportMod ??= import("./session-import.js"));

  app.get("/api/session-import/harnesses", (_req, res) => {
    res.json({
      harnesses: IMPORT_HARNESSES.map((harness) => ({
        harness,
        status: "ready",
      })),
    });
  });
  let claudeSourcePaths = new Map<string, string>();
  const rememberClaudeSourcePaths = (sources: readonly { sourceId: string; sourceStore?: string }[]) => {
    const paths = new Map<string, string>();
    for (const { sourceId, sourceStore } of sources) {
      if (sourceStore && !paths.has(sourceId)) paths.set(sourceId, sourceStore);
    }
    claudeSourcePaths = paths;
  };
  app.get("/api/session-import/:harness/sessions", async (req, res) => {
    const harness = req.params.harness;
    if (!isImportHarness(harness)) {
      res.status(400).json({ error: `Unknown import harness: ${harness}` });
      return;
    }
    try {
      const { discoverImportSessions } = await loadSessionImport();
      const sessions = await discoverImportSessions({ harness, dataDir });
      if (harness === "claude-code") rememberClaudeSourcePaths(sessions);
      res.json({ harness, sessions });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/session-import/:harness/search", async (req, res) => {
    const harness = req.params.harness;
    const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
    if (!isImportHarness(harness) || !query || query.length > 256) {
      res.status(400).json({ error: "Choose an import source and enter a query of up to 256 characters." });
      return;
    }
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    try {
      const result = await history.search({ query, sources: [harness], bodyOnly: true, mode: "conversation", limit: 5000 },
        { signal: controller.signal });
      if (!res.destroyed) res.json({
        pending: result.coverage.pending,
        matches: result.matches.flatMap((match) => match.session.importId && match.hits[0]
          ? [{ sourceId: match.session.importId, excerpt: match.hits[0].excerpt }] : []),
      });
    } catch {
      if (!res.destroyed) res.status(503).json({ error: "Conversation search is temporarily unavailable." });
    }
  });
  app.post("/api/session-import/:harness", async (req, res) => {
    const harness = req.params.harness;
    if (!isImportHarness(harness)) {
      res.status(400).json({ error: `Unknown import harness: ${harness}` });
      return;
    }
    const body = (req.body ?? {}) as {
      selection?: unknown;
      sourceIds?: unknown;
      changedSourcePolicy?: unknown;
      workspaceOverrides?: unknown;
      preflightOnly?: unknown;
      projectId?: unknown;
      fromCompaction?: unknown;
      compactionRevision?: unknown;
      generateSummary?: unknown;
      summary?: unknown;
    };
    const selection = body.selection ?? "selected";
    // Imported conversations start from the default permission, never Full.
    const permission = defaultSessionPermission(readAppSettings(dataDir));
    const { mode } = permission;
    const smartApproval = permission.smartApproval || permission.fullAccess;
    const changedSourcePolicy = body.changedSourcePolicy ?? "skip";
    if (selection !== "all" && selection !== "selected") {
      res.status(400).json({ error: "selection must be 'all' or 'selected'" });
      return;
    }
    if (changedSourcePolicy !== "skip" && changedSourcePolicy !== "copy") {
      res.status(400).json({
        error: "changedSourcePolicy must be 'skip' or 'copy' in this backend slice",
      });
      return;
    }
    const sourceIds = Array.isArray(body.sourceIds)
      ? body.sourceIds.filter((value): value is string => typeof value === "string",)
      : [];
    if (selection === "selected" && sourceIds.length === 0) {
      res.status(400).json({ error: "sourceIds are required for selected import" });
      return;
    }
    const workspaceOverrides =
      body.workspaceOverrides && typeof body.workspaceOverrides === "object"
        ? (body.workspaceOverrides as Record<string, unknown>)
        : {};
    const preflightOnly = body.preflightOnly === true;
    const projectId = typeof body.projectId === "string" ? body.projectId : undefined;
    const fromCompaction = body.fromCompaction === true;
    const compactionRevision = typeof body.compactionRevision === "string" ? body.compactionRevision : undefined;
    const summary = typeof body.summary === "string" ? body.summary : undefined;
    if ((fromCompaction || body.generateSummary === true || summary?.trim()) &&
      (selection !== "selected" || sourceIds.length !== 1 || !compactionRevision)) {
      res.status(400).json({ error: "Choose one conversation and run Import check before using its compaction." });
      return;
    }

    try {
      const { discoverImportSessions, getImportAdapter, importSelectedSession } = await loadSessionImport();
      const adapter = getImportAdapter(harness);
      const located = harness === "claude-code" && selection === "selected"
        ? sourceIds.map((id) => claudeSourcePaths.get(id))
        : undefined;
      const selectedClaudePaths = located?.every((path) => path !== undefined) ? [...new Set(located)] : undefined;
      const discovered = await discoverImportSessions({ harness, dataDir }, selectedClaudePaths);
      if (harness === "claude-code" && !selectedClaudePaths) rememberClaudeSourcePaths(discovered);
      const selected =
        selection === "all"
          ? discovered
          : discovered.filter((source) => sourceIds.includes(source.sourceId));
      const missingSourceIds =
        selection === "selected"
          ? sourceIds.filter(
              (sourceId) => !selected.some((source) => source.sourceId === sourceId),
            )
          : [];
      if (missingSourceIds.length > 0) {
        res.status(400).json({
          error: "One or more sourceIds are not present in current discovery",
          missingSourceIds,
        });
        return;
      }
      if (body.generateSummary === true) {
        const { importCompaction, generateImportSummary, NoCompactionModelError } = await import("./session-import-compaction.js");
        const source = selected[0]!;
        const preflight = adapter.preflight(source);
        if (preflight.sourceFingerprint !== compactionRevision) {
          res.status(409).json({ error: "The source changed. Run Import check again to generate its summary." });
          return;
        }
        const compaction = importCompaction(preflight.piSessionJsonl);
        if (!compaction || compaction.hasSourceSummary || !compaction.canGenerate) {
          res.status(400).json({ error: "This import does not need a generated summary or has no readable earlier messages." });
          return;
        }
        const config = resolveLocalRuntimeModelConfig();
        const localPaths = getModelRuntimePaths(agentConfigDir());
        const controller = new AbortController();
        const abort = () => controller.abort();
        res.once("close", abort);
        try {
          const generated = await generateImportSummary(compaction, {
            compactionModel: effectiveCompactionModel(readAppSettings(dataDir)) ?? undefined,
            modelProvider: config.modelProvider ?? modelProvider,
            modelId: config.modelId ?? modelId,
            modelsPath: config.modelsPath ?? modelsPath ?? localPaths.modelsPath,
            authPath: config.authPath ?? options.authPath ?? localPaths.authPath,
            runtimeApiKeyProvider: modelProvider,
            runtimeApiKey: options.runtimeApiKey ?? process.env.ALT_THEORY_MODEL_API_KEY,
          }, controller.signal);
          res.json({ harness, results: [{ sourceId: source.sourceId, status: "ready", sessionId: null, ...generated }] });
        } catch (error) {
          if (!(error instanceof NoCompactionModelError)) throw error;
          res.status(409).json({ code: "compaction_model_required", error: error.message });
        } finally {
          res.off("close", abort);
        }
        return;
      }
      const importSelectors = createDraftSelectors();
      const importSessions = listSessionSummaries(dataDir).sessions;
      const results = selected.map((source) => importSelectedSession(
        adapter, source, {
          dataDir, mode, smartApproval,
          rolePresetSlug: importSelectors.rolePresetSlug,
          soulSlug: importSelectors.soulSlug,
        }, {
          changedSourcePolicy, workspaceOverride: workspaceOverrides[source.sourceId],
          preflightOnly, projectId, importSessions, fromCompaction, compactionRevision, summary,
        },
      ));
      res.json({ harness, results });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({ error: message });
    }
  });
  app.get("/api/sessions", (req, res) => {
    const list = listSessionSummaries(dataDir);
    const activity = sessionService.sessionActivity();
    res.json({
      ...list,
      sessions: list.sessions.filter((session) =>
        access.canList(req, session.sessionId),
      ).map((session) => ({
        ...session,
        runStatus: activity.get(session.sessionId) ?? "idle",
      })),
    });
  });
  app.get("/api/sessions/search-content", async (req, res) => {
    const query = typeof req.query.query === "string" ? req.query.query.trim() : "";
    if (query.length > 256) {
      res.status(400).json({ error: "Search query is too long" });
      return;
    }
    if (!query) {
      res.json({ sessionIds: [] });
      return;
    }
    const nativeIds = listSessionSummaries(dataDir).sessions.filter(({ sessionId }) =>
      access.canList(req, sessionId) && access.canReadContent(req, sessionId)).map(({ sessionId }) => sessionId);
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    try {
      const found = await history.search({
        query, sources: ["alt-theory"], mode: "conversation", nativeIds, limit: nativeIds.length || 1,
      }, { signal: controller.signal });
      if (!res.destroyed) res.json({
        sessionIds: found.matches.map((match) => match.session.sessionId),
        pending: found.coverage.pending,
      });
    } catch {
      if (!res.destroyed) res.status(503).json({ error: "Conversation search is temporarily unavailable." });
    }
  });
  app.get("/api/sessions/trash", (req, res) => {
    const list = listDeletedSessionSummaries(dataDir);
    res.json({
      ...list,
      sessions: list.sessions.filter((session) =>
        access.canList(req, session.sessionId),
      ),
    });
  });
  app.head("/api/sessions/:sessionId", (req, res) => {
    const { sessionId } = req.params;
    const summary = readSessionAccessSummary(dataDir, sessionId);
    const available = summary && !summary.deletedAt &&
      access.canList(req, sessionId) && access.canReadContent(req, sessionId);
    res.sendStatus(available ? 200 : 404);
  });
  app.get("/api/sessions/:sessionId", (req, res) => {
    const sessionId = req.params.sessionId;
    const sessionRoot = requireSessionRestContentAccess(req, res, sessionId);
    if (!sessionRoot) return;
    const detail = readSessionDetail(dataDir, sessionId);
    if (!detail) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return;
    }
    res.json({ ...detail, sessionRoot });
  });
  app.get("/api/sessions/:sessionId/system-prompts", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const info = sessionService.systemPromptInfo(sessionId, {
      entryId: typeof req.query.entryId === "string" ? req.query.entryId : undefined,
      rowId: typeof req.query.rowId === "string" ? req.query.rowId : undefined,
      runId: typeof req.query.runId === "string" ? req.query.runId : undefined,
    });
    if (!info) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return;
    }
    res.json(info);
  });
  app.get("/api/sessions/:sessionId/changes", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const changes = readSessionChanges(dataDir, sessionId);
    if (!changes) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return;
    }
    res.json(changes);
  });
  app.delete("/api/sessions/:sessionId", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      // Delete means stop. A deleted conversation leaves the list, and with it
      // the only Stop button the user had, so a run left alive here would keep
      // writing and spending with nothing left to interrupt it.
      const activity = sessionService.sessionActivity();
      for (const attached of sessionsAttachedToDeletion(dataDir, sessionId)) {
        scheduledMessages.cancelSession(attached);
        const state = activity.get(attached);
        if (state === "running" || state === "awaiting-approval") {
          await sessionService.abort(attached, "session_deleted");
        }
        await sessionService.backgroundCommands.stopSession(attached);
      }
      const deleted = softDeleteSession(dataDir, sessionId);
      sessionService.listChanged(sessionId);
      res.json({ deleted });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  app.delete("/api/sessions/:sessionId/family", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const family = familyMemberIds(dataDir, sessionId);
      const activity = sessionService.sessionActivity();
      for (const memberId of family) {
        scheduledMessages.cancelSession(memberId);
        const state = activity.get(memberId);
        if (state === "running" || state === "awaiting-approval") {
          await sessionService.abort(memberId, "session_deleted");
        }
        await sessionService.backgroundCommands.stopSession(memberId);
      }
      const deletedSessionIds = softDeleteSessionFamily(dataDir, sessionId);
      // One list change for the family: each window re-reads the list once.
      sessionService.listChanged(sessionId);
      res.json({ deletedSessionIds });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  app.post("/api/sessions/:sessionId/restore", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const restored = restoreDeletedSession(dataDir, sessionId);
      sessionService.listChanged(sessionId);
      res.json({ restored });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  // What a permanent delete would ask about: the Trash item's kept files.
  app.get("/api/sessions/:sessionId/permanent/files", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      res.json({ files: permanentDeletionFiles(dataDir, sessionId) });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  // Conversation files page: every conversation folder that holds files,
  // permanently deleted ones included (their summaries are gone, so these
  // routes check the folder and the viewer, not a summary).
  app.get("/api/conversation-files", (req, res) => {
    res.json({
      groups: listConversationFiles(dataDir, (id) => access.canList(req, id) && access.canReadContent(req, id)),
    });
  });
  app.get("/api/conversation-files/:sessionId/raw", (req, res) => {
    const sessionId = req.params.sessionId;
    const root = resolveSessionRoot(dataDir, sessionId);
    const path = typeof req.query.path === "string" ? req.query.path : "";
    if (!root || !access.canList(req, sessionId) || !access.canReadContent(req, sessionId)) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return;
    }
    // Compare real paths: an agent-made symlink must not lead out of the
    // folder (e.g. out.png -> ~/.ssh/id_rsa).
    let target: string;
    try {
      const workspaceDir = realpathSync(join(root, "workspace"));
      target = realpathSync(resolve(workspaceDir, path));
      if (!path || !isPathInside(workspaceDir, target) || !statSync(target).isFile()) throw new Error();
    } catch {
      res.status(404).json({ error: "File not found" });
      return;
    }
    // Agent-written files are untrusted: never run them on the app's origin.
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");
    const kind = fileKind(target);
    if (kind === "doc") res.attachment(basename(target));
    res.sendFile(target, { dotfiles: "allow" });
  });
  // Only a permanently deleted conversation's kept files, and only all of them.
  app.delete("/api/conversation-files/:sessionId", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!access.canList(req, sessionId) || !access.canReadContent(req, sessionId)) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return;
    }
    try {
      deleteKeptFiles(dataDir, sessionId);
      res.json({ ok: true });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.delete("/api/sessions/:sessionId/permanent", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const deleted = permanentlyDeleteSession(
        dataDir,
        sessionId,
        (id) => sessionService.isOpen(id),
        "user_permanently_deleted",
        new Date(),
        req.query.files === "delete" ? "delete" : "keep",
      );
      // Its summary is gone, so only windows that can still read one hear it.
      sessionService.listChanged(sessionId);
      res.json({ deleted });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  app.post("/api/agents/stop", async (req, res) => {
    const { scope, sessionId } = req.body ?? {};
    if (scope !== "all") {
      if ((scope !== "current" && scope !== "family") || typeof sessionId !== "string") {
        res.status(400).json({ error: "A stop scope and session ID are required." });
        return;
      }
      if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    }
    try {
      await sessionService.stopAgents(scope, scope === "all" ? undefined : sessionId);
      res.sendStatus(204);
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  // Card 11 follow-up: recall one queued message (edit or delete) without
  // interrupting the run. `not_found` = Pi already delivered it. The staged
  // attachment paths it was queued with come back for the editor.
  app.post("/api/sessions/:sessionId/queue/retract", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const text = (req.body as { text?: unknown } | undefined)?.text;
    if (typeof text !== "string") {
      res.status(400).json({
        failure: describeFailure(new Error("text is required"), "retract_queued"),
      });
      return;
    }
    try {
      res.json(await sessionService.retractQueued(sessionId, text));
    } catch (error) {
      res.status(409).json({ failure: describeFailure(error, "retract_queued") });
    }
  });
  app.post("/api/sessions/:sessionId/list-membership", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const listed = (req.body as { listed?: unknown } | undefined)?.listed;
    if (typeof listed !== "boolean") {
      res.status(400).json({ error: "listed must be a boolean" });
      return;
    }
    try {
      const snapshot = sessionService.setSessionListed(sessionId, listed);
      sessionService.listChanged(sessionId);
      res.json({ sessionId, snapshot });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  // M4b: role swap — this conversation becomes the tree's listed
  // representative; the current one steps down.
  app.post("/api/sessions/:sessionId/promote-mainline", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const promoted = sessionService.promoteToMainline(sessionId);
      sessionService.listChanged(sessionId);
      res.json({ sessionId, ...promoted });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  // M2: a draft restored on this device drops staged files that are gone.
  // Attachments are a local-form feature, so absolute paths are checked only
  // there; relative ones need the conversation's content access.
  app.post("/api/attachments/missing", (req, res) => {
    const body = (req.body ?? {}) as { sessionId?: unknown; paths?: unknown };
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((path): path is string => typeof path === "string")
      : [];
    const sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : null;
    if (sessionId && !requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      res.json({ missing: missingAttachmentPaths(dataDir, sessionId, paths) });
    } catch (error) {
      sendFileApiError(res, error);
    }
  });

  // M4: re-point a session's working folder (local form only).
  // primaryDir null = back to the managed default.
  app.put("/api/sessions/:sessionId/workspace", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const body = req.body as { primaryDir?: unknown };
    const primaryDir =
      typeof body.primaryDir === "string" && body.primaryDir.trim()
        ? body.primaryDir
        : null;
    try {
      const snapshot = await sessionService.setSessionWorkspace(
        sessionId,
        primaryDir,
      );
      res.json({ sessionId, snapshot });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  // M4: explicit working-folder registry so empty workspaces can appear in
  // the list before any conversation exists in them. v1.5.1: the registry is
  // the project list — every project's main folder. POST creates a project
  // (a folder with no companions yet); DELETE removes the project.
  app.get("/api/workspaces", (_req, res) => {
    res.json({
      workspaces: knownWorkspacesOf(readAppSettings(dataDir)),
    });
  });
  app.post("/api/workspaces", (req, res) => {
    const body = req.body as { path?: unknown };
    const raw = typeof body.path === "string" ? body.path.trim() : "";
    if (!raw) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    const resolved = resolve(raw);
    const stat = statSync(resolved, { throwIfNoEntry: false });
    if (!stat?.isDirectory()) {
      res.status(400).json({ error: `Folder does not exist: ${resolved}` });
      return;
    }
    const settings = readAppSettings(dataDir);
    const projects = settings.workingFolders?.projects ?? [];
    if (
      !projects.some((project) => samePath(project.primaryDir, resolved))
    ) {
      const project: ProjectFolderSettings = {
        id: randomUUID(),
        primaryDir: resolved,
        secondaryDirs: [],
      };
      writeAppSettings(dataDir, {
        ...settings,
        workingFolders: {
          global: settings.workingFolders?.global ?? [],
          projects: [...projects, project],
        },
      });
    }
    res.json({ workspaces: knownWorkspacesOf(readAppSettings(dataDir)) });
  });
  app.delete("/api/workspaces", (req, res) => {
    const body = req.body as { path?: unknown };
    const raw = typeof body.path === "string" ? body.path.trim() : "";
    if (!raw) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    const target = resolve(raw);
    const settings = readAppSettings(dataDir);
    const projects = settings.workingFolders?.projects ?? [];
    writeAppSettings(dataDir, {
      ...settings,
      workingFolders: {
        global: settings.workingFolders?.global ?? [],
        projects: projects.filter(
          (project) => !samePath(project.primaryDir, target),
        ),
      },
    });
    res.json({ workspaces: knownWorkspacesOf(readAppSettings(dataDir)) });
  });
  // v1.5.1: change a project's main folder. Every conversation of the
  // project moves through the ordinary re-point path; all must be idle or
  // nothing is written. Local form only, like the per-conversation move.
  app.put("/api/projects/:projectId/main-folder", async (req, res) => {
    const body = req.body as { primaryDir?: unknown };
    const primaryDir =
      typeof body.primaryDir === "string" && body.primaryDir.trim()
        ? body.primaryDir
        : null;
    if (!primaryDir) {
      res.status(400).json({ error: "primaryDir is required" });
      return;
    }
    try {
      const result = await sessionService.repointProjectMainFolder(
        req.params.projectId,
        primaryDir,
      );
      res.json({
        project: projectRows([result.project])[0],
        movedCount: result.movedCount,
        workspaces: knownWorkspacesOf(readAppSettings(dataDir)),
      });
    } catch (error) {
      res.status(409).json({
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  app.get("/api/sessions/:sessionId/tool-result/:toolCallId", (req, res) => {
    const { sessionId, toolCallId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const after = typeof req.query.after === "string" ? req.query.after : undefined;
    const text = readToolResultText(dataDir, sessionId, toolCallId, after);
    if (text === null) {
      res.status(404).json({ error: `No result for tool call ${toolCallId}` });
      return;
    }
    res.json({ text });
  });
  app.get("/api/sessions/:sessionId/tool-input/:toolCallId", (req, res) => {
    const { sessionId, toolCallId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const entryId = typeof req.query.entryId === "string" ? req.query.entryId : "";
    const text = entryId ? readToolInputText(dataDir, sessionId, toolCallId, entryId) : null;
    if (text === null) {
      res.status(404).json({ error: `No input for tool call ${toolCallId}` });
      return;
    }
    res.json({ text });
  });
  app.get("/api/sessions/:sessionId/annotations", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    res.json(readSessionAnnotations(join(resolveSessionRoot(dataDir, sessionId)!, "records")));
  });
  app.get("/api/sessions/:sessionId/marks", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    res.json({ marks: readMarks(join(resolveSessionRoot(dataDir, sessionId)!, "records")) });
  });
  app.put("/api/sessions/:sessionId/marks", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const marks = writeMarks(join(resolveSessionRoot(dataDir, sessionId)!, "records"), asObject(req.body).marks);
      res.json({ marks });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.patch("/api/sessions/:sessionId/marks", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const body = asObject(req.body);
      const marks = patchMarks(join(resolveSessionRoot(dataDir, sessionId)!, "records"), {
        upsert: body.upsert,
        removeIds: body.removeIds,
      });
      res.json({ marks });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.get("/api/sessions/:sessionId/bookmarks", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      res.json({ bookmarks: readBookmarks(join(resolveSessionRoot(dataDir, sessionId)!, "records")) });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.put("/api/sessions/:sessionId/bookmarks", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      const body = asObject(req.body);
      res.json({
        bookmarks: writeBookmark(
          join(resolveSessionRoot(dataDir, sessionId)!, "records"),
          body.row,
          body.note,
          () => {
            try { return latestMessage(dataDir, sessionId); } catch { return undefined; }
          },
          { tags: body.tags, flagged: body.flagged },
        ),
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });
  // Sessionless collection view (when no conversation is open): every accessible conversation's bookmarks and marks.
  app.get("/api/marked", (req, res) => {
    const ids = listSessionSummaries(dataDir).sessions
      .filter((summary) => access.canList(req, summary.sessionId) && access.canReadContent(req, summary.sessionId))
      .map((summary) => summary.sessionId);
    res.json({ items: markedItems(dataDir, ids) });
  });
  // The collection pane (owner 2026-11-26): this conversation's bookmarks and
  // marks, or those of its family, project or every conversation.
  app.get("/api/sessions/:sessionId/marked", (req, res) => {
    const { sessionId } = req.params;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const scope = String(req.query.scope ?? "this");
    const summaries = listSessionSummaries(dataDir).sessions
      .filter((summary) => access.canList(req, summary.sessionId) && access.canReadContent(req, summary.sessionId));
    const self = summaries.find((summary) => summary.sessionId === sessionId);
    let ids: string[];
    if (scope === "family") ids = familyMemberIds(dataDir, sessionId);
    else if (scope === "project") {
      const dir = self?.workspacePrimaryDir ?? null;
      ids = dir ? summaries.filter((summary) => summary.workspacePrimaryDir === dir).map((summary) => summary.sessionId) : [sessionId];
    } else if (scope === "all") ids = summaries.map((summary) => summary.sessionId);
    else ids = [sessionId];
    const listed = new Set(summaries.map((summary) => summary.sessionId));
    ids = [...new Set([sessionId, ...ids])].filter((id) => id === sessionId || listed.has(id));
    res.json({ items: markedItems(dataDir, ids) });
  });
  async function browseWorkingFiles(req: express.Request, res: Response, owner: WorkingFileOwner) {
    const folderId =
      typeof req.query.folderId === "string" ? req.query.folderId : null;
    if (!folderId) {
      res.json({
        folders: describeWorkingFolders(dataDir, owner),
        ...(typeof owner === "string" ? { workspacePath: join(resolveSessionRoot(dataDir, owner)!, "workspace") } : {}),
      });
      return;
    }
    const path = typeof req.query.path === "string" ? req.query.path : "";
    const search = typeof req.query.search === "string" ? req.query.search : "";
    if (req.query.recent === "1") {
      const closed = new AbortController();
      res.on("close", () => closed.abort());
      res.json(await recentWorkingFiles(dataDir, owner, folderId, 200, closed.signal));
      return;
    }
    if (!search) {
      res.json(listWorkingFolderChildren(dataDir, owner, folderId, path));
      return;
    }
    // A newer keystroke closes this request; stop working for it.
    const closed = new AbortController();
    res.on("close", () => closed.abort());
    const token = typeof req.query.searchToken === "string" ? req.query.searchToken : undefined;
    const result = await searchWorkingFolder(dataDir, owner, folderId, search, 200, {
      token,
      signal: closed.signal,
    });
    res.json(result);
  }

  function draftFileOwner(req: express.Request): WorkingFileOwner {
    const primaryDir = typeof req.query.primaryDir === "string" && req.query.primaryDir ? req.query.primaryDir : null;
    if (!primaryDir) return { primaryDir };
    // The draft picker includes saved projects and folders of visible conversations.
    const selected = knownWorkspacesOf(readAppSettings(dataDir)).find((path) => samePath(path, primaryDir))
      ?? listSessionSummaries(dataDir).sessions.find((session) =>
        session.workspacePrimaryDir && samePath(session.workspacePrimaryDir, primaryDir)
        && access.canList(req, session.sessionId) && access.canReadContent(req, session.sessionId))?.workspacePrimaryDir;
    if (!selected) throw new Error("Unknown project folder");
    return { primaryDir: selected };
  }

  app.get("/api/draft/files", async (req, res) => {
    try {
      await browseWorkingFiles(req, res, draftFileOwner(req));
    } catch (error) {
      if (!res.destroyed) sendFileApiError(res, error);
    }
  });
  app.get("/api/draft/files/content", (req, res) => {
    try {
      res.json(readWorkingFolderTextFile(dataDir, draftFileOwner(req), String(req.query.path ?? "")));
    } catch (error) { sendFileApiError(res, error); }
  });

  app.get("/api/sessions/:sessionId/files", async (req, res) => {
    const sessionId = req.params.sessionId;
    const rootName =
      typeof req.query.root === "string" ? req.query.root : undefined;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      if (rootName === "workspace") {
        const workspace = listWorkspaceFiles(dataDir, sessionId);
        const legacy = listSessionTextFiles(dataDir, sessionId, "workspace");
        res.json({
          files: legacy.files,
          entries: workspace.files,
          workingFolders: workspace.workingFolders,
          usage: workspace.usage,
        });
        return;
      }
      if (rootName === "working") {
        await browseWorkingFiles(req, res, sessionId);
        return;
      }
      res.json(listSessionTextFiles(dataDir, sessionId, rootName));
    } catch (error) {
      if (res.destroyed) return;
      sendFileApiError(res, error);
    }
  });
  app.post(
    "/api/sessions/:sessionId/files/upload",
    workspaceUpload.single("file"),
    async (req, res) => {
      const sessionId = req.params.sessionId;
      if (!requireSessionRestContentAccess(req, res, sessionId)) return;
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "file is required" });
        return;
      }
      try {
        const result = await uploadWorkspaceFile(
          dataDir,
          sessionId,
          file.originalname,
          file.buffer,
        );
        res.json(result);
      } catch (error) {
        sendFileApiError(res, error);
      }
    },
  );
  app.post("/api/attachments/classify-drop", (req, res) => {
    const body = (req.body ?? {}) as { paths?: unknown; sessionId?: unknown; fullAccess?: unknown };
    if (!Array.isArray(body.paths) || !body.paths.every((path) => typeof path === "string")) {
      res.status(400).json({ error: "paths must be an array of strings" });
      return;
    }
    const sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : null;
    if (sessionId && !requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      res.json(sessionService.classifyDroppedFiles(body.paths, sessionId, body.fullAccess === true));
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  // Attach original files before any conversation exists; send moves the copies into it.
  app.post("/api/attachments/stage", workspaceUpload.single("file"), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: "file is required" });
      return;
    }
    try {
      res.json(await stageAttachment(dataDir, req.file.originalname, req.file.buffer));
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.post("/api/sessions/:sessionId/files/retry-extract", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    const body = req.body as { path?: unknown };
    if (typeof body?.path !== "string" || !body.path.trim()) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    try {
      const result = await retryWorkspaceExtraction(
        dataDir,
        sessionId,
        body.path,
      );
      res.json(result);
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  const artifactPreview = createArtifactPreview(dataDir);
  httpServer.once("close", () => artifactPreview.close());
  app.get("/api/draft/files/preview-url", async (req, res) => {
    try {
      res.json({ url: await artifactPreview.url(draftFileOwner(req), "working", String(req.query.path ?? "")) });
    } catch (error) { sendFileApiError(res, error); }
  });
  app.get("/api/sessions/:sessionId/files/preview-url", async (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      if (typeof req.query.root !== "string" || typeof req.query.path !== "string") {
        res.status(400).json({ error: "root and path are required" }); return;
      }
      res.json({ url: await artifactPreview.url(sessionId, req.query.root, req.query.path) });
    } catch (error) { sendFileApiError(res, error); }
  });
  app.get("/api/sessions/:sessionId/files/content", (req, res) => {
    const sessionId = req.params.sessionId;
    const rootName = typeof req.query.root === "string" ? req.query.root : "";
    const requestedPath =
      typeof req.query.path === "string" ? req.query.path : "";
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      if (rootName === "working") {
        res.json(readWorkingFolderTextFile(dataDir, sessionId, requestedPath));
        return;
      }
      res.json(readSessionTextFile(dataDir, sessionId, rootName, requestedPath),);
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  function writeFileContent(req: express.Request, res: Response, owner: WorkingFileOwner) {
    const body = req.body as {
      root?: unknown;
      path?: unknown;
      content?: unknown;
      expectedUpdatedAt?: unknown;
      expectedFolderPath?: unknown;
      force?: unknown;
      conflictCopy?: unknown;
    };
    if (
      typeof body?.root !== "string" ||
      typeof body.path !== "string" ||
      typeof body.content !== "string" ||
      (typeof owner !== "string" && body.root !== "working")
    ) {
      res.status(400).json({ error: "root, path, and content are required" });
      return;
    }
    const options: WriteTextFileOptions = {
      expectedUpdatedAt:
        typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined,
      expectedFolderPath:
        typeof body.expectedFolderPath === "string" ? body.expectedFolderPath : undefined,
      force: body.force === true,
      conflictCopy: body.conflictCopy === true,
    };
    if (
      typeof owner === "string" &&
      body.root === "records" &&
      (body.path === ROLE_FILE_SNAPSHOT_NAME || body.path === ROLE_FILE_META_NAME)
    ) {
      res.status(403).json({ error: "The saved role file is read-only." });
      return;
    }
    try {
      if (body.root === "working") {
        // Writes the user's own folder on this machine; a multi-user
        // deployment must never reach this branch.
        res.json(
          writeWorkingFolderTextFile(dataDir, owner, body.path, body.content, options),
        );
        return;
      }
      if (typeof owner !== "string") return;
      const written = writeSessionTextFile(
        dataDir,
        owner,
        body.root,
        body.path,
        body.content,
        options,
      );
      // A rename is the ui-alias record: the list shows it.
      if (body.root === "records" && body.path === "ui-alias.json") sessionService.listChanged(owner);
      res.json(written);
    } catch (error) {
      if (error instanceof FileConflictError) {
        res.status(409).json({
          error: error.message,
          currentUpdatedAt: error.currentUpdatedAt,
        });
        return;
      }
      sendFileApiError(res, error);
    }
  }
  app.put("/api/draft/files/content", (req, res) => {
    try { writeFileContent(req, res, draftFileOwner(req)); }
    catch (error) { sendFileApiError(res, error); }
  });
  app.put("/api/sessions/:sessionId/files/content", (req, res) => {
    const sessionId = req.params.sessionId;
    if (requireSessionRestContentAccess(req, res, sessionId)) writeFileContent(req, res, sessionId);
  });
  // The user's new note and rename, in their own folders (owner 2026-11-26).
  app.post("/api/draft/files/new", (req, res) => {
    try { res.json(createWorkingFolderTextFile(dataDir, draftFileOwner(req), req.body?.name)); }
    catch (error) { sendFileApiError(res, error); }
  });
  app.post("/api/sessions/:sessionId/files/new", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try { res.json(createWorkingFolderTextFile(dataDir, sessionId, req.body?.name)); }
    catch (error) { sendFileApiError(res, error); }
  });
  app.post("/api/draft/files/rename", (req, res) => {
    try { res.json(renameWorkingFolderFile(dataDir, draftFileOwner(req), req.body?.root, req.body?.path, req.body?.name)); }
    catch (error) { sendFileApiError(res, error); }
  });
  app.post("/api/sessions/:sessionId/files/rename", (req, res) => {
    const sessionId = req.params.sessionId;
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    if (
      req.body?.root === "records" &&
      [req.body?.path, req.body?.name].some((value) => value === ROLE_FILE_SNAPSHOT_NAME || value === ROLE_FILE_META_NAME)
    ) {
      res.status(403).json({ error: "The saved role file is read-only." });
      return;
    }
    try { res.json(renameWorkingFolderFile(dataDir, sessionId, req.body?.root, req.body?.path, req.body?.name)); }
    catch (error) { sendFileApiError(res, error); }
  });
  app.get("/api/sessions/:sessionId/files/download", (req, res) => {
    const sessionId = req.params.sessionId;
    const rootName = typeof req.query.root === "string" ? req.query.root : "";
    const requestedPath =
      typeof req.query.path === "string" ? req.query.path : "";
    if (rootName !== "workspace") {
      res.status(400).json({ error: "Only workspace files can be downloaded" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    if (!isWorkspaceDownloadAllowed(requestedPath)) {
      res.status(400).json({ error: "This file cannot be downloaded" });
      return;
    }
    try {
      const file = readSessionTextFile(
        dataDir,
        sessionId,
        rootName,
        requestedPath,
      );
      res.attachment(file.path);
      res.type("text/plain").send(file.content);
    } catch (error) {
      sendFileApiError(res, error);
    }
  });
  app.delete("/api/sessions/:sessionId/files/content", (req, res) => {
    const sessionId = req.params.sessionId;
    const rootName =
      typeof req.query.root === "string"
        ? req.query.root
        : typeof req.body?.root === "string"
          ? req.body.root
          : "";
    const requestedPath =
      typeof req.query.path === "string"
        ? req.query.path
        : typeof req.body?.path === "string"
          ? req.body.path
          : "";
    if (rootName !== "workspace") {
      res.status(400).json({ error: "Only workspace files can be deleted" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, sessionId)) return;
    try {
      res.json(deleteWorkspaceFile(dataDir, sessionId, requestedPath));
    } catch (error) {
      sendFileApiError(res, error);
    }
  });

  function defaultRolePresetSlug(): string | null {
    return resolveRolePresetSlug(rolePresetsDir, DEFAULT_ROLE_PRESET_SLUG)
      ? DEFAULT_ROLE_PRESET_SLUG
      : null;
  }

  function defaultSoulSlug(): string | null {
    return resolveSoulSlug(soulDir, DEFAULT_SOUL_SLUG, legacySoulPath)
      ? DEFAULT_SOUL_SLUG
      : null;
  }

  function defaultInstructionRef(): string | null {
    return listInstructionAssets(instructionsDir).some(
      (asset) => asset.ref === DEFAULT_INSTRUCTION_REF,
    )
      ? DEFAULT_INSTRUCTION_REF
      : null;
  }

  function optionalSlug(value: string | null | undefined): string | null {
    return value && value.trim() ? value : null;
  }

  function requireSessionRestContentAccess(
    req: express.Request,
    res: Response,
    sessionId: string,
  ): string | null {
    const root = getSessionRootForRequest(dataDir, sessionId);
    if (root.status === "invalid") {
      res.status(400).json({ error: `Invalid session id: ${sessionId}` });
      return null;
    }
    if (root.status === "missing") {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return null;
    }
    // The summary is all the guard reads (same check as the WebSocket
    // guard); routes that need the transcript read the detail themselves.
    const session = readSessionAccessSummary(dataDir, sessionId);
    if (!session || !access.canList(req, sessionId)) {
      res.status(404).json({ error: `Unknown session id: ${sessionId}` });
      return null;
    }
    if (!access.canReadContent(req, sessionId)) {
      res.status(403).json({ error: "Session content is private" });
      return null;
    }
    return root.sessionRoot;
  }


  const sessionService = new SessionService({
    dataDir,
    history,
    assetPaths,
    kbDir,
    rolePresetsDir,
    soulDir,
    legacySoulPath,
    modelProvider,
    modelId,
    modelsPath: modelsPath ?? undefined,
    authPath: options.authPath,
    runtimeApiKey:
      options.runtimeApiKey ?? process.env.ALT_THEORY_MODEL_API_KEY,
    thinkingLevel: options.thinkingLevel,
    resourceDiscovery,
    skillsDir,
    trustedReadRoots: [
      RESOURCE_ROOT,
      assetPaths.rootDir,
      agentConfigDir(),
      getAgentDir(),
      join(homedir(), ".agents"),
      join(homedir(), ".pi", "agent"),
    ],
    instructionsDir,
    runLabel,
    testBatch,
    trashItem: options.trashItem,
    resolveRuntimeModelConfig: () => resolveLocalRuntimeModelConfig(),
    resolveExternalSkillPaths: () => {
      const discovered = discoverSkillResources({
        altSkillsDir: skillsDir,
        agentDir: getAgentDir(),
      });
      return resolveExternalSkillPaths(
        readAppSettings(dataDir),
        discovered.skills
          .filter((skill) => skill.source !== "alt-theory")
          .map((skill) => skill.path),
      );
    },
  });

  const facade = createLocalAgentFacade({ dataDir, sessions: sessionService, defaults: createDraftSelectors, creationFrom });
  const labExperiments = new ExperimentService();
  const labProfiles = new ProfileBridge();
  const labRunner = new LabRunner({ experiments: labExperiments, profiles: labProfiles, dailyFacade: facade });
  const isIsolatedServer = resolve(dataDir).toLowerCase() === resolve(labProfiles.dataDirFor("isolated")).toLowerCase();
  if (!isIsolatedServer) {
    sessionService.setExtraLeadToolsProvider(() =>
      createLabTools({ experiments: labExperiments, runner: labRunner, profiles: labProfiles }),
    );
  }
  app.use("/api/lab", createLabRoutes({
    experiments: labExperiments,
    profiles: labProfiles,
    runner: labRunner,
    facade,
    sessions: sessionService,
    getCatalog: () => {
      const models = listProviders(agentConfigDir()).flatMap((p) =>
        p.keyState === "stored" || p.keyState === "oauth" || p.keyState === "env-set"
          ? p.models.map((m) => ({
              provider: p.name,
              modelId: m.id,
              label: `${p.name}/${m.id}`,
              thinkingLevels: m.availableThinkingLevels ?? [],
            }))
          : [],
      );
      const roles = listRolePresets(rolePresetsDir).map((r) => ({ slug: r.slug, label: r.displayName || r.slug }));
      const discovered = discoverSkillResources({
        altSkillsDir: skillsDir,
        agentDir: getAgentDir(),
      });
      const skills = discovered.skills.map((s) => ({ name: s.name, source: s.source, path: s.path }));
      return { models, roles, skills };
    },
  }));
  if (localAgent) {
    app.use("/api/external/v1", externalAgentRoutes({
      dataDir,
      facade,
      history,
      canReadHistory: (req, id) => access.canReadContent(req, id),
      instance: localAgent,
      shutdownHeadless: options.localAgentMode === "headless" ? shutdown : undefined,
      upload: workspaceUpload.single("file"),
      sessionAccess(req, res, id) {
        if (!requireSessionRestContentAccess(req, res, id)) return false;
        if (readSessionAccessSummary(dataDir, id)?.deletedAt) {
          res.status(409).json({ error: "Restore this conversation from Trash first." });
          return false;
        }
        return true;
      },
      listSessions(req) {
        const activity = sessionService.sessionActivity();
        return listSessionSummaries(dataDir).sessions
          .filter((session) => !session.deletedAt && access.canList(req, session.sessionId))
          .map((session) => ({
            ...session,
            runStatus: activity.get(session.sessionId) ?? "idle",
          }));
      },
      projectDirectory(projectId) {
        const project = readAppSettings(dataDir).workingFolders?.projects.find((entry) => entry.id === projectId);
        if (!project) throw new AgentRequestError(404, "PROJECT_NOT_FOUND", "Alt Theory project not found.");
        return project.primaryDir;
      },
      describe(workspaceDir, include) {
        const settings = readAppSettings(dataDir);
        const runtime = resolveLocalRuntimeModelConfig();
        const provider = modelProvider ?? runtime.modelProvider;
        const model = modelId ?? runtime.modelId;
        const workingDir = workspaceDir ? resolve(workspaceDir) : undefined;
        const includeAll = !include || include.has("all");
        const minimalOnly = Boolean(include && include.has("minimal") && include.size === 1);
        const wants = (section: "roles" | "kb" | "souls" | "instructions" | "skills" | "prompts" | "projectSkills" | "steer" | "reviewer") =>
          !minimalOnly && (includeAll || Boolean(include?.has(section)));
        const projectSkills = wants("projectSkills") && workingDir && resourceDiscovery !== "clean"
          ? workspaceSkillDirectories(workingDir, folderPolicyFor(settings, workingDir).projectSecondaryDirs)
            .filter((path) => existsSync(path))
            .flatMap((dir) => loadSkillsFromDir({ dir, source: "workspace" }).skills)
            .map(({ name, description }) => ({ name, description, source: "workspace" }))
          : [];
        const thinking = provider && model
          ? draftThinking(modelProvider && modelId ? { provider, modelId: model, thinkingLevel: options.thinkingLevel } : null)
          : undefined;
        return {
          name: "Alt Theory",
          models: listProviders(agentConfigDir()).flatMap((provider) =>
            (provider.keyState === "stored" || provider.keyState === "oauth" || provider.keyState === "env-set")
              ? provider.models.map((model) => ({
                  provider: provider.name, id: model.id, label: model.name ?? model.id,
                  thinkingLevels: model.availableThinkingLevels ?? [],
                  input: model.input ?? ["text"],
                }))
              : []),
          permissions: ["read-only", "ask", "smart", "strict", "full"],
          defaults: {
            ...createDraftSelectors(),
            ...defaultSessionPermission(settings),
            model: provider && model ? { provider, modelId: model } : null,
            thinking,
          },
          projects: (settings.workingFolders?.projects ?? []).map((project) => ({
            ...project, projectId: project.id, name: project.name ?? basename(project.primaryDir),
          })),
          ...(wants("roles") ? { roles: listRolePresets(rolePresetsDir) } : {}),
          ...(wants("kb") ? { kbDomains: discoverDomains() } : {}),
          ...(wants("souls") ? { souls: listSouls(soulDir, legacySoulPath) } : {}),
          ...(wants("instructions") ? { instructions: listInstructionAssets(instructionsDir) } : {}),
          ...(wants("skills")
            ? {
                // External API never serializes companion file trees (`files`) to avoid
                // multi-hundred-KB payloads for large multi-file skills.
                skills: discoverSkillChoices().filter(({ enabled }) => enabled)
                  .map(({ name, displayName, description, source, sourceLabel }) => ({
                    name,
                    displayName,
                    description,
                    source,
                    sourceLabel,
                  })),
              }
            : {}),
          ...(wants("prompts")
            ? {
                prompts: discoverPrompts(dataDir, settings.extraPromptDirs ?? []).map(
                  ({ id, name, description, source, sourceLabel }) => ({ id, name, description, source, sourceLabel }),
                ),
              }
            : {}),
          ...(wants("steer") ? { steer: settings.steer ?? null } : {}),
          ...(wants("projectSkills") ? { projectSkills } : {}),
          ...(wants("reviewer") ? { reviewer: settings.approvalReviewer ?? null } : {}),
          capabilities: {
            midRunSteer: true,
            replay: "snapshot+cursor",
            approvalsAreLiveOnly: true,
            hasNativeSessionIds: true,
            namedProjects: true,
          },
        };
      },
    }));
  }

  const stopTrashSweep = sweepExpiredDeletedSessions(
    dataDir,
    (sessionId) => sessionService.isOpen(sessionId),
  );
  httpServer.on("close", stopTrashSweep);
  // Idle conversation runtimes are released and reopen silently (WP 2.1).
  const stopRuntimeSweep = sweepIdleRuntimes(() => {
    void sessionService.reclaimIdleRuntimes();
  });
  httpServer.on("close", stopRuntimeSweep);
  app.get("/api/sessions/:id/commands", (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Missing session id" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, id)) return;
    res.json({ commands: sessionService.backgroundCommands.list(id) });
  });

  app.get("/api/commands/:commandId/output", (req, res) => {
    const commandId = String(req.params.commandId ?? "").trim();
    const cmd = sessionService.backgroundCommands.get(commandId);
    if (!cmd) {
      res.status(404).json({ error: "Command not found" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, cmd.sessionId)) return;
    const offsetRaw = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
    const maxBytesRaw = req.query.maxBytes !== undefined ? Number(req.query.maxBytes) : undefined;
    const slice = sessionService.backgroundCommands.readOutput(commandId, {
      offset: Number.isFinite(offsetRaw) ? offsetRaw : undefined,
      maxBytes: Number.isFinite(maxBytesRaw) ? maxBytesRaw : undefined,
    });
    if (!slice) {
      res.status(404).json({ error: "Command not found" });
      return;
    }
    res.json(slice);
  });

  app.post("/api/commands/:commandId/stop", async (req, res) => {
    const commandId = String(req.params.commandId ?? "").trim();
    const cmd = sessionService.backgroundCommands.get(commandId);
    if (!cmd) {
      res.status(404).json({ error: "Command not found" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, cmd.sessionId)) return;
    const result = await sessionService.backgroundCommands.stop(commandId);
    if (!result) {
      res.status(404).json({ error: "Command not found" });
      return;
    }
    res.json(result);
  });

  const scheduledMessages = new ScheduledMessageService({
    dataDir,
    deliver: async (item) => {
      await sessionService.deliverScheduledMessage(item, createDraftSelectors());
    },
  });
  sessionService.setScheduledMessagesProvider((sessionId) => scheduledMessages.list(sessionId));

  const getPendingWorkSummary = () => ({
    activeCommands: sessionService.backgroundCommands.activeCount(),
    pendingSchedules: scheduledMessages.pendingCount(),
    preventSleep: scheduledMessages.needsPreventSleep(),
  });
  const notifyPendingWork = () => {
    options.onPendingWorkChange?.(getPendingWorkSummary());
  };
  scheduledMessages.subscribe((sessionId, items) => {
    sessionService.emitScheduledMessages(sessionId, items);
    notifyPendingWork();
  });
  sessionService.backgroundCommands.subscribe(() => {
    notifyPendingWork();
  });

  app.get("/api/sessions/:id/scheduled-messages", (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Missing session id" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, id)) return;
    res.json({ items: scheduledMessages.list(id) });
  });

  app.post("/api/sessions/:id/scheduled-messages", (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Missing session id" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, id)) return;
    try {
      const body = asObject(req.body);
      const rawText = typeof body.text === "string" ? body.text : "";
      const rawAttachments = Array.isArray(body.attachments)
        ? body.attachments.filter((a): a is string => typeof a === "string")
        : undefined;
      const prepared = rawAttachments?.length
        ? facade.preparePrompt(id, rawText, rawAttachments)
        : { text: rawText, attachments: undefined };
      const continueFromBreakpoint = body.continueFromBreakpoint === true && !prepared.text.trim() && !prepared.attachments?.length;
      const targetRunId = continueFromBreakpoint
        ? (sessionService.latestContinuableRunId(id) ?? undefined)
        : undefined;
      const scheduledAt = Number(body.scheduledAt);
      const item = scheduledMessages.create({
        sessionId: id,
        scheduledAt,
        text: prepared.text,
        attachments: prepared.attachments,
        continueFromBreakpoint,
        ...(targetRunId ? { targetRunId } : {}),
        ...(typeof body.proactiveGuidance === "boolean" ? { proactiveGuidance: body.proactiveGuidance } : {}),
        preventSleep: body.preventSleep === true,
      });
      res.status(201).json({ item });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.patch("/api/scheduled-messages/:id", (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const existing = scheduledMessages.get(id);
    if (!existing) {
      res.status(404).json({ error: "Scheduled message not found" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, existing.sessionId)) return;
    try {
      const body = asObject(req.body);
      const item = scheduledMessages.update(id, {
        ...(typeof body.text === "string" ? { text: body.text } : {}),
        ...(body.scheduledAt !== undefined ? { scheduledAt: Number(body.scheduledAt) } : {}),
        ...(typeof body.preventSleep === "boolean" ? { preventSleep: body.preventSleep } : {}),
      });
      res.json({ item });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete("/api/scheduled-messages/:id", (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const existing = scheduledMessages.get(id);
    if (!existing) {
      res.status(404).json({ error: "Scheduled message not found" });
      return;
    }
    if (!requireSessionRestContentAccess(req, res, existing.sessionId)) return;
    const item = scheduledMessages.cancel(id);
    if (!item) {
      res.status(404).json({ error: "Scheduled message not found" });
      return;
    }
    res.json({ item });
  });

  app.get("/api/desktop/pending-work", (_req, res) => {
    res.json(getPendingWorkSummary());
  });

  app.post("/api/desktop/wake", async (_req, res) => {
    const result = await scheduledMessages.checkDue();
    notifyPendingWork();
    res.json({ ...result, ...getPendingWorkSummary() });
  });

  scheduledMessages.start();
  notifyPendingWork();

  const stopCommandOutputSweep = startCommandOutputSweep(sessionService.commandOutputLifecycle);
  httpServer.on("close", stopCommandOutputSweep);
  httpServer.on("close", () => {
    scheduledMessages.stop();
    void sessionService.backgroundCommands.shutdownAll();
  });

  function resolveLocalRuntimeModelConfig(): RuntimeModelConfig {
    return getRuntimeModelConfig(agentConfigDir());
  }

  function asObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("expected object");
    }
    return value as Record<string, unknown>;
  }

  function forwardServiceEvent(
    send: (msg: ServerMessage) => void,
    event: SessionServiceEvent,
  ): void {
    send(toServerMessage(event));
  }

  /** Every refused request carries the one failure envelope (card 2). */
  function sendError(
    send: (msg: ServerMessage) => void,
    error: unknown,
    code?: string,
    operation = "request",
    requestId?: string,
  ): void {
    send({
      type: "error",
      payload: {
        failure: describeFailure(error, operation),
        ...(code ? { code } : {}),
        ...(requestId ? { requestId } : {}),
      },
    });
  }

  function createDraftSelectors(): SessionSelectors {
    return {
      rolePresetSlug: defaultRolePresetSlug(),
      kbDomain: KB_DISABLED_DOMAIN,
      soulSlug: defaultSoulSlug(),
      customInstructionRef: defaultInstructionRef(),
    };
  }

  /**
   * The new-conversation defaults (M2: the draft itself — text, files and
   * settings — lives in the client). `thinking` answers for the model the
   * draft names, or the default model.
   */
  function sendDraftDefaults(
    send: (msg: ServerMessage) => void,
    modelOverride: SessionModelOverride | null = null,
  ): void {
    const selectors = createDraftSelectors();
    send({
      type: "session_draft",
      payload: {
        status: "draft",
        currentDomain: selectors.kbDomain,
        rolePresetSlug: selectors.rolePresetSlug,
        soulSlug: selectors.soulSlug,
        customInstructionRef: selectors.customInstructionRef ?? null,
        ...defaultSessionPermission(readAppSettings(dataDir)),
        modelOverride,
        thinking: draftThinking(modelOverride),
      },
    });
  }

  /** The chip computes nothing: the draft's thinking level is resolved here too. */
  function draftThinking(
    modelOverride: SessionModelOverride | null,
  ): ResolvedThinking | undefined {
    const runtime = modelOverride
      ? { modelProvider: modelOverride.provider, modelId: modelOverride.modelId }
      : resolveLocalRuntimeModelConfig();
    if (!runtime.modelProvider || !runtime.modelId) return undefined;
    return resolveThinkingLevel(
      thinkingLevelsForModel(agentConfigDir(), runtime.modelProvider, runtime.modelId) ?? [],
      modelOverride ? modelOverride.thinkingLevel : runtime.thinkingLevel,
      runtime.modelId,
    );
  }

  /**
   * What a new conversation is created with: the client's draft settings
   * (M2), each present field checked here, absent ones the defaults. The
   * connection holds nothing about a draft.
   */
  function creationFrom(draft: NewConversationSettings = {}) {
    const selectors = createDraftSelectors();
    const defaults = defaultSessionPermission(readAppSettings(dataDir));
    let mode: AltMode = defaults.mode;
    // Under Native Pi the Alt selectors are inactive but still recorded, so
    // the conversation has them once Native Pi is turned off.
    if (draft.kbDomain !== undefined) {
      if (draft.kbDomain !== KB_DISABLED_DOMAIN && !isKnownKbDomain(kbDir, draft.kbDomain)) {
        throw new Error(`Unknown KB domain: ${draft.kbDomain}`);
      }
      selectors.kbDomain = draft.kbDomain;
    }
    if (draft.roleFile !== undefined) {
      if (draft.rolePresetSlug !== undefined && draft.rolePresetSlug !== null) {
        throw new Error("Choose a role preset or a role file, not both.");
      }
      selectors.rolePresetSlug = null;
    } else if (draft.rolePresetSlug !== undefined) {
      selectors.rolePresetSlug = optionalSlug(draft.rolePresetSlug);
    }
    if (draft.soulSlug !== undefined) selectors.soulSlug = optionalSlug(draft.soulSlug);
    if (draft.customInstructionRef !== undefined) {
      selectors.customInstructionRef = optionalSlug(draft.customInstructionRef);
    }
    // A draft saved before 2026-09-25 may still say "understand": retired
    // values read as work, like a stored header.
    if (draft.mode !== undefined) mode = toAltMode(draft.mode);
    let workspace: { primaryDir: string } | null = null;
    if (draft.workspacePrimaryDir) {
      const primaryDir = resolve(draft.workspacePrimaryDir);
      if (!statSync(primaryDir, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error(`Main folder does not exist:${primaryDir}`);
      }
      workspace = { primaryDir };
    }
    // Role, soul, instruction and model are checked by the assembly itself
    // (unknown slug / unknown model refuse the creation, nothing is left).
    return {
      selectors,
      metadata: {
        mode,
        // Under read-only the value is held dormant.
        fullAccess: draft.fullAccess ?? defaults.fullAccess,
        smartApproval: draft.smartApproval ?? defaults.smartApproval,
        ...(draft.scopedAuto !== undefined ? { scopedAuto: draft.scopedAuto } : {}),
        ...(draft.allowInstalls !== undefined ? { allowInstalls: draft.allowInstalls } : {}),
        ...(draft.extraWritableDirs?.length ? { extraWritableDirs: draft.extraWritableDirs } : {}),
        modelOverride: draft.modelOverride ?? null,
        workspace,
        ...(draft.roleFile !== undefined ? { roleFile: draft.roleFile } : {}),
        ...(draft.appContextFile !== undefined ? { appContextFile: draft.appContextFile } : {}),
        ...((draft.skillDirs || draft.excludeSkills || draft.onlySkills || draft.noSkills) ? {
          skillSelection: {
            skillDirs: draft.skillDirs,
            excludeSkills: draft.excludeSkills,
            onlySkills: draft.onlySkills,
            noSkills: draft.noSkills,
          },
        } : {}),
      },
    };
  }

  wss.on("connection", async (ws: WebSocket, req) => {
    const heartbeatSocket = ws as WebSocket & { isAlive?: boolean };
    heartbeatSocket.isAlive = true;
    heartbeatSocket.on("pong", () => {
      heartbeatSocket.isAlive = true;
    });

    let attachedSessionId: string | null = null;
    let detach = () => {};
    let detachApprovals = () => {};
    let detachActivity = () => {};
    let closed = false;

    const send = (msg: ServerMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    };

    const requireSessionWsContentAccess = (sessionId: string): SessionSummary => {
      const summary = readSessionAccessSummary(dataDir, sessionId);
      if (!summary || !access.canList(req, summary.sessionId)) {
        throw new Error(`Unknown session id: ${sessionId}`);
      }
      if (!access.canReadContent(req, summary.sessionId)) {
        throw new Error("Session content is private");
      }
      if (summary.deletedAt) {
        throw new Error("Conversation is in Trash");
      }
      return summary;
    };

    // The list's access rule (GET /api/sessions), over a wider set: trash
    // and conversations not yet on disk, so deletes and first runs are heard.
    const canSeeInList = (sessionId: string): boolean => access.canList(req, sessionId);

    const canReceiveApproval = (sessionId: string): boolean => {
      const summary = readSessionAccessSummary(dataDir, sessionId);
      return Boolean(
        summary &&
          !summary.deletedAt &&
          access.canList(req, summary.sessionId) &&
          access.canReadContent(req, summary.sessionId),
      );
    };

    const attachToSession = (sessionId: string) => {
      detach();
      attachedSessionId = sessionId;
      detach = facade.subscribe(sessionId, (event) => {
        if (event.type === "approval_requested" || event.type === "approval_resolved") {
          return;
        }
        forwardServiceEvent(send, event);
      });
      send({ type: "session_opened", payload: sessionService.getSnapshot(sessionId), });
      send({ type: "session_metadata", payload: sessionService.getManifest(sessionId), });
      send({ type: "session_metrics", payload: sessionService.getMetrics(sessionId), });
      send({ type: "question_snapshot", payload: sessionService.listPendingQuestions(sessionId) });
    };

    // Busy-refusal cure (2026-09-13): a mid-run role/soul/instruction
    // choice is acked as pending (chip + clock mark) instead of refused. An
    // idle switch swaps the instance inside the service; its snapshot reaches
    // every window of the conversation, and only the manifest is resent here.
    const switchAsset = async (
      patch: Parameters<SessionService["switchAssetSelectors"]>[1],
    ) => {
      if (!attachedSessionId) return;
      await sessionService.switchAssetSelectors(attachedSessionId, patch);
    };

    // SessionService owns the one displayable transcript projection, including
    // the in-flight user bubble. This layer only replays buffered stream events.
    const sendTranscriptWithLiveReplay = (sessionId: string) => {
      const live = sessionService.getLiveRun(sessionId);
      send({ type: "session_transcript", payload: sessionService.getTranscriptWindow(sessionId) });
      for (const event of live?.events ?? []) {
        forwardServiceEvent(send, event);
      }
    };

    ws.on("close", () => {
      closed = true;
      detach();
      detachApprovals();
      detachActivity();
      detach = () => {};
      detachApprovals = () => {};
      detachActivity = () => {};
      attachedSessionId = null;
    });

    sendDraftDefaults(send);
    detachApprovals = sessionService.attachApprovals((event) => {
      if (canReceiveApproval(event.payload.sessionId)) {
        forwardServiceEvent(send, event);
      }
    });
    send({
      type: "approval_snapshot",
      payload: sessionService
        .listPendingApprovals()
        .filter((request) => canReceiveApproval(request.sessionId)),
    });
    // List activity (WP-4): the whole picture now, then every change —
    // the list no longer polls.
    detachActivity = sessionService.attachActivity((event) => {
      if (canSeeInList(event.sessionId)) send({ type: "session_activity", payload: event });
    });
    send({
      type: "activity_snapshot",
      payload: {
        activity: Object.fromEntries(
          [...sessionService.sessionActivity()].filter(([sessionId]) => canSeeInList(sessionId)),
        ),
        subagentDispatches: Object.fromEntries(
          [...sessionService.subagentDispatches()].filter(([sessionId]) => canSeeInList(sessionId)),
        ),
      },
    });

    ws.on("message", async (data) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(data.toString()) as ClientMessage;
      } catch {
        sendError(send, new Error("Invalid JSON"), undefined, "message");
        return;
      }
      // Request receipt (M1): a message that carries a requestId is answered
      // exactly once — request_done when accepted (a run started or queued, a
      // navigation attached, a switch's snapshot sent) or an error that names
      // it. The finally below answers any path that returned without either.
      const requestId =
        typeof msg.requestId === "string" && msg.requestId ? msg.requestId : undefined;
      let answered = false;
      const done = () => {
        if (answered) return;
        answered = true;
        if (requestId) send({ type: "request_done", payload: { requestId } });
      };
      const fail = (error: unknown, code?: string) => {
        const first = !answered;
        answered = true;
        sendError(send, error, code, msg.type, first ? requestId : undefined);
      };
      try {
        if (
          readAppSettings(dataDir).runtimeMode === "native-pi" &&
          // The permission (switch_mode) applies under Native Pi too.
          ["switch_kb", "switch_role_preset", "switch_soul"].includes(
            msg.type,
          )
        ) {
          fail(new Error("This Alt Theory control is inactive while Native Pi is on"),
          );
          return;
        }
        if (
          attachedSessionId &&
          msg.type !== "new_session"
        ) {
          try {
            requireSessionWsContentAccess(attachedSessionId);
          } catch (error) {
            detach();
            detach = () => {};
            attachedSessionId = null;
            fail(error);
            return;
          }
        }

        switch (msg.type) {
          case "prompt": {
            try {
              if (!attachedSessionId) {
                const initial = await facade.createSession(msg.create);
                if (closed) return;
                attachToSession(initial.sessionId);
              }
              const currentSessionId = attachedSessionId;
              // Conversation guidance (2026-12): optional top-level flag on
              // prompt requests; only an explicit true enables it, absent = off.
              const proactiveGuidance =
                (msg as unknown as { proactiveGuidance?: unknown }).proactiveGuidance === true;
              // Staged attached files move into this conversation's folder.
              const { text, attachments } = facade.preparePrompt(
                currentSessionId,
                msg.payload,
                msg.attachments,
              );
              // A normal chat message during a pending question card answers
              // it (the user chose to reply in chat instead of the card).
              sessionService.answerPendingQuestionByChat(currentSessionId, text);
              if (sessionService.isRunning(currentSessionId)) {
                // Pi owns the queue (card 11): a message during a turn joins
                // Pi's steer queue — "queued = next API call" — unless the
                // composer asked for a follow-up after the turn. Its guidance
                // choice applies when Pi consumes it.
                await sessionService.queuePrompt(
                  currentSessionId,
                  text,
                  attachments,
                  msg.deliverAs ?? "steer",
                  proactiveGuidance,
                );
                break;
              }
              // A refusal before the run starts (busy, no model) is an error
              // reply; once started, finishRun reports the outcome to every
              // window.
              sessionService.runPrompt(
                currentSessionId,
                text,
                attachments,
                undefined,
                false,
                proactiveGuidance,
              );
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "abort":
            if (!attachedSessionId) break;
            try {
              await sessionService.stopAgents("current", attachedSessionId);
            } catch (error) {
              fail(error);
            }
            break;
          case "send_queued_now": {
            if (!attachedSessionId) break;
            // Interrupt-and-send: the outcome arrives as events (the stopped
            // run's failure, the new run, the re-queued cards). A selection
            // already taken into the turn is a silent no-op by design.
            try {
              await sessionService.interruptAndSend(
                attachedSessionId,
                msg.payload.text,
              );
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "compact": {
            if (!attachedSessionId) {
              fail(new Error("Open a conversation before compacting it"),
              );
              break;
            }
            let compaction: Promise<unknown>;
            try {
              compaction = sessionService.compact(attachedSessionId);
            } catch (error) {
              fail(error);
              break;
            }
            done();
            try {
              await compaction;
              send({
                type: "extension_notice",
                payload: { message: "Conversation compacted.", level: "info", code: "compacted" },
              });
            } catch (error) {
              send({
                type: "extension_notice",
                payload: {
                  message: `Compaction failed: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  level: "warning",
                },
              });
            }
            break;
          }
          case "switch_kb":
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              // Idle applies now, mid-run the choice is pending (chip + clock
              // mark); either way the service publishes the snapshot to every
              // window — clients show what the server holds, not a guess.
              await sessionService.setKbDomain(attachedSessionId, msg.payload.domain);
            } catch (error) {
              fail(error);
            }
            break;
          case "switch_role_preset": {
            const rolePresetSlug = optionalSlug(msg.payload.rolePresetSlug);
            const rolePresetFromFile = msg.payload.rolePresetFromFile === true;
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await switchAsset(
                rolePresetFromFile
                  ? { rolePresetSlug: null, rolePresetFromFile: true }
                  : { rolePresetSlug },
              );
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "switch_soul": {
            const soulSlug = optionalSlug(msg.payload.soulSlug);
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await switchAsset({ soulSlug });
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "switch_instruction": {
            const customInstructionRef = optionalSlug(
              msg.payload.customInstructionRef,
            );
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await switchAsset({ customInstructionRef });
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "set_session_model": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await sessionService.setSessionModel(attachedSessionId, msg.payload.override ?? null);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "invoke_skill": {
            try {
              if (!attachedSessionId) {
                const initial = await facade.createSession(msg.create);
                if (closed) return;
                attachToSession(initial.sessionId);
              }
              sessionService.invokeSkill(
                attachedSessionId,
                msg.payload.skillName,
                msg.payload.userText,
              );
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "revise_latest": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              if (msg.payload.entryId) {
                sessionService.reviseAt(attachedSessionId, msg.payload.entryId, msg.payload.text);
              } else {
                sessionService.reviseLatest(attachedSessionId, msg.payload.text);
              }
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "branch_revision": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              const sourceSessionId = attachedSessionId;
              const targetEntryId =
                msg.payload.entryId ??
                sessionService.latestUserEntryId(sourceSessionId);
              if (!targetEntryId) {
                throw new Error("No user prompt is available to edit");
              }
              const forked = await sessionService.forkSession(
                sourceSessionId,
                "fork",
              );
              if (closed) break;
              // The branch is a comparison, not a destination: this connection
              // stays on the source conversation and the client opens the fork
              // in its own pane (own socket). Re-attaching here is what used to
              // swallow the typed text and glue the new answer under the old.
              send({
                type: "branch_created",
                payload: {
                  sessionId: forked.sessionId,
                  sourceSessionId,
                },
              });
              sessionService.reviseAt(forked.sessionId, targetEntryId, msg.payload.text);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "prepare_branch_revision": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              const sourceSessionId = attachedSessionId;
              const targetEntryId = msg.payload.entryId ?? sessionService.latestUserEntryId(sourceSessionId);
              if (!targetEntryId) throw new Error("No user prompt is available to edit");
              const forked = await sessionService.prepareRevisionBranch(
                sourceSessionId,
                targetEntryId,
              );
              if (closed) break;
              send({
                type: "branch_created",
                payload: { sessionId: forked.sessionId, sourceSessionId },
              });
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "retry_latest": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await sessionService.retryLatestFromStart(attachedSessionId);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "continue_latest": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              sessionService.continueLatestFromBreakpoint(attachedSessionId);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "delete_latest": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              // The service publishes the snapshot and the rows to every window.
              sessionService.deleteLatest(attachedSessionId);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "switch_mode": {
            if (msg.payload.mode !== "read-only" && msg.payload.mode !== "work") {
              fail(new Error("Unknown mode"));
              break;
            }
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await sessionService.switchMode(attachedSessionId, msg.payload.mode);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "set_full_access": {
            if (typeof msg.payload?.enabled !== "boolean") {
              fail(new Error("enabled must be a boolean"));
              break;
            }
            // Full Access is a local-only control (v1.4.8); under read-only
            // the session runtime holds it dormant.
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await sessionService.setFullAccess(attachedSessionId, msg.payload.enabled);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "set_smart_approval": {
            if (typeof msg.payload?.enabled !== "boolean" && msg.payload?.enabled !== "strict") {
              fail(new Error('enabled must be a boolean or "strict"'));
              break;
            }
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              await sessionService.setSmartApproval(attachedSessionId, msg.payload.enabled);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "respond_approval": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            if (typeof msg.payload?.approvalId !== "string") {
              fail(new Error("An approvalId is required"));
              break;
            }
            try {
              const { approvalId, accept, choice, text } = msg.payload;
              const responded = sessionService.respondApproval(attachedSessionId, approvalId, {
                accept,
                choice,
                text,
              });
              if (!responded) throw new Error("Approval is no longer pending");
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "respond_question": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            if (typeof msg.payload?.questionId !== "string") {
              fail(new Error("A questionId is required"));
              break;
            }
            try {
              const result = sessionService.respondQuestion(attachedSessionId, msg.payload);
              if (result === "missing") throw new Error("That question is no longer pending");
              if (result === "invalid") {
                throw new Error("Add an answer or note, or skip the question");
              }
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "fork_session": {
            const forkSource = msg.payload.sourceSessionId ?? attachedSessionId;
            if (!forkSource) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              requireSessionWsContentAccess(forkSource);
              // A source not in memory (never opened this run, or its idle
              // runtime released) is opened first, like open_session does.
              await sessionService.openSession(
                forkSource,
                attachedSessionId
                  ? sessionService.getSelectors(attachedSessionId)
                  : createDraftSelectors(),
              );
              const forked = await sessionService.forkSession(
                forkSource,
                msg.payload.purpose,
                msg.payload.forkPointEntryId,
              );
              if (!closed) {
                if (msg.payload.sourceSessionId) {
                  // Session-list Duplicate intentionally follows its copy.
                  attachToSession(forked.sessionId);
                  send({
                    type: "session_transcript",
                    payload: sessionService.getTranscriptWindow(forked.sessionId),
                  });
                } else {
                  // `/branch` is an idle Related conversation; keep this socket
                  // attached to its source just like edit comparison.
                  send({
                    type: "branch_created",
                    payload: { sessionId: forked.sessionId, sourceSessionId: forkSource },
                  });
                }
              }
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "create_related_session": {
            if (!attachedSessionId) {
              fail(new Error("A materialized session is required"));
              break;
            }
            try {
              const purpose = msg.payload.purpose === "advisor" ? "advisor" : "side";
              const related = purpose === "advisor"
                ? await sessionService.createAdvisorSession(attachedSessionId)
                : await sessionService.forkSession(attachedSessionId, "side", msg.payload.forkPointEntryId);
              if (!closed) {
                send({
                  type: "related_session_created",
                  payload: { sessionId: related.sessionId, purpose },
                });
              }
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "new_session":
            // Leave the conversation; the client shows its own draft.
            detach();
            detach = () => {};
            attachedSessionId = null;
            sendDraftDefaults(send);
            break;
          case "describe_draft":
            // The model chip's thinking level for the draft's model.
            sendDraftDefaults(send, msg.payload.modelOverride ?? null);
            break;
          case "open_session": {
            const selectors = attachedSessionId
              ? sessionService.getSelectors(attachedSessionId)
              : createDraftSelectors();
            try {
              requireSessionWsContentAccess(msg.payload.sessionId);
              const opened = await sessionService.openSession(
                msg.payload.sessionId,
                selectors,
              );
              if (closed) return;
              attachToSession(opened.sessionId);
              sendTranscriptWithLiveReplay(opened.sessionId);
            } catch (error) {
              fail(error);
            }
            break;
          }
          case "transcript_page": {
            if (!attachedSessionId) break;
            const before = msg.payload.before;
            if (!before) {
              sendTranscriptWithLiveReplay(attachedSessionId);
              break;
            }
            const page = sessionService.getTranscriptPage(
              attachedSessionId,
              before,
              msg.payload.limit,
              msg.payload.from,
            );
            if (!page) {
              fail(new Error(t("That part of the conversation is no longer there")));
              break;
            }
            send({ type: "transcript_page", payload: page });
            break;
          }
          case "get_session_metadata":
            if (!attachedSessionId) {
              sendDraftDefaults(send);
              break;
            }
            send({
              type: "session_metadata",
              payload: sessionService.getManifest(attachedSessionId),
            });
            break;
          case "get_session_metrics":
            if (!attachedSessionId) {
              sendDraftDefaults(send);
              break;
            }
            send({
              type: "session_metrics",
              payload: sessionService.getMetrics(attachedSessionId),
            });
            break;
        }
      } catch (error) {
        // An unexpected throw outside a case's own handling is a refusal,
        // never an acceptance.
        fail(error);
      } finally {
        done();
      }
    });
  });
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    scheduledMessages.stop();
    sessionService.flushPendingAgentMailOnExit();
    for (const client of wss.clients) client.terminate();
    try {
      await Promise.allSettled([
        sessionService.stopAgents("all"),
        sessionService.backgroundCommands.shutdownAll(),
      ]);
    } finally {
      sessionService.flushPendingAgentMailOnExit();
      await new Promise<void>((done) => {
        httpServer.close(() => done());
        httpServer.closeAllConnections();
      });
      await history.close();
    }
  }

  return {
    app,
    httpServer,
    wss,
    flushPendingAgentMailOnExit: () => sessionService.flushPendingAgentMailOnExit(),
    shutdown,
    refreshLocalHistory: () => history.refresh(true),
    getPendingWorkSummary,
    onSystemWake: () => scheduledMessages.checkDue(),
    // Called in-process by the desktop shell. The HTTP API uses session-scoped addresses.
    desktopFiles: {
      locate(paths: string[]) {
        return paths.find((path) => isAbsolute(path) && Boolean(statSync(path, { throwIfNoEntry: false }))) ?? null;
      },
      read(path: string, edit?: { owner: WorkingFileOwner; root: string; path: string }) {
        if (!isAbsolute(path)) throw new Error("Expected an absolute file path.");
        const stats = statSync(path);
        const preview = readTextPreview(path, stats);
        let folderPath: string | null = null;
        if (edit?.root === "working") {
          try {
            const { target, folder } = resolveWorkingReadableFile(dataDir, edit.owner, edit.path);
            if (samePath(path, target)) folderPath = folder.path;
          } catch {
            // A missing or moved working address still leaves the opened file editable on desktop.
          }
        }
        return {
          ...preview,
          size: stats.size,
          updatedAt: stats.mtime.toISOString(),
          editable: preview.editable,
          folderPath,
          ...(isAgentSensitivePath(path) ? { agentHidden: true } : {}),
        };
      },
      write(path: string, content: string, options: WriteTextFileOptions = {}) {
        if (!isAbsolute(path)) throw new Error("Expected an absolute file path.");
        const existing = statSync(path, { throwIfNoEntry: false });
        if (!existing?.isFile()) throw new Error("File not found.");
        try {
          const finalPath = writeUserTextFile(path, content, options);
          const stats = statSync(finalPath);
          const preview = readTextPreview(finalPath, stats);
          return {
            conflict: false as const,
            path: finalPath,
            ...preview,
            size: stats.size,
            updatedAt: stats.mtime.toISOString(),
            editable: preview.editable,
            folderPath: null,
            ...(isAgentSensitivePath(finalPath) ? { agentHidden: true } : {}),
          };
        } catch (error) {
          if (error instanceof FileConflictError) {
            return {
              conflict: true as const,
              error: error.message,
              currentUpdatedAt: error.currentUpdatedAt,
            };
          }
          throw error;
        }
      },
      artifactUrl: artifactPreview.desktopUrl,
      directory(owner: WorkingFileOwner, folderId: string, path: string) {
        return listWorkingFolderChildren(dataDir, owner, folderId, path, true);
      },
      trashTarget(owner: WorkingFileOwner, root: string, path: string, expectedPath: string) {
        return resolveWorkingTrashTarget(dataDir, owner, root, path, expectedPath);
      },
      trashSkillTarget(skillFilePath: string) {
        return resolveTrashableSkillDir(skillFilePath, {
          altSkillsDir: skillsDir,
          agentDir: getAgentDir(),
        });
      },
    },
    getCatalogStats: () => getSessionCatalogStats(dataDir),
    config: {
      dataDir,
      assetPaths,
      kbDir,
      rolePresetsDir,
      soulDir,
      publicDir,
      modelProvider,
      modelId,
      modelsPath,
      resourceDiscovery,
      skillsDir,
      instructionsDir,
      runLabel,
      testBatch,
    },
  };
}

function sendFileApiError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const status = /Unknown session|ENOENT|no such file or directory/.test(message)
    ? 404
    : /Invalid|inside|allowed|required|large/.test(message)
      ? 400
      : 500;
  res.status(status).json({ error: message });
}

const isMain = process.argv[1]
  ? resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
  : false;

if (isMain) {
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const localDev = process.env.ALT_THEORY_MODE === "local" && host === "127.0.0.1";
  const instance = createAltTheoryServer(localDev ? {
    localAgentMode: "headless",
    rendererOrigins: ["http://127.0.0.1:5173", "http://localhost:5173"],
  } : {});
  instance.httpServer.once("error", (error) => {
    process.exitCode = 1;
    console.error(error);
    void instance.shutdown();
  });
  instance.httpServer.listen(port, host, () => {
    const { assetPaths } = instance.config;
    const explicitModelSelection = Boolean(
      instance.config.modelProvider &&
        instance.config.modelId &&
        instance.config.modelsPath,
    );
    console.log(`Alt Theory server running on http://${host}:${port}`);
    console.log(`  Data dir:          ${instance.config.dataDir}`);
    console.log(`  Agent assets:      ${assetPaths.rootDir}`);
    console.log(
      `  App context:       ${assetPaths.appContextPath} (${existsSync(assetPaths.appContextPath) ? "found" : "missing"})`,
    );
    console.log(
      `  Soul dir:          ${assetPaths.soulDir} (${existsSync(assetPaths.soulDir) ? "found" : "missing"})`,
    );
    console.log(
      `  Default soul:      ${assetPaths.soulPath ?? "(none)"} (${assetPaths.soulPath && existsSync(assetPaths.soulPath) ? "found" : "not loaded"})`,
    );
    if (!assetPaths.soulPath || !existsSync(assetPaths.soulPath)) {
      console.warn(
        "  WARNING: default soul (soul-latest.md) is missing — new conversations will run WITHOUT a soul. Check agent-assets/soul/.",
      );
    }
    console.log(
      `  Role presets:      ${assetPaths.rolePresetsDir} (${existsSync(assetPaths.rolePresetsDir) ? "found" : "missing"})`,
    );
    console.log(
      `  KB root:           ${instance.config.kbDir} (${existsSync(instance.config.kbDir) ? "found" : "missing"})`,
    );
    console.log(
      `  Pi prompts:        ${assetPaths.piPromptTemplatesDir} (${existsSync(assetPaths.piPromptTemplatesDir) ? "found" : "missing"})`,
    );
    console.log(`  Models path:       ${instance.config.modelsPath ?? "(Pi default)"}`,);
    console.log(
      `  Provider/model:    ${instance.config.modelProvider ?? "(Pi default)"} / ${instance.config.modelId ?? "(Pi default)"}`,
    );
    console.log(
      `  Model selection:   ${explicitModelSelection ? "explicit" : "Pi default or incomplete"}`,
    );
    console.log(
      `  Behavior runtime:  ${readAppSettings(instance.config.dataDir).runtimeMode ?? "alt-theory"}`,
    );
    console.log(
      `  Resources:         ${instance.config.resourceDiscovery}${instance.config.skillsDir ? ` (${instance.config.skillsDir})` : ""}`,
    );
    console.log(`  Run label:         ${instance.config.runLabel ?? "(none)"}`);
    console.log(`  Test batch:        ${instance.config.testBatch ?? "(none)"}`,);
    if (
      (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_BASE_URL) &&
      !explicitModelSelection
    ) {
      console.warn(
        "  Warning: ANTHROPIC_* env vars are set, but ALT_THEORY_MODEL_PROVIDER, ALT_THEORY_MODEL_ID, or ALT_THEORY_MODELS_PATH is missing. Alt Theory may launch with Pi defaults instead of the intended provider/model.",
      );
    }
  });
}
