/**
 * Frontend REST client for Alt Theory Lab (/api/lab/*).
 * Mirrors alt-theory-app/web-server/lab-types.ts.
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
  configDiffs?: string[];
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
}

export interface LabDerivedMessage {
  id: string;
  role: "user" | "assistant" | "tool_result";
  content: string;
  toolName?: string;
  sourceRowId?: string;
  edited?: boolean;
}

export type LabNativeHistoryEditOp =
  | { entryId: string; op: "replace_text"; text: string }
  | { entryId: string; op: "delete" };

export interface LabNativeHistoryItem {
  entryId: string;
  kind: "user" | "assistant" | "tool_call" | "tool_result" | "compaction" | "other";
  role: string;
  text: string;
  toolName?: string;
  toolNames?: string[];
  hasAttachments: boolean;
  attachmentPaths: string[];
  imageCount: number;
  editable: boolean;
}

export interface LabNativeHistoryResponse {
  entries: LabNativeHistoryItem[];
  trigger: {
    text: string;
    rawText: string;
    attachmentPaths: string[];
    inlineImages: Array<{ mimeType: string; data: string }>;
  } | null;
  resolvedEntryId: string | null;
}

export interface LabDerivedContext {
  kind: "trace_fork" | "edited_context" | "blank";
  nativeEdits?: LabNativeHistoryEditOp[];
  priorMessages?: LabDerivedMessage[];
  prompt: string;
  inspirationNote?: string;
  copyFiles?: string[];
  referencePaths?: string[];
}

export interface LabStartPoint {
  id: string;
  rowId?: string;
  mode: "before_user" | "after_row";
  label?: string;
  note?: string;
  reason?: string;
  snippet?: string;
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
  note?: string;
  addedAt: string;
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

export interface LabExperimentListItem extends LabExperimentMeta {
  itemCount: number;
  attemptCount: number;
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
  skill?: string | null;
  appContextFile?: string | null;
  skillDirs?: string[];
  onlySkills?: string[];
  excludeSkills?: string[];
  noSkills?: boolean;
  permissionMode?: LabPermissionMode;
  workspaceMode?: LabWorkspaceMode;
  workspaceDir?: string | null;
  copyFiles?: string[];
  extraWritableDirs?: string[];
  allowInstalls?: boolean;
}

export interface LabRunBaseConfig extends LabRunOverrides {
  prompt?: string;
  profile: LabProfileId;
  permissionMode: LabPermissionMode;
  workspaceMode: LabWorkspaceMode;
  concurrency?: number;
}

export interface LabPlanItem {
  id: string;
  label: string;
  enabled: boolean;
  materialId?: string;
  startPointId?: string;
  prompt?: string;
  derivedContext?: LabDerivedContext;
  overrides: LabRunOverrides;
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
  workspaceDir?: string;
  effectiveConfig: LabRunOverrides & {
    prompt: string;
    sourceSessionId?: string;
    sourceProfile?: LabProfileId;
    sourceRowId?: string;
    startPointMode?: "before_user" | "after_row";
    derivedKind?: LabDerivedContext["kind"];
    attachmentCount?: number;
  };
  actualExecution?: LabActualExecution;
  configDiffs?: string[];
  inputFiles?: LabArtifactRecord[];
  answerPreview?: string;
  finalText?: string;
  artifacts: LabArtifactRecord[];
  boundaryEvents: LabBoundaryEvent[];
}

export interface LabExperimentDetail {
  meta: LabExperimentMeta;
  plan: LabPlan;
  attempts: LabAttempt[];
}

export interface LabSessionMark {
  id: string;
  rowId?: string;
  kind?: string;
  label?: string;
  note?: string;
  quote?: string;
  excerpt?: string;
}

export interface LabSessionRow {
  row: string;
  role: string;
  text: string;
  timestamp?: string;
  fullText?: string;
  thinking?: string;
  tools?: Array<{ name: string; summary?: string; input?: unknown; output?: unknown }>;
}

export interface LabSessionRead {
  profile: LabProfileId;
  sessionId: string;
  title: string;
  link: string;
  marks: LabSessionMark[];
  totalRows: number;
  rows: LabSessionRow[];
  summary?: {
    workspacePrimaryDir?: string | null;
    provider?: string | null;
    model?: string | null;
    updatedAt?: string | null;
    rolePresetSlug?: string | null;
  };
}

export interface LabCatalog {
  models: Array<{ provider: string; modelId: string; label: string; thinkingLevels?: string[] }>;
  roles: Array<{ slug: string; label: string }>;
  skills: Array<{ name: string; source: string; path: string }>;
}

async function labFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
      current?: LabPlan;
    };
    err.status = res.status;
    err.code = data?.code;
    err.current = data?.current;
    throw err;
  }
  return data as T;
}

export function fetchLabCatalog(profile?: LabProfileId): Promise<LabCatalog> {
  const suffix = profile ? `?profile=${encodeURIComponent(profile)}` : "";
  return labFetch(`/api/lab/catalog${suffix}`);
}

export function fetchLabProfiles(): Promise<{ profiles: LabProfileInfo[] }> {
  return labFetch("/api/lab/profiles");
}

export function fetchProfileSessions(params: {
  profile?: LabProfileId | "all";
  q?: string;
  limit?: number;
} = {}): Promise<{ sessions: LabProfileSessionItem[] }> {
  const sp = new URLSearchParams();
  if (params.profile) sp.set("profile", params.profile);
  if (params.q) sp.set("q", params.q);
  if (params.limit) sp.set("limit", String(params.limit));
  return labFetch(`/api/lab/profiles/sessions?${sp.toString()}`);
}

export function fetchProfileSessionDetail(
  profile: LabProfileId,
  sessionId: string,
  options: { full?: boolean; count?: number; row?: string } = {},
): Promise<LabSessionRead> {
  const sp = new URLSearchParams();
  if (options.full) sp.set("full", "1");
  if (options.count) sp.set("count", String(options.count));
  if (options.row) sp.set("row", options.row);
  return labFetch(`/api/lab/profiles/${profile}/sessions/${encodeURIComponent(sessionId)}?${sp.toString()}`);
}

export function fetchProfileNativeHistory(
  profile: LabProfileId,
  sessionId: string,
  options: { rowId?: string; mode?: "before_user" | "after_row" } = {},
): Promise<LabNativeHistoryResponse> {
  const sp = new URLSearchParams();
  if (options.rowId) sp.set("rowId", options.rowId);
  if (options.mode) sp.set("mode", options.mode);
  const q = sp.toString();
  return labFetch(`/api/lab/profiles/${profile}/sessions/${encodeURIComponent(sessionId)}/native-history${q ? `?${q}` : ""}`);
}

export function fetchProfileSystemPrompts(
  profile: LabProfileId,
  sessionId: string,
  options: { entryId?: string; rowId?: string; runId?: string } = {},
): Promise<import("./types").SystemPromptInfo> {
  const sp = new URLSearchParams();
  if (options.entryId) sp.set("entryId", options.entryId);
  if (options.rowId) sp.set("rowId", options.rowId);
  if (options.runId) sp.set("runId", options.runId);
  const q = sp.toString();
  return labFetch(`/api/lab/profiles/${profile}/sessions/${encodeURIComponent(sessionId)}/system-prompts${q ? `?${q}` : ""}`);
}

export function listLabExperiments(): Promise<{ experiments: LabExperimentListItem[] }> {
  return labFetch("/api/lab/experiments");
}

export function createLabExperiment(input: {
  title?: string;
  description?: string;
  materials?: Array<{ profile: LabProfileId; sessionId: string; title?: string; note?: string }>;
}): Promise<LabExperimentDetail> {
  return labFetch("/api/lab/experiments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchLabExperiment(expId: string): Promise<LabExperimentDetail> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}`);
}

export function updateLabExperiment(
  expId: string,
  patch: { title?: string; description?: string },
): Promise<{ meta: LabExperimentMeta }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteLabExperiment(expId: string): Promise<{ ok: boolean }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}`, {
    method: "DELETE",
  });
}

export function addLabMaterials(
  expId: string,
  items: Array<{ profile?: LabProfileId; sessionId?: string; link?: string; title?: string; note?: string }>,
): Promise<{ meta: LabExperimentMeta; added: LabMaterialRef[] }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/materials`, {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

export function removeLabMaterial(expId: string, materialId: string): Promise<{ meta: LabExperimentMeta }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/materials/${encodeURIComponent(materialId)}`, {
    method: "DELETE",
  });
}

export function addLabStartPoint(
  expId: string,
  materialId: string,
  input: { label?: string; rowId?: string; mode: "before_user" | "after_row"; note?: string; derivedContext?: LabDerivedContext },
): Promise<{ meta: LabExperimentMeta; startPoint: LabStartPoint }> {
  return labFetch(
    `/api/lab/experiments/${encodeURIComponent(expId)}/materials/${encodeURIComponent(materialId)}/start-points`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function updateLabStartPoint(
  expId: string,
  materialId: string,
  startPointId: string,
  patch: Partial<Pick<LabStartPoint, "label" | "rowId" | "mode" | "note" | "derivedContext">>,
): Promise<{ meta: LabExperimentMeta; startPoint: LabStartPoint }> {
  return labFetch(
    `/api/lab/experiments/${encodeURIComponent(expId)}/materials/${encodeURIComponent(materialId)}/start-points/${encodeURIComponent(startPointId)}`,
    { method: "PATCH", body: JSON.stringify(patch) },
  );
}

export function removeLabStartPoint(
  expId: string,
  materialId: string,
  startPointId: string,
): Promise<{ meta: LabExperimentMeta }> {
  return labFetch(
    `/api/lab/experiments/${encodeURIComponent(expId)}/materials/${encodeURIComponent(materialId)}/start-points/${encodeURIComponent(startPointId)}`,
    { method: "DELETE" },
  );
}

export function updateLabPlan(
  expId: string,
  input: { expectedRevision?: number; base?: Partial<LabRunBaseConfig>; items?: LabPlanItem[] },
): Promise<{ plan: LabPlan }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/plan`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function runLabBatch(
  expId: string,
  itemIds?: string[],
): Promise<{ batchId: string; attemptIds: string[] }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/run`, {
    method: "POST",
    body: JSON.stringify(itemIds ? { itemIds } : {}),
  });
}

export function stopLabBatch(
  expId: string,
  attemptId?: string,
): Promise<{ stopped: number }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/stop`, {
    method: "POST",
    body: JSON.stringify(attemptId ? { attemptId } : {}),
  });
}

export function fetchLabStatus(
  expId: string,
): Promise<{ activeBatch: { batchId: string; runningCount: number } | null }> {
  return labFetch(`/api/lab/experiments/${encodeURIComponent(expId)}/status`);
}

export function labArtifactUrl(expId: string, attemptId: string, relativePath: string): string {
  return `/api/lab/experiments/${encodeURIComponent(expId)}/attempts/${encodeURIComponent(attemptId)}/artifact?path=${encodeURIComponent(relativePath)}`;
}
