import { fetchJson } from "./http";

export function getLocalHistorySettings() {
  return fetchJson<{ searchExternalHistory: boolean }>("/api/settings/local-history");
}

export function setLocalHistorySettings(searchExternalHistory: boolean) {
  return fetchJson<{ searchExternalHistory: boolean }>("/api/settings/local-history", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ searchExternalHistory }),
  });
}

export interface FeaturePreviews {
  lab: boolean;
}

export function getFeaturePreviews(): Promise<FeaturePreviews> {
  return fetchJson<FeaturePreviews>("/api/settings/feature-previews");
}

export function saveFeaturePreviews(patch: Partial<FeaturePreviews>): Promise<FeaturePreviews> {
  return fetchJson<FeaturePreviews>("/api/settings/feature-previews", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}
import type {
  AppInfoResponse,
  ConfigStatus,
  FetchModelsDraftInput,
  FetchedModel,
  Permission,
  PromptAsset,
  ProviderAuthFlow,
  ProviderAuthId,
  ProviderAuthMethod,
  ProviderView,
  SteerSettings,
  TrashedPrompt,
  UpsertProviderInput,
} from "./types";

/** The install's own facts: runtime mode, study designation, model config. */
export async function fetchAppInfo(): Promise<AppInfoResponse> {
  return fetchJson<AppInfoResponse>("/api/app");
}

export async function getDocsRoot(): Promise<{ docsRoot: string | null }> {
  return fetchJson("/api/config/docs-root");
}

export async function listProviderAuthStatus(): Promise<{
  providers: {
    provider: ProviderAuthId;
    name: string;
    connected: boolean;
  }[];
}> {
  return fetchJson("/api/config/auth/providers");
}

export async function startProviderAuth(
  provider: ProviderAuthId,
  method?: ProviderAuthMethod,
): Promise<ProviderAuthFlow> {
  return fetchJson(
    `/api/config/auth/providers/${encodeURIComponent(provider)}/login`,
    method
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ method }),
        }
      : { method: "POST" },
  );
}

export async function getProviderAuthFlow(
  flowId: string
): Promise<ProviderAuthFlow> {
  return fetchJson(`/api/config/auth/flows/${encodeURIComponent(flowId)}`);
}

export async function respondToProviderAuth(
  flowId: string,
  promptId: string,
  value: string
): Promise<ProviderAuthFlow> {
  return fetchJson(
    `/api/config/auth/flows/${encodeURIComponent(flowId)}/respond`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptId, value }),
    }
  );
}

export async function cancelProviderAuth(
  flowId: string
): Promise<ProviderAuthFlow> {
  return fetchJson(`/api/config/auth/flows/${encodeURIComponent(flowId)}`, {
    method: "DELETE",
  });
}

export async function logoutProviderAuth(
  provider: ProviderAuthId
): Promise<{ ok: true }> {
  return fetchJson(
    `/api/config/auth/providers/${encodeURIComponent(provider)}/logout`,
    { method: "POST" }
  );
}

export async function getConfigStatus(): Promise<ConfigStatus> {
  return fetchJson<ConfigStatus>("/api/config/status");
}

export async function listConfigProviders(): Promise<{ providers: ProviderView[] }> {
  return fetchJson<{ providers: ProviderView[] }>("/api/config/providers");
}

export interface SubagentPreset {
  id: string;
  description?: string;
  model: string;
  fallbackModels: string[];
}

export interface SubagentConfig {
  schemaVersion: 1;
  defaultAgent: string;
  agents: SubagentPreset[];
}

export interface SubagentSettingsResponse {
  config: SubagentConfig;
  candidates: string[];
  path: string;
  warning?: string;
}

export function getSubagentSettings(): Promise<SubagentSettingsResponse> {
  return fetchJson("/api/settings/subagents");
}

export function saveSubagentSettings(
  config: SubagentConfig,
): Promise<SubagentSettingsResponse & { ok: true }> {
  return fetchJson("/api/settings/subagents", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
}

export interface AutoTitleSettings {
  enabled: boolean;
  model: { provider: string; modelId: string; thinkingLevel?: string } | null;
  /** Tried in order after the pinned model (subagent reference syntax). */
  fallbackModels?: string[];
}

export type CompactionModel = { provider: string; modelId: string } | null;

export function getCompactionModel(): Promise<{ model: CompactionModel }> {
  return fetchJson("/api/settings/compaction-model");
}

export function saveCompactionModel(model: CompactionModel): Promise<{ model: CompactionModel }> {
  return fetchJson("/api/settings/compaction-model", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
}

/** Smart approval's reviewer: a model and ordered fallbacks; null = auto. */
export interface ModelChain {
  model: string;
  fallbackModels: string[];
}

export interface ApprovalReviewerSettings {
  reviewer: ModelChain | null;
  reviewerOverride?: ModelChain | null;
  helperModel?: ModelChain | null;
  hintDismissed: boolean;
  /** Advanced: the permission menu also offers strict smart approval. */
  showAllModes: boolean;
}

export type CompactionMode = "helper" | "main" | "custom";

export interface HelperModelSettings {
  helperModel: ModelChain | null;
  autoTitleEnabled: boolean;
  reviewerOverride: ModelChain | null;
  compactionMode: CompactionMode;
  compactionModel: CompactionModel;
  hintDismissed: boolean;
  showAllModes: boolean;
}

export async function getHelperModelSettings(): Promise<HelperModelSettings> {
  return fetchJson<HelperModelSettings>("/api/settings/helper-model");
}

export async function saveHelperModelSettings(
  patch: Partial<{
    helperModel: ModelChain | null;
    autoTitleEnabled: boolean;
    reviewerOverride: ModelChain | null;
    compactionMode: CompactionMode;
    compactionModel: CompactionModel;
    hintDismissed: true;
    showAllModes: boolean;
  }>,
): Promise<HelperModelSettings> {
  return fetchJson<HelperModelSettings>("/api/settings/helper-model", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function explainApprovalCommand(
  sessionId: string,
  command: string,
  options?: { reason?: string; lang?: string },
): Promise<{ explanation: string; model: string }> {
  return fetchJson(`/api/sessions/${encodeURIComponent(sessionId)}/explain-command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command, reason: options?.reason, lang: options?.lang }),
  });
}

export async function getApprovalReviewer(): Promise<ApprovalReviewerSettings> {
  return fetchJson<ApprovalReviewerSettings>("/api/settings/approval-reviewer");
}

export async function saveApprovalReviewer(
  patch: { reviewer?: ModelChain | null; hintDismissed?: true; showAllModes?: boolean },
): Promise<ApprovalReviewerSettings> {
  return fetchJson("/api/settings/approval-reviewer", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export interface ReviewerRecommendations {
  updatedAt: string;
  models: Array<{ modelId: string; aliases?: string[]; thinking: string; tag: "preferred" | "faster" }>;
  source: "online" | "bundled";
}

export async function getReviewerRecommendations(): Promise<ReviewerRecommendations> {
  return fetchJson<ReviewerRecommendations>("/api/settings/reviewer-recommendations");
}

export async function getAutoTitleSettings(): Promise<AutoTitleSettings> {
  return fetchJson<AutoTitleSettings>("/api/settings/auto-title");
}

export type SkillPrecedence = "prefer-bundled" | "prefer-user" | "ask";

export async function getSkillPrecedence(): Promise<{ precedence: SkillPrecedence }> {
  return fetchJson<{ precedence: SkillPrecedence }>("/api/settings/skill-precedence");
}

export async function saveSkillPrecedence(
  precedence: SkillPrecedence
): Promise<{ ok: true; precedence: SkillPrecedence }> {
  return fetchJson("/api/settings/skill-precedence", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ precedence }),
  });
}

export async function getDataFolder(): Promise<{ dataDir: string }> {
  return fetchJson<{ dataDir: string }>("/api/local/data-folder");
}

export interface AssetDirs {
  defaultSkillDirs?: string[];
  extraSkillDirs: string[];
  userRolePresetsDir: string;
  userPromptsDir?: string;
  extraRolePresetDirs: string[];
  extraKbDirs: string[];
  extraPromptDirs?: string[];
  missingKbDirs?: string[];
}

export interface ScannedSkillFolderCandidate {
  path: string;
  label: string;
  skillCount: number;
  sampleNames: string[];
}

export async function scanSkillFolders(): Promise<ScannedSkillFolderCandidate[]> {
  const res = await fetchJson<{ candidates: ScannedSkillFolderCandidate[] }>("/api/resources/scan-skill-folders");
  return res.candidates ?? [];
}

/** A project on the Working folders page (v1.5.1). */
export interface ProjectFolder {
  id: string;
  /** Absent = default: the main folder's name. */
  name?: string;
  primaryDir: string;
  secondaryDirs: string[];
  /** Server-checked: false when the folder is missing on disk right now. */
  available?: boolean;
}

export type GlobalFolderAccess = "index-only" | "read" | "read-write";

export interface GlobalFolderEntry {
  path: string;
  writable: boolean;
  access?: GlobalFolderAccess;
}

/** Working folders page (v1.5 part 2; projects since v1.5.1). */
export interface WorkingFoldersSettings {
  knownWorkspaces: string[];
  global: GlobalFolderEntry[];
  projects: ProjectFolder[];
}

export async function getWorkingFolders(): Promise<WorkingFoldersSettings> {
  return fetchJson<WorkingFoldersSettings>("/api/settings/working-folders");
}

export async function saveWorkingFolders(next: {
  global?: WorkingFoldersSettings["global"];
  projects?: WorkingFoldersSettings["projects"];
}): Promise<WorkingFoldersSettings> {
  return fetchJson<WorkingFoldersSettings>("/api/settings/working-folders", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next),
  });
}

export async function getAssetDirs(): Promise<AssetDirs> {
  return fetchJson<AssetDirs>("/api/settings/asset-dirs");
}

export async function saveAssetDirs(dirs: {
  roleDirs?: string[];
  kbDirs?: string[];
  skillDirs?: string[];
  promptDirs?: string[];
}): Promise<{
  ok: true;
  userPromptsDir?: string;
  extraRolePresetDirs: string[];
  extraKbDirs: string[];
  extraPromptDirs?: string[];
  missingKbDirs?: string[];
  extraSkillDirs: string[];
}> {
  return fetchJson("/api/settings/asset-dirs", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dirs),
  });
}

export async function getSteerSettings(): Promise<SteerSettings> {
  return fetchJson<SteerSettings>("/api/settings/steer");
}

export async function saveSteerSettings(next: {
  buttons?: string[];
  layout?: "single" | "two-row";
}): Promise<{ ok: true; buttons: string[]; layout: "single" | "two-row" }> {
  return fetchJson("/api/settings/steer", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next),
  });
}

export async function fetchProcessRecords(force = false): Promise<import("@/api/types").RecordIndexScanResult> {
  const qs = force ? "?force=1" : "";
  return fetchJson(`/api/records${qs}`);
}

export async function saveProcessRecordConfig(
  next: Partial<import("@/api/types").RecordIndexConfig>,
): Promise<import("@/api/types").RecordIndexScanResult> {
  return fetchJson("/api/records/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(next),
  });
}

export async function createPrompt(input: {
  name: string;
  content: string;
  pinToSteer?: boolean;
}): Promise<{ ok: true; prompt: PromptAsset; steer: { buttons: string[]; layout: "single" | "two-row" } | null }> {
  return fetchJson("/api/prompts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function importPromptFileApi(input: {
  sourcePath: string;
  pinToSteer?: boolean;
}): Promise<{ ok: true; prompt: PromptAsset; steer: { buttons: string[]; layout: "single" | "two-row" } | null }> {
  return fetchJson("/api/prompts/import-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function importPromptTextApi(input: {
  fileName: string;
  content: string;
  pinToSteer?: boolean;
}): Promise<{ ok: true; prompt: PromptAsset; steer: { buttons: string[]; layout: "single" | "two-row" } | null }> {
  return fetchJson("/api/prompts/import-text", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function trashPromptApi(
  path: string,
): Promise<{ ok: true; trashed: TrashedPrompt; steer: { buttons: string[]; layout: "single" | "two-row" } | null }> {
  return fetchJson("/api/prompts", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

export async function fetchTrashedPrompts(): Promise<TrashedPrompt[]> {
  const res = await fetchJson<{ items: TrashedPrompt[] }>("/api/prompts/trash");
  return res.items ?? [];
}

export async function restoreTrashedPromptApi(trashId: string): Promise<{ ok: true; prompt: PromptAsset }> {
  return fetchJson(`/api/prompts/trash/${encodeURIComponent(trashId)}/restore`, { method: "POST" });
}

export async function permanentlyDeleteTrashedPromptApi(trashId: string): Promise<{ ok: true }> {
  return fetchJson(`/api/prompts/trash/${encodeURIComponent(trashId)}`, { method: "DELETE" });
}

export async function uploadRolePreset(
  path: string,
): Promise<{ ok: true; slug: string; path: string }> {
  return fetchJson("/api/role-presets/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
}

export async function getDefaultPermission(): Promise<{ permission: Permission }> {
  return fetchJson<{ permission: Permission }>("/api/settings/default-permission");
}

export async function saveDefaultPermission(
  permission: Permission,
): Promise<{ ok: true; permission: Permission }> {
  return fetchJson("/api/settings/default-permission", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ permission }),
  });
}

export async function getCommandAllowlist(): Promise<{ prefixes: string[] }> {
  return fetchJson<{ prefixes: string[] }>("/api/settings/command-allowlist");
}

export async function saveCommandAllowlist(
  prefixes: string[],
): Promise<{ ok: true; prefixes: string[] }> {
  return fetchJson("/api/settings/command-allowlist", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes }),
  });
}

export interface SessionListSort {
  folders: "name" | "modified";
  conversations: "name" | "modified";
}

export function getSessionListSort(): Promise<SessionListSort> {
  return fetchJson("/api/settings/session-list");
}

export function saveSessionListSort(
  value: SessionListSort,
): Promise<{ ok: true } & SessionListSort> {
  return fetchJson("/api/settings/session-list", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}

export interface RuntimeSettings {
  mode: "alt-theory" | "native-pi";
  nativePiScanAltSkills: boolean;
}

export async function getRuntimeSettings(): Promise<RuntimeSettings> {
  return fetchJson("/api/settings/runtime");
}

export async function saveRuntimeSettings(
  settings: RuntimeSettings,
): Promise<{ ok: true } & RuntimeSettings> {
  return fetchJson("/api/settings/runtime", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export type LangSettingValue = "auto" | "en" | "zh-Hans" | "zh-Hant-HK";

export async function getLangSetting(): Promise<{
  lang: LangSettingValue | null;
}> {
  return fetchJson<{ lang: LangSettingValue | null }>("/api/settings/lang");
}

export async function saveLangSetting(
  lang: LangSettingValue | null,
): Promise<{ ok: true; lang: LangSettingValue | null }> {
  return fetchJson("/api/settings/lang", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lang }),
  });
}

export async function saveAutoTitleSettings(
  input: AutoTitleSettings
): Promise<{ ok: true; autoTitle: AutoTitleSettings }> {
  return fetchJson("/api/settings/auto-title", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function fetchModelsFromDraft(
  input: FetchModelsDraftInput
): Promise<{ models: FetchedModel[]; unclassifiedModelIds: string[] }> {
  return fetchJson<{ models: FetchedModel[]; unclassifiedModelIds: string[] }>("/api/config/fetch-models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function fetchProviderModels(
  provider: string
): Promise<{ models: FetchedModel[] }> {
  return fetchJson<{ models: FetchedModel[] }>(
    `/api/config/providers/${encodeURIComponent(provider)}/fetch-models`,
    { method: "POST" }
  );
}

export async function upsertConfigProvider(
  provider: string,
  input: UpsertProviderInput
): Promise<ProviderView> {
  return fetchJson<ProviderView>(
    `/api/config/providers/${encodeURIComponent(provider)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }
  );
}

export async function deleteConfigProvider(
  provider: string
): Promise<{ ok: true }> {
  return fetchJson<{ ok: true }>(
    `/api/config/providers/${encodeURIComponent(provider)}`,
    { method: "DELETE" }
  );
}

export async function setActiveModel(
  provider: string,
  model: string,
  thinkingLevel?: import("./types").ThinkingLevel,
): Promise<ConfigStatus> {
  return fetchJson<ConfigStatus>("/api/config/active", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, model, thinkingLevel }),
  });
}
export type ConnectionTestResult =
  | { ok: true; modelId: string; verification?: "model-reply" }
  | { ok: true; verification: "oauth-models"; modelCount: number }
  | { ok: true; verification: "oauth-credentials" };

export async function testConnectionFromDraft(input: {
  provider: string;
  baseUrl?: string;
  api?: string;
  apiKey?: string;
  keyStorage?: "literal" | "env";
  modelId?: string;
}): Promise<ConnectionTestResult> {
  return fetchJson<ConnectionTestResult>("/api/config/test-connection", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** Left-list pins and when a click opens another workspace (owner 2026-11-26). */
export interface NavigationSettings {
  pinnedSessions: string[];
  autoWorkspace: "always" | "family" | "project" | "never";
}

export function getNavigationSettings(): Promise<NavigationSettings> {
  return fetchJson("/api/settings/navigation");
}

export function saveNavigationSettings(value: Partial<NavigationSettings>): Promise<NavigationSettings> {
  return fetchJson("/api/settings/navigation", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
}
