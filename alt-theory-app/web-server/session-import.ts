import { createHash, randomUUID } from "crypto";
import {
  existsSync,
  copyFileSync,
  cpSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { basename, dirname, join, resolve } from "path";
import { setImmediate as yieldDiscovery } from "node:timers/promises";
import { samePath } from "../core/path-verdict.js";
import { stripWindowsPathNamespace } from "../shared/windows-path.js";
import { sessionActivityTime } from "../shared/session-recency.js";
import { readAppSettings, writeAppSettings, type ProjectFolderSettings } from "./app-settings.js";
import { readDeletedSessionRecord } from "./session-deletion.js";

import {
  parseSessionEntries,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type {
  AssemblyManifest,
  AltMode,
} from "../core/alt-theory-core.js";
import { emptyFileRef } from "../core/agent-assets.js";
import { KB_DISABLED_DOMAIN } from "../core/kb-metadata.js";
import {
  allocateReadableSessionId,
  createSessionDirs,
  resolveSessionsRoot,
  writeJsonAtomic,
} from "../core/data-dir.js";
import {
  writeFoundationRecords,
} from "./session-records.js";
import {
  defaultOpenCodeDbPath,
  discoverOpenCodeSessions,
  preflightOpenCodeSession,
  readOpenCodeHistory,
} from "./opencode-session-import.js";
import {
  codexStateDbPath,
  defaultCodexSessionsDir,
  discoverCodexSessions,
  preflightCodexSession,
  readCodexHistory,
} from "./codex-session-import.js";
import {
  defaultGrokSessionsDir,
  discoverGrokSessions,
  fingerprintGrokSessionDir,
  preflightGrokSession,
  readGrokHistory,
} from "./grok-session-import.js";
import {
  defaultClaudeCodeProjectsDir,
  discoverClaudeCodeSessions,
  iterateClaudeCodeSessions,
  preflightClaudeCodeSession,
  readClaudeCodeHistory,
} from "./claude-code-session-import.js";
import {
  defaultAntigravityDataDirs,
  discoverAntigravitySessions,
  iterateAntigravitySessions,
  preflightAntigravitySession,
  readAntigravityHistory,
} from "./antigravity-session-import.js";
import { defaultMiniMaxDataDirs, discoverMiniMaxSessions, preflightMiniMaxSession, readMiniMaxHistory } from "./minimax-session-import.js";
import { defaultDeepSeekSessionsDir, discoverDeepSeekHarnessSessions, preflightDeepSeekHarnessSession, readDeepSeekHarnessHistory } from "./deepseek-harness-session-import.js";
import { type SourceReadParts } from "./source-history-rows.js";
import { buildTranscriptFromEntries } from "./session-store.js";
import type { TranscriptMessage } from "./websocket-protocol.js";
import { importCompaction } from "./session-import-compaction.js";
import {
  IMPORT_HARNESSES,
  ImportRefusalError,
  isImportHarness,
  type ImportHarness,
} from "./session-import-shared.js";
export {
  IMPORT_HARNESSES,
  isImportHarness,
  type ImportHarness,
};

function importFolderPath(path: string): string {
  return process.platform === "win32" ? stripWindowsPathNamespace(path) : path;
}

function sameImportFolder(a: string, b: string): boolean {
  return samePath(importFolderPath(a), importFolderPath(b));
}

/** Exact main-folder matches win; shared companions prefer recent project activity. */
export function importProjectCandidates(
  folder: string,
  projects: ProjectFolderSettings[],
  sessions: Array<{ workspacePrimaryDir?: string | null; updatedAt?: string | null; createdAt?: string | null; deletedAt?: string | null }>,
): ProjectFolderSettings[] {
  const primary = projects.find((project) => sameImportFolder(project.primaryDir, folder));
  if (primary) return [primary];
  const candidates = projects.filter((project) => project.secondaryDirs.some((dir) => sameImportFolder(dir, folder)));
  const activity = new Map(candidates.map((project) => [project.id,
    sessions.reduce((latest, session) => !session.deletedAt && session.workspacePrimaryDir && sameImportFolder(session.workspacePrimaryDir, project.primaryDir)
      ? Math.max(latest, sessionActivityTime(session)) : latest, 0),
  ]));
  return candidates.sort((a, b) => activity.get(b.id)! - activity.get(a.id)! || a.primaryDir.localeCompare(b.primaryDir));
}

export interface ImportSourceSession {
  sourceId: string;
  sourceSessionId: string;
  name: string | null;
  cwd: string;
  projectDir?: string;
  cwdAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number | null;
  preview: string;
  repeat: "new" | "unchanged" | "changed";
  importedSessionId: string | null;
  importCount: number;
  sourceStore?: string;
  sourceVersion?: string;
}

export interface ImportSourceRecord {
  schemaVersion: 1;
  recordType: "session-import-source";
  harness: ImportHarness;
  sourceStore: string;
  sourceId: string;
  sourceSessionId: string;
  sourceFingerprint: string;
  importedAt: string;
  sourceVersion?: string;
  transformations?: string[];
  sourceSnapshot?: string;
  sourceContext?: string;
  importOrdinal?: number;
}

/** Raw source listing before repeat classification; every harness maps here. */
export interface ImportDiscoveredSession {
  sourceId: string;
  sourceSessionId: string;
  sourceStore?: string;
  sourceVersion?: string;
  name: string | null;
  cwd: string;
  projectDir?: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number | null;
  preview: string;
}

/** Prepared deterministic projection of one source session (ADR 0003). */
export interface ImportPreflight {
  piSessionJsonl: string;
  sourceFingerprint: string;
  sourceVersion?: string;
  transformations: string[];
  sourceContextFiles?: Array<{ filename: string; content: string }>;
  truncated?: boolean;
}

interface ImportRegistrationCore {
  dataDir: string;
  source: ImportSourceSession;
  mode: AltMode;
  smartApproval?: boolean;
  workspacePrimaryDir?: string;
  rolePresetSlug?: string | null;
  soulSlug?: string | null;
}

export type ImportRegistrationArgs = ImportRegistrationCore & {
  preflight: ImportPreflight;
};

export type ImportDiscoveryArgs = {
  harness: ImportHarness;
  dataDir: string;
  piSessionDir?: string;
  openCodeDbPath?: string;
  codexSessionsDir?: string;
  grokSessionsDir?: string;
  claudeCodeProjectsDir?: string;
  antigravityDataDirs?: string[];
  minimaxDataDirs?: string[];
  deepSeekHarnessSessionsDir?: string;
  previousHistory?: readonly ImportDiscoveredSession[];
  onHistorySession?: (session: ImportDiscoveredSession) => void;
};

export function historyWatchTargets(harness: ImportHarness, args: Partial<ImportDiscoveryArgs> = {}) {
  switch (harness) {
    case "pi": return { dirs: [args.piSessionDir ?? defaultPiSessionsDir()] };
    case "codex": {
      const dir = args.codexSessionsDir ?? defaultCodexSessionsDir();
      const home = dirname(resolve(dir));
      return { dirs: [dir, join(home, "archived_sessions")], files: [
        codexStateDbPath(home), join(home, "session_index.jsonl"), join(home, ".codex-global-state.json"), join(home, "config.toml"),
      ] };
    }
    case "opencode": return { files: [args.openCodeDbPath ?? defaultOpenCodeDbPath()] };
    case "grok-build": return { dirs: [args.grokSessionsDir ?? defaultGrokSessionsDir()] };
    case "claude-code": return { dirs: [args.claudeCodeProjectsDir ?? defaultClaudeCodeProjectsDir()] };
    case "antigravity": return { dirs: (args.antigravityDataDirs ?? defaultAntigravityDataDirs()).flatMap((root) =>
      ["conversations", "brain", "cache"].map((name) => join(root, name))) };
    case "minimax-code": return { dirs: (args.minimaxDataDirs ?? defaultMiniMaxDataDirs()).flatMap((root) =>
      [join(root, "v2", "sessions"), join(root, "v2", "sqlite"), join(root, "local-runtime")]) };
    case "deepseek-harness": return { dirs: [args.deepSeekHarnessSessionsDir ?? defaultDeepSeekSessionsDir()] };
  }
}

/**
 * One harness, one adapter. Discovery dispatch, repeat classification,
 * preflight, registration, and the import alias all read from this shape;
 * the per-harness validate/project internals stay in each adapter module
 * per ADR 0003.
 */
export interface ImportAdapter {
  readonly harness: ImportHarness;
  /** English label used in the import alias. */
  readonly label: string;
  /** List raw source sessions for this harness. */
  discover(args: ImportDiscoveryArgs): Promise<ImportDiscoveredSession[]>;
  discoverHistory?(args: ImportDiscoveryArgs): Promise<ImportDiscoveredSession[]>;
  read(source: ImportDiscoveredSession, detail: SourceReadParts): TranscriptMessage[];
  /** Whether a prior import record belongs to this discovered source. */
  matchesPrior(
    record: ImportSourceRecord,
    source: ImportDiscoveredSession,
  ): boolean;
  /**
   * Current revision id of a discovered source (store version or content
   * hash); compared with the prior record's revision to classify repeats.
   */
  fingerprint(source: ImportDiscoveredSession): string | undefined;
  /** Parse and verify the complete source before any managed write. */
  preflight(source: ImportSourceSession): ImportPreflight;
  /** Register a preflighted source as an ordinary managed session. */
  register(
    args: ImportRegistrationArgs,
  ): { sessionId: string; sourceFingerprint: string };
}

export function defaultPiSessionsDir(): string {
  return resolve(
    process.env.PI_SESSIONS_DIR?.trim() ||
      join(homedir(), ".pi", "agent", "sessions"),
  );
}

async function listPiSessions(sessionDir = defaultPiSessionsDir()) {
  const root = resolve(sessionDir);
  const infos = await SessionManager.listAll(root);
  if (!existsSync(root)) {
    return infos;
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    infos.push(...(await SessionManager.listAll(join(root, entry.name))));
  }
  infos.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  return infos;
}

async function discoverPiHistory(args: ImportDiscoveryArgs): Promise<ImportDiscoveredSession[]> {
  const root = resolve(args.piSessionDir ?? defaultPiSessionsDir());
  if (!existsSync(root)) return [];
  const files: string[] = [];
  const scan = (path: string, nested: boolean) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (nested && (entry.isDirectory() || entry.isSymbolicLink()) &&
          statSync(child, { throwIfNoEntry: false })?.isDirectory()) scan(child, false);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) files.push(child);
    }
  };
  scan(root, true);
  const results: ImportDiscoveredSession[] = [];
  const previous = new Map(args.previousHistory?.map((item) => [item.sourceId, item]));
  const headerBuffer = Buffer.alloc(8192);
  for (const [i, file] of files.entries()) {
    if (i % 32 === 0) await yieldDiscovery();
    try {
      const stat = statSync(file);
      const sourceVersion = stat.size + ":" + stat.mtimeMs;
      const cached = previous.get(file);
      if (cached?.sourceVersion === sourceVersion) { results.push(cached); continue; }
      const fd = openSync(file, "r");
      let size: number;
      try { size = readSync(fd, headerBuffer); } finally { closeSync(fd); }
      const newline = headerBuffer.subarray(0, size).indexOf(10);
      if (newline < 0) continue;
      const header = JSON.parse(headerBuffer.subarray(0, newline).toString("utf8"));
      if (header.type !== "session" || typeof header.id !== "string") continue;
      const session = { sourceId: file, sourceSessionId: header.id, sourceVersion,
        cwd: typeof header.cwd === "string" ? header.cwd : "", name: null,
        createdAt: typeof header.timestamp === "string" ? header.timestamp : stat.birthtime.toISOString(),
        updatedAt: stat.mtime.toISOString(), messageCount: null, preview: "" };
      results.push(session);
      args.onHistorySession?.(session);
    } catch { /* a file may move or be incomplete while Pi writes it */ }
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function collectHistoryListings(items: Iterable<ImportDiscoveredSession>, args: ImportDiscoveryArgs) {
  const sessions = new Map<string, ImportDiscoveredSession>();
  let nextYield = Date.now() + 12;
  for (const item of items) {
    sessions.set(item.sourceSessionId, item);
    args.onHistorySession?.(item);
    if (Date.now() >= nextYield) {
      await yieldDiscovery();
      nextYield = Date.now() + 12;
    }
  }
  return [...sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const piImportAdapter: ImportAdapter = {
  harness: "pi",
  label: "Pi",
  discoverHistory: discoverPiHistory,
  async discover(args) {
    const infos = await listPiSessions(args.piSessionDir);
    return infos.map((info) => ({
      sourceId: resolve(info.path),
      sourceSessionId: info.id,
        sourceVersion: info.modified.getTime().toString(),
      name: info.name ?? null,
      cwd: info.cwd,
      createdAt: info.created.toISOString(),
      updatedAt: info.modified.toISOString(),
      messageCount: info.messageCount,
      // ponytail: Pi flattens message boundaries; opening chars avoid a second file read.
      preview: info.allMessagesText.slice(0, 960) || info.firstMessage.slice(0, 240),
    }));
  },
  matchesPrior(record, source) {
    return (
      record.sourceId === source.sourceId &&
      record.sourceSessionId === source.sourceSessionId
    );
  },
  fingerprint(source) {
    return fingerprintFile(source.sourceId);
  },
  read(source, detail) {
    const entries = parseSessionEntries(readFileSync(source.sourceId, "utf8"));
    const header = entries.find((entry) => entry.type === "session");
    if (header?.id !== source.sourceSessionId) throw new Error("Pi session changed");
    const nodes = entries.filter((entry) => entry.type !== "session");
    const byId = new Map(nodes.map((entry) => [entry.id, entry]));
    const branch = [];
    const seen = new Set<string>();
    for (let node = nodes.at(-1); node && !seen.has(node.id); node = node.parentId ? byId.get(node.parentId) : undefined) {
      seen.add(node.id);
      branch.push(node);
    }
    return buildTranscriptFromEntries(branch.reverse(), undefined, detail);
  },
  preflight(source) {
    const sourcePath = resolve(source.sourceId);
    let piSessionJsonl: string;
    try {
      if (!existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
        throw new Error(`source session is missing: ${sourcePath}`);
      }
      piSessionJsonl = readFileSync(sourcePath, "utf-8");
    } catch (error) {
      throw new ImportRefusalError(
        "Pi",
        "session-file",
        1,
        error instanceof Error ? error.message : String(error),
      );
    }
    // parseSessionEntries skips malformed lines, so a usable current tip
    // means a session header plus at least one entry survived parsing.
    const entries = parseSessionEntries(piSessionJsonl);
    if (
      !entries.some((entry) => entry.type === "session") ||
      !entries.some((entry) => entry.type !== "session")
    ) {
      throw new ImportRefusalError(
        "Pi",
        "session-entry",
        1,
        "source session has no parseable header and entries — the current tip is not identifiable",
      );
    }
    return {
      piSessionJsonl,
      sourceFingerprint: fingerprintFile(sourcePath),
      transformations: [],
    };
  },
  register({ preflight, source, ...core }) {
    const sourcePath = resolve(source.sourceId);
    return registerPreparedImport({
      ...core,
      source,
      harness: "pi",
      piSessionJsonl: preflight.piSessionJsonl,
      importedFilename: basename(sourcePath),
      sourceFingerprint: preflight.sourceFingerprint,
      sourceStore: dirname(sourcePath),
      transformations: preflight.transformations,
    });
  },
};

function externalImportAdapter(
  harness: Exclude<ImportHarness, "pi">,
  adapter: Pick<ImportAdapter, "label" | "discover" | "discoverHistory" | "preflight" | "read">,
  rawSource?: "rawSourceFile" | "rawSourceDir",
): ImportAdapter {
  return {
    ...adapter,
    harness,
    matchesPrior: (record, source) => record.sourceSessionId === source.sourceSessionId,
    fingerprint: (source) => source.sourceVersion,
    register({ preflight, source, ...core }) {
      return registerPreparedImport({
        ...core,
        ...preflight,
        source,
        harness,
        importedFilename: `${harness}-${source.sourceSessionId}.jsonl`,
        sourceStore: source.sourceStore ?? "",
        ...(rawSource && !preflight.truncated ? { [rawSource]: source.sourceStore } : {}),
      });
    },
  };
}

const codexImportAdapter = externalImportAdapter("codex", {
  label: "Codex (ChatGPT)",
  discover: async (args) => discoverCodexSessions(args.codexSessionsDir),
  discoverHistory: (args) => discoverCodexSessions(args.codexSessionsDir, args.onHistorySession, args.previousHistory),
  preflight: preflightCodexSession,
  read: readCodexHistory,
}, "rawSourceFile");

const openCodeImportAdapter = externalImportAdapter("opencode", {
  label: "OpenCode",
  discover: async (args) => discoverOpenCodeSessions(args.openCodeDbPath),
  discoverHistory: async (args) => discoverOpenCodeSessions(args.openCodeDbPath, true),
  preflight: preflightOpenCodeSession,
  read: readOpenCodeHistory,
});

const grokImportAdapter = externalImportAdapter("grok-build", {
  label: "Grok Build",
  discover: async (args) => discoverGrokSessions(args.grokSessionsDir),
  discoverHistory: async (args) => discoverGrokSessions(args.grokSessionsDir, true),
  preflight: preflightGrokSession,
  read: readGrokHistory,
}, "rawSourceDir");

const claudeCodeImportAdapter = externalImportAdapter("claude-code", {
  label: "Claude Code",
  discover: async (args) => discoverClaudeCodeSessions(args.claudeCodeProjectsDir),
  discoverHistory: (args) => collectHistoryListings(iterateClaudeCodeSessions(args.claudeCodeProjectsDir, undefined,
    args.previousHistory ?? []), args),
  preflight: preflightClaudeCodeSession,
  read: readClaudeCodeHistory,
});

const antigravityImportAdapter = externalImportAdapter("antigravity", {
  label: "Antigravity",
  discover: async (args) => discoverAntigravitySessions(args.antigravityDataDirs),
  discoverHistory: (args) => collectHistoryListings(iterateAntigravitySessions(args.antigravityDataDirs), args),
  preflight: preflightAntigravitySession,
  read: readAntigravityHistory,
});

const minimaxImportAdapter = externalImportAdapter("minimax-code", {
  label: "MiniMax Code",
  discover: async (args) => discoverMiniMaxSessions(args.minimaxDataDirs),
  discoverHistory: async (args) => discoverMiniMaxSessions(args.minimaxDataDirs, true),
  preflight: preflightMiniMaxSession,
  read: readMiniMaxHistory,
});

const deepSeekHarnessImportAdapter = externalImportAdapter("deepseek-harness", {
  label: "DeepSeek Harness",
  discover: (args) => discoverDeepSeekHarnessSessions(args.deepSeekHarnessSessionsDir),
  discoverHistory: (args) => discoverDeepSeekHarnessSessions(args.deepSeekHarnessSessionsDir, args.onHistorySession),
  preflight: preflightDeepSeekHarnessSession,
  read: readDeepSeekHarnessHistory,
});

const importAdapters: Record<ImportHarness, ImportAdapter> = {
  pi: piImportAdapter,
  codex: codexImportAdapter,
  opencode: openCodeImportAdapter,
  "grok-build": grokImportAdapter,
  "claude-code": claudeCodeImportAdapter,
  antigravity: antigravityImportAdapter,
  "minimax-code": minimaxImportAdapter,
  "deepseek-harness": deepSeekHarnessImportAdapter,
};

export function getImportAdapter(harness: ImportHarness): ImportAdapter {
  return importAdapters[harness];
}

export async function discoverImportSessions(
  args: ImportDiscoveryArgs,
  selectedClaudePaths?: readonly string[],
): Promise<ImportSourceSession[]> {
  const adapter = getImportAdapter(args.harness);
  const previous = readImportSourceRecords(args.dataDir);
  const discovered = args.harness === "claude-code" && selectedClaudePaths
    ? discoverClaudeCodeSessions(args.claudeCodeProjectsDir, selectedClaudePaths)
    : await adapter.discover(args);
  return discovered.map((source) => {
    const priors = previous.filter(
      (candidate) =>
        candidate.record.harness === args.harness &&
        adapter.matchesPrior(candidate.record, source),
    );
    const prior = latestImport(priors.filter((item) => !item.deleted));
    const priorRevision = prior
      ? (prior.record.sourceVersion ?? prior.record.sourceFingerprint)
      : undefined;
    const currentRevision = prior ? adapter.fingerprint(source) : undefined;
    return {
      ...source,
      cwdAvailable: isDirectory(source.cwd),
      repeat: !prior
        ? "new"
        : priorRevision === currentRevision
          ? "unchanged"
          : "changed",
      importedSessionId: prior?.sessionId ?? null,
      importCount: priors.length,
    };
  });
}

export function importSelectedSession(
  adapter: ImportAdapter,
  source: ImportSourceSession,
  registration: Omit<ImportRegistrationCore, "source" | "workspacePrimaryDir">,
  options: {
    changedSourcePolicy: "skip" | "copy";
    workspaceOverride: unknown;
    preflightOnly: boolean;
    fromCompaction?: boolean;
    compactionRevision?: string;
    summary?: string;
    projectId?: string;
    importSessions: Parameters<typeof importProjectCandidates>[2];
  },
) {
  const { dataDir } = registration;
  const { changedSourcePolicy, workspaceOverride, preflightOnly, projectId, importSessions } = options;
  if (source.repeat === "unchanged" && changedSourcePolicy !== "copy") {
    return {
      sourceId: source.sourceId,
      status: "unchanged" as const,
      sessionId: source.importedSessionId,
    };
  }
  if (source.repeat === "changed" && changedSourcePolicy === "skip") {
    return {
      sourceId: source.sourceId,
      status: "conflict" as const,
      sessionId: source.importedSessionId,
    };
  }
  const override = workspaceOverride;
  const workspacePrimaryDir =
    typeof override === "string" && override.trim() ? override : undefined;
  if (!source.cwdAvailable && !workspacePrimaryDir) {
    return {
      sourceId: source.sourceId,
      status: "needs_workspace" as const,
      sessionId: null,
    };
  }
  try {
    let preflight = adapter.preflight(source);
    const settings = readAppSettings(dataDir);
    const projects = settings.workingFolders?.projects ?? [];
    const folder = resolve(importFolderPath(workspacePrimaryDir ?? source.cwd));
    const candidates = importProjectCandidates(folder, projects, importSessions);
    const project = projectId ? candidates.find((item) => item.id === projectId) : candidates[0];
    if (projectId && !project) throw new Error("The selected project no longer matches the source folder. Check the conversation again.");
    const targetDir = project?.primaryDir ?? folder;
    if (!statSync(targetDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Folder does not exist: ${targetDir}`);
    }
    const destination = {
      projectCandidates: candidates.map(({ id, name, primaryDir }) => ({ id, name, primaryDir })),
      projectId: project?.id ?? null,
      workspacePrimaryDir: targetDir,
    };
    if (preflightOnly) {
      const compaction = importCompaction(preflight.piSessionJsonl);
      return {
        sourceId: source.sourceId,
        status: "ready" as const,
        sessionId: null,
        transformations: preflight.transformations,
        ...(compaction ? {
          compaction: {
            hasSourceSummary: compaction.hasSourceSummary,
            canGenerate: compaction.canGenerate,
            revision: preflight.sourceFingerprint,
          },
        } : {}),
        ...destination,
      };
    }
    if (options.fromCompaction || options.summary?.trim()) {
      const compaction = importCompaction(preflight.piSessionJsonl);
      if (!compaction || preflight.sourceFingerprint !== options.compactionRevision) {
        return {
          sourceId: source.sourceId, status: "source_changed" as const, sessionId: null,
        };
      }
      if (options.fromCompaction) {
        const hasSummary = compaction.hasSourceSummary || Boolean(options.summary?.trim());
        preflight = {
          ...preflight,
          piSessionJsonl: compaction.truncate(options.summary),
          truncated: true,
          sourceContextFiles: undefined,
          transformations: [hasSummary
            ? "Imported from the latest compaction with a summary and the retained conversation."
            : "Imported the conversation retained by the latest compaction without a summary."],
        };
      } else if (options.summary?.trim() && !compaction.hasSourceSummary) {
        preflight = {
          ...preflight,
          piSessionJsonl: compaction.withSummary(options.summary),
          transformations: [...preflight.transformations, "Added a replacement summary for the latest source compaction."],
        };
      }
    }
    const registered = adapter.register({
      ...registration, source, preflight, workspacePrimaryDir: targetDir,
    });
    let warning: string | undefined;
    if (!project) {
      try {
        writeAppSettings(dataDir, {
          ...settings,
          workingFolders: {
            global: settings.workingFolders?.global ?? [],
            projects: [...projects, { id: randomUUID(), primaryDir: targetDir, secondaryDirs: [] }],
          },
        });
      } catch (error) {
        warning = `Conversation imported, but project registration failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    return {
      sourceId: source.sourceId,
      status: preflight.transformations.length
        ? ("imported_with_transformations" as const)
        : ("imported" as const),
      sessionId: registered.sessionId,
      ...(warning ? { warning } : {}),
      transformations: preflight.transformations,
      ...destination,
    };
  } catch (error) {
    if (error instanceof ImportRefusalError) {
      return {
        sourceId: source.sourceId,
        status: "refused" as const,
        sessionId: null,
        recordType: error.recordType,
        count: error.count,
        reason: error.reason,
      };
    }
    return {
      sourceId: source.sourceId,
      status: "failed" as const,
      sessionId: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function registerPreparedImport(
  args: ImportRegistrationCore & {
    harness: ImportHarness;
    piSessionJsonl: string;
    importedFilename: string;
    sourceFingerprint: string;
    sourceStore: string;
    sourceVersion?: string;
    transformations: string[];
    sourceContextFiles?: Array<{ filename: string; content: string }>;
    rawSourceDir?: string;
    rawSourceFile?: string;
  },
): { sessionId: string; sourceFingerprint: string } {
  parseSessionEntries(args.piSessionJsonl);
  const workspacePrimaryDir = resolve(args.workspacePrimaryDir ?? args.source.cwd);
  if (!isDirectory(workspacePrimaryDir)) {
    throw new Error(
      `Imported session needs an existing workspace directory: ${workspacePrimaryDir}`
    );
  }

  // The complete prepared artifact was parsed before this managed write begins.
  const sessionId = allocateReadableSessionId(args.dataDir, {
    modelId: "imported-pi",
  });
  const dirs = createSessionDirs(args.dataDir, sessionId);
  const importedPath = join(dirs.piSessionDir, basename(args.importedFilename));
  try {
    writeFileSync(importedPath, args.piSessionJsonl);
    SessionManager.open(importedPath);
    let sourceSnapshot: string | undefined;
    if (args.rawSourceFile) {
      sourceSnapshot = args.rawSourceFile.endsWith(".zst") ? "source-rollout.jsonl.zst" : "source-rollout.jsonl";
      const snapshotPath = join(dirs.recordsDir, sourceSnapshot);
      copyFileSync(resolve(args.rawSourceFile), snapshotPath);
      if (fingerprintFile(snapshotPath) !== args.sourceFingerprint) {
        throw new Error("Codex source changed while its managed snapshot was copied");
      }
    } else if (args.rawSourceDir) {
      sourceSnapshot = "source-snapshot";
      const snapshotPath = join(dirs.recordsDir, sourceSnapshot);
      cpSync(resolve(args.rawSourceDir), snapshotPath, {
        recursive: true,
        force: false,
        errorOnExist: true,
        verbatimSymlinks: true,
      });
      if (fingerprintGrokSessionDir(snapshotPath) !== args.sourceFingerprint) {
        throw new Error("Grok source changed while its managed snapshot was copied");
      }
    }
    let sourceContext: string | undefined;
    if (args.sourceContextFiles?.length) {
      sourceContext = "source-context";
      const contextDir = join(dirs.recordsDir, sourceContext);
      mkdirSync(contextDir);
      for (const file of args.sourceContextFiles) {
        if (basename(file.filename) !== file.filename) {
          throw new Error(`Invalid source context filename: ${file.filename}`);
        }
        writeFileSync(join(contextDir, file.filename), file.content);
      }
    }

    const createdAt = args.source.createdAt;
    const empty = emptyFileRef();
    const manifest: AssemblyManifest = {
      sessionId,
      createdAt,
      openedFrom: "existing",
      appContext: empty,
      soul: { ...empty, slug: args.soulSlug ?? null },
      rolePreset: { ...empty, slug: args.rolePresetSlug ?? null },
      customInstruction: { ...empty, ref: null, optional: true },
      skills: [],
      piAdapter: {
        promptTemplatesDir: null,
        promptTemplatesExist: false,
      },
      kbDomain: KB_DISABLED_DOMAIN,
      kb: {
        rootDir: "",
        domain: KB_DISABLED_DOMAIN,
        domainPath: null,
        domainExists: false,
        libraries: [],
      },
      sessionCwd: workspacePrimaryDir,
      workspace: {
        primaryDir: workspacePrimaryDir,
      },
      piSessionDir: dirs.piSessionDir,
      piSessionFile: importedPath,
      recordsDir: dirs.recordsDir,
      writeDir: dirs.writeDir,
      // The normal reopen path rebuilds the roots from workspace metadata.
      writableRoots: [dirs.writeDir, workspacePrimaryDir],
      model: null,
      provider: null,
      altMode: args.mode,
      resourceDiscovery: { mode: "clean", skillsDir: null },
      runLabel: null,
      testBatch: null,
    };
    writeJsonAtomic(join(dirs.recordsDir, "assembly-manifest.json"), manifest);
    writeFoundationRecords({
      sessionRoot: dirs.sessionRoot,
      recordsDir: dirs.recordsDir,
      manifest,
      lastActivityAt: args.source.updatedAt,
      mode: args.mode,
      smartApproval: args.smartApproval,
      workspace: manifest.workspace,
    });

    const importOrdinal = args.source.importCount + 1;
    const sourceRecord: ImportSourceRecord = {
      schemaVersion: 1,
      recordType: "session-import-source",
      harness: args.harness,
      sourceStore: args.sourceStore,
      sourceId: args.source.sourceId,
      sourceSessionId: args.source.sourceSessionId,
      sourceFingerprint: args.sourceFingerprint,
      sourceVersion: args.sourceVersion,
      transformations: args.transformations,
      sourceSnapshot,
      sourceContext,
      importOrdinal,
      importedAt: new Date().toISOString(),
    };
    writeJsonAtomic(
      join(dirs.recordsDir, "session-import-source.json"),
      sourceRecord
    );
    writeJsonAtomic(join(dirs.recordsDir, "ui-alias.json"), {
      schemaVersion: 1,
      alias: importAlias(
        args.source.name || args.source.preview || args.source.sourceSessionId,
        args.harness,
        importOrdinal,
        sourceRecord.importedAt
      ),
      updatedAt: sourceRecord.importedAt,
    });
    return { sessionId, sourceFingerprint: args.sourceFingerprint };
  } catch (error) {
    rmSync(dirs.sessionRoot, { recursive: true, force: true });
    throw error;
  }
}

function latestImport<T extends { record: ImportSourceRecord }>(
  records: T[]
): T | undefined {
  return [...records].sort((a, b) =>
    String(b.record.importedAt).localeCompare(String(a.record.importedAt))
  )[0];
}

function importAlias(
  sourceName: string,
  harness: ImportHarness,
  ordinal: number,
  importedAt: string
): string {
  const label = importAdapters[harness].label;
  const suffix = ` · ${label} import ${importedAt.slice(0, 10)} #${String(ordinal).padStart(2, "0")}`;
  const base = sourceName.trim().replace(/\s+/g, " ");
  return `${base.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`;
}

function fingerprintFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function isDirectory(path: string): boolean {
  if (!path || !existsSync(path)) return false;
  return statSync(path).isDirectory();
}

function readImportSourceRecords(dataDir: string): Array<{
  sessionId: string;
  record: ImportSourceRecord;
  deleted: boolean;
}> {
  const sessionsRoot = resolveSessionsRoot(dataDir);
  if (!existsSync(sessionsRoot)) return [];
  return readdirSync(sessionsRoot, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const path = join(
      sessionsRoot,
      entry.name,
      "records",
      "session-import-source.json"
    );
    if (!existsSync(path)) return [];
    try {
      const record = JSON.parse(readFileSync(path, "utf-8")) as ImportSourceRecord;
      return record.recordType === "session-import-source"
        ? [{ sessionId: entry.name, record, deleted: Boolean(readDeletedSessionRecord(dirname(path))) }]
        : [];
    } catch {
      return [];
    }
  });
}
