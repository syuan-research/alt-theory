/**
 * Frontend REST client for Alt Theory Lab (/api/lab/*).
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
  updatedAt: string;
  createdAt?: string;
  messageCount: number;
  workspacePrimaryDir?: string | null;
  externalRef?: string | null;
  model?: string | null;
  markCount: number;
  lineageMarker?: string | null;
}

export interface LabDerivedMessage {
  role: "user" | "assistant";
  text: string;
}

export interface LabDerivedContext {
  mode: "truncate_only" | "edited_prefix" | "rewritten_prompt";
  messages: LabDerivedMessage[];
  note?: string;
  inspiredBy?: {
    profile: LabProfileId;
    sessionId: string;
    rowId?: string;
  };
}

export interface LabStartPoint {
  id: string;
  label: string;
  rowId?: string;
  mode: "before_user" | "after_row";
  note?: string;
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
  description?: string;
  createdAt: string;
  updatedAt: string;
  materials: LabMaterialRef[];
}

export interface LabExperimentListItem extends LabExperimentMeta {
  itemCount: number;
  attemptCount: number;
}

export interface LabRunBaseConfig {
  profile: LabProfileId;
  model?: string;
  thinking?: string;
  role?: string;
  roleFile?: string;
  skills?: string[];
  workspaceMode: "isolated" | "shared_readonly";
  referenceDirs?: string[];
  copyFiles?: string[];
  permissionMode: "scoped-auto" | "ask" | "full-access";
  allowInstalls?: boolean;
  concurrency?: number;
}

export interface LabPlanItem {
  id: string;
  label: string;
  source?: {
    type: "blank" | "material_start_point";
    materialId?: string;
    startPointId?: string;
    profile?: LabProfileId;
    sessionId?: string;
    rowId?: string;
    mode?: "before_user" | "after_row";
  };
  prompt?: string;
  derivedContext?: LabDerivedContext;
  overrides?: Partial<Omit<LabRunBaseConfig, "concurrency">>;
  repeats?: number;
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

export interface LabArtifactRef {
  path: string;
  relativePath: string;
  kind: "markdown" | "html" | "svg" | "image" | "text" | "binary";
  size: number;
  isPrimary?: boolean;
}

export interface LabBoundaryEvent {
  timestamp: string;
  kind: "denied" | "smart_allowed" | "smart_denied" | "fallback_denied";
  tool: string;
  summary: string;
}

export interface LabAttempt {
  attemptId: string;
  itemId: string;
  label: string;
  profile: LabProfileId;
  sessionId?: string;
  runId?: string;
  status: "queued" | "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  workspaceDir?: string;
  model?: string;
  thinking?: string;
  role?: string;
  skills?: string[];
  error?: string;
  finalText?: string;
  artifacts: LabArtifactRef[];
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
    workspace?: { primaryDir?: string };
    modelOverride?: { provider: string; modelId: string };
    updatedAt?: string;
  };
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

export function parseProfileLinkApi(link: string): Promise<{ profile: LabProfileId; sessionId: string; rowId?: string }> {
  return labFetch("/api/lab/parse-link", {
    method: "POST",
    body: JSON.stringify({ link }),
  });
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
