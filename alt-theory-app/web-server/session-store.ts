// Family semantics (cascade delete, promotion, living representative,
// heal) are DESIGNED, not incidental — read
// development/architecture/branch-family-semantics.md before changing them.
import {
  SessionManager,
  type SessionEntry,
  generateDiffString,
  parseSkillBlock,
} from "@earendil-works/pi-coding-agent";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from "path";
import type { AssemblyManifest } from "../core/alt-theory-core.js";
import {
  noteSessionCatalogRecordChange,
  observeSessionCatalogChanges,
  resolveSessionRoot,
  resolveSessionsRoot,
  writeJsonAtomic,
} from "../core/data-dir.js";
import { canonicalPathKey, isPathInside, verdict } from "../core/path-verdict.js";
import { approvalFromResult } from "../core/approval-ask.js";
import { classifyShellFailure } from "../shared/shell-outcome.js";
import { TOOL_INPUT_PREVIEW, TOOL_RESULT_HEAD, TOOL_RESULT_TAIL } from "./limits.js";
import type { Root } from "../core/root-policy.js";
import { describeWorkingFolders } from "./workspace-files.js";
import {
  MAX_TEXT_VIEW_BYTES,
  readTextPreview,
  writeUserTextFile,
  type WriteTextFileOptions,
} from "./text-file-policy.js";
import type { SessionEvent } from "./session-events.js";
import { lastSessionActivity } from "./session-activity.js";
import { compareSessionActivity } from "../shared/session-recency.js";
import {
  extractToolDetail,
  extractToolPath as extractSharedToolPath,
} from "./tool-detail.js";
import type { QuestionCardData, SessionMetrics, TranscriptMessage } from "./websocket-protocol.js";
import {
  pendingQuestionCard,
  questionCardResolution,
} from "./question-card.js";
import type { SourceReadParts } from "./source-history-rows.js";
import type { SubagentDispatchOutcome } from "./websocket-protocol.js";
import { isListMember } from "../frontend/src/lib/listMember.js";
import { subagentActionFromResult } from "./agent-team.js";
import { requestedAgentReferences } from "../shared/agent-tool-inspection.js";
import { nestedCallsFromDetails } from "../shared/nested-tool-calls.js";
import { backgroundCommandIdFromDetails } from "../shared/background-commands.js";
import { agentReferencesFromResult } from "./agent-team.js";
import { parseAgentMailFrame } from "../core/agent-mail-frame.js";
import { t } from "./i18n.js";
import {
  readV4SessionHeader,
  writeSessionHeader,
  writeSessionSnippet,
  type ForkPurpose,
  type V4SessionHeader,
} from "./session-records.js";
import {
  buildEffectiveConfig,
  readConfigEvents,
  roleFileInfoOf,
  type ConfigEvent,
  type EffectiveSessionConfig,
} from "./config-events.js";
import type { RolePresetFileInfo } from "../shared/role-file.js";
import {
  latestRunSnapshots,
  readRunRecords,
  type RunRecord,
  type TurnOutcome,
} from "./run-records.js";
import {
  deletedSessionDueAt,
  listKeptFiles,
  readDeletedSessionRecord,
  removeDeletedSessionRecord,
  removeFolderIfNothingKept,
  writeDeletedSessionRecord,
  type DeletedSessionRecord,
} from "./session-deletion.js";

export interface SessionSummary {
  sessionId: string;
  alias?: string;
  snippet?: string;
  externalOrigin?: import("./session-records.js").ExternalOrigin;
  createdAt: string | null;
  /** Actual message/execution activity; opening and config writes do not advance it. */
  updatedAt: string | null;
  deletedAt: string | null;
  trashDueAt: string | null;
  /** Root that ceded its list spot to a promoted branch (v1.4 M4b). */
  delisted?: boolean;
  /** The session that took the spot (set with delisted). */
  delistedFor?: string;
  status: "available" | "incomplete" | "error";
  rolePresetSlug: string | null;
  /** Present when the conversation's role is a saved file snapshot. */
  rolePresetFile?: RolePresetFileInfo;
  kbDomain: string | null;
  provider: string | null;
  model: string | null;
  thinkingLevel?: string | null;
  effectiveThinking?: AssemblyManifest["effectiveThinking"];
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
    purpose: ForkPurpose;
    /** Added to the conversation list by the user, purpose kept (alpha.6). */
    listed?: boolean;
  } | null;
  /** Working folder (M4); null = default managed workspace. The UI groups by
   *  this and shows only the basename, keeping full paths out of the list. */
  workspacePrimaryDir: string | null;
  /** Subagent role preset recorded at spawn; absent for everything else. */
  agentType?: string;
  /** Ancestor session ids, root first, self excluded — walked through Trash.
   *  When the top of the chain is purged, its id still anchors the family
   *  key. Empty for roots. Derived, never stored. */
  lineagePath: string[];
  /** Mechanical family name: one token segment per fork-child ancestor plus
   *  self, e.g. "br1-btw2" (br/btw/h/sa/ab). Index = birth order among
   *  same-parent same-purpose siblings, Trash included, so a sibling's
   *  deletion never renumbers the rest. Null for roots. */
  lineageMarker: string | null;
}

export interface SessionListResponse {
  dataDir: string;
  sessions: SessionSummary[];
}

export interface SessionDetailResponse {
  session: SessionSummary;
  manifest: AssemblyManifest | null;
  metrics: SessionMetrics | null;
  events: {
    count: number;
    tail: SessionEvent[];
  };
  pi: {
    sessionFile: string | null;
    entryCount: number | null;
    contextMessageCount: number | null;
    cwd: string | null;
  };
  transcript: TranscriptMessage[];
  transcriptPreview: TranscriptMessage[];
  effectiveConfig: EffectiveSessionConfig | null;
  configEvents: ConfigEvent[];
  runs: RunRecord[];
  warnings: string[];
}

export interface SessionTextFile {
  root: "records" | "workspace";
  path: string;
  size: number;
  updatedAt: string | null;
}

export interface SessionTextFileContent extends SessionTextFile {
  content: string;
  editable: boolean;
  readOnlyReason?: "encoding" | "too_large";
}

interface ReadState {
  warnings: string[];
  hasError: boolean;
}

export interface SessionParts {
  sessionRoot: string;
  recordsDir: string;
  historyDir: string;
  manifest: AssemblyManifest | null;
  metrics: SessionMetrics | null;
  v4Session: V4SessionHeader | null;
  deleted: DeletedSessionRecord | null;
  sessionFile: string | null;
  state: ReadState;
}

type LocatedFile = FileChange & { groupRoot?: ChangeRoot | null };

let projectionCounts: {
  partsReads: number;
  verdicts: number;
  memberOpens: number;
} | null = null;

function countedVerdict(
  path: string,
  intent: "read" | "write" | "browse",
  roots: { readable?: Root[]; writable?: Root[] },
) {
  if (projectionCounts) projectionCounts.verdicts += 1;
  return verdict(path, intent, roots);
}

/** Test seam: parse/verdict/open counts while computing a changes projection. */
export function withChangesProjectionCounts<T>(
  fn: () => T,
): { result: T; partsReads: number; verdicts: number; memberOpens: number } {
  projectionCounts = { partsReads: 0, verdicts: 0, memberOpens: 0 };
  try {
    const result = fn();
    return { result, ...projectionCounts };
  } finally {
    projectionCounts = null;
  }
}

export function listSessionSummaries(dataDir: string, { writeCache = true } = {}): SessionListResponse {
  return listSessionSummariesByDeletion(dataDir, false, writeCache);
}

export function listDeletedSessionSummaries(dataDir: string): SessionListResponse {
  const list = listSessionSummariesByDeletion(dataDir, true);
  return {
    ...list,
    sessions: list.sessions.filter((session) => {
      const root = resolveSessionRoot(dataDir, session.sessionId);
      if (!root) return false;
      const deleted = readDeletedSessionRecord(join(root, "records"));
      if (!deleted || !isRecoverableDeletion(deleted)) return false;
      return (
        !deleted.cascadeRootSessionId ||
        deleted.cascadeRootSessionId === session.sessionId
      );
    }),
  };
}

function listSessionSummariesByDeletion(
  dataDir: string,
  deleted: boolean,
  writeCache = true,
): SessionListResponse {
  const resolvedDataDir = resolve(dataDir);
  return {
    dataDir: resolvedDataDir,
    sessions: allSessionSummaries(resolvedDataDir, writeCache).filter(
      (summary) => Boolean(summary.deletedAt) === deleted,
    ),
  };
}

const LINEAGE_TOKEN: Record<ForkPurpose, string> = {
  fork: "br",
  side: "btw",
  subagent: "sa",
  "ab-arm": "ab",
  advisor: "adv",
};

/**
 * Derive lineagePath + lineageMarker for every summary. Runs on the FULL set
 * (Trash included) so chains keep walking through deleted middles — the one
 * place family relations are computed; everything else reads the result.
 */
function withLineage(summaries: SessionSummary[]): SessionSummary[] {
  const byId = new Map(summaries.map((s) => [s.sessionId, s]));
  const siblingsByParentPurpose = new Map<string, SessionSummary[]>();
  for (const s of summaries) {
    if (!s.forkedFrom) continue;
    const key = `${s.forkedFrom.sessionId}|${s.forkedFrom.purpose}`;
    const list = siblingsByParentPurpose.get(key) ?? [];
    list.push(s);
    siblingsByParentPurpose.set(key, list);
  }
  const markerOf = new Map<string, string>();
  for (const [key, list] of siblingsByParentPurpose) {
    list.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
    const purpose = key.split("|")[1] as ForkPurpose;
    list.forEach((s, index) => {
      markerOf.set(s.sessionId, `${LINEAGE_TOKEN[purpose]}${index + 1}`);
    });
  }
  return summaries.map((s) => {
    const chain: SessionSummary[] = [];
    let purgedTopId: string | null = null;
    const walked = new Set([s.sessionId]);
    let cursorId = s.forkedFrom?.sessionId;
    while (cursorId) {
      const parent = byId.get(cursorId);
      if (!parent) {
        purgedTopId = cursorId; // purged ancestor still anchors the family
        break;
      }
      if (walked.has(parent.sessionId)) break; // defensive: cycle
      walked.add(parent.sessionId);
      chain.unshift(parent);
      cursorId = parent.forkedFrom?.sessionId;
    }
    const lineagePath = [
      ...(purgedTopId ? [purgedTopId] : []),
      ...chain.map((c) => c.sessionId),
    ];
    const own = s.forkedFrom ? markerOf.get(s.sessionId) : undefined;
    const segments = chain
      .map((c) => markerOf.get(c.sessionId))
      .filter((m): m is string => Boolean(m));
    return {
      ...s,
      lineagePath,
      lineageMarker: own ? [...segments, own].join("-") : null,
    };
  });
}

export function readSessionDetail(
  dataDir: string,
  sessionId: string
): SessionDetailResponse | null {
  return readSessionDetailWithParts(dataDir, sessionId)?.detail ?? null;
}

/** Detail plus the parts it already parsed — the changes route reuses them. */
export function readSessionDetailWithParts(
  dataDir: string,
  sessionId: string
): { detail: SessionDetailResponse; parts: SessionParts } | null {
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot || !existsSync(sessionRoot)) return null;

  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) return null;

  const session = buildSummary(sessionId, parts);
  const events = readSessionEvents(parts.recordsDir, parts.state);
  const configEvents = readConfigEvents(parts.recordsDir);
  const runs = readRunRecords(parts.recordsDir);
  const latestRuns = latestRunSnapshots(parts.recordsDir);
  const pi = readPiInfo(
    parts.sessionFile,
    parts.historyDir,
    parts.state,
    latestRuns,
    existsSync(join(parts.recordsDir, "session-import-source.json")),
  );
  const transcriptPreview = pi.transcript.slice(-12);

  return {
    parts,
    detail: {
      session,
      manifest: parts.manifest,
      metrics: parts.metrics,
      events: {
        count: events.length,
        tail: events.slice(-20),
      },
      pi: pi.info,
      transcript: pi.transcript,
      transcriptPreview,
      effectiveConfig:
        configEvents.at(-1)?.effective ??
        inferEffectiveConfig(parts.manifest),
      configEvents,
      runs,
      warnings: uniqueWarnings([...session.warnings, ...parts.state.warnings]),
    },
  };
}

function inferEffectiveConfig(
  manifest: AssemblyManifest | null
): EffectiveSessionConfig | null {
  if (!manifest) return null;
  if (!manifest.altMode || !manifest.resourceDiscovery?.mode) {
    return null;
  }
  return buildEffectiveConfig(manifest);
}

export function getSessionRootForRequest(
  dataDir: string,
  sessionId: string
): { status: "ok"; sessionRoot: string } | { status: "invalid" | "missing" } {
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot) return { status: "invalid" };
  if (!existsSync(sessionRoot)) return { status: "missing" };
  return { status: "ok", sessionRoot };
}

export function softDeleteSession(
  dataDir: string,
  sessionId: string
): DeletedSessionRecord {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) throw new Error(`Unknown session id: ${sessionId}`);
  const summary = buildSummary(sessionId, parts);
  if (!isDurableCatalogSession(summary, parts)) {
    throw new Error(`Session is not available for deletion: ${sessionId}`);
  }
  const summaries = allSessionSummaries(dataDir);
  const targets = attachedDeletionTargets(sessionId, summaries);
  const deletedAt = new Date().toISOString();
  for (const targetId of targets) {
    const targetRoot = resolveSessionRoot(dataDir, targetId);
    if (!targetRoot) continue;
    writeDeletedSessionRecord(join(targetRoot, "records"), targetId, {
      deletedAt,
      reason: "user_deleted",
      cascadeRootSessionId: sessionId,
    });
  }
  // Living-representative invariant (M4b): while any member of the fork
  // tree is alive, the list keeps one representative — deleting the only
  // listed member must not make the whole tree invisible.
  const after = allSessionSummaries(dataDir);
  const members = familyOf(sessionId, after);
  const living = members.filter((m) => !m.deletedAt);
  if (living.length > 0 && !living.some(isListVisible)) {
    const byId = new Map(after.map((s) => [s.sessionId, s]));
    let representative: SessionSummary | null = null;
    let cursor = byId.get(sessionId)?.forkedFrom
      ? byId.get(byId.get(sessionId)!.forkedFrom!.sessionId)
      : undefined;
    while (cursor) {
      if (!cursor.deletedAt) {
        representative = cursor;
        break;
      }
      cursor = cursor.forkedFrom
        ? byId.get(cursor.forkedFrom.sessionId)
        : undefined;
    }
    if (!representative) {
      representative = pickRepresentative(living, sessionId);
    }
    if (representative) writeListFlags(dataDir, representative.sessionId, true);
  }
  return readDeletedSessionRecord(parts.recordsDir)!;
}

/** Move every living member of a conversation family to Trash in one action. */
export function softDeleteSessionFamily(
  dataDir: string,
  sessionId: string,
): string[] {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) throw new Error(`Unknown session id: ${sessionId}`);
  const selected = buildSummary(sessionId, parts);
  if (!isDurableCatalogSession(selected, parts)) {
    throw new Error(`Session is not available for deletion: ${sessionId}`);
  }
  const members = familyOf(sessionId, allSessionSummaries(dataDir)).filter(
    (member) => !member.deletedAt,
  );
  const deletedAt = new Date().toISOString();
  for (const member of members) {
    const root = resolveSessionRoot(dataDir, member.sessionId);
    if (!root) continue;
    writeDeletedSessionRecord(join(root, "records"), member.sessionId, {
      deletedAt,
      reason: "user_deleted",
      cascadeRootSessionId: sessionId,
    });
  }
  return members.map((member) => member.sessionId);
}

/**
 * Holds a spot in the conversation list right now: the shared membership
 * predicate (lib/listMember.ts, one implementation for both trees), minus
 * Trash and minus a delisted root (a member, but demoted — it cannot be the
 * family's listed representative; opus D1: a stricter predicate skipped
 * visible branches in the step-down walk and delisted the wrong ancestor).
 */
function isListVisible(s: SessionSummary): boolean {
  if (s.deletedAt) return false;
  if (!s.forkedFrom) return s.delisted !== true;
  return isListMember(s);
}

/** Flip a session's list visibility. Lineage is never touched (M4b). */
function writeListFlags(
  dataDir: string,
  sessionId: string,
  makeListed: boolean,
): void {
  const root = resolveSessionRoot(dataDir, sessionId);
  if (!root) return;
  const recordsDir = join(root, "records");
  const header = readV4SessionHeader(recordsDir);
  if (!header) return;
  if (header.forkedFrom) {
    writeSessionHeader(recordsDir, {
      ...header,
      forkedFrom: {
        ...header.forkedFrom,
        listed: makeListed ? true : undefined,
      },
    });
  } else {
    writeSessionHeader(recordsDir, {
      ...header,
      delisted: makeListed ? undefined : true,
      delistedFor: makeListed ? undefined : header.delistedFor,
    });
  }
}

/** Record who took a delisted root's spot (display inversion anchor). */
function writeDelistedFor(
  dataDir: string,
  rootSessionId: string,
  successorSessionId: string,
): void {
  const root = resolveSessionRoot(dataDir, rootSessionId);
  if (!root) return;
  const recordsDir = join(root, "records");
  const header = readV4SessionHeader(recordsDir);
  if (!header || header.forkedFrom) return;
  writeSessionHeader(recordsDir, {
    ...header,
    delistedFor: successorSessionId,
  });
}

/**
 * Successor rule (owner 2026-08-05): the OLDEST first-level branch of the
 * departed parent takes the spot; else the oldest living branch anywhere in
 * the tree; else the oldest living member.
 */
function pickRepresentative(
  living: SessionSummary[],
  parentId: string,
): SessionSummary | null {
  const byAge = (a: SessionSummary, b: SessionSummary) =>
    (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
  const branches = living
    .filter((m) => m.forkedFrom?.purpose === "fork")
    .sort(byAge);
  return (
    branches.find((m) => m.forkedFrom?.sessionId === parentId) ??
    branches[0] ??
    [...living].sort(byAge)[0] ??
    null
  );
}

/**
 * Startup heal (v1.4.1): one pass restoring two family invariants that older
 * builds could break — (a) every member of a fork tree shares the tree
 * root's working folder ("root wins", owner 2026-08-05); (b) a living tree
 * keeps a listed representative. Runs before any session opens, so raw
 * header writes are safe here.
 */
export function healFamilyInvariants(dataDir: string): void {
  const summaries = allSessionSummaries(dataDir);
  const byId = new Map(summaries.map((s) => [s.sessionId, s]));
  const byFamily = new Map<string, SessionSummary[]>();
  for (const summary of summaries) {
    const key = familyKeyOf(summary);
    let members = byFamily.get(key);
    if (!members) {
      members = [];
      byFamily.set(key, members);
    }
    members.push(summary);
  }
  for (const [key, members] of byFamily) {
    if (members.length < 2) continue;
    // "Root wins" needs a root: a purged root leaves nothing to win, so a
    // rootless family keeps whatever folders its members have.
    const root = byId.get(key);
    if (root) {
      const rootDir = root.workspacePrimaryDir ?? null;
      for (const member of members) {
        if (member.sessionId === key) continue;
        if ((member.workspacePrimaryDir ?? null) === rootDir) continue;
        const sessionRoot = resolveSessionRoot(dataDir, member.sessionId);
        if (!sessionRoot) continue;
        const recordsDir = join(sessionRoot, "records");
        const header = readV4SessionHeader(recordsDir);
        if (!header) continue;
        writeSessionHeader(recordsDir, {
          ...header,
          workspace: rootDir ? { primaryDir: rootDir } : undefined,
        });
      }
    }
    const living = members.filter((m) => !m.deletedAt);
    if (living.length > 0 && !living.some(isListVisible)) {
      const representative = pickRepresentative(living, key);
      if (representative) {
        writeListFlags(dataDir, representative.sessionId, true);
      }
    }
  }
}

/** Ids of every family member, trashed included (the whole fork tree). */
export function forkFamilyIds(dataDir: string, sessionId: string): string[] {
  return familyOf(sessionId, allSessionSummaries(dataDir)).map((s) => s.sessionId);
}

type LineageIndexEntry = {
  sessionId: string;
  parentId: string | null;
  deletedAt: string | null;
};

type LineageIndex = {
  stamp: string;
  entries: LineageIndexEntry[];
  familyKeyById: Map<string, string>;
};

const lineageIndexCache = new Map<string, LineageIndex>();

function lineageStamp(dataDir: string, ids: string[]): string {
  return ids
    .map((id) => {
      const root = resolveSessionRoot(dataDir, id);
      if (!root) return `${id}:0`;
      const recordsDir = join(root, "records");
      let latest = 0;
      for (const name of ["session.json", "deleted.json"]) {
        const path = join(recordsDir, name);
        try {
          if (existsSync(path)) {
            const stamp = statSync(path).mtimeMs;
            if (stamp > latest) latest = stamp;
          }
        } catch {
          // skip unreadable stamps
        }
      }
      return `${id}:${latest}`;
    })
    .join(",");
}

function loadLineageIndex(dataDir: string): LineageIndex {
  const resolved = resolve(dataDir);
  const ids = listSessionDirIds(resolved);
  const stamp = lineageStamp(resolved, ids);
  const cached = lineageIndexCache.get(resolved);
  if (cached && cached.stamp === stamp) return cached;

  const entries: LineageIndexEntry[] = [];
  for (const id of ids) {
    const root = resolveSessionRoot(resolved, id);
    if (!root) continue;
    const recordsDir = join(root, "records");
    const tombstone = readDeletedSessionRecord(recordsDir);
    if (tombstone && !isRecoverableDeletion(tombstone)) continue;
    const header = readV4SessionHeader(recordsDir);
    entries.push({
      sessionId: id,
      parentId: header?.forkedFrom?.sessionId ?? null,
      deletedAt: tombstone?.deletedAt ?? null,
    });
  }
  const byId = new Map(entries.map((entry) => [entry.sessionId, entry]));
  const familyKeyById = new Map<string, string>();
  for (const entry of entries) {
    const walked = new Set([entry.sessionId]);
    let cursor = entry.parentId;
    let purgedTop: string | null = null;
    const chain: string[] = [];
    while (cursor) {
      const parent = byId.get(cursor);
      if (!parent) {
        purgedTop = cursor;
        break;
      }
      if (walked.has(parent.sessionId)) break;
      walked.add(parent.sessionId);
      chain.unshift(parent.sessionId);
      cursor = parent.parentId;
    }
    familyKeyById.set(entry.sessionId, purgedTop ?? chain[0] ?? entry.sessionId);
  }
  const index = { stamp, entries, familyKeyById };
  lineageIndexCache.set(resolved, index);
  return index;
}

/** Every living member sharing the lineage key, including rootless siblings. */
export function familyMemberIds(dataDir: string, sessionId: string): string[] {
  const index = loadLineageIndex(dataDir);
  const key = index.familyKeyById.get(sessionId);
  if (!key) return [];
  return index.entries
    .filter(
      (entry) =>
        index.familyKeyById.get(entry.sessionId) === key && !entry.deletedAt,
    )
    .map((entry) => entry.sessionId);
}

/** Family identity from immutable lineage (§0): the root's id, or the purged
 *  root's id that still anchors the chain. */
function familyKeyOf(s: SessionSummary): string {
  return s.lineagePath?.[0] ?? s.sessionId;
}

/**
 * The ONE family walk (branch-family doc §0): every summary sharing the
 * lineage key, Trash included. A purged ancestor keeps its family together —
 * the old tree walk stopped at the purge and split siblings. `summaries`
 * must come from a list build (withLineage), never a single-summary read.
 */
function familyOf(sessionId: string, summaries: SessionSummary[]): SessionSummary[] {
  const selected = summaries.find((summary) => summary.sessionId === sessionId);
  if (!selected) return [];
  const key = familyKeyOf(selected);
  return summaries.filter((summary) => familyKeyOf(summary) === key);
}

/**
 * Role swap (v1.4 M4b): make sessionId the tree's listed representative.
 * The current representative steps down — the nearest list-visible ancestor,
 * or, when re-listing a delisted ancestor, the most recently updated
 * list-visible descendant. `forkedFrom` is immutable provenance and never
 * changes; only listed/delisted presentation flags move.
 */
export function promoteToMainlineRecords(
  dataDir: string,
  sessionId: string,
): { delistedSessionId: string | null } {
  const summaries = allSessionSummaries(dataDir);
  const byId = new Map(summaries.map((s) => [s.sessionId, s]));
  const target = byId.get(sessionId);
  if (!target) throw new Error(`Unknown session id: ${sessionId}`);
  if (target.deletedAt) {
    throw new Error("A conversation in Trash cannot become the mainline");
  }
  if (isListVisible(target) && !target.forkedFrom) {
    return { delistedSessionId: null }; // already the listed root
  }
  // ONLY ROOTS step down (owner 2026-08-04): once a child is listed —
  // branch by nature or a promoted btw/helper/subagent — it holds that
  // status like a branch and is never delisted by a later promotion (the
  // old fallback stripped a listed btw's promotion when every ancestor had
  // already ceded its spot). Provenance (purpose) is never rewritten.
  const isDelistable = (s: SessionSummary) => !s.forkedFrom;
  let stepDown: SessionSummary | null = null;
  let cursor = target.forkedFrom
    ? byId.get(target.forkedFrom.sessionId)
    : undefined;
  while (cursor) {
    if (isListVisible(cursor) && isDelistable(cursor)) {
      stepDown = cursor;
      break;
    }
    cursor = cursor.forkedFrom
      ? byId.get(cursor.forkedFrom.sessionId)
      : undefined;
  }
  if (!stepDown) {
    stepDown =
      familyOf(sessionId, summaries)
        .filter(
          (m) =>
            m.sessionId !== sessionId &&
            isListVisible(m) &&
            isDelistable(m),
        )
        .sort(compareSessionActivity)[0] ?? null;
  }
  writeListFlags(dataDir, sessionId, true);
  if (stepDown) {
    writeListFlags(dataDir, stepDown.sessionId, false);
    if (!stepDown.forkedFrom) {
      writeDelistedFor(dataDir, stepDown.sessionId, sessionId);
    }
  } else if (target.forkedFrom) {
    // Rootless family (owner 2026-08-05): nobody can step down, so the
    // listed flag doubles as the family-head anchor — clear it on every
    // other anchored BRANCH in the family (any depth) so the head choice
    // stays unique. Only when no living root exists: a delisted living
    // root's family keeps M4b multi-listed semantics. Listed
    // btw/helper/subagent are never cleared: for them the flag is list
    // membership itself.
    const family = familyOf(sessionId, summaries);
    const hasLivingRoot = family.some((m) => !m.forkedFrom && !m.deletedAt);
    if (!hasLivingRoot) {
      for (const member of family) {
        if (
          member.sessionId !== sessionId &&
          member.forkedFrom?.purpose === "fork" &&
          member.forkedFrom.listed === true &&
          !member.deletedAt
        ) {
          writeListFlags(dataDir, member.sessionId, false);
        }
      }
    }
  }
  return { delistedSessionId: stepDown?.sessionId ?? null };
}

export function restoreDeletedSession(dataDir: string, sessionId: string): string[] {
  assertDirectTrashEntry(dataDir, sessionId);
  const restored: string[] = [];
  // Membership in the Trash item is recorded in each deleted.json; reading
  // those directly avoids building every conversation's summary (perf
  // backlog item 6).
  for (const dirId of listSessionDirIds(dataDir)) {
    const root = resolveSessionRoot(dataDir, dirId);
    if (!root) continue;
    const recordsDir = join(root, "records");
    const deleted = readDeletedSessionRecord(recordsDir);
    if (!deleted || !isRecoverableDeletion(deleted)) continue;
    if (dirId === sessionId || deleted.cascadeRootSessionId === sessionId) {
      removeDeletedSessionRecord(recordsDir);
      restored.push(dirId);
    }
  }
  if (!restored.includes(sessionId)) {
    throw new Error(`Session is not in Trash: ${sessionId}`);
  }
  return restored;
}

export function permanentlyDeleteSession(
  dataDir: string,
  sessionId: string,
  isOpen: (sessionId: string) => boolean = () => false,
  reason: "user_permanently_deleted" | "trash_retention_expired" =
    "user_permanently_deleted",
  now: Date = new Date(),
  files: "keep" | "delete" = "keep",
): string[] {
  const targets = permanentDeletionTargets(dataDir, sessionId);
  const open = targets.find(isOpen);
  if (open) throw new Error(`Close the conversation before permanent deletion: ${open}`);
  for (const targetId of targets) {
    const root = resolveSessionRoot(dataDir, targetId);
    if (!root) continue;
    if (files === "delete") {
      rmSync(root, { recursive: true, force: true });
      continue;
    }
    const summary = readSessionAccessSummary(dataDir, targetId);
    const title = summary?.alias || summary?.snippet || "";
    const recordsDir = join(root, "records");
    rmSync(join(root, "history"), { recursive: true, force: true });
    rmSync(join(root, "branches"), { recursive: true, force: true });
    for (const entry of readdirSync(recordsDir, { withFileTypes: true })) {
      if (entry.name === "deleted.json") continue;
      rmSync(join(recordsDir, entry.name), { recursive: true, force: true });
    }
    removeDeletedSessionRecord(recordsDir);
    writeDeletedSessionRecord(recordsDir, targetId, {
      deletedAt: now.toISOString(),
      reason,
      ...(title ? { title } : {}),
    });
    removeFolderIfNothingKept(root);
  }
  return targets;
}

/** Every conversation one Trash item's permanent delete removes. */
function permanentDeletionTargets(dataDir: string, sessionId: string): string[] {
  assertDirectTrashEntry(dataDir, sessionId);
  const targets = listSessionDirIds(dataDir).filter((dirId) => {
    if (dirId === sessionId) return true;
    const root = resolveSessionRoot(dataDir, dirId);
    if (!root) return false;
    const deleted = readDeletedSessionRecord(join(root, "records"));
    return Boolean(
      deleted &&
        deleted.cascadeRootSessionId === sessionId &&
        isRecoverableDeletion(deleted),
    );
  });
  if (!targets.includes(sessionId)) {
    throw new Error(`Session is not in Trash: ${sessionId}`);
  }
  return targets;
}

/** The kept files one Trash item's permanent delete would ask about. */
export function permanentDeletionFiles(
  dataDir: string,
  sessionId: string,
): { sessionId: string; path: string; section: "product" | "attachment" }[] {
  return permanentDeletionTargets(dataDir, sessionId).flatMap((targetId) => {
    const root = resolveSessionRoot(dataDir, targetId);
    return root
      ? listKeptFiles(join(root, "workspace")).map((file) => ({
          sessionId: targetId,
          path: file.path,
          section: file.section,
        }))
      : [];
  });
}

/**
 * Who a session folder belongs to, for the Conversation files page: a live or
 * Trash conversation (its summary), or a permanently deleted one (its
 * tombstone). Null for a folder that is not a conversation.
 */
export function readFolderOwner(
  dataDir: string,
  sessionId: string,
): {
  state: "live" | "trash" | "purged";
  title: string;
  workspacePrimaryDir: string | null;
  at: string | null;
} | null {
  const root = resolveSessionRoot(dataDir, sessionId);
  if (!root) return null;
  const tombstone = readDeletedSessionRecord(join(root, "records"));
  if (tombstone && !isRecoverableDeletion(tombstone)) {
    return { state: "purged", title: tombstone.title ?? "", workspacePrimaryDir: null, at: tombstone.deletedAt };
  }
  const summary = readSessionAccessSummary(dataDir, sessionId);
  if (!summary) return null;
  return {
    state: tombstone ? "trash" : "live",
    title: summary.alias || summary.snippet || "",
    workspacePrimaryDir: summary.workspacePrimaryDir ?? null,
    at: summary.updatedAt ?? summary.createdAt ?? null,
  };
}

/** Folders left by earlier permanent deletes that hold nothing worth keeping. */
export function removeEmptyTombstoneFolders(dataDir: string): void {
  for (const dirId of listSessionDirIds(dataDir)) {
    const root = resolveSessionRoot(dataDir, dirId);
    if (!root) continue;
    const tombstone = readDeletedSessionRecord(join(root, "records"));
    if (tombstone && !isRecoverableDeletion(tombstone)) removeFolderIfNothingKept(root);
  }
}

/** Remove a permanently deleted conversation's kept files — the whole folder. */
export function deleteKeptFiles(dataDir: string, sessionId: string): void {
  const root = resolveSessionRoot(dataDir, sessionId);
  const tombstone = root ? readDeletedSessionRecord(join(root, "records")) : null;
  if (!root || !tombstone || isRecoverableDeletion(tombstone)) {
    throw new Error(`Not a permanently deleted conversation: ${sessionId}`);
  }
  rmSync(root, { recursive: true, force: true });
}

/**
 * Trash holds what the user deleted, and nothing else. This is an allowlist
 * rather than a list of the endings we happen to know about, because the
 * subtracting form files every future deletion kind into Trash by default:
 * a permanently deleted conversation is already gone, so listing it as
 * recoverable offers a Restore that can only hand back a blank conversation.
 */
function isRecoverableDeletion(deleted: DeletedSessionRecord): boolean {
  // v1.3-alpha.6 wrote no reason at all; those are user deletions.
  return deleted.reason === undefined || deleted.reason === "user_deleted";
}

function assertDirectTrashEntry(dataDir: string, sessionId: string): void {
  const root = resolveSessionRoot(dataDir, sessionId);
  const deleted = root
    ? readDeletedSessionRecord(join(root, "records"))
    : null;
  if (
    !deleted ||
    (deleted.cascadeRootSessionId &&
      deleted.cascadeRootSessionId !== sessionId)
  ) {
    throw new Error(`Session is not a direct Trash entry: ${sessionId}`);
  }
  if (!isRecoverableDeletion(deleted)) {
    throw new Error(`Session is no longer recoverable: ${sessionId}`);
  }
}

export function purgeExpiredDeletedSessions(
  dataDir: string,
  now: Date = new Date(),
  isOpen: (sessionId: string) => boolean = () => false,
): string[] {
  const deleted: string[] = [];
  for (const summary of listDeletedSessionSummaries(dataDir).sessions) {
    if (!summary.trashDueAt || Date.parse(summary.trashDueAt) > now.getTime()) continue;
    try {
      deleted.push(
        ...permanentlyDeleteSession(
          dataDir,
          summary.sessionId,
          isOpen,
          "trash_retention_expired",
          now,
        ),
      );
    } catch (error) {
      // Fail per entry: one damaged or still-open conversation must not
      // silently stop the 30-day sweep for every other conversation (and
      // control flow no longer hangs on matching an English error string).
      console.error(
        `Trash retention sweep skipped ${summary.sessionId}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  return deleted;
}

const TRASH_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function sweepExpiredDeletedSessions(
  dataDir: string,
  isOpen: (sessionId: string) => boolean,
  initialDelayMs = 10_000,
): () => void {
  const root = resolve(dataDir);
  const run = () => {
    try {
      purgeExpiredDeletedSessions(root, new Date(), isOpen);
      removeEmptyTombstoneFolders(root);
      recordTrashSweepTimestamp(root, Date.now());
    } catch (error) {
      console.error("Trash retention sweep failed:", error);
    }
  };
  let interval: ReturnType<typeof setInterval> | null = null;
  const startInterval = () => {
    run();
    interval = setInterval(run, TRASH_SWEEP_INTERVAL_MS);
    interval.unref?.();
  };
  if (initialDelayMs <= 0) {
    startInterval();
    return () => {
      if (interval) clearInterval(interval);
    };
  }
  const lastSweepAt = readLastTrashSweepAt(root);
  const elapsed = lastSweepAt !== null ? Date.now() - lastSweepAt : null;
  const delay = elapsed !== null && elapsed >= 0 && elapsed < TRASH_SWEEP_INTERVAL_MS
    ? Math.max(initialDelayMs, TRASH_SWEEP_INTERVAL_MS - elapsed)
    : initialDelayMs;
  const initialTimer = setTimeout(startInterval, delay);
  initialTimer.unref?.();
  return () => {
    clearTimeout(initialTimer);
    if (interval) clearInterval(interval);
  };
}

export function listSessionTextFiles(
  dataDir: string,
  sessionId: string,
  rootName?: string
): { files: SessionTextFile[] } {
  const roots = selectTextFileRoots(dataDir, sessionId, rootName);
  const files = roots.flatMap(({ root, path }) => listTextFilesInRoot(root, path));
  files.sort((a, b) => a.path.localeCompare(b.path) || a.root.localeCompare(b.root));
  return { files };
}

export function readSessionTextFile(
  dataDir: string,
  sessionId: string,
  rootName: string,
  requestedPath: string
): SessionTextFileContent {
  const target = resolveSessionReadableFile(dataDir, sessionId, rootName, requestedPath);
  const stats = statSync(target.path);
  const preview = readTextPreview(target.path, stats);
  return {
    root: target.root,
    path: target.relativePath,
    size: stats.size,
    updatedAt: stats.mtime.toISOString(),
    ...preview,
  };
}

/** The user's own save from the editor: any file in the conversation's
 *  records or workspace folder, whatever its extension. */
export function writeSessionTextFile(
  dataDir: string,
  sessionId: string,
  rootName: string,
  requestedPath: string,
  content: string,
  options: WriteTextFileOptions = {}
): SessionTextFileContent {
  const target = resolveSessionReadableFile(dataDir, sessionId, rootName, requestedPath);
  const finalPath = writeUserTextFile(target.path, content, options);
  noteSessionCatalogRecordChange(finalPath);
  return readSessionTextFile(
    dataDir,
    sessionId,
    rootName,
    // The conflict copy is a sibling: swap the basename, keep the dir.
    target.relativePath.includes("/")
      ? `${target.relativePath.slice(0, target.relativePath.lastIndexOf("/"))}/${basename(finalPath)}`
      : basename(finalPath)
  );
}

/**
 * Cheap single-session summary for access guards: header, manifest, and
 * deletion records only — never the Pi transcript. The WS message guard runs
 * this on every client message, where readSessionDetail's full parse grew
 * linearly with conversation-file size (perf backlog item 1).
 */
export function readSessionAccessSummary(
  dataDir: string,
  sessionId: string,
): SessionSummary | null {
  // No durable-catalog filter here: the guard must accept a session that was
  // created moments ago and has not finished its first turn yet.
  const parts = readSessionParts(dataDir, sessionId);
  return parts ? buildSummary(sessionId, parts) : null;
}

interface SessionSummaryRead {
  summary: SessionSummary | null;
  sessionFileRef: string | null;
}

function readSessionSummaryEntry(
  dataDir: string,
  sessionId: string,
  writeCache = true,
): SessionSummaryRead {
  // A purged tombstone (permanent delete / retention expiry) is neither an
  // active conversation nor a Trash entry; recognize it from deleted.json
  // alone so every directory scan stops paying readSessionParts for
  // conversations that are permanently gone (perf backlog item 5).
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot) return { summary: null, sessionFileRef: null };
  const tombstone = readDeletedSessionRecord(join(sessionRoot, "records"));
  if (tombstone && !isRecoverableDeletion(tombstone)) {
    return { summary: null, sessionFileRef: null };
  }
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) return { summary: null, sessionFileRef: null };
  const sessionFileRef = parts.sessionFile
    ? (isPathInside(sessionRoot, parts.sessionFile)
        ? relative(sessionRoot, parts.sessionFile)
        : parts.sessionFile)
    : null;
  const summary = buildSummary(sessionId, parts, writeCache);
  if (!isDurableCatalogSession(summary, parts)) {
    return { summary: null, sessionFileRef };
  }
  return { summary, sessionFileRef };
}

export function readSessionSummary(
  dataDir: string,
  sessionId: string,
  writeCache = true,
): SessionSummary | null {
  return readSessionSummaryEntry(dataDir, sessionId, writeCache).summary;
}

/** Session directory names under sessions/, no summary build — for deletion
 *  bookkeeping that only consults each directory's own records. */
export function listSessionDirIds(dataDir: string): string[] {
  const sessionsRoot = resolveSessionsRoot(resolve(dataDir));
  if (!existsSync(sessionsRoot)) return [];
  return readdirSync(sessionsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

const CATALOG_CACHE_VERSION = 3;
const CATALOG_CACHE_FILE = "session-catalog-cache.json";
const CATALOG_PERSIST_DEBOUNCE_MS = 500;
const FINGERPRINT_RECORD_FILES = [
  "session.json",
  "assembly-manifest.json",
  "session-metrics.json",
  "ui-alias.json",
  "deleted.json",
  "runs.jsonl",
] as const;

interface DiskCatalogEntry {
  fp: string;
  sessionFileRef: string | null;
  summary: SessionSummary | null;
}

interface DiskCatalogFile {
  version: number;
  lastTrashSweepAt?: number;
  entries: Record<string, DiskCatalogEntry>;
}

function statToken(target: string): string {
  const st = statSync(target, { throwIfNoEntry: false });
  return st ? `${st.mtimeMs}:${st.size}` : "-";
}

function sessionSummaryFingerprint(
  dataDir: string,
  sessionId: string,
  sessionFileRef: string | null,
  checkLifecycleEvents: boolean,
): string | null {
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot) return null;
  const recordsDir = join(sessionRoot, "records");
  const parts: string[] = [];
  for (const name of FINGERPRINT_RECORD_FILES) {
    parts.push(statToken(join(recordsDir, name)));
  }
  if (checkLifecycleEvents) {
    parts.push(statToken(join(recordsDir, "session-events.jsonl")));
  }
  const histStat = statSync(join(sessionRoot, "history"), { throwIfNoEntry: false });
  parts.push(histStat ? String(histStat.mtimeMs) : "-");
  if (sessionFileRef) {
    const resolvedFile = isAbsolute(sessionFileRef)
      ? sessionFileRef
      : join(sessionRoot, sessionFileRef);
    parts.push(statToken(resolvedFile));
  }
  return parts.join("|");
}

function readDiskCatalogFile(dataDir: string): {
  entries: Map<string, DiskCatalogEntry>;
  lastTrashSweepAt: number | null;
} {
  const cachePath = join(dataDir, CATALOG_CACHE_FILE);
  try {
    if (!existsSync(cachePath)) return { entries: new Map(), lastTrashSweepAt: null };
    const parsed = JSON.parse(readFileSync(cachePath, "utf-8")) as Partial<DiskCatalogFile>;
    if (!parsed || parsed.version !== CATALOG_CACHE_VERSION || !parsed.entries || typeof parsed.entries !== "object") {
      return { entries: new Map(), lastTrashSweepAt: null };
    }
    const entries = new Map<string, DiskCatalogEntry>();
    for (const [id, entry] of Object.entries(parsed.entries)) {
      if (!entry || typeof entry !== "object" || typeof entry.fp !== "string") continue;
      const sessionFileRef = typeof entry.sessionFileRef === "string" ? entry.sessionFileRef : null;
      const summary = entry.summary === null || (typeof entry.summary === "object" && entry.summary.sessionId === id)
        ? entry.summary
        : undefined;
      if (summary === undefined) continue;
      entries.set(id, { fp: entry.fp, sessionFileRef, summary });
    }
    const lastTrashSweepAt =
      typeof parsed.lastTrashSweepAt === "number" && Number.isFinite(parsed.lastTrashSweepAt)
        ? parsed.lastTrashSweepAt
        : null;
    return { entries, lastTrashSweepAt };
  } catch {
    return { entries: new Map(), lastTrashSweepAt: null };
  }
}

interface SessionCatalog {
  users: number;
  stopObserving: () => void;
  directoryTime?: number | null;
  rows: Map<string, SessionSummary | null>;
  dirty: Set<string>;
  snapshot?: SessionSummary[];
  /** Unverified entries loaded once from session-catalog-cache.json on startup. */
  diskCache: Map<string, DiskCatalogEntry>;
  /** Verified entries ready to persist back to session-catalog-cache.json. */
  cacheEntries: Map<string, DiskCatalogEntry>;
  lastTrashSweepAt: number | null;
  persistNeeded: boolean;
  persistTimer?: ReturnType<typeof setTimeout>;
  cacheHits: number;
}

const sessionCatalogs = new Map<string, SessionCatalog>();

function readLastTrashSweepAt(root: string): number | null {
  const catalog = sessionCatalogs.get(root);
  if (catalog) return catalog.lastTrashSweepAt;
  return readDiskCatalogFile(root).lastTrashSweepAt;
}

function recordTrashSweepTimestamp(root: string, timestamp: number): void {
  const catalog = sessionCatalogs.get(root);
  if (!catalog) return;
  catalog.lastTrashSweepAt = timestamp;
  scheduleCatalogPersist(root, catalog);
}

function flushCatalogCache(root: string, catalog: SessionCatalog): void {
  if (catalog.persistTimer) {
    clearTimeout(catalog.persistTimer);
    catalog.persistTimer = undefined;
  }
  if (!catalog.persistNeeded) return;
  catalog.persistNeeded = false;
  try {
    const entries: Record<string, DiskCatalogEntry> = {};
    for (const [id, entry] of catalog.cacheEntries) {
      entries[id] = entry;
    }
    const payload: DiskCatalogFile = {
      version: CATALOG_CACHE_VERSION,
      ...(catalog.lastTrashSweepAt !== null ? { lastTrashSweepAt: catalog.lastTrashSweepAt } : {}),
      entries,
    };
    writeJsonAtomic(join(root, CATALOG_CACHE_FILE), payload);
  } catch {
    // Purely derived cache: never fail server operations on a cache write error.
  }
}

function scheduleCatalogPersist(root: string, catalog: SessionCatalog): void {
  catalog.persistNeeded = true;
  if (catalog.persistTimer) return;
  catalog.persistTimer = setTimeout(() => {
    catalog.persistTimer = undefined;
    flushCatalogCache(root, catalog);
  }, CATALOG_PERSIST_DEBOUNCE_MS);
  catalog.persistTimer.unref?.();
}

/** Startup/diagnostic snapshot of the warm catalog for a data directory. */
export function getSessionCatalogStats(dataDir: string): { sessions: number; cacheHit: number } {
  const catalog = sessionCatalogs.get(resolve(dataDir));
  if (!catalog) return { sessions: 0, cacheHit: 0 };
  return { sessions: catalog.rows.size, cacheHit: catalog.cacheHits };
}

/** One catalog for a running server, shared by REST, agent lookup and family operations. */
export function retainSessionCatalog(dataDir: string): () => void {
  const root = resolve(dataDir);
  let catalog = sessionCatalogs.get(root);
  if (!catalog) {
    const dirty = new Set<string>();
    const loaded = readDiskCatalogFile(root);
    const created: SessionCatalog = {
      users: 0,
      stopObserving: observeSessionCatalogChanges(root, (id, marksOnly) => {
        if (marksOnly) return;
        loaded.entries.delete(id);
        dirty.add(id);
      }),
      rows: new Map(),
      dirty,
      diskCache: loaded.entries,
      cacheEntries: new Map(),
      lastTrashSweepAt: loaded.lastTrashSweepAt,
      persistNeeded: false,
      cacheHits: 0,
    };
    catalog = created;
    sessionCatalogs.set(root, catalog);
  }
  const retained = catalog;
  retained.users++;
  return () => {
    if (--retained.users > 0) return;
    flushCatalogCache(root, retained);
    retained.stopObserving();
    sessionCatalogs.delete(root);
  };
}

function projectCatalog(rows: Iterable<SessionSummary | null>): SessionSummary[] {
  const summaries = [...rows].filter((row): row is SessionSummary => row !== null);
  return withLineage(summaries.sort(compareSessionActivity));
}

function allSessionSummaries(dataDir: string, writeCache = true): SessionSummary[] {
  const root = resolve(dataDir);
  const catalog = sessionCatalogs.get(root);
  if (!catalog || !writeCache) {
    return projectCatalog(listSessionDirIds(root).map((id) => readSessionSummary(root, id, writeCache)));
  }

  // Directory changes can add or drop conversation folders. Only the names
  // need re-reading; a normal run changes records inside one existing folder.
  const directoryTime = statSync(resolveSessionsRoot(root), { throwIfNoEntry: false })?.mtimeMs ?? null;
  if (catalog.directoryTime !== directoryTime) {
    const ids = new Set(listSessionDirIds(root));
    for (const id of catalog.rows.keys()) {
      if (!ids.has(id)) {
        catalog.rows.delete(id);
        catalog.diskCache.delete(id);
        catalog.cacheEntries.delete(id);
        catalog.snapshot = undefined;
        scheduleCatalogPersist(root, catalog);
      }
    }
    for (const id of ids) {
      if (!catalog.rows.has(id)) catalog.dirty.add(id);
    }
    catalog.directoryTime = directoryTime;
  }

  for (const id of catalog.dirty) {
    catalog.snapshot = undefined;
    const cached = catalog.diskCache.get(id);
    if (cached) {
      catalog.diskCache.delete(id);
      const checkEvents = !cached.summary || !cached.summary.hasSessionFile;
      const fp = sessionSummaryFingerprint(root, id, cached.sessionFileRef, checkEvents);
      if (fp !== null && fp === cached.fp) {
        catalog.rows.set(id, cached.summary);
        catalog.cacheEntries.set(id, cached);
        catalog.cacheHits += 1;
        catalog.dirty.delete(id);
        continue;
      }
    }
    const { summary, sessionFileRef } = readSessionSummaryEntry(root, id);
    catalog.rows.set(id, summary);
    const checkEvents = !summary || !summary.hasSessionFile;
    const fp = sessionSummaryFingerprint(root, id, sessionFileRef, checkEvents);
    if (fp !== null) {
      catalog.cacheEntries.set(id, { fp, sessionFileRef, summary });
      scheduleCatalogPersist(root, catalog);
    } else {
      catalog.cacheEntries.delete(id);
    }
    // Reading can migrate this row's snippet. The returned row already has it.
    catalog.dirty.delete(id);
  }
  return catalog.snapshot ??= projectCatalog(catalog.rows.values());
}

/**
 * Every conversation one Delete moves into Trash. Callers that must act on a
 * live run (Delete stops what it is about to bury) need this before the
 * records are written, and a subagent of the deleted conversation is just as
 * live as the conversation itself.
 */
export function sessionsAttachedToDeletion(
  dataDir: string,
  sessionId: string,
): string[] {
  return attachedDeletionTargets(sessionId, allSessionSummaries(dataDir));
}

/** A structural family anchor: a root (delisted or not), a branch,
 *  or a child the user listed — list membership, Trash and demotion aside. */
function keepsFamilyAlive(s: SessionSummary): boolean {
  return isListMember(s);
}

/**
 * Owner rule (v1.4.1, 2026-08-06 — replaces the per-node living-branch walk):
 * Delete removes exactly the chosen conversation. Attached conversations
 * (btw/subagent/ab-arm) belong to the FAMILY, not to one parent: they survive
 * any deletion that leaves a living anchor (root, branch, or listed
 * child — at any depth), and follow the last anchor out so no invisible
 * orphans remain. One rule, no
 * fork-time comparison, no chain special cases.
 */
function attachedDeletionTargets(
  sessionId: string,
  summaries: SessionSummary[],
): string[] {
  const family = familyOf(sessionId, summaries);
  const anchorRemains = family.some(
    (m) => m.sessionId !== sessionId && !m.deletedAt && keepsFamilyAlive(m),
  );
  if (anchorRemains) return [sessionId];
  return [
    sessionId,
    ...family
      .filter(
        (m) =>
          m.sessionId !== sessionId && !m.deletedAt && !keepsFamilyAlive(m),
      )
      .map((m) => m.sessionId),
  ];
}

const TEXT_FILE_ROOTS = ["records", "workspace"] as const;
const ALLOWED_TEXT_FILE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".csv",
  ".tsv",
  ".html",
  ".htm",
]);

function selectTextFileRoots(
  dataDir: string,
  sessionId: string,
  rootName?: string
): Array<{ root: "records" | "workspace"; path: string }> {
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot || !existsSync(sessionRoot)) {
    throw new Error(`Unknown session id: ${sessionId}`);
  }
  const names =
    rootName && rootName.trim()
      ? [assertTextFileRoot(rootName)]
      : [...TEXT_FILE_ROOTS];
  return names.map((root) => ({ root, path: resolve(sessionRoot, root) }));
}

function assertTextFileRoot(rootName: string): "records" | "workspace" {
  if (rootName === "records" || rootName === "workspace") return rootName;
  throw new Error(`Invalid file root: ${rootName}`);
}

function listTextFilesInRoot(
  root: "records" | "workspace",
  rootPath: string
): SessionTextFile[] {
  if (!existsSync(rootPath)) return [];
  const files: SessionTextFile[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = resolve(dir, entry.name);
      const relPath = relative(rootPath, fullPath).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      if (!entry.isFile() || !isAllowedTextFile(relPath)) continue;
      const stats = statSync(fullPath);
      if (stats.size > MAX_TEXT_VIEW_BYTES) continue;
      files.push({
        root,
        path: relPath,
        size: stats.size,
        updatedAt: stats.mtime.toISOString(),
      });
    }
  };
  visit(rootPath);
  return files;
}

export function resolveSessionReadableFile(
  dataDir: string,
  sessionId: string,
  rootName: string,
  requestedPath: string
): { root: "records" | "workspace"; path: string; relativePath: string } {
  const root = assertTextFileRoot(rootName);
  if (!requestedPath || isAbsolute(requestedPath)) {
    throw new Error("Invalid file path");
  }
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot || !existsSync(sessionRoot)) {
    throw new Error(`Unknown session id: ${sessionId}`);
  }
  const rootPath = resolve(sessionRoot, root);
  const target = resolve(rootPath, requestedPath);
  if (relative(rootPath, target) === "") {
    throw new Error("File path must stay inside the selected session root");
  }
  // Session text files go through the one path verdict like every other
  // read, so a symlink inside the session workspace cannot reach outside it.
  const check = verdict(target, "read", {
    readable: [{ path: rootPath, reason: "session-write" }],
  });
  if (check.outcome !== "inside") {
    throw new Error("File path must stay inside the selected session root");
  }
  const relativePath = relative(rootPath, target).replace(/\\/g, "/");
  return { root, path: target, relativePath };
}

/** The listing's filter only (which files the records list shows); the
 *  user's own edits are not limited by extension. */
function isAllowedTextFile(path: string): boolean {
  return ALLOWED_TEXT_FILE_EXTENSIONS.has(extname(path).toLowerCase());
}

function readSessionParts(
  dataDir: string,
  sessionId: string
): SessionParts | null {
  if (projectionCounts) projectionCounts.partsReads += 1;
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot || !existsSync(sessionRoot)) return null;

  const state: ReadState = { warnings: [], hasError: false };
  const recordsDir = join(sessionRoot, "records");
  const historyDir = join(sessionRoot, "history");
  const manifest = readJsonFile<AssemblyManifest>(
    join(recordsDir, "assembly-manifest.json"),
    "assembly manifest",
    state,
    { warnMissing: true }
  );
  const metrics = readJsonFile<SessionMetrics>(
    join(recordsDir, "session-metrics.json"),
    "session metrics",
    state,
    { warnMissing: false }
  );
  const v4Session = readV4SessionHeader(recordsDir);
  const deleted = readDeletedSessionRecord(recordsDir);
  const sessionFile = findSessionJsonl(
    sessionRoot,
    historyDir,
    manifest,
    state
  );

  return {
    sessionRoot,
    recordsDir,
    historyDir,
    manifest,
    metrics,
    v4Session,
    deleted,
    sessionFile,
    state,
  };
}

function buildSummary(sessionId: string, parts: SessionParts, writeCache = true): SessionSummary {
  const createdAt = parts.v4Session?.createdAt ?? parts.manifest?.createdAt ?? null;
  const warnings = [...parts.state.warnings];
  if (!parts.manifest) warnings.push("assembly manifest is missing");
  const runs = readRunRecords(parts.recordsDir);
  const emptyExternal = !parts.sessionFile && parts.manifest && isUnstartedExternalSession(parts.v4Session, runs);
  if (!parts.sessionFile && !emptyExternal) warnings.push("Pi session JSONL is missing");
  const { alias, snippet } = readSessionDisplayName(parts, writeCache);

  return {
    sessionId,
    alias,
    snippet,
    ...(parts.v4Session?.externalOrigin ? { externalOrigin: parts.v4Session.externalOrigin } : {}),
    createdAt,
    ...(parts.v4Session?.delisted ? { delisted: true } : {}),
    ...(parts.v4Session?.delistedFor
      ? { delistedFor: parts.v4Session.delistedFor }
      : {}),
    updatedAt: lastSessionActivity(parts.sessionFile, runs, createdAt),
    status: parts.state.hasError
      ? "error"
      : parts.manifest && (parts.sessionFile || emptyExternal)
        ? "available"
        : "incomplete",
    rolePresetSlug: parts.manifest?.rolePreset?.slug ?? null,
    ...(roleFileInfoOf(parts.manifest) ? { rolePresetFile: roleFileInfoOf(parts.manifest)! } : {}),
    kbDomain: parts.manifest?.kb?.domain ?? parts.manifest?.kbDomain ?? null,
    provider: parts.manifest?.provider ?? null,
    model: parts.manifest?.model ?? null,
    ...(parts.manifest?.effectiveThinking
      ? { effectiveThinking: parts.manifest.effectiveThinking }
      : {}),
    ...(parts.v4Session?.modelOverride?.thinkingLevel
      ? { thinkingLevel: parts.v4Session.modelOverride.thinkingLevel }
      : {}),
    ...(parts.metrics?.contextUsage
      ? { contextUsage: parts.metrics.contextUsage }
      : {}),
    messageCount: parts.metrics?.messageCount ?? null,
    turnCount: parts.metrics?.turnCount ?? null,
    hasManifest: Boolean(parts.manifest),
    hasSessionFile: Boolean(parts.sessionFile),
    recordModel: parts.v4Session ? "v0.4" : "legacy-v0.3",
    warnings: uniqueWarnings(warnings),
    deletedAt: parts.deleted?.deletedAt ?? null,
    trashDueAt: parts.deleted
      ? deletedSessionDueAt(parts.deleted.deletedAt)
      : null,
    forkedFrom: parts.v4Session?.forkedFrom ?? null,
    workspacePrimaryDir: parts.v4Session?.workspace?.primaryDir ?? null,
    ...(parts.v4Session?.subagentExecution?.agentType
      ? { agentType: parts.v4Session.subagentExecution.agentType }
      : {}),
    // Filled by withLineage on list builds; single-summary reads have no
    // family context.
    lineagePath: [],
    lineageMarker: null,
  };
}

function readSessionDisplayName(parts: SessionParts, writeCache: boolean): {
  alias: string;
  snippet: string;
} {
  try {
    const value = JSON.parse(
      readFileSync(join(parts.recordsDir, "ui-alias.json"), "utf-8"),
    ) as { alias?: unknown };
    const alias =
      typeof value.alias === "string"
        ? value.alias.trim().replace(/\s+/g, " ").slice(0, 80)
        : "";
    if (alias) return { alias, snippet: "" };
  } catch {
    // Optional metadata; fall back to the first user message.
  }
  if (!parts.sessionFile || statSync(parts.sessionFile, { throwIfNoEntry: false })?.size === 0) return { alias: "", snippet: "" };
  // The snippet is kept on the v4 header, keyed by the leaf the transcript
  // uses, so list and guard reads parse the Pi JSONL only after the branch
  // moved — not on every read (perf plan WP 1.1).
  const latestRuns = latestRunSnapshots(parts.recordsDir);
  const leafId = latestActiveLeafEntryId(latestRuns) ?? "";
  const header = parts.v4Session;
  if (typeof header?.snippet === "string" && header.snippetLeafId === leafId) {
    return { alias: "", snippet: header.snippet };
  }
  try {
    const first = openVisibleTranscript(
      parts.sessionFile,
      parts.historyDir,
      latestRuns,
      existsSync(join(parts.recordsDir, "session-import-source.json")),
    ).transcript.find((message) => message.role === "user");
    const text = String(first?.text ?? "").trim().replace(/\s+/g, " ");
    const snippet = text.length > 32 ? `${text.slice(0, 32)}...` : text;
    if (header && writeCache) writeSessionSnippet(parts.recordsDir, snippet, leafId);
    return { alias: "", snippet };
  } catch {
    return { alias: "", snippet: "" };
  }
}

export function canRestoreEmptyExternalSession(
  header: ReturnType<typeof readV4SessionHeader>, recordsDir: string,
): boolean {
  return Boolean((header?.externalOrigin || header?.createdViaExternal) &&
    isUnstartedExternalSession(header, readRunRecords(recordsDir)));
}

function isUnstartedExternalSession(header: ReturnType<typeof readV4SessionHeader>, runs: RunRecord[]): boolean {
  return Boolean((header?.externalOrigin || header?.createdViaExternal) && runs.length === 0);
}

function isDurableCatalogSession(
  summary: SessionSummary,
  parts: SessionParts
): boolean {
  return !(
    summary.recordModel === "v0.4" &&
    !summary.hasSessionFile &&
    !parts.metrics &&
    !((parts.v4Session?.externalOrigin || parts.v4Session?.createdViaExternal) && parts.manifest) &&
    !hasDurableLifecycleEvent(parts)
  );
}

function findSessionJsonl(
  sessionRoot: string,
  historyDir: string,
  manifest: AssemblyManifest | null,
  state: ReadState
): string | null {
  if (manifest?.piSessionFile) {
    const manifestPath = resolve(manifest.piSessionFile);
    if (isPathInside(historyDir, manifestPath) && existsSync(manifestPath)) {
      return manifestPath;
    }
    state.warnings.push(
      "manifest Pi session file is missing or outside current history dir"
    );
  }

  const files = collectJsonlFiles(historyDir);
  if (files.length === 0) return null;
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const selected = files[0];
  if (manifest?.piSessionFile && basename(manifest.piSessionFile) !== basename(selected)) {
    state.warnings.push("using discovered Pi session JSONL instead of manifest path");
  }
  if (!isPathInside(sessionRoot, selected)) return null;
  return selected;
}

function collectJsonlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  const stack = [resolve(dir)];

  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(path);
      } else if (entry.isFile() && extname(entry.name) === ".jsonl") {
        files.push(path);
      }
    }
  }

  return files;
}

function readSessionEvents(
  recordsDir: string,
  state: ReadState
): SessionEvent[] {
  const path = join(recordsDir, "session-events.jsonl");
  if (!existsSync(path)) return [];

  const events: SessionEvent[] = [];
  const lines = readFileSync(path, "utf-8").split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    try {
      events.push(JSON.parse(line) as SessionEvent);
    } catch {
      state.hasError = true;
      state.warnings.push("session events contain malformed JSONL");
    }
  }
  return events;
}

export function readSubagentDispatchOutcomes(recordsDir: string): Map<string, SubagentDispatchOutcome> {
  const outcomes = new Map<string, SubagentDispatchOutcome>();
  for (const event of readSessionEvents(recordsDir, { hasError: false, warnings: [] })) {
    if (event.type !== "subagent_dispatch_ended") continue;
    const { dispatchId, outcome } = event.details ?? {};
    if (typeof dispatchId === "string" && (outcome === "completed" || outcome === "failed" || outcome === "stopped")) {
      outcomes.set(dispatchId, outcome);
    }
  }
  return outcomes;
}

function hasDurableLifecycleEvent(parts: SessionParts): boolean {
  // A run Pi accepted is real work in flight: its record lands in runs.jsonl
  // before the model is called, so a freshly accepted session (e.g. a spawned
  // subagent child) is listable before any model output. Drafts that never
  // ran keep no record and stay hidden — one rule for every session.
  if (readRunRecords(parts.recordsDir).length > 0) return true;
  return readSessionEvents(parts.recordsDir, parts.state).some((event) =>
    ["run_completed", "run_failed", "run_aborted"].includes(event.type)
  );
}

/** The transcript the conversation view shows: active leaf, current branch
 *  (all entries for imported history), deleted/superseded runs removed. */
function openVisibleTranscript(
  sessionFile: string,
  historyDir: string,
  latestRuns: RunRecord[],
  includeDetachedHistory: boolean,
  detail?: SourceReadParts,
) {
  const sessionManager = SessionManager.open(sessionFile, historyDir);
  alignSessionManagerLeaf(sessionManager, latestActiveLeafEntryId(latestRuns));
  const entries = sessionManager.getEntries();
  const transcript = buildTranscriptFromEntries(
    includeDetachedHistory ? entries : sessionManager.getBranch(),
    inactiveTranscriptEntryIds(latestRuns),
    detail
  );
  return { sessionManager, entries, transcript };
}

/**
 * Content search reads only this: the same visible transcript as the detail
 * view, without events, config, run history, or A/B records. An empty file
 * is skipped because opening it would write a fresh session header.
 */
export function readVisibleTranscript(dataDir: string, sessionId: string, detail?: SourceReadParts): TranscriptMessage[] {
  const parts = readSessionParts(dataDir, sessionId);
  return parts ? visibleHistory(parts, detail)?.transcript ?? [] : [];
}

function visibleHistory(parts: SessionParts, detail?: SourceReadParts) {
  if (!parts.sessionFile || statSync(parts.sessionFile).size === 0) return null;
  return openVisibleTranscript(
    parts.sessionFile,
    parts.historyDir,
    latestRunSnapshots(parts.recordsDir),
    existsSync(join(parts.recordsDir, "session-import-source.json")),
    detail,
  );
}

/** Read the saved conversation without assembling an AgentSession or updating its catalog. */
export function readAgentHistory(dataDir: string, sessionId: string) {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) return null;
  const history = visibleHistory(parts);
  const { manifest, v4Session: header } = parts;
  const thinking = manifest?.effectiveThinking;
  let recordedLevel: string | undefined;
  if (!thinking && history) {
    // Alignment to the last run can leave later configuration changes off the end.
    const { sessionManager, entries } = history;
    const leafId = sessionManager.getLeafId();
    const tail = sessionManager.getBranch(entries.at(-1)?.id);
    const branch = tail.some((entry) => entry.id === leafId) ? tail : sessionManager.getBranch();
    recordedLevel = branch.reverse().find((entry) => entry.type === "thinking_level_change")?.thinkingLevel;
  }
  return {
    snapshot: {
      sessionId, status: "idle" as const, pending: {},
      currentDomain: manifest?.kbDomain,
      rolePresetSlug: manifest?.rolePreset?.slug,
      ...(roleFileInfoOf(manifest) ? { rolePresetFile: roleFileInfoOf(manifest)! } : {}),
      soulSlug: manifest?.soul?.slug,
      customInstructionRef: manifest?.customInstruction?.ref ?? null,
      mode: header?.mode ?? manifest?.altMode,
      fullAccess: header?.fullAccess ?? false,
      smartApproval: header?.smartApproval ?? false,
      modelOverride: header?.modelOverride ?? null,
      currentModel: manifest?.provider && manifest.model
        ? { provider: manifest.provider, modelId: manifest.model } : undefined,
      thinking: thinking ?? (recordedLevel ? { level: recordedLevel, source: "history" } : null),
      externalOrigin: header?.externalOrigin,
      workspace: header?.workspace ?? null,
      workspacePrimaryDir: header?.workspace?.primaryDir ?? null,
      lastFailure: header?.lastFailure ?? null,
    },
    skills: manifest?.skills?.map(({ name, source }) => ({ name, source })) ?? [],
    messages: history?.transcript ?? [],
  };
}

/**
 * One tool call's whole result text from the Pi history — the rows carry a
 * bounded head and tail (WP 1.5); "View full" reads the rest here only.
 */
export function readToolResultText(
  dataDir: string,
  sessionId: string,
  toolCallId: string,
  /** The row's own entry (the call): the result is the first match after it —
   *  some providers reuse short call ids across turns. */
  afterEntryId?: string,
): string | null {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts?.sessionFile || statSync(parts.sessionFile).size === 0) return null;
  let entries = SessionManager.open(parts.sessionFile, parts.historyDir).getEntries();
  const from = afterEntryId ? entries.findIndex((entry) => entry.id === afterEntryId) : -1;
  if (from >= 0) entries = entries.slice(from + 1);
  for (const entry of entries) {
    const message = (entry as { type?: string; message?: { role?: string; toolCallId?: unknown; content?: unknown } }).message;
    if (entry.type === "message" && message?.role === "toolResult" && message.toolCallId === toolCallId) {
      return extractText(message.content).trim();
    }
  }
  return null;
}

export function readHistoryEntry(dataDir: string, sessionId: string, entryId: string) {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts?.sessionFile || statSync(parts.sessionFile).size === 0) return null;
  return SessionManager.open(parts.sessionFile, parts.historyDir).getEntry(entryId);
}

/** Full input for a tool row that has no other details to show. */
export function readToolInputText(
  dataDir: string,
  sessionId: string,
  toolCallId: string,
  entryId: string,
): string | null {
  const entry = readHistoryEntry(dataDir, sessionId, entryId);
  if (entry?.type !== "message" || entry.message.role !== "assistant" || !Array.isArray(entry.message.content)) return null;
  const call = entry.message.content.find((part) => part.type === "toolCall" && part.id === toolCallId);
  return call?.type === "toolCall" && call.arguments !== undefined
    ? JSON.stringify(call.arguments, null, 2)
    : null;
}

function readPiInfo(
  sessionFile: string | null,
  historyDir: string,
  state: ReadState,
  latestRuns: RunRecord[],
  includeDetachedHistory: boolean,
): {
  info: SessionDetailResponse["pi"];
  transcript: TranscriptMessage[];
} {
  if (!sessionFile) {
    return {
      info: {
        sessionFile: null,
        entryCount: null,
        contextMessageCount: null,
        cwd: null,
      },
      transcript: [],
    };
  }

  try {
    const { sessionManager, entries, transcript } = openVisibleTranscript(
      sessionFile,
      historyDir,
      latestRuns,
      includeDetachedHistory,
    );
    const context = sessionManager.buildSessionContext();
    const messages = Array.isArray(context.messages) ? context.messages : [];
    return {
      info: {
        sessionFile,
        entryCount: entries.length,
        contextMessageCount: messages.length,
        cwd: sessionManager.getCwd(),
      },
      transcript,
    };
  } catch {
    state.hasError = true;
    state.warnings.push("Pi session JSONL could not be opened");
    return {
      info: {
        sessionFile,
        entryCount: null,
        contextMessageCount: null,
        cwd: null,
      },
      transcript: [],
    };
  }
}

/** One agent-modified file in a conversation family (M7 §2 Changes projection; card 7). */
export interface FileChange {
  /** The path as the tool wrote it. */
  path: string;
  /** Absolute path the tool path resolves to (the merge key across a family). */
  resolvedPath: string;
  /** Path relative to its group's title folder. */
  displayPath: string;
  added: number;
  removed: number;
  /** Display-oriented diff, capped for transport. */
  diff: string;
  /** How the content route reaches the current file; absent when it is outside every root. */
  contentRef?: { root: "workspace" | "working"; path: string; sessionId?: string };
  /** Family members that touched it. */
  sessionIds: string[];
  /** When the last successful write to it was recorded; null when the transcript has no time. */
  touchedAt: string | null;
}

export interface ChangeGroup {
  /** Deepest common ancestor of the group's files. */
  title: string;
  /** The root folder (project groups) or the capped anchor (outside groups). */
  path: string;
  role: "primary" | "companion" | "global" | "session" | "outside";
  /** Some files sat below the depth cap and were pulled up to this group. */
  capped: boolean;
  files: FileChange[];
}

export interface SessionChanges {
  groups: ChangeGroup[];
}

const CHANGE_TOOL_NAMES = new Set(["edit", "write", "create", "multiedit"]);
const MAX_DIFF_LINES = 160;

/**
 * Read-only projection of the files the agent wrote/edited in a conversation,
 * aggregated from the Pi transcript's write/edit tool calls (M7 §2). The ONE
 * sanctioned backend addition for the v1-alpha frontend; never mutates state.
 */
const CHANGES_CACHE_LIMIT = 32;
const changesCache = new Map<string, SessionChanges>();

function familyTranscriptStamp(dataDir: string, memberIds: string[]): string {
  return memberIds
    .map((id) => {
      const root = resolveSessionRoot(dataDir, id);
      if (!root) return `${id}:0`;
      const historyDir = join(root, "history");
      let latest = 0;
      if (existsSync(historyDir)) {
        for (const name of readdirSync(historyDir)) {
          try {
            const stamp = statSync(join(historyDir, name)).mtimeMs;
            if (stamp > latest) latest = stamp;
          } catch {
            // skip unreadable entries
          }
        }
      }
      return `${id}:${latest}`;
    })
    .join(",");
}

export function readSessionChanges(
  dataDir: string,
  sessionId: string,
): SessionChanges | null {
  const parts = readSessionParts(dataDir, sessionId);
  if (!parts) return null;
  const memberIds = [...new Set([sessionId, ...familyMemberIds(dataDir, sessionId)])];
  const roots: ChangeRoot[] = memberIds.flatMap(id => describeWorkingFolders(dataDir, id).map(folder => ({
    path: folder.path,
    reason: folder.managed ? "session-write" as const : folder.role === "primary" ? "cwd" as const : folder.role === "global" ? "global-list" as const : "project-secondary" as const,
    contentRoot: folder.managed ? "workspace" as const : "working" as const,
    folderId: folder.id, sessionId: id,
  })));
  const cacheKey = JSON.stringify([resolve(dataDir), roots, familyTranscriptStamp(dataDir, memberIds)]);
  const cached = changesCache.get(cacheKey);
  if (cached) return cached;
  const perSession = [...memberIds.filter((id) => id !== sessionId), sessionId]
    .map((id) => {
      const member = id === sessionId ? parts : readSessionParts(dataDir, id);
      if (!member?.sessionFile) return null;
      try {
        if (projectionCounts) projectionCounts.memberOpens += 1;
        const manager = SessionManager.open(member.sessionFile, member.historyDir);
        return { sessionId: id, files: projectChangesFromEntries(manager.getBranch()).files };
      } catch {
        return null;
      }
    })
    .filter((item): item is { sessionId: string; files: ProjectedChange[] } => item !== null);
  const result = { groups: groupChanges(mergeSessionChanges(perSession, roots), roots, homedir()) };
  if (changesCache.size >= CHANGES_CACHE_LIMIT) {
    const oldest = changesCache.keys().next().value;
    if (oldest) changesCache.delete(oldest);
  }
  changesCache.set(cacheKey, result);
  return result;
}

/** A workspace root plus how the content route addresses files under it. */
export interface ChangeRoot extends Root {
  sessionId?: string;
  contentRoot: "workspace" | "working";
  /** Working-folder id for `root=working` paths; empty for the managed workspace. */
  folderId: string;
}

/** Levels below home (or the drive root) at which outside-folder groups stop splitting. */
export const CHANGE_GROUP_DEPTH_CAP = 3;

/**
 * Merge per-session projections on the resolved absolute path (card 7): the
 * same file touched by two family members is one row with both ids, added
 * and removed summed, diffs joined in order. Later sessions in the input win
 * recency, so pass the open conversation last.
 */
export function mergeSessionChanges(
  perSession: Array<{ sessionId: string; files: ProjectedChange[] }>,
  roots: ChangeRoot[],
): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const { sessionId, files } of perSession) {
    for (const file of [...files].reverse()) {
      const ownRoots = roots.filter(root => root.sessionId === sessionId);
      const located = locateChangedFile(ownRoots.length ? [...ownRoots, ...roots.filter(root => root.sessionId !== sessionId)] : roots, file.path);
      // One physical file is one row: two family members writing it through
      // different spellings (Windows case variants) or an in-root symlink
      // alias must not split the counts. The resolved path itself stays as
      // the tool spelled it; only the merge key is canonical.
      const key = canonicalPathKey(located.resolvedPath);
      const existing = byPath.get(key);
      byPath.delete(key);
      byPath.set(key, {
        path: file.path,
        resolvedPath: located.resolvedPath,
        displayPath: file.path,
        added: (existing?.added ?? 0) + file.added,
        removed: (existing?.removed ?? 0) + file.removed,
        diff: [existing?.diff, file.diff].filter(Boolean).join("\n").split("\n").slice(0, MAX_DIFF_LINES).join("\n"),
        ...(located.contentRef ? { contentRef: located.contentRef } : {}),
        sessionIds: [...new Set([...(existing?.sessionIds ?? []), sessionId])],
        touchedAt: latestStamp(existing?.touchedAt ?? null, file.touchedAt ?? null),
        groupRoot: located.groupRoot,
      } as LocatedFile);
    }
  }
  return [...byPath.values()].reverse();
}

function latestStamp(a: string | null, b: string | null): string | null {
  if (!a || !b) return a ?? b;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Where a tool path lands on disk and, when it is inside a root, how the content route reaches it. */
function locateChangedFile(
  roots: ChangeRoot[],
  requestedPath: string,
): {
  resolvedPath: string;
  contentRef?: FileChange["contentRef"];
  groupRoot: ChangeRoot | null;
} {
  const fallback = isAbsolute(requestedPath)
    ? resolve(requestedPath)
    : resolve(roots[0]?.path ?? process.cwd(), requestedPath);
  for (const root of roots) {
    const target = isAbsolute(requestedPath)
      ? resolve(requestedPath)
      : resolve(root.path, requestedPath);
    // Containment through the one path verdict: an absolute or symlinked
    // path only reads when it is physically inside a workspace root.
    const check = countedVerdict(target, "read", { readable: [root] });
    if (check.outcome !== "inside") continue;
    const rel = relative(root.path, target).replace(/\\/g, "/");
    return {
      resolvedPath: target,
      contentRef: {
        ...(root.sessionId ? { sessionId: root.sessionId } : {}),
        root: root.contentRoot,
        path: root.contentRoot === "working" ? `${root.folderId}/${rel}` : rel,
      },
      groupRoot: root,
    };
  }
  return { resolvedPath: fallback, groupRoot: null };
}

/**
 * Prototype D's grouping (Owner 2026-09-02): a project folder is a group as
 * the app defines it (main folder, each companion folder), never subdivided.
 * Everything outside groups by containing folder with a depth cap —
 * CHANGE_GROUP_DEPTH_CAP levels below home or the drive root; deeper folders
 * collapse onto that ancestor so a temp tree cannot mint a group per
 * directory. Each group is titled by the deepest common ancestor of its
 * files (at or below the anchor); rows show paths relative to the title.
 */
export function groupChanges(
  files: FileChange[],
  roots: ChangeRoot[],
  home: string,
): ChangeGroup[] {
  const groups = new Map<string, ChangeGroup & { dirs: string[] }>();
  for (const file of files) {
    const located = file as LocatedFile;
    const root =
      located.groupRoot !== undefined
        ? located.groupRoot
        : roots.find(
            (candidate) =>
              countedVerdict(file.resolvedPath, "read", { readable: [candidate] })
                .outcome === "inside",
          ) ?? null;
    const dir = dirname(file.resolvedPath);
    const anchor = root ? resolve(root.path) : cappedAncestor(dir, home);
    const key = `${root ? root.reason : "outside"}:${anchor}`;
    const group = groups.get(key) ?? {
      title: anchor,
      path: anchor,
      role: !root ? "outside" : root.reason === "project-secondary" ? "companion" : root.reason === "session-write" ? "session" : root.reason === "global-list" ? "global" : "primary",
      capped: false,
      files: [],
      dirs: [],
    };
    group.files.push(file);
    group.dirs.push(dir);
    if (!root && dir !== anchor) group.capped = true;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ dirs, ...group }) => {
      const common = commonAncestor(dirs);
      const title = common.startsWith(group.path) ? common : group.path;
      return {
        ...group,
        title,
        files: group.files.map((file) => {
          const { groupRoot: _groupRoot, ...rest } = file as LocatedFile;
          return {
            ...rest,
            displayPath: relative(title, rest.resolvedPath).replace(/\\/g, "/") || rest.path,
          };
        }),
      };
    })
    .sort((a, b) => roleRank(a.role) - roleRank(b.role) || a.title.localeCompare(b.title));
}

function roleRank(role: ChangeGroup["role"]): number {
  return { primary: 0, companion: 1, global: 2, session: 3, outside: 4 }[role];
}

function cappedAncestor(dir: string, home: string): string {
  // isPathInside folds case on win32, so a differently-cased home still
  // anchors its own folders instead of falling to the drive root.
  const base = isPathInside(home, dir) ? home : parse(dir).root;
  const below = relative(base, dir).split(sep).filter(Boolean);
  return below.length > CHANGE_GROUP_DEPTH_CAP
    ? join(base, ...below.slice(0, CHANGE_GROUP_DEPTH_CAP))
    : dir;
}

function commonAncestor(dirs: string[]): string {
  const split = dirs.map((dir) => dir.split(sep));
  const first = split[0] ?? [];
  let depth = 0;
  while (depth < first.length && split.every((parts) => parts[depth] === first[depth])) depth++;
  return first.slice(0, depth).join(sep) || (first[0] === "" ? sep : "");
}

/** A file touch as one session's transcript records it, before family merge and placement. */
export type ProjectedChange = Pick<FileChange, "path" | "added" | "removed" | "diff"> & { touchedAt?: string | null };

export function projectChangesFromEntries(branchEntries: unknown[]): { files: ProjectedChange[] } {
  // Aggregate per path, keeping most-recently-touched first.
  const byPath = new Map<string, ProjectedChange>();
  const toolOutcomes = new Map<string, boolean>();
  for (const entry of branchEntries) {
    const message = (entry as { message?: {
      role?: unknown;
      toolCallId?: unknown;
      isError?: unknown;
      details?: { is_error?: unknown };
    } })?.message;
    if (
      message?.role === "toolResult" &&
      typeof message.toolCallId === "string"
    ) {
      toolOutcomes.set(
        message.toolCallId,
        message.isError !== true && message.details?.is_error !== true,
      );
    }
  }
  let touchedAt: string | null = null;
  const touch = (path: string, added: number, removed: number, diff: string) => {
    const existing = byPath.get(path);
    byPath.delete(path);
    const diffLines = [existing?.diff, diff].filter(Boolean).join("\n").split("\n");
    byPath.set(path, {
      path,
      added: (existing?.added ?? 0) + added,
      removed: (existing?.removed ?? 0) + removed,
      diff: diffLines.slice(0, MAX_DIFF_LINES).join("\n"),
      touchedAt: touchedAt ?? existing?.touchedAt ?? null,
    });
  };

  for (const entry of branchEntries) {
    const stamp = (entry as { timestamp?: unknown })?.timestamp;
    touchedAt = typeof stamp === "string" ? stamp : null;
    const content = (entry as { message?: { content?: unknown } })?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const typed = part as {
        type?: string;
        id?: unknown;
        name?: unknown;
        arguments?: unknown;
      };
      if (typed.type !== "toolCall") continue;
      if (
        typeof typed.id === "string" &&
        toolOutcomes.get(typed.id) !== true
      ) {
        continue;
      }
      const name = String(typed.name ?? "").toLowerCase();
      if (!CHANGE_TOOL_NAMES.has(name)) continue;
      const args = typed.arguments;
      if (!args || typeof args !== "object") continue;
      const path = extractToolPath(args);
      if (!path) continue;

      const a = args as {
        content?: unknown;
        edits?: unknown;
        oldText?: unknown;
        newText?: unknown;
      };
      if (typeof a.content === "string") {
        // Full write: count content lines as additions.
        const lines = a.content.split(/\r?\n/);
        touch(path, lines.length, 0, prefixLines(a.content, "+"));
        continue;
      }
      const edits = Array.isArray(a.edits)
        ? a.edits
        : typeof a.oldText === "string" && typeof a.newText === "string"
          ? [{ oldText: a.oldText, newText: a.newText }]
          : [];
      for (const edit of edits) {
        const e = edit as { oldText?: unknown; newText?: unknown };
        const oldText = typeof e.oldText === "string" ? e.oldText : "";
        const newText = typeof e.newText === "string" ? e.newText : "";
        let diff = "";
        try {
          diff = generateDiffString(oldText, newText).diff;
        } catch {
          diff = "";
        }
        touch(
          path,
          countLines(newText),
          countLines(oldText),
          diff || prefixLines(newText, "+")
        );
      }
    }
  }

  return { files: [...byPath.values()].reverse() };
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split(/\r?\n/)
    .slice(0, MAX_DIFF_LINES)
    .map((line) => `${prefix} ${line}`)
    .join("\n");
}

export function latestActiveLeafEntryId(latestRuns: RunRecord[]): string | null {
  for (let index = latestRuns.length - 1; index >= 0; index--) {
    const run = latestRuns[index];
    if (run.status === "deleted" || run.status === "superseded") {
      continue;
    }
    const assistant = run.assistantEntryIds
      .slice()
      .reverse()
      .find(Boolean);
    if (assistant) return assistant;
    if (run.userEntryId) return run.userEntryId;
  }
  return null;
}

function alignSessionManagerLeaf(
  sessionManager: {
    branch(entryId: string): void;
    getEntry(entryId: string): unknown;
    getEntries(): ReadonlyArray<unknown>;
    getLeafId(): string | null;
  },
  activeLeafEntryId: string | null | undefined
): void {
  if (!activeLeafEntryId) {
    return;
  }
  if (!sessionManager.getEntry(activeLeafEntryId)) {
    throw new Error("active Pi leaf is missing from Pi history");
  }
  sessionManager.branch(activeLeafEntryId);
  extendLeafPastRunRecords(sessionManager);
}

/**
 * Run records claim only user/assistant entries, so a leaf restored from them
 * stops short of entries Pi appends after a run: agent-team mail injected
 * while the session sat idle (custom_message) and a compaction boundary
 * (manual, or threshold at the end of a turn). Both are active content —
 * dropping the compaction silently restores the full pre-compaction context
 * and the next prompt orphans it for good.
 */
export function extendLeafPastRunRecords(sessionManager: {
  branch(entryId: string): void;
  getEntries(): ReadonlyArray<unknown>;
  getLeafId(): string | null;
}): void {
  let advanced = true;
  while (advanced) {
    advanced = false;
    const leafId = sessionManager.getLeafId();
    for (const entry of sessionManager.getEntries()) {
      const value = entry as { id?: string; parentId?: string; type?: string };
      if (
        value.parentId === leafId &&
        (value.type === "custom_message" || value.type === "compaction") &&
        value.id
      ) {
        sessionManager.branch(value.id);
        advanced = true;
        break;
      }
    }
  }
}

function inactiveTranscriptEntryIds(latestRuns: RunRecord[]): Set<string> {
  const active = activeRunEntryIds(latestRuns);
  const inactive = new Set<string>();
  for (const run of latestRuns) {
    if (run.status !== "deleted" && run.status !== "superseded") continue;
    if (run.userEntryId && !active.has(run.userEntryId)) {
      inactive.add(run.userEntryId);
    }
    for (const entryId of run.assistantEntryIds) {
      if (!active.has(entryId)) inactive.add(entryId);
    }
  }
  return inactive;
}

function activeRunEntryIds(latestRuns: RunRecord[]): Set<string> {
  const active = new Set<string>();
  for (const run of latestRuns) {
    if (run.status === "deleted" || run.status === "superseded") continue;
    if (run.userEntryId) active.add(run.userEntryId);
    for (const entryId of run.assistantEntryIds) active.add(entryId);
  }
  return active;
}

export function buildTranscriptFromEntries(
  entries: unknown[],
  inactiveEntryIds = new Set<string>(),
  detail?: SourceReadParts
): TranscriptMessage[] {
  const transcript: TranscriptMessage[] = [];
  const orderedEntries = [...entries];
  for (const entry of entries) {
    const value = entry as {
      id?: unknown;
      type?: unknown;
      details?: { displayAfterEntryId?: unknown };
    };
    if (
      value.type !== "compaction" ||
      typeof value.details?.displayAfterEntryId !== "string"
    ) {
      continue;
    }
    const currentIndex = orderedEntries.indexOf(entry);
    const targetIndex = orderedEntries.findIndex(
      (candidate) =>
        (candidate as { id?: unknown }).id === value.details?.displayAfterEntryId
    );
    if (currentIndex >= 0 && targetIndex >= 0 && currentIndex !== targetIndex + 1) {
      orderedEntries.splice(currentIndex, 1);
      const adjustedTarget = orderedEntries.findIndex(
        (candidate) =>
          (candidate as { id?: unknown }).id === value.details?.displayAfterEntryId
      );
      orderedEntries.splice(adjustedTarget + 1, 0, entry);
    }
  }
  // One entry's rows. Every row gets a stable id — the entry id plus its
  // block ordinal — because one assistant entry projects to several rows that
  // share an entryId, and system/compaction rows have none (M1: display key).
  const projectEntry = (entry: unknown): void => {
    const value = entry as {
      id?: string;
      type?: string;
      timestamp?: string | number;
      message?: {
        role?: string;
        content?: unknown;
        timestamp?: string | number;
        toolCallId?: unknown;
        toolName?: unknown;
        isError?: unknown;
        details?: { is_error?: unknown; [key: string]: unknown };
      };
      customType?: string;
      content?: unknown;
      details?: { sourceRole?: unknown; markerText?: unknown; from?: unknown };
      summary?: unknown;
    };
    if (
      value.type === "custom_message" &&
      (value as { customType?: unknown }).customType === "agent-team" &&
      typeof value.content === "string"
    ) {
      transcript.push({
        role: "system",
        marker: "agent-team",
        text: agentMailDisplayText(value.content),
        ...mailFields(value.content, typeof value.details?.from === "string" ? value.details.from : undefined),
        timestamp: normalizeTimestamp(value.timestamp),
      });
      return;
    }
    if (
      value.type === "custom_message" &&
      (value.details?.sourceRole === "system" ||
        value.details?.sourceRole === "developer") &&
      typeof value.content === "string"
    ) {
      transcript.push({
        role: "system",
        marker: "imported-context",
        sourceRole: value.details.sourceRole,
        text: value.content,
        timestamp: normalizeTimestamp(value.timestamp),
      });
      return;
    }
    if (value.type === "compaction") {
      transcript.push({
        role: "system",
        marker: "compaction",
        text:
          typeof value.summary === "string"
            ? value.summary
            : typeof value.details?.markerText === "string"
              ? value.details.markerText
            : "Earlier conversation was compressed here to keep the context small. Alt keeps a summary of it.",
        timestamp: normalizeTimestamp(value.timestamp),
      });
      return;
    }
    if (value.type !== "message" || !value.message) return;
    if (value.id && inactiveEntryIds.has(value.id)) return;

    const role = normalizeRole(value.message.role);
    const timestamp = normalizeTimestamp(value.message.timestamp ?? value.timestamp);
    if (role === "user") {
      const raw = extractText(value.message.content).trim();
      const skill = parseSkillBlock(raw);
      const text = skill
        ? `/skill:${skill.name}${skill.userMessage ? ` ${skill.userMessage}` : ""}`
        : stripSkillWrapper(raw).trim();
      // Agent-team envelopes travel as tagged user-role fragments (steered
      // or wake turns); render them as addressed system lines, not as words
      // the user typed.
      const mail = parseAgentMailFrame(text);
      if (mail) {
        transcript.push({
          role: "system",
          marker: "agent-team",
          text: agentMailDisplayText(text),
          ...mailFields(text),
          timestamp,
          // A wake turn starts here: the turn cut finds it by entry.
          entryId: value.id ?? null,
        });
        return;
      }
      if (text) transcript.push({ role: "user", text, timestamp, entryId: value.id ?? null,
        ...(skill ? { skill: { name: skill.name, content: skill.content } } : {}),
      });
      return;
    }
    if (role === "assistant") {
      const rows = assistantContentToTranscript(
        value.message.content,
        timestamp,
        value.id ?? null,
        detail
      );
      // An aborted/error assistant is filtered from the model's context as a
      // whole, so every visible row of that message carries its stopReason
      // (rows share the entryId; the UI groups them into one marked range).
      // A length cut can exhaust the budget before the first visible word.
      const stopReason = (value.message as { stopReason?: unknown }).stopReason;
      if (stopReason === "error" || stopReason === "aborted") {
        for (const row of rows) row.stopReason = stopReason;
      } else if (stopReason === "length") {
        const last = [...rows].reverse().find((row) => row.role === "assistant" && (row.text || row.thinking));
        if (last) last.stopReason = "length";
      }
      transcript.push(...rows);
      return;
    }
    if (role === "tool" || value.message.role === "toolResult") {
      const full = detail?.searchOnly ? "" : extractText(value.message.content).trim();
      const { text, truncated } = detail?.toolOutput ? { text: full, truncated: false } : boundToolResult(full);
      const toolName = String(
        (value.message as { toolName?: unknown }).toolName ?? "tool"
      );
      const toolCallId =
        typeof (value.message as { toolCallId?: unknown }).toolCallId === "string"
          ? ((value.message as { toolCallId?: string }).toolCallId ?? undefined)
          : undefined;
      const success = !(
        value.message.isError === true ||
        value.message.details?.is_error === true
      );
      // The latest call with this id still waiting for its result: some
      // providers reuse short call ids across turns.
      // Within one message results arrive in call order: take the earliest
      // pending call of the latest entry that has one.
      let callIndex = -1;
      for (let index = transcript.length - 1; toolCallId && index >= 0; index--) {
        const message = transcript[index];
        if (message.role !== "tool" || message.toolType !== "call" || message.toolCallId !== toolCallId) continue;
        if (callIndex >= 0 && message.entryId !== transcript[callIndex].entryId) break;
        if (message.success === undefined) callIndex = index;
        else if (callIndex < 0) break;
      }
      // Smart approval's verdict rides on the result's details; a denial
      // blocks the call, and Pi's blocked result is only the reason text.
      const approval = !detail?.searchOnly && approvalFromResult(value.message.details, !success, full);
      const shellFailure = !detail?.searchOnly && classifyShellFailure(toolName, !success, full);
      const subagentAction = success && !detail?.searchOnly
        ? subagentActionFromResult(toolName, value.message.details, full) : undefined;
      const agentRefs = success && !detail?.searchOnly ? agentReferencesFromResult(toolName, value.message.details, full) : [];
      const nestedCalls = !detail?.searchOnly ? nestedCallsFromDetails(value.message.details) : undefined;
      const backgroundCommandId = !detail?.searchOnly ? backgroundCommandIdFromDetails(value.message.details) : undefined;
      const question: { resolved: boolean; card?: QuestionCardData } =
        toolName === "ask_questions" && !detail?.searchOnly
          ? questionCardResolution(
            value.message.details,
            callIndex >= 0 ? transcript[callIndex].question?.request : undefined,
          )
          : { resolved: false };
      if (callIndex >= 0) {
        const previous = transcript[callIndex];
        const nextRow: TranscriptMessage = {
          ...previous,
          text: text || previous.text,
          success,
          ...(shellFailure ? { shellFailure } : {}),
          ...(truncated ? { truncated } : {}),
          ...(approval ? { approval } : {}),
          ...(subagentAction ? { subagentAction } : {}),
          ...(agentRefs.length ? { agentRefs } : {}),
          ...(nestedCalls?.length ? { nestedCalls } : {}),
          ...(backgroundCommandId ? { backgroundCommandId } : {}),
          ...(question.resolved && question.card ? { question: question.card } : {}),
        };
        if (question.resolved && !question.card) delete nextRow.question;
        transcript[callIndex] = nextRow;
        return;
      }
      transcript.push({
        role: "tool",
        toolType: "result",
        text,
        toolName,
        toolCallId,
        success,
        ...(shellFailure ? { shellFailure } : {}),
        truncated,
        ...(approval ? { approval } : {}),
        ...(subagentAction ? { subagentAction } : {}),
        ...(agentRefs.length ? { agentRefs } : {}),
        ...(nestedCalls?.length ? { nestedCalls } : {}),
        ...(backgroundCommandId ? { backgroundCommandId } : {}),
        ...(question.card ? { question: question.card } : {}),
        timestamp,
      });
    }
  };
  for (const entry of orderedEntries) {
    const start = transcript.length;
    projectEntry(entry);
    const id = (entry as { id?: unknown }).id;
    const base = typeof id === "string" && id ? id : `row-${start}`;
    for (let index = start; index < transcript.length; index++) {
      transcript[index].rowId = `${base}:${index - start}`;
    }
  }
  return transcript;
}

/** Use only this attempt's entries. A continuation also owns the prior attempt's
 * rows for display, but those rows cannot supply its answer. */
export function projectTurnResult(entries: readonly SessionEntry[]) {
  const assistantEntryIds: string[] = [];
  let final: SessionEntry | undefined;
  let stopReason: TurnOutcome["stopReason"] = null;
  for (const entry of entries) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    assistantEntryIds.push(entry.id);
    final = entry;
    const reason = entry.message.stopReason;
    stopReason = reason === "pending" || reason === "deferred" ? null : reason ?? null;
  }
  const rows = final ? buildTranscriptFromEntries([final]).filter((row) => row.role === "assistant") : [];
  const text = rows.map((row) => row.text).filter(Boolean).join("\n");
  const turnOutcome: TurnOutcome = {
    stopReason,
    truncated: stopReason === "length",
    hasFinalText: Boolean(text),
    finalAssistantEntryId: final?.id ?? null,
    finalAssistantRowId: rows.at(-1)?.rowId ?? null,
  };
  return { assistantEntryIds, turnOutcome, text };
}

function assistantContentToTranscript(
  content: unknown,
  timestamp: string | null,
  entryId: string | null,
  detail?: SourceReadParts
): TranscriptMessage[] {
  if (typeof content === "string") {
    const text = stripContextPrefix(content).trim();
    return text ? [{ role: "assistant", text, timestamp, entryId }] : [];
  }

  if (!Array.isArray(content)) {
    const text = extractText(content).trim();
    return text ? [{ role: "assistant", text, timestamp, entryId }] : [];
  }

  const messages: TranscriptMessage[] = [];
  let textBuffer: string[] = [];
  let thinkingBuffer: string[] = [];
  const flushAssistant = () => {
    const text = textBuffer.join("\n").trim();
    const thinking = thinkingBuffer.join("\n").trim();
    if (text || thinking) {
      messages.push({
        role: "assistant",
        text,
        thinking: thinking || undefined,
        timestamp,
        entryId,
      });
    }
    textBuffer = [];
    thinkingBuffer = [];
  };

  for (const part of content) {
    if (typeof part === "string") {
      textBuffer.push(part);
      continue;
    }
    if (!part || typeof part !== "object") continue;
    const typedPart = part as {
      type?: string;
      text?: unknown;
      name?: unknown;
      arguments?: unknown;
      id?: unknown;
    };
    const thinking = extractThinkingText(typedPart);
    if (thinking) {
      thinkingBuffer.push(thinking);
      continue;
    }
    if (typedPart.type === "text") {
      textBuffer.push(String(typedPart.text ?? ""));
      continue;
    }
    if (typedPart.type === "toolCall") {
      flushAssistant();
      const toolName = String(typedPart.name ?? "tool");
      const agentRefs = detail?.searchOnly ? [] : requestedAgentReferences(toolName, typedPart.arguments);
      const pendingQuestion = !detail?.searchOnly && toolName === "ask_questions"
        ? pendingQuestionCard(typedPart.arguments)
        : undefined;
      messages.push({
        role: "tool",
        toolType: "call",
        text: toolName,
        toolName,
        toolCallId:
          typeof typedPart.id === "string" ? typedPart.id : undefined,
        ...(!detail?.searchOnly ? {
          toolPath: extractToolPath(typedPart.arguments),
          toolDetail: extractToolDetail(toolName, typedPart.arguments) ?? undefined,
          toolInput: detail?.toolInput && typedPart.arguments !== undefined
            ? JSON.stringify(typedPart.arguments, null, 2) : toolInputPreview(typedPart.arguments),
        } : {}),
        ...(agentRefs.length ? { agentRefs } : {}),
        ...(pendingQuestion ? { question: pendingQuestion } : {}),
        // No result yet: a call in an aborted/error message is never run by
        // Pi, so `success` stays unset and the row reads as not completed.
        timestamp,
        entryId,
      });
    }
  }
  flushAssistant();
  return messages;
}

function extractThinkingText(part: { type?: string; text?: unknown; thinking?: unknown; summary?: unknown }): string {
  if (part.type === "thinking" && typeof part.thinking === "string") {
    return part.thinking;
  }
  if (part.type === "reasoning" && typeof part.text === "string") {
    return part.text;
  }
  if (part.type === "reasoning" && Array.isArray(part.summary)) {
    return part.summary
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "text" in item) {
          return String((item as { text?: unknown }).text ?? "");
        }
        if (item && typeof item === "object" && "summary_text" in item) {
          return String((item as { summary_text?: unknown }).summary_text ?? "");
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** "<label> · <event>: <body>" display line for an agent-team fragment. */
/**
 * Display prefix is translated; the BODY stays verbatim — it is the same
 * text the model saw in context, and fixed backend templates there are
 * deliberately English (model-facing). Walkthrough decides if more is needed.
 */
function agentMailEventLabel(event: string): string {
  switch (event) {
    case "spawned":
      return t("spawned");
    case "completed":
      return t("completed");
    case "failed":
      return t("failed");
    case "interrupted":
      return t("interrupted");
    case "user-guidance":
      return t("user guidance");
    case "user-retry":
      return t("user retry");
    case "user-operations":
      return t("user operations");
    case "input-requested":
      return t("needs input");
    case "undelivered":
      return t("message not sent");
    default:
      return event;
  }
}

function mailFields(raw: string, from?: string): Pick<TranscriptMessage, "mail"> {
  const mail = parseAgentMailFrame(raw);
  if (!mail) return {};
  const sessionId = mail.fromSessionId ?? (from === "user" ? undefined : from)
    ?? mail.fromLabel.match(/\(Session ID ([^)]+)\)$/)?.[1];
  return { mail: { from: mail.fromLabel, event: mail.event, body: mail.body, ...(sessionId && { sessionId }) } };
}

function toolInputPreview(args: unknown): string | undefined {
  if (args === undefined) return undefined;
  const json = JSON.stringify(args) ?? "";
  return json.length > TOOL_INPUT_PREVIEW ? json.slice(0, TOOL_INPUT_PREVIEW) : json;
}

function agentMailDisplayText(raw: string): string {
  const mail = parseAgentMailFrame(raw);
  if (!mail) return raw;
  const eventLabel =
    mail.event && mail.event !== "update"
      ? ` · ${agentMailEventLabel(mail.event)}`
      : "";
  const from =
    mail.fromLabel === "lead"
      ? t("lead")
      : mail.fromLabel === "user"
        ? t("user")
        : mail.fromLabel;
  return `${from}${eventLabel}: ${mail.body}`;
}

function normalizeRole(role: string | undefined): TranscriptMessage["role"] {
  if (
    role === "user" ||
    role === "assistant" ||
    role === "system" ||
    role === "tool"
  ) {
    return role;
  }
  return "other";
}

/** Head and tail of a long tool result; the Pi history keeps the whole. */
function boundToolResult(full: string): { text: string; truncated: boolean } {
  if (full.length <= TOOL_RESULT_HEAD + TOOL_RESULT_TAIL) return { text: full, truncated: false };
  const omitted = full.length - TOOL_RESULT_HEAD - TOOL_RESULT_TAIL;
  return {
    text: `${full.slice(0, TOOL_RESULT_HEAD)}\n\n[… ${omitted} characters omitted …]\n\n${full.slice(-TOOL_RESULT_TAIL)}`,
    truncated: true,
  };
}

function extractText(content: unknown): string {
  if (typeof content === "string") return stripContextPrefix(content);
  if (Array.isArray(content)) {
    return stripContextPrefix(
      content
        .map((part) => {
          if (typeof part === "string") return part;
          if (part && typeof part === "object" && "text" in part) {
            return String((part as { text?: unknown }).text ?? "");
          }
          return "";
        })
        .filter(Boolean)
        .join("\n")
    );
  }
  if (content && typeof content === "object" && "text" in content) {
    return stripContextPrefix(String((content as { text?: unknown }).text ?? ""));
  }
  return "";
}

function extractToolPath(args: unknown): string | null {
  return extractSharedToolPath(args);
}

function stripContextPrefix(text: string): string {
  return text.replace(/^\[Context: [^\]]+\]\r?\n/, "");
}

// Skill invocations are persisted as role:"user" entries whose content is the
// whole expanded skill body wrapped in <skill name="...">...</skill>, followed
// by any real user args (e.g. imported-session-context glues the user's first
// message after the wrapper). Strip the wrapper so the bubble shows only real
// user text; an empty result is dropped by the caller (e.g. summary, which has
// no trailing user text, disappears entirely).
// ponytail: assumes the body has no literal "</skill>" — true for our skills.
export function stripSkillWrapper(text: string): string {
  return text.replace(/^\s*<skill\b[^>]*>[\s\S]*?<\/skill>\s*/, "");
}

function normalizeTimestamp(timestamp: string | number | undefined): string | null {
  if (typeof timestamp === "string") return timestamp;
  if (typeof timestamp === "number") return new Date(timestamp).toISOString();
  return null;
}

function readJsonFile<T>(
  path: string,
  label: string,
  state: ReadState,
  options: { warnMissing: boolean }
): T | null {
  if (!existsSync(path)) {
    if (options.warnMissing) state.warnings.push(`${label} is missing`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf-8")) as T;
  } catch {
    state.hasError = true;
    state.warnings.push(`${label} is malformed`);
    return null;
  }
}

function uniqueWarnings(warnings: string[]): string[] {
  return [...new Set(warnings)];
}
