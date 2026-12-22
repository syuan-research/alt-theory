import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getLocalHistorySettings, setLocalHistorySettings } from "@/api/config";
import { fetchPermanentDeletionFiles } from "@/api/conversation-files";
import {
  getHelperModelSettings,
  saveHelperModelSettings,
  type CompactionMode,
  type HelperModelSettings,
  getReviewerRecommendations,
  getCommandAllowlist,
  getDefaultPermission,
  saveCommandAllowlist,
  saveDefaultPermission,
  getRuntimeSettings,
  saveRuntimeSettings,
  getLangSetting,
  saveLangSetting,
  type LangSettingValue,
  getDataFolder,
  getSkillPrecedence,
  getSubagentSettings,
  listConfigProviders,
  listProviderAuthStatus,
  saveSkillPrecedence,
  saveSubagentSettings,
  getAssetDirs,
  saveAssetDirs,
  scanSkillFolders,
  createPrompt,
  importPromptFileApi,
  trashPromptApi,
  fetchTrashedPrompts,
  restoreTrashedPromptApi,
  permanentlyDeleteTrashedPromptApi,
  uploadRolePreset,
  type AssetDirs,
  type ScannedSkillFolderCandidate,
  type ReviewerRecommendations,
  type SkillPrecedence,
  type SubagentConfig,
  type SubagentPreset,
  getWorkingFolders,
  saveWorkingFolders,
  type GlobalFolderAccess,
  type ProjectFolder,
  type WorkingFoldersSettings,
} from "@/api/config";
import type {
  Permission,
  ProviderAuthId,
  SessionSummary,
  TrashedPrompt,
} from "@/api/types";
import { PERMISSIONS, PERMISSION_LABEL, fullAccessConsequences } from "@/lib/permission";
import { setShowAllApprovalModes, syncApprovalReviewerFromHelper, useApprovalReviewer } from "@/lib/approvalReviewer";
import { setFeaturePreview, useFeaturePreviews } from "@/lib/featurePreviews";
import { ModelConfigPage } from "@/pages/ModelConfigPage";
import {
  OAUTH_PROVIDER_ICONS,
  OAuthFlowPanel,
  oauthProviderLabel,
} from "@/components/shell/OAuthFlowPanel";
import { MenuSelect } from "@/components/ui/MenuSelect";
import { Button } from "@/components/ui/Button";
import { FilePreview } from "@/components/inspector/FilePreview";
import type { PreviewMode } from "@/lib/fileContent";
import {
  applyTitlebarVar,
  externalAgentSkill,
  type ExternalAgentSkillDestination,
  getViewSize,
  hardwareAccelerationSettings,
  type HardwareAccelerationPreference,
  openPath,
  pickDirectory,
  pickFiles,
  desktopFiles,
  revealPath,
  setViewSize,
  ZOOM_STOPS,
} from "@/lib/native";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { currentLang, t } from "@/i18n";
import {
  fetchTrashSessions,
  permanentlyDeleteSession,
  restoreSession,
  type SessionDisplayName,
} from "@/api/sessions";
import { folderLabel, sessionTitle } from "@/lib/sessionList";
import { NEW_DRAFT, updateDraft } from "@/lib/draft";
import { buildRefinePromptText, prefillIndependentChat } from "@/lib/promptQuickSave";
import { BUNDLED_SKILL_GUIDES, GENERAL_TIPS, TIP_CATEGORY_LABELS, productTipText } from "@/config/productTips";

// Panel keys for the validity fallback below. The nav rows themselves render
// in the shared left rail (SettingsRail in LeftNav.tsx) since the hoist.
const PANEL_KEYS = [
  "general",
  "models",
  "agents",
  "folders",
  "rolekb",
  "skills",
  "features",
  "preview",
  "trash",
  "about",
];

interface SettingsEditorFile {
  key: string;
  title: string;
  absolutePath: string;
  refreshDiscoveryOnSave?: boolean;
  readOnly?: boolean;
}

function sameOrInsidePath(candidate: string, target: string, folderPrefix?: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const c = norm(candidate);
  if (c === norm(target)) return true;
  if (folderPrefix) {
    const f = norm(folderPrefix);
    if (c === f || c.startsWith(`${f}/`)) return true;
  }
  return false;
}

export function SettingsView() {
  const app = useApp();
  const shell = useShell();
  const [editorFile, setEditorFile] = useState<SettingsEditorFile | null>(null);
  const [editorMode, setEditorMode] = useState<PreviewMode>("rendered");
  const [editorRev, setEditorRev] = useState(0);

  // Retired or unknown panels return to General.
  useEffect(() => {
    if (!PANEL_KEYS.includes(shell.settingsPanel)) {
      shell.setSettingsPanel("general");
    }
  }, [shell.settingsPanel, shell.setSettingsPanel]);

  // Close the on-demand side editor when switching Settings tabs.
  useEffect(() => {
    setEditorFile(null);
  }, [shell.settingsPanel]);

  const openEditorFile = useCallback((next: SettingsEditorFile, mode: PreviewMode = "rendered") => {
    setEditorFile(next);
    setEditorMode(next.readOnly && mode === "edit" ? "rendered" : mode);
    setEditorRev((r) => r + 1);
  }, []);

  return (
    <div className="settings">
      <div className={`set-body${editorFile ? " with-editor" : ""}`}>
        <div className="set-scroll">
          {shell.settingsPanel === "models" ? <ModelsPanel /> : null}
          {shell.settingsPanel === "agents" ? <AgentsPanel /> : null}
          {shell.settingsPanel === "general" ? <GeneralPanel /> : null}
          {shell.settingsPanel === "folders" ? <WorkingFoldersPanel /> : null}
          {shell.settingsPanel === "rolekb" ? (
            <RoleKbPanel
              onOpenFile={openEditorFile}
              activeFilePath={editorFile?.absolutePath ?? null}
            />
          ) : null}
          {shell.settingsPanel === "skills" ? (
            <SkillsPanel
              onOpenFile={openEditorFile}
              activeFilePath={editorFile?.absolutePath ?? null}
              onCloseFileIf={(path, folderPrefix) =>
                setEditorFile((cur) =>
                  cur && sameOrInsidePath(cur.absolutePath, path, folderPrefix) ? null : cur,
                )
              }
            />
          ) : null}
          {shell.settingsPanel === "features" ? <FeaturesPanel /> : null}
          {shell.settingsPanel === "preview" ? <FeaturePreviewPanel /> : null}
          {shell.settingsPanel === "trash" ? <TrashPanel /> : null}
          {shell.settingsPanel === "about" ? <AboutPanel /> : null}
        </div>
        {editorFile ? (
          <div className="assets-preview-pane settings-editor-pane">
            <div className="assets-preview-head">
              <div className="assets-preview-titles">
                <div className="assets-preview-name">
                  {editorFile.title}
                  {editorFile.readOnly ? (
                    <span className="asset-badge" style={{ marginLeft: 6 }}>{t("Built-in · read-only")}</span>
                  ) : null}
                </div>
                <div className="assets-preview-path" title={editorFile.absolutePath}>
                  {editorFile.absolutePath}
                </div>
              </div>
              <div className="assets-preview-actions">
                <button className="flat" onClick={() => void revealPath(editorFile.absolutePath)}>
                  {t("Reveal")}
                </button>
                <button className="flat" onClick={() => void openPath(editorFile.absolutePath)}>
                  {t("Open externally")}
                </button>
                <button
                  className="icon-x"
                  aria-label={t("Close")}
                  data-tip={t("Close")}
                  onClick={() => setEditorFile(null)}
                >
                  <i className="ph ph-x" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="assets-preview-body">
              <FilePreview
                revision={editorRev}
                sessionId={null}
                path={editorFile.absolutePath}
                fileRef={null}
                absolutePath={editorFile.absolutePath}
                mode={editorMode}
                onModeChange={setEditorMode}
                readOnly={editorFile.readOnly}
                onOpenLocalFile={(linkedPath) =>
                  openEditorFile({
                    key: `linked:${linkedPath}`,
                    title: linkedPath.split(/[\\/]/).at(-1) || linkedPath,
                    absolutePath: linkedPath,
                    readOnly: editorFile.readOnly,
                    refreshDiscoveryOnSave: editorFile.refreshDiscoveryOnSave,
                  })
                }
                onSaved={() => {
                  if (editorFile.refreshDiscoveryOnSave) {
                    void app.refreshDiscovery();
                  }
                }}
                visible
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TrashPanel() {
  const app = useApp();
  const shell = useShell();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [trashedPrompts, setTrashedPrompts] = useState<TrashedPrompt[]>([]);
  const [names, setNames] = useState<Record<string, SessionDisplayName>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mutating, setMutating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    setError("");
    try {
      const [next, prompts] = await Promise.all([
        fetchTrashSessions(),
        fetchTrashedPrompts().catch(() => [] as TrashedPrompt[]),
      ]);
      setSessions(next);
      setTrashedPrompts(prompts);
      setNames(Object.fromEntries(next.map((session) => [
        session.sessionId,
        { alias: session.alias ?? "", snippet: session.snippet ?? "" },
      ])));
      setSelected((current) => {
        const present = new Set(next.map((session) => session.sessionId));
        return new Set([...current].filter((id) => present.has(id)));
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (sessionId: string) => {
    try {
      await restoreSession(sessionId);
      setSessions((current) =>
        current.filter((session) => session.sessionId !== sessionId),
      );
      setSelected((current) => {
        const next = new Set(current);
        next.delete(sessionId);
        return next;
      });
      await app.refreshSessions();
      void load(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  // Permanent delete asks about the conversation's own files every time
  // there are any (owner 2026-09-26); unticked keeps them in Conversation
  // files. Without files it is the plain confirmation.
  const filesQuestion = async (ids: string[]) => {
    // A failed listing stops the delete: the box must never cover files the
    // dialog did not show.
    const lists = await Promise.all(ids.map((id) => fetchPermanentDeletionFiles(id)));
    const files = lists.flat();
    if (!files.length) return null;
    const names = files.map((file) => file.path.replace(/^uploads\//, ""));
    return {
      details: [
        ...names.slice(0, 5),
        ...(names.length > 5 ? [t("…and {count} more", { count: names.length - 5 })] : []),
        t("Unless you tick the box, the files are kept and stay in Conversation files."),
      ],
      label: ids.length === 1
        ? t("Also delete its files ({count})", { count: files.length })
        : t("Also delete their files ({count})", { count: files.length }),
    };
  };

  const remove = async (sessionId: string) => {
    const question = await filesQuestion([sessionId]).catch((reason) => {
      setError(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    });
    if (question === undefined) return;
    app.requestConfirm({
      message: t("Permanently delete this conversation?"),
      details: [t("This cannot be undone."), ...(question?.details ?? [])],
      ...(question ? { checkbox: { label: question.label, danger: true } } : {}),
      confirmLabel: t("Delete permanently"),
      cancelLabel: t("Cancel"),
      onConfirm: (result) => {
        void permanentlyDeleteSession(sessionId, result?.checkboxChecked ? "delete" : "keep")
          .then(() => {
            setSessions((current) =>
              current.filter((session) => session.sessionId !== sessionId),
            );
            setSelected((current) => {
              const next = new Set(current);
              next.delete(sessionId);
              return next;
            });
            void load(true);
          })
          .catch((reason) =>
            setError(reason instanceof Error ? reason.message : String(reason)),
          );
      },
    });
  };

  const actOnSelected = async (action: "restore" | "delete", files: "keep" | "delete" = "keep") => {
    const ids = [...selected];
    if (!ids.length || mutating) return;
    setMutating(true);
    setError("");
    try {
      const results = await Promise.allSettled(
        ids.map((id) =>
          action === "restore" ? restoreSession(id) : permanentlyDeleteSession(id, files),
        ),
      );
      const succeeded = ids.filter(
        (_, index) => results[index].status === "fulfilled",
      );
      const failed = ids.length - succeeded.length;
      const successSet = new Set(succeeded);
      setSessions((current) =>
        current.filter((session) => !successSet.has(session.sessionId)),
      );
      setSelected((current) =>
        new Set([...current].filter((id) => !successSet.has(id))),
      );
      if (action === "restore" && succeeded.length) await app.refreshSessions();
      if (failed) {
        setError(
          t("{done} succeeded; {failed} failed. Failed conversations remain selected.", {
            done: succeeded.length,
            failed,
          }),
        );
      }
      void load(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setMutating(false);
    }
  };

  const confirmDeleteSelected = async () => {
    if (!selected.size) return;
    const question = await filesQuestion([...selected]).catch((reason) => {
      setError(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    });
    if (question === undefined) return;
    app.requestConfirm({
      message: t("Permanently delete {count} selected conversations?", {
        count: selected.size,
      }),
      details: [t("This cannot be undone."), ...(question?.details ?? [])],
      ...(question ? { checkbox: { label: question.label, danger: true } } : {}),
      confirmLabel: t("Delete selected permanently"),
      cancelLabel: t("Cancel"),
      onConfirm: (result) => void actOnSelected("delete", result?.checkboxChecked ? "delete" : "keep"),
    });
  };

  return (
    <div className="set-panel">
      <div className="row2" style={{ alignItems: "baseline" }}>
        <div>
          <h2>{t("Trash")}</h2>
          <p className="sub">{t("Deleted conversations are kept for 30 days.")}</p>
        </div>
        <button className="flat" onClick={() => shell.openFiles("conversation-files")}>
          <i className="ph ph-folder-open" aria-hidden="true" /> {t("Open conversation files…")}
        </button>
      </div>
      {error ? <p className="fine">{error}</p> : null}
      {sessions.length > 0 ? (
        <div className="trash-batch-bar">
          <button onClick={() => setSelected(new Set(sessions.map((item) => item.sessionId)))}>
            {t("Select all")}
          </button>
          <button
            onClick={() =>
              setSelected(
                new Set(
                  sessions
                    .filter((item) => !selected.has(item.sessionId))
                    .map((item) => item.sessionId),
                ),
              )
            }
          >
            {t("Invert selection")}
          </button>
          <span>{t("{count} selected", { count: selected.size })}</span>
          <button
            disabled={!selected.size || mutating}
            onClick={() => void actOnSelected("restore")}
          >
            {t("Restore selected")}
          </button>
          <button
            className="danger"
            disabled={!selected.size || mutating}
            onClick={() => void confirmDeleteSelected()}
          >
            {t("Delete selected permanently")}
          </button>
        </div>
      ) : null}
      {loading ? (
        <div className="set-card"><p>{t("Loading conversations…")}</p></div>
      ) : sessions.length === 0 && trashedPrompts.length === 0 ? (
        <div className="set-card"><p>{t("Trash is empty.")}</p></div>
      ) : (
        <>
          {sessions.map((session) => {
            const due = session.trashDueAt ? Date.parse(session.trashDueAt) : NaN;
            const days = Number.isNaN(due)
              ? null
              : Math.max(0, Math.ceil((due - Date.now()) / (24 * 60 * 60 * 1000)));
            return (
              <div className="set-card" key={session.sessionId}>
                <div className="row2">
                  <label className="trash-select">
                    <input
                      type="checkbox"
                      checked={selected.has(session.sessionId)}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(session.sessionId);
                          else next.delete(session.sessionId);
                          return next;
                        })
                      }
                      aria-label={t("Select conversation")}
                    />
                  </label>
                  <div className="trash-row-copy">
                    <h4>{sessionTitle(session, names, sessions)}</h4>
                    <p>
                      {days == null
                        ? t("Scheduled for deletion")
                        : t("Deletes in {count} days", { count: days })}
                    </p>
                  </div>
                  <div className="trash-actions">
                    <button onClick={() => void restore(session.sessionId)}>
                      {t("Restore")}
                    </button>
                    <button className="danger" onClick={() => void remove(session.sessionId)}>
                      {t("Delete permanently")}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          {trashedPrompts.length > 0 ? (
            <>
              <h3 style={{ marginTop: 18 }}>{t("Deleted prompts")}</h3>
              {trashedPrompts.map((item) => (
                <div className="set-card" key={item.trashId}>
                  <div className="row2">
                    <div className="trash-row-copy">
                      <h4>{item.name}</h4>
                      <p>{item.preview || item.originalPath}</p>
                    </div>
                    <div className="trash-actions">
                      <button
                        onClick={() =>
                          void restoreTrashedPromptApi(item.trashId)
                            .then(async () => {
                              setTrashedPrompts((cur) => cur.filter((p) => p.trashId !== item.trashId));
                              await app.refreshDiscovery();
                            })
                            .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
                        }
                      >
                        {t("Restore")}
                      </button>
                      <button
                        className="danger"
                        onClick={() =>
                          void permanentlyDeleteTrashedPromptApi(item.trashId)
                            .then(() => setTrashedPrompts((cur) => cur.filter((p) => p.trashId !== item.trashId)))
                            .catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)))
                        }
                      >
                        {t("Delete permanently")}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

function ModelsPanel() {
  const app = useApp();
  return (
    <div className="set-panel models-panel">
      <ModelConfigPage
        onConfigChanged={app.refreshLocalConfig}
        renderAddOAuth={({ onSelectProvider, onConnected }) => (
          <AuthConnectCard
            onSelectProvider={onSelectProvider}
            onConnected={onConnected}
          />
        )}
      />
    </div>
  );
}

const BUILTIN_AGENT_IDS = new Set([
  "general-low",
  "general-medium",
  "general-high",
]);
const AGENT_THINKING_LEVELS = [
  "",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

function splitAgentModelRef(reference: string): [string, string] {
  const colon = reference.lastIndexOf(":");
  const suffix = colon >= 0 ? reference.slice(colon + 1) : "";
  return AGENT_THINKING_LEVELS.includes(suffix as (typeof AGENT_THINKING_LEVELS)[number]) && suffix
    ? [reference.slice(0, colon), suffix]
    : [reference, ""];
}

function joinAgentModelRef(model: string, thinking: string): string {
  return thinking ? `${model}:${thinking}` : model;
}

function AgentModelFields({
  reference,
  models,
  onChange,
  onRemove,
}: {
  reference: string;
  models: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  onRemove?: () => void;
}) {
  const [model, thinking] = splitAgentModelRef(reference);
  const options = models.some((option) => option.value === model)
    ? models
    : [...models, { value: model, label: model }];
  return (
    <div className="agent-model-fields">
      <MenuSelect
        ariaLabel={t("Model")}
        value={model}
        options={options}
        onChange={(value) => onChange(joinAgentModelRef(value, thinking))}
      />
      <MenuSelect
        ariaLabel={t("Thinking")}
        value={thinking}
        options={AGENT_THINKING_LEVELS.map((level) => ({
          value: level,
          label: level ? t(level) : t("Model default"),
        }))}
        onChange={(value) => onChange(joinAgentModelRef(model, value))}
      />
      {/* Always rendered so every row's third grid track is the same width:
          the main model row has nothing to remove, the fallbacks do. */}
      <button
        className="agent-icon-btn"
        aria-label={t("Remove fallback")}
        aria-hidden={onRemove ? undefined : true}
        disabled={!onRemove}
        onClick={onRemove}
      >
        <i className="ph ph-trash" />
      </button>
    </div>
  );
}

/**
 * The effective chain is [model, ...fallbackModels]; ordering operates on the
 * whole chain even though the config persists the head as `model`. Promoting
 * the first fallback swaps it with the current model.
 */
function promoteFirstFallback<T extends { model: string; fallbackModels: string[] }>(item: T): T {
  const [first, ...rest] = item.fallbackModels;
  if (!first) return item;
  return { ...item, model: first, fallbackModels: [item.model, ...rest] };
}

/**
 * A model and its ordered fallbacks, each with a thinking level: the
 * subagent presets' control, shared with smart approval's reviewer and the
 * auto-naming model (smart-approval ruling I).
 */
function ModelChainFields({
  chain,
  models,
  onChange,
  actions,
}: {
  chain: { model: string; fallbackModels: string[] };
  models: Array<{ value: string; label: string }>;
  onChange: (next: { model: string; fallbackModels: string[] }) => void;
  actions?: ReactNode;
}) {
  const set = (update: (item: { model: string; fallbackModels: string[] }) => { model: string; fallbackModels: string[] }) =>
    onChange(update({ model: chain.model, fallbackModels: chain.fallbackModels }));
  return (
    <div className="agent-preset-controls">
      <div className="agent-fallback">
        <div className="agent-fallback-heading">
          <span>{t("Model")}</span>
          <span>
            <button className="agent-icon-btn" aria-label={t("Move model up")} disabled>
              <i className="ph ph-arrow-up" />
            </button>
            <button
              className="agent-icon-btn"
              aria-label={t("Move model down")}
              disabled={chain.fallbackModels.length === 0}
              onClick={() => set(promoteFirstFallback)}
            >
              <i className="ph ph-arrow-down" />
            </button>
          </span>
        </div>
        <AgentModelFields
          reference={chain.model}
          models={models}
          onChange={(model) => set((item) => ({ ...item, model }))}
        />
      </div>
      {chain.fallbackModels.map((fallback, fallbackIndex) => (
        <div className="agent-fallback" key={`${fallbackIndex}-${fallback}`}>
          <div className="agent-fallback-heading">
            <span>{t("Fallback {number}", { number: fallbackIndex + 1 })}</span>
            <span>
              <button
                className="agent-icon-btn"
                aria-label={t("Move fallback up")}
                onClick={() => set((item) => {
                  if (fallbackIndex === 0) return promoteFirstFallback(item);
                  const next = [...item.fallbackModels];
                  [next[fallbackIndex - 1], next[fallbackIndex]] = [next[fallbackIndex], next[fallbackIndex - 1]];
                  return { ...item, fallbackModels: next };
                })}
              ><i className="ph ph-arrow-up" /></button>
              <button
                className="agent-icon-btn"
                aria-label={t("Move fallback down")}
                disabled={fallbackIndex === chain.fallbackModels.length - 1}
                onClick={() => set((item) => {
                  const next = [...item.fallbackModels];
                  [next[fallbackIndex], next[fallbackIndex + 1]] = [next[fallbackIndex + 1], next[fallbackIndex]];
                  return { ...item, fallbackModels: next };
                })}
              ><i className="ph ph-arrow-down" /></button>
            </span>
          </div>
          <AgentModelFields
            reference={fallback}
            models={models}
            onChange={(value) => set((item) => ({
              ...item,
              fallbackModels: item.fallbackModels.map((entry, i) => i === fallbackIndex ? value : entry),
            }))}
            onRemove={() => set((item) => ({
              ...item,
              fallbackModels: item.fallbackModels.filter((_, i) => i !== fallbackIndex),
            }))}
          />
        </div>
      ))}
      <div className="agent-row-actions">
        <button className="link-btn" onClick={() => set((item) => ({
          ...item,
          fallbackModels: [...item.fallbackModels, "inherit"],
        }))}>{t("Add fallback")}</button>
        {actions}
      </div>
    </div>
  );
}

function AgentsPanel() {
  const [config, setConfig] = useState<SubagentConfig | null>(null);
  const [models, setModels] = useState<Array<{ value: string; label: string }>>([
    { value: "inherit", label: t("Inherit current model") },
  ]);
  const [path, setPath] = useState("");
  const [status, setStatus] = useState("");
  const saveTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void Promise.all([getSubagentSettings(), listConfigProviders()])
      .then(([settings, providers]) => {
        if (!alive) return;
        setConfig(settings.config);
        setPath(settings.path);
        setStatus(settings.warning ?? "");
        setModels([
          { value: "inherit", label: t("Inherit current model") },
          ...providers.providers.flatMap((provider) =>
            provider.models.map((model) => ({
              value: `${provider.name}/${model.id}`,
              label: `${provider.name} / ${model.name || model.id}`,
            })),
          ),
        ]);
      })
      .catch((error) => alive && setStatus(error instanceof Error ? error.message : String(error)));
    return () => { alive = false; };
  }, []);

  if (!config) {
    return <div className="set-panel agents-panel"><p className="sub">{status || t("Loading…")}</p></div>;
  }

  // Fire-and-forget auto-save on every edit, debounced: the text inputs would
  // otherwise PUT per keystroke, and out-of-order responses could let stale
  // content win. No echo application — like the other settings cards, the
  // input shows what was typed and server normalization lands on remount.
  const edit = (next: SubagentConfig) => {
    setConfig(next);
    setStatus("");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveSubagentSettings(next).catch((error) =>
        setStatus(error instanceof Error ? error.message : String(error)),
      );
    }, 500);
  };
  const updateAgent = (index: number, update: (agent: SubagentPreset) => SubagentPreset) => {
    edit({
      ...config,
      agents: config.agents.map((agent, i) => i === index ? update(agent) : agent),
    });
  };
  const addCustom = () => {
    let number = 1;
    while (config.agents.some((agent) => agent.id === `custom-${number}`)) number += 1;
    edit({
      ...config,
      agents: [...config.agents, {
        id: `custom-${number}`,
        description: "",
        model: "inherit:medium",
        fallbackModels: [],
      }],
    });
  };
  const builtInIndexes = [...BUILTIN_AGENT_IDS]
    .map((id) => config.agents.findIndex((agent) => agent.id === id))
    .filter((index) => index >= 0);
  const displayAgents = [
    ...builtInIndexes.map((index) => config.agents[index]),
    ...config.agents.filter((agent) => !BUILTIN_AGENT_IDS.has(agent.id)),
  ];
  const renderAgent = (agent: SubagentPreset, index: number, builtIn: boolean) => (
    <div className="agent-preset" key={agent.id}>
      <div className="agent-preset-copy">
        {builtIn ? <h4>{agent.id}</h4> : (
          <input
            className="agent-name-input"
            aria-label={t("Subagent name")}
            value={agent.id}
            onChange={(event) => {
              const id = event.target.value;
              edit({
                ...config,
                defaultAgent: config.defaultAgent === agent.id ? id : config.defaultAgent,
                agents: config.agents.map((item, i) => i === index ? { ...item, id } : item),
              });
            }}
          />
        )}
        {builtIn ? <p>{t(agent.description ?? "")}</p> : (
          <input
            className="agent-description-input"
            aria-label={t("Description")}
            placeholder={t("When should this subagent be used?")}
            value={agent.description ?? ""}
            onChange={(event) => updateAgent(index, (item) => ({ ...item, description: event.target.value }))}
          />
        )}
      </div>
      <ModelChainFields
        chain={agent}
        models={models}
        onChange={(chain) => updateAgent(index, (item) => ({ ...item, ...chain }))}
        actions={!builtIn ? (
          <button className="link-btn danger" onClick={() => edit({
            ...config,
            agents: config.agents.filter((_, i) => i !== index),
            defaultAgent: config.defaultAgent === agent.id ? "general-medium" : config.defaultAgent,
          })}>{t("Delete")}</button>
        ) : null}
      />
    </div>
  );

  return (
    <div className="set-panel agents-panel">
      <div className="agents-heading">
        <div><h2>{t("Subagents")}</h2><p className="sub">{t("Customize subagents and choose their models.")}</p></div>
      </div>
      <div className="set-card agent-default-card">
        <div className="row2">
          <div>
            <h4>{t("Default subagent")}</h4>
          </div>
          <MenuSelect
            ariaLabel={t("Default subagent")}
            value={config.defaultAgent}
            options={displayAgents.map((agent) => ({ value: agent.id, label: agent.id }))}
            onChange={(value) => edit({ ...config, defaultAgent: value })}
          />
        </div>
      </div>
      <section className="agent-section">
        <div className="set-card">
          <h4>{t("Built-in subagents")}</h4>
          <div className="agent-preset-list">{builtInIndexes.map((index) => renderAgent(config.agents[index], index, true))}</div>
        </div>
      </section>
      <section className="agent-section">
        <div className="set-card">
          <div className="agent-section-heading">
            <h4>{t("Custom subagents")}</h4>
            <button className="flat" onClick={addCustom}><i className="ph ph-plus" aria-hidden="true" /> {t("New")}</button>
          </div>
          <div className="agent-preset-list">{config.agents.map((agent, index) => !BUILTIN_AGENT_IDS.has(agent.id) ? renderAgent(agent, index, false) : null)}</div>
          {path ? <p className="agent-config-path">{path}</p> : null}
        </div>
      </section>
      {status ? <p className="agent-status">{status}</p> : null}
    </div>
  );
}

export function AuthConnectCard({
  onSelectProvider,
  onConnected,
}: {
  onSelectProvider?: (provider: ProviderAuthId) => void;
  onConnected?: (provider: ProviderAuthId) => void | Promise<void>;
}) {
  const [activeProvider, setActiveProvider] = useState<{
    id: ProviderAuthId;
    name: string;
  } | null>(null);
  const [authProviders, setAuthProviders] = useState<
    { provider: ProviderAuthId; name: string; connected: boolean }[]
  >([]);

  const refreshStatus = useCallback(async () => {
    setAuthProviders((await listProviderAuthStatus()).providers);
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  return (
    <div className="oauth-options">
      {!activeProvider ? (
        <div className="auth-providers">
          {authProviders.map((p) => (
            <button
              type="button"
              key={p.provider}
              className="auth-provider"
              onClick={() => {
                if (p.connected && onSelectProvider) {
                  onSelectProvider(p.provider);
                  return;
                }
                setActiveProvider({
                  id: p.provider,
                  name: oauthProviderLabel(p.provider, p.name),
                });
              }}
            >
              <i className={`ph ${OAUTH_PROVIDER_ICONS[p.provider] ?? "ph-sign-in"}`} />
              <span className="apn">{oauthProviderLabel(p.provider, p.name)}</span>
              {p.connected ? <span className="aps">{t("Connected")}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <OAuthFlowPanel
          providerId={activeProvider.id}
          providerName={activeProvider.name}
          onConnected={async (provider) => {
            await refreshStatus();
            setActiveProvider(null);
            await onConnected?.(provider);
          }}
          onCancel={() => setActiveProvider(null)}
        />
      )}
    </div>
  );
}

function ViewSizeCard() {
  const [stop, setStop] = useState(2);

  useEffect(() => {
    let alive = true;
    getViewSize()
      .then((value) => {
        if (alive) setStop(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Drag updates the thumb only; the zoom commits on release. Applying per
  // pixel rescales the whole window — including this track — so a held cursor
  // lands on a different stop and the value oscillates (20260907 trial).
  const commit = () => {
    applyTitlebarVar(stop);
    void setViewSize(stop);
  };

  return (
    <div className="set-card">
      <div className="row2">
        <div>
          <h4>{t("View size")}</h4>
        </div>
        <div className="zval">
          {stop !== 2 ? (
            <button
              className="ghostbtn"
              onClick={() => {
                setStop(2);
                applyTitlebarVar(2);
                void setViewSize(2);
              }}
            >
              {t("Reset to default")}
            </button>
          ) : null}
          <b>{ZOOM_STOPS[stop]}%</b>
        </div>
      </div>
      <div className="zrow">
        <input
          type="range"
          min={0}
          max={ZOOM_STOPS.length - 1}
          step={1}
          value={stop}
          onChange={(e) => setStop(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          aria-label={t("View size")}
        />
        <div className="zticks">
          {ZOOM_STOPS.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function HardwareAccelerationCard() {
  const settings = hardwareAccelerationSettings();
  const [preference, setPreference] = useState<HardwareAccelerationPreference | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!settings) return;
    void settings.get().then(setPreference).catch(() => setError(t("Could not load settings.")));
  }, [settings]);

  if (!settings) return null;

  const toggle = async () => {
    if (!preference) return;
    setSaving(true);
    setError("");
    try {
      setPreference(await settings.set(!preference.enabled));
    } catch {
      setError(t("Could not save."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="set-card">
      <div className="row2">
        <div>
          <h4>{t("Hardware acceleration")}</h4>
          {preference?.autoFallback ? (
            <p>{t("Turned off automatically after a desktop compatibility issue. You can turn it back on.")}</p>
          ) : null}
          <p>{t("Changes take effect when you restart Alt Theory.")}</p>
          {error ? <p role="alert">{error}</p> : null}
        </div>
        <button
          className={`toggle${preference?.enabled ? " on" : ""}`}
          aria-label={t("Hardware acceleration")}
          aria-pressed={preference?.enabled ?? false}
          disabled={!preference || saving}
          onClick={() => void toggle()}
        />
      </div>
    </div>
  );
}

function LocalHistoryCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void getLocalHistorySettings().then((settings) => setEnabled(settings.searchExternalHistory))
      .catch(() => setError(t("Could not load settings.")));
  }, []);
  async function toggle() {
    setSaving(true);
    setError("");
    try { setEnabled((await setLocalHistorySettings(!enabled)).searchExternalHistory); }
    catch { setError(t("Could not save.")); }
    finally { setSaving(false); }
  }
  const label = t("Search other apps’ local conversations");
  return <div className="set-card"><div className="row2">
    <div><h4>{label}</h4>{error && <p role="alert">{error}</p>}</div>
    <button className={`toggle${enabled ? " on" : ""}`} aria-label={label} aria-pressed={enabled ?? false}
      disabled={enabled === null || saving} onClick={() => void toggle()} />
  </div></div>;
}

function GeneralPanel() {
  const shell = useShell();
  return (
    <div className="set-panel">
      <h2>{t("General")}</h2>
      <p className="sub">{t("App behavior and appearance.")}</p>
      <LanguageCard />
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Dark appearance")}</h4>
          </div>
          <button
            className={`toggle${shell.darkMode ? " on" : ""}`}
            aria-pressed={shell.darkMode}
            onClick={() => shell.setDarkMode(!shell.darkMode)}
          />
        </div>
      </div>
      <ViewSizeCard />
      <HardwareAccelerationCard />
      <LocalHistoryCard />
      <div className="set-card">
        <h4 className="card-title">{t("Conversation steps")}</h4>
        <div className="row2 setting-row">
          <div>
            <h4>{t("Expand thinking")}</h4>
          </div>
          <button
            className={`toggle${shell.thinkingExpanded ? " on" : ""}`}
            aria-label={t("Expand thinking")}
            aria-pressed={shell.thinkingExpanded}
            onClick={() => shell.setThinkingExpanded(!shell.thinkingExpanded)}
          />
        </div>
        <div className="row2 setting-row">
          <div>
            <h4>{t("Tool steps")}</h4>
            <p>{t("Shown expanded by default. When off, steps fold after a turn ends; you can still open one.")}</p>
          </div>
          <button
            className={`toggle${shell.processExpanded ? " on" : ""}`}
            aria-label={t("Tool steps")}
            aria-pressed={shell.processExpanded}
            onClick={() => shell.setProcessExpanded(!shell.processExpanded)}
          />
        </div>
      </div>
      <AutoWorkspaceCard />
      <DefaultPermissionCard />
      <HelperModelCard />
      <CommandAllowlistCard />
      <RuntimeCards />
    </div>
  );
}

/** When a list click opens another workspace (owner 2026-11-26). */
function AutoWorkspaceCard() {
  const app = useApp();
  return (
    <div className="set-card">
      <div className="row2">
        <div>
          <h4>{t("New desk")}</h4>
          <p>{t("Cmd/Ctrl+click always opens one.")}</p>
        </div>
        <MenuSelect
          ariaLabel={t("New desk")}
          value={app.autoWorkspace}
          options={[
            { value: "always", label: t("Every conversation") },
            { value: "family", label: t("Across families") },
            { value: "project", label: t("Across projects") },
            { value: "never", label: t("Never automatically") },
          ]}
          onChange={(value) => app.setAutoWorkspace(value as typeof app.autoWorkspace)}
        />
      </div>
    </div>
  );
}

function LanguageCard() {
  const [lang, setLang] = useState<LangSettingValue>("auto");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    getLangSetting()
      .then(({ lang: value }) => {
        if (alive) setLang(value ?? "auto");
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const persist = (next: LangSettingValue) => {
    setLang(next);
    // t() is initialized once before render, so a language change takes
    // effect via a full reload — cheap for a local app, and it keeps the
    // rest of the code free of re-render plumbing.
    void saveLangSetting(next)
      .then(() => window.location.reload())
      .catch(() => {});
  };

  return (
    <div className="set-card">
      <div className="row2">
        <div>
          <h4>{t("Language")}</h4>
          <p>
            {t(
              "Auto follows your system language.",
            )}
          </p>
        </div>
        <MenuSelect
          ariaLabel={t("Language")}
          value={lang}
          disabled={!loaded}
          options={[
            { value: "auto", label: t("Auto (system)") },
            { value: "en", label: "English" },
            { value: "zh-Hans", label: "简体中文" },
            { value: "zh-Hant-HK", label: "繁體中文（香港）" },
          ]}
          onChange={(value) => persist(value as LangSettingValue)}
        />
      </div>
    </div>
  );
}

function DefaultPermissionCard() {
  const app = useApp();
  const reviewer = useApprovalReviewer();
  const [permission, setPermission] = useState<Permission | null>(null);

  useEffect(() => {
    let alive = true;
    getDefaultPermission()
      .then(({ permission: value }) => {
        if (alive) setPermission(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const persist = (next: Permission) => {
    setPermission(next);
    // The new-conversation draft starts with the new default too.
    updateDraft(NEW_DRAFT, (draft) => ({
      ...draft,
      settings: {
        ...draft.settings,
        mode: next === "read-only" ? "read-only" : "work",
        fullAccess: next === "full",
        smartApproval: next === "smart",
      },
    }));
    void saveDefaultPermission(next).catch(() => {});
  };

  return (
    <div className="set-card">
      <div className="row2">
        <div>
          <h4>{t("New conversations start with")}</h4>
          <p>
            {t("Each conversation can choose its own permission.")}
          </p>
        </div>
        <MenuSelect
          ariaLabel={t("New conversations start with")}
          value={permission ?? "ask"}
          disabled={permission === null}
          options={PERMISSIONS.map((value) => ({ value, label: PERMISSION_LABEL[value]() }))}
          onChange={(value) => {
            const next = value as Permission;
            if (next !== "full") {
              persist(next);
              return;
            }
            // Full as the default is confirmed once, here (owner 2026-09-25).
            app.requestConfirm({
              message: t("Start every new conversation with full access?"),
              details: fullAccessConsequences(),
              confirmLabel: t("Use full access by default"),
              onConfirm: () => persist("full"),
            });
          }}
        />
      </div>
      {reviewer ? (
        <div className="row2" style={{ marginTop: "var(--space-control)" }}>
          <div>
            <h4>{t("All approval modes (advanced)")}</h4>
            <p>{t("Adds strict smart approval to the permission menu: the reviewer also checks every command beyond simple reads.")}</p>
          </div>
          <button
            className={`toggle${reviewer.showAllModes ? " on" : ""}`}
            aria-pressed={reviewer.showAllModes}
            aria-label={t("All approval modes (advanced)")}
            onClick={() => setShowAllApprovalModes(!reviewer.showAllModes)}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Command prefixes that skip approval (smart-approval plan, ruling A). */
function CommandAllowlistCard() {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getCommandAllowlist()
      .then(({ prefixes }) => {
        if (alive) setText(prefixes.join("\n"));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // The route did not answer: no card.
  if (text === null) return null;
  return (
    <div className="set-card">
      <h4>{t("Commands that run without asking")}</h4>
      <p>
        {t("One per line. Protected actions may still need approval.")}
      </p>
      <textarea
        className="set-lines"
        rows={4}
        spellCheck={false}
        placeholder={"npm test\npython scripts/"}
        aria-label={t("Commands that run without asking")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          void saveCommandAllowlist(text.split("\n"))
            .then(({ prefixes }) => setText(prefixes.join("\n")))
            .catch(() => {});
        }}
      />
    </div>
  );
}

function RuntimeCards() {
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getRuntimeSettings>> | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void getRuntimeSettings()
      .then((value) => { if (alive) setSettings(value); })
      .catch(() => {})
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);

  const persist = async (patch: Partial<NonNullable<typeof settings>>) => {
    if (!settings || saving) return;
    const previous = settings;
    const next = { ...settings, ...patch };
    setSettings(next);
    setSaving(true);
    setError("");
    try {
      await saveRuntimeSettings(next);
      window.location.reload();
    } catch (reason) {
      setSettings(previous);
      setError(reason instanceof Error ? reason.message : t("Could not save agent behavior settings."));
      setSaving(false);
    }
  };

  if (loaded && !settings) return null;
  return (
    <>
      {settings?.mode === "native-pi" ? (
        <div className="set-card">
          <div className="row2">
            <div>
              <h4>{t("Native Pi: scan Alt Theory bundled skills")}</h4>
              <p>{t("Include Alt Theory's bundled skills.")}</p>
            </div>
            <button
              className={`toggle${settings.nativePiScanAltSkills ? " on" : ""}`}
              aria-pressed={settings.nativePiScanAltSkills}
              disabled={saving}
              onClick={() => void persist({ nativePiScanAltSkills: !settings.nativePiScanAltSkills })}
            />
          </div>
        </div>
      ) : null}
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Agent behavior")}</h4>
            <p>{t("Native Pi does not load Alt's roles, Soul, or knowledge base.")}</p>
          </div>
          <MenuSelect
            ariaLabel={t("Agent behavior")}
            value={settings?.mode ?? "alt-theory"}
            disabled={!loaded || saving}
            options={[
              { value: "alt-theory", label: "Alt Theory" },
              { value: "native-pi", label: "Native Pi" },
            ]}
            onChange={(value) => void persist({ mode: value as "alt-theory" | "native-pi" })}
          />
        </div>
        {error ? <p className="danger" role="alert">{error}</p> : null}
      </div>
    </>
  );
}

function useChainModelOptions(inheritLabel: () => string) {
  const [models, setModels] = useState<Array<{ value: string; label: string }>>([]);
  useEffect(() => {
    let alive = true;
    listConfigProviders()
      .then((providers) => {
        if (!alive) return;
        setModels(
          providers.providers.flatMap((provider) =>
            provider.models.map((model) => ({
              value: `${provider.name}/${model.id}`,
              label: `${provider.name} / ${model.name || model.id}`,
            })),
          ),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return useMemo(() => [{ value: "inherit", label: inheritLabel() }, ...models], [models, inheritLabel]);
}

const conversationModel = () => t("This conversation's model");

/**
 * Unified helper model (v2.4): one lightweight model serves smart approval,
 * auto-naming, compaction summary, and approval command explanations.
 * Only smart approval and compaction expose optional overrides under a collapsed disclosure.
 */
function HelperModelCard() {
  const [settings, setSettings] = useState<HelperModelSettings | null>(null);
  const [recommendations, setRecommendations] = useState<ReviewerRecommendations | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const models = useChainModelOptions(conversationModel);
  const concreteModels = useMemo(() => models.filter((option) => option.value !== "inherit"), [models]);

  useEffect(() => {
    let alive = true;
    void getHelperModelSettings()
      .then((value) => {
        if (!alive) return;
        setSettings(value);
        syncApprovalReviewerFromHelper(value);
      })
      .catch(() => alive && setError(t("Could not load helper model settings.")));
    void getReviewerRecommendations()
      .then((value) => alive && setRecommendations(value))
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!settings) {
    return error ? <div className="set-card"><p role="alert">{error}</p></div> : null;
  }

  const persist = (patch: Parameters<typeof saveHelperModelSettings>[0]) => {
    setSaving(true);
    setError("");
    void saveHelperModelSettings(patch)
      .then((next) => {
        setSettings(next);
        syncApprovalReviewerFromHelper(next);
      })
      .catch(() => setError(t("Could not save.")))
      .finally(() => setSaving(false));
  };

  const offered = (recommendations?.models ?? []).map((entry) => {
    const ids = [entry.modelId, ...(entry.aliases ?? [])].map((id) => id.toLowerCase());
    const match = concreteModels.find((option) => ids.includes(option.value.split("/").slice(1).join("/").toLowerCase()));
    return { ...entry, ref: match ? `${match.value}:${entry.thinking}` : null, label: match?.label ?? entry.modelId };
  });

  const firstSuggestedRef = offered.find((entry) => entry.ref)?.ref ?? concreteModels[0]?.value ?? "inherit:low";
  const overrideCount =
    (settings.reviewerOverride ? 1 : 0) + (settings.compactionMode !== "helper" ? 1 : 0);

  const compactionValue =
    settings.compactionMode === "helper"
      ? "__helper__"
      : settings.compactionMode === "main"
        ? "__main__"
        : settings.compactionModel
          ? `${settings.compactionModel.provider}/${settings.compactionModel.modelId}`
          : "__helper__";
  const compactionOptions = [
    { value: "__helper__", label: t("Follow helper model") },
    { value: "__main__", label: t("Follow conversation model") },
    ...concreteModels,
    ...(compactionValue !== "__helper__" &&
    compactionValue !== "__main__" &&
    !concreteModels.some((option) => option.value === compactionValue)
      ? [{ value: compactionValue, label: compactionValue }]
      : []),
  ];

  return (
    <div className="set-card" id="approval-reviewer" tabIndex={-1}>
      <div className="row2">
        <div>
          <h4>{t("Helper model")}</h4>
          <p>{t("Used for smart approval, conversation naming, compaction, and command explanations. Pick a fast, inexpensive model.")}</p>
        </div>
        <MenuSelect
          ariaLabel={t("Helper model")}
          value={settings.helperModel ? "custom" : "auto"}
          disabled={saving}
          options={[
            { value: "auto", label: t("Auto") },
            { value: "custom", label: t("Choose model") },
          ]}
          onChange={(value) =>
            persist({
              helperModel: value === "auto" ? null : { model: firstSuggestedRef, fallbackModels: [] },
            })
          }
        />
      </div>

      {settings.helperModel ? (
        <div style={{ marginTop: "var(--space-control)" }}>
          <ModelChainFields
            chain={settings.helperModel}
            models={models}
            onChange={(next) => persist({ helperModel: next })}
          />
        </div>
      ) : null}

      {offered.length ? (
        <div className="fine reviewer-recs">
          <span>
            {t("Recommended helper models (list updated {date}):", { date: recommendations?.updatedAt ?? "" })}
          </span>
          {offered.map((entry) => (
            <span key={`${entry.modelId}:${entry.thinking}`} className="reviewer-rec">
              {entry.label} · {t(entry.thinking)}
              {" "}({entry.tag === "preferred" ? t("preferred") : t("faster")})
              {entry.ref ? (
                settings.helperModel?.model === entry.ref ? (
                  <i className="ph ph-check" aria-label={t("In use")} />
                ) : (
                  <button
                    className="ghostbtn"
                    onClick={() => persist({ helperModel: { model: entry.ref!, fallbackModels: settings.helperModel?.fallbackModels ?? [] } })}
                  >
                    {t("Use")}
                  </button>
                )
              ) : (
                <em> — {t("not set up on this computer")}</em>
              )}
            </span>
          ))}
        </div>
      ) : null}

      <details className="helper-overrides" style={{ marginTop: "var(--space-block)", paddingTop: "var(--space-tight)", borderTop: "1px solid var(--hairline)" }}>
        <summary className="helper-overrides-summary">
          <span>{t("Override by task")}</span>
          {overrideCount > 0 ? (
            <span className="fine"> · {t("{count} overridden", { count: overrideCount })}</span>
          ) : null}
        </summary>

        <div className="helper-overrides-body">
          <div className="row2" style={{ marginTop: "var(--space-control)" }}>
            <div>
              <h4>{t("Smart approval")}</h4>
              <p>{t("Defaults to the helper model.")}</p>
            </div>
            <MenuSelect
              ariaLabel={t("Smart approval")}
              value={settings.reviewerOverride ? "custom" : "helper"}
              disabled={saving}
              options={[
                { value: "helper", label: t("Follow helper model") },
                { value: "custom", label: t("Choose models") },
              ]}
              onChange={(value) =>
                persist({
                  reviewerOverride:
                    value === "helper"
                      ? null
                      : { model: settings.helperModel?.model ?? firstSuggestedRef, fallbackModels: [] },
                })
              }
            />
          </div>
          {settings.reviewerOverride ? (
            <div style={{ marginTop: "var(--space-tight)" }}>
              <ModelChainFields
                chain={settings.reviewerOverride}
                models={models}
                onChange={(next) => persist({ reviewerOverride: next })}
              />
            </div>
          ) : null}

          <div className="row2" id="compaction-model" tabIndex={-1} style={{ marginTop: "var(--space-control)" }}>
            <div>
              <h4>{t("Compaction summary")}</h4>
              <p>{t("Model used when compacting a long conversation.")}</p>
            </div>
            <MenuSelect
              ariaLabel={t("Compaction summary")}
              value={compactionValue}
              disabled={saving}
              options={compactionOptions}
              onChange={(next) => {
                if (next === "__helper__") {
                  persist({ compactionMode: "helper" as CompactionMode, compactionModel: null });
                } else if (next === "__main__") {
                  persist({ compactionMode: "main" as CompactionMode, compactionModel: null });
                } else {
                  const slash = next.indexOf("/");
                  if (slash > 0) {
                    persist({
                      compactionMode: "custom" as CompactionMode,
                      compactionModel: { provider: next.slice(0, slash), modelId: next.slice(slash + 1) },
                    });
                  }
                }
              }}
            />
          </div>
        </div>
      </details>

      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

function defaultSkillDirLabel(path: string): string {
  const norm = path.replace(/\\/g, "/").toLowerCase();
  if (norm.endsWith("/.agents/skills")) return t("Shared skills folder");
  if (norm.includes("/pi-agent/skills")) return t("Alt Theory skills folder");
  return folderLabel(path);
}

function ExternalAgentSkillCard() {
  const native = externalAgentSkill();
  const [destinations, setDestinations] = useState<ExternalAgentSkillDestination[]>([]);
  const [selected, setSelected] = useState("agents");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!native) return;
    let active = true;
    void native.list().then(
      (items) => { if (active) setDestinations(items); },
      () => { if (active) setError(t("Could not load skill folders.")); },
    );
    return () => { active = false; };
  }, [native]);
  if (!native) return null;

  const target = destinations.find((item) => item.id === selected);
  async function install() {
    if (!native || !target || busy) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const result = await native.install(target.id);
      setDestinations((items) => items.map((item) => item.id === result.id ? result : item));
      setSaved(result.path);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="set-card">
      <div className="row2 set-card-head">
        <div>
          <h4>{t("For other agents")}</h4>
          <p>{t("Install the Drive Alt Theory skill so other agents can read and continue conversations.")}</p>
        </div>
        <div className="set-card-actions">
          <MenuSelect
            value={target?.id ?? ""}
            options={destinations.map((item) => ({ value: item.id, label: item.label, detail: item.path }))}
            onChange={(id) => { setSelected(id); setSaved(null); setError(null); }}
            ariaLabel={t("Skill destination")}
            disabled={busy || !destinations.length}
          />
          <button className="flat" disabled={busy || !target} onClick={() => void install()}>
            {busy ? t("Installing…") : target?.installed ? t("Update skill") : t("Install skill")}
          </button>
        </div>
      </div>
      {saved ? <p className="fine" role="status">{t("Skill saved to {path}", { path: saved })}</p> : null}
      {error ? <p className="fine danger" role="alert">{t("Skill installation failed.")} {error}</p> : null}
    </div>
  );
}

function SkillsPanel({
  onOpenFile,
  activeFilePath,
  onCloseFileIf,
}: {
  onOpenFile: (file: SettingsEditorFile, mode?: PreviewMode) => void;
  activeFilePath: string | null;
  onCloseFileIf: (path: string, folderPrefix?: string) => void;
}) {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const [dirs, setDirs] = useState<AssetDirs | null>(null);
  const [notice, setNotice] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<ScannedSkillFolderCandidate[] | null>(null);
  const [newPromptName, setNewPromptName] = useState("");
  const [creatingPrompt, setCreatingPrompt] = useState(false);
  const [skillFilter, setSkillFilter] = useState("");
  const [expandedSkills, setExpandedSkills] = useState<Set<string>>(new Set());

  useEffect(() => { void getAssetDirs().then(setDirs).catch((error) => setNotice(String(error))); }, []);

  const saveSkillDirs = async (paths: string[]) => {
    try {
      const saved = await saveAssetDirs({ skillDirs: paths });
      setDirs((current) => current ? { ...current, extraSkillDirs: saved.extraSkillDirs } : current);
      setScanned((cur) => cur ? cur.filter((c) => !saved.extraSkillDirs.includes(c.path)) : cur);
      await app.refreshDiscovery();
      setNotice("");
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };

  const savePromptDirs = async (paths: string[]) => {
    try {
      const saved = await saveAssetDirs({ promptDirs: paths });
      setDirs((current) => current ? { ...current, extraPromptDirs: saved.extraPromptDirs ?? [] } : current);
      await app.refreshDiscovery();
      setNotice("");
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };

  const runScan = async () => {
    setScanning(true);
    setNotice("");
    try {
      setScanned(await scanSkillFolders());
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setScanning(false);
    }
  };

  const handleCreatePrompt = async () => {
    const name = newPromptName.trim();
    if (!name) return;
    try {
      const res = await createPrompt({ name, content: "", pinToSteer: true });
      setNewPromptName("");
      setCreatingPrompt(false);
      await Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]);
      setNotice("");
      if (res.prompt?.path) {
        onOpenFile(
          {
            key: `prompt:${res.prompt.path}`,
            title: res.prompt.name,
            absolutePath: res.prompt.path,
            refreshDiscoveryOnSave: true,
          },
          "edit",
        );
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const handleImportPromptFiles = async () => {
    const picked = await pickFiles(t("Import .md/.txt"));
    if (!picked.length) return;
    try {
      for (const filePath of picked) {
        await importPromptFileApi({ sourcePath: filePath, pinToSteer: true });
      }
      await Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]);
      setNotice("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const prompts = app.discovery?.prompts ?? [];
  const skills = app.discovery?.skills ?? [];
  const skillQuery = skillFilter.trim().toLowerCase();
  const visibleSkills = useMemo(() => {
    if (!skillQuery) return skills;
    return skills.filter((skill) => {
      if (
        skill.name.toLowerCase().includes(skillQuery) ||
        (skill.displayName ?? "").toLowerCase().includes(skillQuery) ||
        (skill.description ?? "").toLowerCase().includes(skillQuery)
      ) {
        return true;
      }
      return (skill.files ?? []).some((f) => f.relativePath.toLowerCase().includes(skillQuery));
    });
  }, [skills, skillQuery]);

  const toggleSkillExpand = (key: string) => {
    setExpandedSkills((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="set-panel">
      <h2>{t("Skills & Prompts")}</h2>
      <p className="sub">
        {t("Skills provide reusable procedures; prompts are saved text snippets you can send with one click.")}
      </p>
      {notice ? <p className="sub danger">{notice}</p> : null}

      {/* Card 1: Skills (folders + scanned list with click-to-edit + overlap rule) */}
      <div className="set-card">
        <div className="row2 set-card-head">
          <div>
            <h4>{t("Skills")}</h4>
            <p>{t("Click any scanned skill below to view or edit it on the right.")}</p>
          </div>
          <div className="set-card-actions">
            <button className="flat" disabled={scanning} onClick={() => void runScan()}>
              <i className="ph ph-magnifying-glass" /> {scanning ? t("Scanning…") : t("Scan this computer")}
            </button>
            <button
              className="flat"
              disabled={!dirs}
              onClick={() =>
                void pickDirectory(t("Add skill folder")).then((path) => {
                  if (path && dirs) void saveSkillDirs([...dirs.extraSkillDirs, path]);
                })
              }
            >
              <i className="ph ph-folder-plus" /> {t("Add skill folder")}
            </button>
          </div>
        </div>

        {(dirs?.defaultSkillDirs ?? []).map((path) => (
          <div className="folder-row" key={path}>
            <i className="ph ph-folder" aria-hidden="true" />
            <div className="grow">
              <div className="nm">
                {defaultSkillDirLabel(path)} <span className="sub">({t("Default")})</span>
              </div>
              <div className="path">{path}</div>
            </div>
            <button className="flat" onClick={() => void revealPath(path)}>{t("Reveal")}</button>
          </div>
        ))}
        {dirs?.extraSkillDirs.map((path) => (
          <div className="folder-row" key={path}>
            <i className="ph ph-folder" aria-hidden="true" />
            <div className="grow"><div className="nm">{folderLabel(path)}</div><div className="path">{path}</div></div>
            <button
              className="icon-x"
              aria-label={t("Remove")}
              onClick={() => void saveSkillDirs(dirs.extraSkillDirs.filter((entry) => entry !== path))}
            >
              <i className="ph ph-x" />
            </button>
          </div>
        ))}
        {scanned !== null ? (
          <div className="set-card-sub">
            {scanned.length === 0 ? (
              <p className="fine">{t("No additional skill folders found in common locations.")}</p>
            ) : (
              <>
                <p className="fine">{t("Found skill folders on this computer — choose any you want to add:")}</p>
                {scanned.map((cand) => (
                  <div className="folder-row" key={cand.path}>
                    <i className="ph ph-folder-plus" aria-hidden="true" />
                    <div className="grow">
                      <div className="nm">{cand.label} ({cand.skillCount})</div>
                      <div className="path">{cand.sampleNames.join(", ")} · {cand.path}</div>
                    </div>
                    <button
                      className="flat"
                      disabled={!dirs}
                      onClick={() => dirs && void saveSkillDirs([...dirs.extraSkillDirs, cand.path])}
                    >
                      {t("Add")}
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        ) : null}

        <details className="set-card-sub scanned-skills-details">
          <summary className="scanned-skills-summary">
            <span className="scanned-skills-lead">
              <i className="ph ph-caret-right scanned-caret" aria-hidden="true" />
              <span>{t("Scanned skills ({count})", { count: skills.length })}</span>
            </span>
            <span className="fine">{t("Browse, open folder, or remove personal skills")}</span>
          </summary>
          <div className="scanned-skills-list">
            {skills.length > 6 ? (
              <input
                type="text"
                className="scanned-skills-filter"
                value={skillFilter}
                placeholder={t("Filter skills…")}
                onChange={(e) => setSkillFilter(e.target.value)}
              />
            ) : null}
            {visibleSkills.length === 0 ? (
              <p className="fine">{skills.length === 0 ? t("No skills scanned yet.") : t("No matching skills.")}</p>
            ) : (
              visibleSkills.map((skill) => {
                const skillKey = `${skill.source ?? "s"}:${skill.path ?? skill.name}`;
                const bundled = skill.source === "alt-theory";
                const targetFolder = skill.folderPath || skill.path || "";
                const files = skill.files ?? [];
                const multiFile = files.length > 1;
                const expanded = expandedSkills.has(skillKey);
                const isActive = Boolean(skill.path && activeFilePath === skill.path);
                return (
                  <div key={skillKey}>
                    <div
                      className={`folder-row settings-clickable-row${isActive ? " active" : ""}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (skill.path) {
                          onOpenFile({
                            key: `skill:${skill.path}`,
                            title: skill.displayName || skill.name,
                            absolutePath: skill.path,
                            refreshDiscoveryOnSave: true,
                            readOnly: bundled,
                          });
                        }
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === "Enter" || e.key === " ") && skill.path) {
                          e.preventDefault();
                          onOpenFile({
                            key: `skill:${skill.path}`,
                            title: skill.displayName || skill.name,
                            absolutePath: skill.path,
                            refreshDiscoveryOnSave: true,
                            readOnly: bundled,
                          });
                        }
                      }}
                    >
                      {multiFile ? (
                        <button
                          type="button"
                          className="icon-x"
                          aria-label={expanded ? t("Collapse") : t("Expand")}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSkillExpand(skillKey);
                          }}
                        >
                          <i className={`ph ${expanded ? "ph-caret-down" : "ph-caret-right"}`} aria-hidden="true" />
                        </button>
                      ) : (
                        <i className="ph ph-sparkle" aria-hidden="true" />
                      )}
                      <div className="grow">
                        <div className="nm">
                          {skill.displayName || skill.name}{" "}
                          <span className="sub">
                            ({bundled ? t("Built-in") : skill.sourceLabel || t("Personal")})
                            {multiFile ? ` · ${t("{count} files", { count: files.length })}` : ""}
                          </span>
                        </div>
                        {skill.description ? <div className="path">{skill.description}</div> : null}
                      </div>
                      {targetFolder ? (
                        <button
                          className="flat"
                          onClick={(e) => {
                            e.stopPropagation();
                            void revealPath(targetFolder);
                          }}
                        >
                          {t("Reveal")}
                        </button>
                      ) : null}
                      {!bundled && skill.path && desktopFiles()?.trashSkill ? (
                        <button
                          className="flat danger"
                          onClick={(e) => {
                            e.stopPropagation();
                            const skillPath = skill.path!;
                            const folderPath = skill.folderPath || skillPath;
                            app.requestConfirm({
                              message: t("Move this skill folder to Trash?"),
                              details: [skill.displayName || skill.name, folderPath],
                              confirmLabel: t("Move to Trash"),
                              cancelLabel: t("Cancel"),
                              onConfirm: () => {
                                void desktopFiles()
                                  ?.trashSkill?.(skillPath)
                                  .then(() => {
                                    onCloseFileIf(skillPath, skill.folderPath);
                                    if (app.presetButtons.includes(skill.name)) {
                                      app.setPresetButtons(app.presetButtons.filter((id) => id !== skill.name));
                                    }
                                    return app.refreshDiscovery();
                                  })
                                  .catch((reason) => setNotice(reason instanceof Error ? reason.message : String(reason)));
                              },
                            });
                          }}
                        >
                          {t("Move to Trash")}
                        </button>
                      ) : null}
                    </div>
                    {multiFile && expanded ? (
                      <div className="settings-subfiles">
                        {files.map((file) => (
                          <button
                            key={file.path}
                            type="button"
                            className={`settings-subfile-btn${activeFilePath === file.path ? " active" : ""}`}
                            onClick={() =>
                              onOpenFile({
                                key: `skillfile:${file.path}`,
                                title: `${skill.displayName || skill.name} / ${file.relativePath}`,
                                absolutePath: file.path,
                                refreshDiscoveryOnSave: true,
                                readOnly: bundled,
                              })
                            }
                          >
                            <i className="ph ph-file-text" aria-hidden="true" />
                            <span>{file.relativePath}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </details>

        <SkillPrecedenceRow />
      </div>

      <ExternalAgentSkillCard />

      {/* Card 2: Prompts (actions + prompt folders + collapsible saved prompts) */}
      <div className="set-card">
        <div className="row2 set-card-head">
          <div>
            <h4>{t("Prompts")}</h4>
            <p>{t("Saved text snippets you can send from Steer or with /name.")}</p>
          </div>
          <div className="set-card-actions">
            <button className="flat" onClick={() => setCreatingPrompt((v) => !v)}>
              <i className="ph ph-plus" /> {t("New prompt")}
            </button>
            <button className="flat" onClick={() => void handleImportPromptFiles()}>
              <i className="ph ph-file-arrow-up" /> {t("Import .md/.txt")}
            </button>
            <button
              className="flat"
              disabled={!dirs}
              onClick={() =>
                void pickDirectory(t("Add prompt folder")).then((path) => {
                  if (path && dirs) void savePromptDirs([...(dirs.extraPromptDirs ?? []), path]);
                })
              }
            >
              <i className="ph ph-folder-plus" /> {t("Add prompt folder")}
            </button>
          </div>
        </div>

        {creatingPrompt ? (
          <div className="row2" style={{ marginTop: 8 }}>
            <input
              type="text"
              className="grow"
              value={newPromptName}
              placeholder={t("Prompt name (also its /command name)")}
              onChange={(e) => setNewPromptName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleCreatePrompt(); }}
              autoFocus
            />
            <button className="flat" onClick={() => void handleCreatePrompt()}>{t("Create")}</button>
          </div>
        ) : null}

        {dirs?.userPromptsDir ? (
          <div className="folder-row">
            <i className="ph ph-folder" aria-hidden="true" />
            <div className="grow">
              <div className="nm">{t("My prompts (default)")}</div>
              <div className="path">{dirs.userPromptsDir}</div>
            </div>
            <button className="flat" onClick={() => void revealPath(dirs.userPromptsDir!)}>
              {t("Reveal")}
            </button>
          </div>
        ) : null}
        {(dirs?.extraPromptDirs ?? []).map((path) => (
          <div className="folder-row" key={path}>
            <i className="ph ph-folder" aria-hidden="true" />
            <div className="grow"><div className="nm">{folderLabel(path)}</div><div className="path">{path}</div></div>
            <button
              className="icon-x"
              aria-label={t("Remove")}
              onClick={() => void savePromptDirs((dirs?.extraPromptDirs ?? []).filter((entry) => entry !== path))}
            >
              <i className="ph ph-x" />
            </button>
          </div>
        ))}

        {prompts.length === 0 ? (
          <p className="fine set-card-sub">
            {t("No saved prompts yet. Save one from any message, bookmark, or drop a .md file onto the Steer bar.")}
          </p>
        ) : (
          <details className="set-card-sub scanned-skills-details" open>
            <summary className="scanned-skills-summary">
              <span className="scanned-skills-lead">
                <i className="ph ph-caret-right scanned-caret" aria-hidden="true" />
                <span>{t("Saved prompts ({count})", { count: prompts.length })}</span>
              </span>
              <span className="fine">{t("Click a prompt to read or edit")}</span>
            </summary>
            <div className="scanned-skills-list">
              {prompts.map((prompt) => {
                const pinned = app.presetButtons.includes(prompt.id);
                const isActive = activeFilePath === prompt.path;
                return (
                  <div
                    className={`folder-row settings-clickable-row${isActive ? " active" : ""}`}
                    key={prompt.path}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      onOpenFile({
                        key: `prompt:${prompt.path}`,
                        title: prompt.name,
                        absolutePath: prompt.path,
                        refreshDiscoveryOnSave: true,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenFile({
                          key: `prompt:${prompt.path}`,
                          title: prompt.name,
                          absolutePath: prompt.path,
                          refreshDiscoveryOnSave: true,
                        });
                      }
                    }}
                  >
                    <i className="ph ph-chat-centered-text" aria-hidden="true" />
                    <div className="grow">
                      <div className="nm">{prompt.name}</div>
                      <div className="path">{prompt.description || prompt.path}</div>
                    </div>
                    <button
                      className="flat"
                      onClick={(e) => {
                        e.stopPropagation();
                        app.setPresetButtons(
                          pinned
                            ? app.presetButtons.filter((id) => id !== prompt.id)
                            : [...app.presetButtons, prompt.id],
                        );
                      }}
                    >
                      {pinned ? t("Unpin from Steer") : t("Pin to Steer")}
                    </button>
                    <button
                      className="flat"
                      onClick={(e) => {
                        e.stopPropagation();
                        const prefill = buildRefinePromptText(prompt.name, prompt.path, currentLang().startsWith("zh"));
                        prefillIndependentChat(
                          {
                            openApp: shell.openApp,
                            startNewSession: main.startNewSession,
                            requestConfirm: app.requestConfirm,
                          },
                          prefill,
                        );
                      }}
                    >
                      {t("Ask Alt to refine")}
                    </button>
                    {prompt.source === "user-prompts" ? (
                      <button
                        className="icon-x"
                        aria-label={t("Move to Trash")}
                        onClick={(e) => {
                          e.stopPropagation();
                          void trashPromptApi(prompt.path)
                            .then(() => {
                              onCloseFileIf(prompt.path);
                              return Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]);
                            })
                            .catch((error) => setNotice(error instanceof Error ? error.message : String(error)));
                        }}
                      >
                        <i className="ph ph-trash" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function SkillPrecedenceRow() {
  const [value, setValue] = useState<SkillPrecedence>("prefer-bundled");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void getSkillPrecedence()
      .then((r) => {
        if (alive) setValue(r.precedence);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="set-card-sub">
      <div className="row2">
        <div>
          <h4>{t("When two skills overlap")}</h4>
        </div>
        <MenuSelect
          ariaLabel={t("Skill precedence")}
          value={value}
          disabled={!loaded}
          options={[
            { value: "prefer-bundled", label: t("Prefer Alt Theory's") },
            { value: "prefer-user", label: t("Prefer the ones I installed") },
            { value: "ask", label: t("Ask me each time") },
          ]}
          onChange={(next) => {
            setValue(next as SkillPrecedence);
            void saveSkillPrecedence(next as SkillPrecedence).catch(() => {});
          }}
        />
      </div>
    </div>
  );
}

function RoleKbPanel({
  onOpenFile,
  activeFilePath,
}: {
  onOpenFile: (file: SettingsEditorFile, mode?: PreviewMode) => void;
  activeFilePath: string | null;
}) {
  const app = useApp();
  const [dirs, setDirs] = useState<AssetDirs | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let alive = true;
    getAssetDirs()
      .then((value) => {
        if (alive) setDirs(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const roles = app.discovery?.rolePresets ?? [];
  const kbDomains = (app.discovery?.kbDomains ?? []).filter(
    (d) => d.slug !== "none" && d.slug !== "all",
  );

  const addRoleFile = () => {
    void pickFiles("Full path of the role file (.md) to add:").then(
      async (paths) => {
        for (const path of paths) {
          try {
            const result = await uploadRolePreset(path);
            setNotice(t("Added role \"{name}\".", { name: result.slug }));
          } catch (err) {
            setNotice(err instanceof Error ? err.message : t("Could not add role"));
          }
        }
        if (paths.length) void app.refreshDiscovery();
      },
    );
  };

  const addKbDir = () => {
    void pickDirectory("Full path of the knowledge folder to add:").then(
      async (path) => {
        if (!path || !dirs) return;
        try {
          const saved = await saveAssetDirs({
            kbDirs: [...dirs.extraKbDirs, path],
          });
          setDirs({ ...dirs, extraKbDirs: saved.extraKbDirs, missingKbDirs: saved.missingKbDirs });
          setNotice(t("Knowledge folder added."));
          void app.refreshDiscovery();
        } catch (err) {
          setNotice(err instanceof Error ? err.message : t("Could not add folder"));
        }
      },
    );
  };

  const changeKbDir = (oldDir: string) => {
    void pickDirectory("Full path of the new knowledge folder location:").then(
      async (path) => {
        if (!path || !dirs || path === oldDir) return;
        try {
          const next = dirs.extraKbDirs.map((d) => (d === oldDir ? path : d));
          const saved = await saveAssetDirs({ kbDirs: next });
          setDirs({ ...dirs, extraKbDirs: saved.extraKbDirs, missingKbDirs: saved.missingKbDirs });
          setNotice(t("Knowledge folder path updated."));
          void app.refreshDiscovery();
        } catch (err) {
          setNotice(err instanceof Error ? err.message : t("Could not update folder"));
        }
      },
    );
  };

  const removeKbDir = (dir: string) => {
    if (!dirs) return;
    void saveAssetDirs({
      kbDirs: dirs.extraKbDirs.filter((d) => d !== dir),
    }).then((saved) => {
      setDirs({ ...dirs, extraKbDirs: saved.extraKbDirs, missingKbDirs: saved.missingKbDirs });
      void app.refreshDiscovery();
    });
  };

  return (
    <div className="set-panel">
      <h2>{t("Role & knowledge")}</h2>
      <p className="sub">{t("Customize behavior for different scenarios (roles) and domain knowledge.")} {t("New conversations start with the Conceptual Theory Companion role and no knowledge base.")}</p>
      {notice ? <p className="sub">{notice}</p> : null}
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Roles")}</h4>
            {dirs ? <p className="fine"><code>{dirs.userRolePresetsDir}</code></p> : null}
          </div>
          <button className="flat" onClick={addRoleFile}>
            <i className="ph ph-file-plus" aria-hidden="true" /> {t("Add role file")}
          </button>
        </div>
        <ul className="asset-list">
          {roles.map((role) => {
            const active = Boolean(role.path && activeFilePath === role.path);
            const readOnly = role.source !== "added";
            const openRole = () => {
              if (!role.path) return;
              onOpenFile({
                key: `role:${role.path}`,
                title: role.displayName,
                absolutePath: role.path,
                refreshDiscoveryOnSave: true,
                readOnly,
              });
            };
            return (
              <li
                key={role.slug}
                className={role.path ? `asset-list-clickable${active ? " active" : ""}` : undefined}
                role={role.path ? "button" : undefined}
                tabIndex={role.path ? 0 : undefined}
                onClick={role.path ? openRole : undefined}
                onKeyDown={
                  role.path
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openRole();
                        }
                      }
                    : undefined
                }
              >
                <i className="ph ph-user-circle" aria-hidden="true" />
                <span>{role.displayName}</span>
                {role.source === "added" ? <em>{t("· added by you")}</em> : null}
                {role.path ? (
                  <span className="asset-list-hint">
                    <i className={`ph ${readOnly ? "ph-eye" : "ph-pencil-simple"}`} aria-hidden="true" />
                  </span>
                ) : null}
              </li>
            );
          })}
          {roles.length === 0 ? <li>{t("No roles found.")}</li> : null}
        </ul>
      </div>
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Knowledge sets")}</h4>
            <p>{t("Knowledge sets supplement domain knowledge. Alt consults them first.")}</p>
          </div>
          <button className="flat" onClick={addKbDir}>
            <i className="ph ph-folder-plus" aria-hidden="true" /> {t("Add knowledge folder")}
          </button>
        </div>
        <ul className="asset-list">
          {kbDomains.map((domain) => (
            <li key={domain.slug}>
              <i className="ph ph-book-open" aria-hidden="true" />
              {domain.displayName}
              {domain.source === "added" ? <em>{t("· added by you")}</em> : null}
            </li>
          ))}
        </ul>
        {dirs?.extraKbDirs.map((dir) => {
          const missing = dirs.missingKbDirs?.includes(dir) ?? false;
          return (
            <div className={`folder-row${missing ? " missing" : ""}`} key={dir}>
              <i className="ph ph-folder" aria-hidden="true" />
              <div className="grow">
                <div className="nm">
                  {folderLabel(dir)}
                  {missing ? <span className="kb-missing-tag">{t("Folder not found")}</span> : null}
                </div>
                <div className="path">{dir}</div>
              </div>
              <button
                type="button"
                className="flat"
                data-tip={t("Change path")}
                onClick={() => changeKbDir(dir)}
              >
                {t("Change path")}
              </button>
              <button
                className="icon-x"
                data-tip={t("Stop scanning this folder (the folder itself is not deleted)")}
                aria-label={t("Stop scanning this folder (the folder itself is not deleted)")}
                onClick={() => removeKbDir(dir)}
              >
                <i className="ph ph-x" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AboutPanel() {
  const { versions } = useShell();
  const [dataDir, setDataDir] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getDataFolder()
      .then((r) => alive && setDataDir(r.dataDir))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const version = versions.status?.currentVersion || __ALT_THEORY_VERSION__;
  return (
    <div className="set-panel">
      <h2>{t("About")}</h2>
      <p className="sub">Alt Theory v{version}.</p>
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Versions")}</h4>
            <p>{t("View release notes and check for updates.")}</p>
          </div>
          <Button onClick={() => versions.setOpen(true)}>{t("Versions")}</Button>
        </div>
      </div>
      {dataDir ? (
        <div className="set-card">
          <div className="row2">
            <div>
              <h4>{t("Your data folder")}</h4>
              <p>{t("Conversations and settings are stored on this machine at {dataDir}.", { dataDir })}</p>
            </div>
            <Button onClick={() => void revealPath(dataDir)}>
              <i className="ph ph-folder-open" />
              {t("Show in file manager")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FeaturePreviewPanel() {
  const previews = useFeaturePreviews();
  return (
    <div className="set-panel">
      <h2>{t("Feature preview")}</h2>
      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Lab")}</h4>
            <p>{t("Compare how models, prompts, and skills perform on real tasks.")}</p>
          </div>
          <button
            className={`toggle${previews.lab ? " on" : ""}`}
            aria-pressed={previews.lab}
            aria-label={t("Lab")}
            onClick={() => void setFeaturePreview("lab", !previews.lab)}
          />
        </div>
      </div>
    </div>
  );
}

function FeaturesPanel() {
  const main = useMainView();
  const shell = useShell();
  const [tab, setTab] = useState<"features" | "skills">("features");
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const askAlt = (question?: string) => {
    shell.openApp();
    main.askAboutAlt(question);
  };

  const filteredTips = useMemo(
    () =>
      GENERAL_TIPS.filter((tip) => {
        if (!q) return true;
        return (
          t(tip.title).toLowerCase().includes(q) ||
          productTipText(tip).toLowerCase().includes(q)
        );
      }),
    [q],
  );

  const skills = useMemo(
    () =>
      BUNDLED_SKILL_GUIDES.filter((skill) => {
        if (!q) return true;
        return (
          t(skill.label).toLowerCase().includes(q) ||
          skill.name.toLowerCase().includes(q) ||
          t(skill.summary).toLowerCase().includes(q)
        );
      }),
    [q],
  );

  return (
    <div className="set-panel help-panel">
      <h2>{t("Help center")}</h2>
      <p className="sub">{t("Browse features and built-in skills, or ask Alt directly.")}</p>

      <div className="help-ask-bar">
        <input
          type="text"
          className="help-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Filter features and skills, or type a question for Alt…")}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) askAlt(query.trim());
          }}
        />
        <Button className="help-ask" onClick={() => askAlt(query.trim() || undefined)}>
          <i className="ph ph-chats-circle" />
          {t("Ask Alt")}
        </Button>
      </div>

      <div className="set-card help-tabs-card">
        <div className="help-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "features"}
            className={`help-tab${tab === "features" ? " active" : ""}`}
            onClick={() => setTab("features")}
          >
            {t("Features & tips")} ({filteredTips.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "skills"}
            className={`help-tab${tab === "skills" ? " active" : ""}`}
            onClick={() => setTab("skills")}
          >
            {t("Built-in skills")} ({skills.length})
          </button>
        </div>

        {tab === "features" ? (
          <div className="help-list">
            {filteredTips.length === 0 ? (
              <p className="sub">{t("No matching entries. Click Ask Alt to ask directly.")}</p>
            ) : (
              TIP_CATEGORY_LABELS.map((cat) => {
                const items = filteredTips.filter((tip) => tip.category === cat.key);
                if (!items.length) return null;
                return (
                  <div className="help-group" key={cat.key}>
                    <div className="help-group-title">{t(cat.label)}</div>
                    <div className="help-group-intro">{t(cat.intro)}</div>
                    {items.map((tip) => {
                      const title = t(tip.title);
                      const desc = productTipText(tip);
                      return (
                        <div className="help-row" key={tip.id}>
                          <div className="help-row-copy">
                            <div className="help-row-title">{title}</div>
                            <div className="help-row-desc">{desc}</div>
                          </div>
                          <button
                            type="button"
                            className="flat help-learn-btn"
                            onClick={() => askAlt(t("Tell me more about: {topic}", { topic: title }))}
                          >
                            {t("Learn more")}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="help-list">
            <div className="help-group-intro">
              {t("Built-in skills ship with Alt Theory and can be triggered from / or the Steer bar. Manage your own skills in Settings → Skills & Prompts.")}
            </div>
            {skills.length === 0 ? (
              <p className="sub">{t("No matching skills.")}</p>
            ) : (
              skills.map((skill) => (
                <div className="help-row" key={skill.name}>
                  <div className="help-row-copy">
                    <div className="help-row-title">
                      <span>{t(skill.label)}</span>
                      <span className="help-skill-pill">{skill.trigger}</span>
                    </div>
                    <div className="help-row-desc">{t(skill.summary)}</div>
                  </div>
                  <button
                    type="button"
                    className="flat help-learn-btn"
                    onClick={() => askAlt(t("Tell me more about the skill /{name}", { name: skill.name }))}
                  >
                    {t("Learn more")}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Working folders (v1.5.1): projects — each its own entity with an editable
 * name, a changeable main folder, and companion folders — plus the global
 * list of folders Alt may read in every conversation, one Edit tick per row.
 * No mechanism words on the page; the root policy behind it is
 * core/root-policy.ts (global-list / project-secondary).
 */
function WorkingFoldersPanel() {
  const app = useApp();
  const [folders, setFolders] = useState<WorkingFoldersSettings | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  useEffect(() => {
    let alive = true;
    getWorkingFolders()
      .then((value) => {
        if (alive) setFolders(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Project rows come through the app state too, so a change made in the
  // rail (add companion, remove folder) is reflected here on return —
  // including the list becoming empty, once the app has loaded it once.
  useEffect(() => {
    if (app.workingFoldersLoaded) {
      setFolders((prev) =>
        prev ? { ...prev, projects: app.projects, knownWorkspaces: app.knownWorkspaces } : prev,
      );
    }
  }, [app.projects, app.knownWorkspaces, app.workingFoldersLoaded]);

  const projects = (folders?.projects ?? app.projects)
    .slice()
    .sort((a, b) =>
      (a.name ?? folderLabel(a.primaryDir)).localeCompare(
        b.name ?? folderLabel(b.primaryDir),
      ),
    );

  const save = (next: { global?: WorkingFoldersSettings["global"]; projects?: ProjectFolder[] }) =>
    saveWorkingFolders(next)
      .then((saved) => {
        setFolders(saved);
        setNotice(null);
        void app.refreshWorkingFolders();
      })
      .catch((err) => setNotice(err instanceof Error ? err.message : t("Could not save.")));

  const displayName = (project: ProjectFolder) =>
    project.name ?? folderLabel(project.primaryDir);

  const newProject = () => {
    void pickDirectory(t("Full path of the project to add:")).then((path) => {
      if (path)
        void app
          .addKnownWorkspace(path)
          .then(() => getWorkingFolders().then((value) => setFolders(value)))
          .catch((err) => setNotice(err instanceof Error ? err.message : t("Could not add folder")));
    });
  };
  const companionsOf = (project: ProjectFolder) => project.secondaryDirs;
  const setProject = (next: ProjectFolder) =>
    void save({ projects: projects.map((project) => (project.id === next.id ? next : project)) });
  const addCompanion = (project: ProjectFolder) => {
    void pickDirectory(t("Full path of the folder to add to this project:")).then((path) => {
      if (!path || companionsOf(project).includes(path)) return;
      setProject({ ...project, secondaryDirs: [...companionsOf(project), path] });
    });
  };
  const changeMainFolder = (project: ProjectFolder) => {
    void pickDirectory(t("Full path of the project's new main folder:")).then((path) => {
      if (!path || path === project.primaryDir) return;
      const label = folderLabel(path);
      app.requestConfirm({
        message: t("Move this project to work in \"{label}\"?", { label }),
        details: [
          t("All project conversations move together."),
          t("Alt will ask for permissions again in the new folder."),
          t("Files already on disk are not moved."),
          t("A conversation that is working right now refuses the move; try again when it is idle."),
        ],
        confirmLabel: t("Move"),
        onConfirm: () => {
          void app
            .repointProject(project.id, path)
            .then(() => getWorkingFolders().then((value) => setFolders(value)))
            .catch((err) => setNotice(err instanceof Error ? err.message : t("Could not save.")));
        },
      });
    });
  };
  const commitRename = (project: ProjectFolder) => {
    const name = renameValue.trim();
    setRenaming(null);
    setProject(
      name && name !== folderLabel(project.primaryDir)
        ? { ...project, name }
        : { ...project, name: undefined },
    );
  };
  const addGlobal = () => {
    void pickDirectory(t("Full path of the folder to add:")).then((path) => {
      if (!path || !folders || folders.global.some((folder) => folder.path === path)) return;
      void save({ global: [...folders.global, { path, writable: false, access: "read" }] });
    });
  };
  const setGlobalAccess = (path: string, access: GlobalFolderAccess) => {
    if (!folders) return;
    void save({
      global: folders.global.map((folder) =>
        folder.path === path ? { ...folder, writable: access === "read-write", access } : folder,
      ),
    });
  };
  const removeGlobal = (path: string) => {
    if (!folders) return;
    void save({ global: folders.global.filter((folder) => folder.path !== path) });
  };
  const removeTip = t("Remove from the list (the folder itself is not deleted)");

  return (
    <div className="set-panel">
      <h2>{t("Projects & folders")}</h2>
      <p className="sub">{t("Set the folders conversations can read or write.")}</p>
      {notice ? <p className="sub">{notice}</p> : null}

      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Projects")}</h4>
            <p>{t("Main and companion folders are visible to the project's conversations.")}</p>
          </div>
          <button className="flat" onClick={newProject}>
            <i className="ph ph-folder-plus" aria-hidden="true" /> {t("New project")}
          </button>
        </div>
        {projects.length === 0 ? (
          <p className="fine">{t("No projects yet.")}</p>
        ) : (
          projects.map((project) => (
            <div className="proj" key={project.id}>
              <div className="proj-head">
                <i className="ph ph-stack" aria-hidden="true" />
                {renaming === project.id ? (
                  <form
                    className="session-rename-inline"
                    onSubmit={(event) => {
                      event.preventDefault();
                      commitRename(project);
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={t("Project name")}
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setRenaming(null);
                      }}
                    />
                    <button type="button" data-tip={t("Cancel")} onClick={() => setRenaming(null)}>
                      <i className="ph ph-x" />
                    </button>
                    <button type="submit" data-tip={t("Save")}>
                      <i className="ph ph-check" />
                    </button>
                  </form>
                ) : (
                  <>
                    <span className="pname">{displayName(project)}</span>
                    <button
                      className="icon-x"
                      data-tip={t("Rename")}
                      aria-label={t("Rename")}
                      onClick={() => {
                        setRenameValue(displayName(project));
                        setRenaming(project.id);
                      }}
                    >
                      <i className="ph ph-pencil-simple" aria-hidden="true" />
                    </button>
                  </>
                )}
                <span className="sp" />
                <button className="flat" onClick={() => addCompanion(project)}>
                  <i className="ph ph-folder-plus" aria-hidden="true" /> {t("Add a folder")}
                </button>
              </div>
              <div className="sf">
                <i className="ph ph-folder" aria-hidden="true" />
                <span className="lbl">{project.primaryDir}</span>
                <span className="role">{t("Main folder")}</span>
                <button className="flat" onClick={() => changeMainFolder(project)}>
                  {t("Change")}
                </button>
              </div>
              {project.available === false ? (
                <div className="sf">
                  <span className="lbl quiet">{t("Main folder not found. Change its location.")}</span>
                </div>
              ) : null}
              {companionsOf(project).map((dir) => (
                <div className="sf" key={dir}>
                  <i className="ph ph-folder" aria-hidden="true" />
                  <span className="lbl">{dir}</span>
                  <button
                    className="icon-x"
                    data-tip={removeTip}
                    aria-label={removeTip}
                    onClick={() =>
                      setProject({
                        ...project,
                        secondaryDirs: companionsOf(project).filter((item) => item !== dir),
                      })
                    }
                  >
                    <i className="ph ph-x" aria-hidden="true" />
                  </button>
                </div>
              ))}
              {companionsOf(project).length === 0 ? (
                <div className="sf"><span className="lbl quiet">{t("No companion folders yet.")}</span></div>
              ) : null}
            </div>
          ))
        )}
      </div>

      <div className="set-card">
        <div className="row2">
          <div>
            <h4>{t("Global folders")}</h4>
            <p>{t("Cross-project folders. Choose whether each folder is indexed in Assets only, read-only in chats, or readable and writable in chats.")}</p>
          </div>
          <button className="flat" onClick={addGlobal} disabled={!folders}>
            <i className="ph ph-folder-plus" aria-hidden="true" /> {t("Add a folder")}
          </button>
        </div>
        {folders?.global.map((folder) => {
          const access: GlobalFolderAccess =
            folder.access === "index-only" || folder.access === "read" || folder.access === "read-write"
              ? folder.access
              : folder.writable
                ? "read-write"
                : "read";
          return (
            <div className="folder-row" key={folder.path}>
              <i className="ph ph-folder" aria-hidden="true" />
              <div className="grow">
                <div className="nm">{folderLabel(folder.path)}</div>
                <div className="path">{folder.path}</div>
              </div>
              <MenuSelect
                ariaLabel={t("Global folder access")}
                value={access}
                options={[
                  { value: "index-only", label: t("Assets index only") },
                  { value: "read", label: t("Read-only in chats") },
                  { value: "read-write", label: t("Read & write in chats") },
                ]}
                onChange={(next) => setGlobalAccess(folder.path, next as GlobalFolderAccess)}
              />
              <button className="icon-x" data-tip={removeTip} aria-label={removeTip} onClick={() => removeGlobal(folder.path)}>
                <i className="ph ph-x" aria-hidden="true" />
              </button>
            </div>
          );
        })}
        {folders && folders.global.length === 0 ? <p className="fine">{t("No folders on the list yet.")}</p> : null}
        {folders && folders.global.length > 0 ? (
          <p className="fine">{t("Assets index only lets Assets scan process records without giving chats read or write access. In a read-only chat, every change still asks first.")}</p>
        ) : null}
      </div>
    </div>
  );
}
