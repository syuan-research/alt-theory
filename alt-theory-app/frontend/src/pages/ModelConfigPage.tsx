import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  deleteConfigProvider,
  fetchProviderModels as fetchSavedProviderModels,
  fetchModelsFromDraft,
  logoutProviderAuth,
  testConnectionFromDraft,
  getConfigStatus,
  listConfigProviders,
  setActiveModel,
  upsertConfigProvider,
} from "@/api/config";
import type {
  ApiType,
  ConfigModel,
  ConfigStatus,
  ProviderAuthId,
  ProviderView,
  ThinkingLevel,
} from "@/api/types";
import { Button } from "@/components/ui/Button";
import { MenuSelect } from "@/components/ui/MenuSelect";
import { ModelPicker } from "@/components/conversation/ModelChip";
import { OAuthFlowPanel } from "@/components/shell/OAuthFlowPanel";
import { FieldFrame, TextInput } from "@/components/ui/Field";
import { HintText } from "@/components/ui/Typography";
import { InfoPopover } from "@/components/settings/InfoPopover";
import {
  MANUAL_MODEL_PROVIDER_NAMES,
  filterProviderPresets,
  findPresetDocsForProvider,
  resolvePresetRegion,
  type PresetRegionId,
  type ProviderPresetItem,
} from "@/components/settings/providerPresets";
import { cn } from "@/lib/cn";
import { t } from "@/i18n";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";

function manualModelListHint(providerName: string): string | null {
  if (!MANUAL_MODEL_PROVIDER_NAMES.has(providerName)) return null;
  return t("This provider may not expose a /models endpoint. Use + Add model to enter a model id manually before testing the connection.");
}

function friendlyFetchError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (/oauth|refresh[ _-]?token/.test(message)) {
    return t("OAuth login could not be refreshed. Use Reconnect above.");
  }
  if (/401|403|unauthor|forbidden|api key/.test(message)) {
    return t("Could not fetch models — check the API key.");
  }
  if (/404|models endpoint|model refresh needs/.test(message)) {
    return t("This provider does not offer a model list. Add the model id manually.");
  }
  if (/network|fetch|timeout|timed out|connect|econn/.test(message)) {
    return t("Could not reach the provider — check the network and Base URL.");
  }
  return t("Could not fetch models. Check the provider settings and try again.");
}

function friendlyConnectionError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (/oauth|refresh[ _-]?token/.test(message)) {
    return t("OAuth login could not be refreshed. Use Reconnect above.");
  }
  if (/401|403|unauthor|forbidden|api key/.test(message)) {
    return t("Connection failed — check the API key.");
  }
  if (/network|fetch|timeout|timed out|connect|econn/.test(message)) {
    return t("Could not reach the provider — check the network and Base URL.");
  }
  return t("Connection failed. Check the provider settings and model id.");
}

function parseOptionValue(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw !== "" && !Number.isNaN(Number(raw))) return Number(raw);
  if (
    (raw.startsWith("{") && raw.endsWith("}")) ||
    (raw.startsWith("[") && raw.endsWith("]"))
  ) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

function stringifyOptionValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const THINKING_LEVEL_OPTIONS: ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

interface ModelRow {
  id: string;
  name: string;
  reasoning: boolean;
  thinkingFormat: string;
  requiresReasoningContent: boolean;
  contextWindow: string;
  maxTokens: string;
  input?: ("text" | "image")[];
  thinkingLevels?: ThinkingLevel[];
  availableThinkingLevels: ThinkingLevel[];
  thinkingLevelMap?: ConfigModel["thinkingLevelMap"];
  cost?: ConfigModel["cost"];
  maxTokensField: string;
}

function configModelToRow(model: ConfigModel): ModelRow {
  return {
    id: model.id,
    name: model.name || "",
    reasoning: model.reasoning ?? false,
    thinkingFormat: model.compat?.thinkingFormat || "",
    requiresReasoningContent:
      model.compat?.requiresReasoningContentOnAssistantMessages ?? false,
    contextWindow: model.contextWindow ? String(model.contextWindow) : "",
    maxTokens: model.maxTokens ? String(model.maxTokens) : "",
    input: model.input,
    thinkingLevels: model.thinkingLevels,
    availableThinkingLevels: model.availableThinkingLevels ?? [],
    thinkingLevelMap: model.thinkingLevelMap,
    cost: model.cost,
    maxTokensField: model.compat?.maxTokensField || "",
  };
}

function emptyModelRow(): ModelRow {
  return {
    id: "",
    name: "",
    reasoning: false,
    thinkingFormat: "",
    requiresReasoningContent: false,
    contextWindow: "",
    maxTokens: "",
    input: ["text", "image"],
    availableThinkingLevels: [],
    maxTokensField: "",
  };
}

function rowToConfigModel(row: ModelRow): ConfigModel | null {
  const id = row.id.trim();
  if (!id) return null;
  const model: ConfigModel = { id };
  const modelName = row.name.trim();
  if (modelName) model.name = modelName;
  if (row.reasoning) model.reasoning = true;
  const contextWindow = Number(row.contextWindow);
  if (Number.isInteger(contextWindow) && contextWindow > 0) {
    model.contextWindow = contextWindow;
  }
  const maxTokens = Number(row.maxTokens);
  if (Number.isInteger(maxTokens) && maxTokens > 0) {
    model.maxTokens = maxTokens;
  }
  model.input =
    row.input !== undefined && !row.input.includes("image")
      ? ["text"]
      : ["text", "image"];
  if (row.thinkingLevels !== undefined) {
    model.thinkingLevels = row.thinkingLevels;
  }
  if (row.thinkingLevelMap) model.thinkingLevelMap = row.thinkingLevelMap;
  if (row.cost) model.cost = row.cost;
  const compat: NonNullable<ConfigModel["compat"]> = {};
  if (row.thinkingFormat) compat.thinkingFormat = row.thinkingFormat;
  if (row.requiresReasoningContent) {
    compat.requiresReasoningContentOnAssistantMessages = true;
  }
  if (row.maxTokensField) compat.maxTokensField = row.maxTokensField;
  if (Object.keys(compat).length > 0) model.compat = compat;
  return model;
}

interface OptionRow {
  key: string;
  value: string;
}

function editorFingerprint(input: {
  name: string;
  baseUrl: string;
  apiType: ApiType;
  apiKey: string;
  keyStorage: "literal" | "env";
  modelRows: ModelRow[];
  optionRows: OptionRow[];
}): string {
  return JSON.stringify({
    ...input,
    name: input.name.trim(),
    baseUrl: input.baseUrl.trim(),
    keyStorage: input.apiKey ? input.keyStorage : null,
  });
}

export function ModelConfigPage({
  renderAddOAuth,
  onConfigChanged,
}: {
  renderAddOAuth?: (handlers: {
    onSelectProvider: (name: string) => void;
    onConnected: (provider: ProviderAuthId) => void | Promise<void>;
  }) => ReactNode;
  onConfigChanged?: () => void | Promise<void>;
} = {}) {
  const shell = useShell();
  const app = useApp();
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [defaultMenuOpen, setDefaultMenuOpen] = useState(false);
  const defaultMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!defaultMenuOpen) return;
    const close = (event: MouseEvent) => { if (!defaultMenuRef.current?.contains(event.target as Node)) setDefaultMenuOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setDefaultMenuOpen(false); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", escape); };
  }, [defaultMenuOpen]);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(
    null
  );

  const [editingName, setEditingName] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [addingProvider, setAddingProvider] = useState(false);
  const [inlineOAuth, setInlineOAuth] = useState<ProviderAuthId | null>(null);
  const [pendingProviderTarget, setPendingProviderTarget] = useState<string | null>(null);
  const initialized = useRef(false);
  const editorBaseline = useRef("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiType, setApiType] = useState<ApiType>("openai-completions");
  const [apiKey, setApiKey] = useState("");
  const [keyStorage, setKeyStorage] = useState<"literal" | "env">("literal");
  const [modelRows, setModelRows] = useState<ModelRow[]>([emptyModelRow()]);
  const [optionRows, setOptionRows] = useState<OptionRow[]>([]);
  const [keyHint, setKeyHint] = useState(
    t("Enter an API key before fetching models or saving.")
  );
  const [keyUrl, setKeyUrl] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<{
    text: string;
    kind: "success" | "warning" | "error";
  } | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [fetchResult, setFetchResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [presetQuery, setPresetQuery] = useState("");
  const [showMorePayg, setShowMorePayg] = useState(false);
  const [activePreset, setActivePreset] = useState<ProviderPresetItem | null>(null);
  const [activeRegionId, setActiveRegionId] = useState<PresetRegionId | undefined>(undefined);
  const [connDrawerOpen, setConnDrawerOpen] = useState(true);
  const [expandedModels, setExpandedModels] = useState<Set<number>>(() => new Set());
  const editingProvider = providers.find((provider) => provider.name === editingName);
  const editingOAuth = editingProvider?.keyState === "oauth";
  const presetDocs = findPresetDocsForProvider(name || editingName || "", baseUrl);
  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, error: isError });
    // Success is transient; errors (validation) persist until dismissed or
    // superseded, so they aren't missed before the user reads them (#3).
    if (!isError) window.setTimeout(() => setToast(null), 3500);
  }, []);

  const refresh = useCallback(async (): Promise<ProviderView[]> => {
    setLoading(true);
    setError(null);
    void getConfigStatus()
      .then(setStatus)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to verify config"),
      );
    try {
      const provs = await listConfigProviders();
      const list = provs.providers || [];
      setProviders(list);
      return list;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load config");
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Unsaved-changes guard (#7): warn on tab close/reload while the provider
  // editor is open with content the user hasn't saved.
  const editorDirty =
    editorOpen &&
    editorFingerprint({
      name,
      baseUrl,
      apiType,
      apiKey,
      keyStorage,
      modelRows,
      optionRows,
    }) !== editorBaseline.current;
  useEffect(() => {
    if (!editorDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [editorDirty]);
  useEffect(() => {
    if (editorDirty) setSaveResult(null);
  }, [editorDirty]);

  const editorGeneration = useRef(0);
  const testedModelGeneration = useRef(0);
  const firstModelId = modelRows.find((row) => row.id.trim())?.id.trim();
  useLayoutEffect(() => {
    testedModelGeneration.current += 1;
    setTesting(false);
    setTestResult(null);
  }, [firstModelId]);
  const modelRowsRef = useRef(modelRows);
  modelRowsRef.current = modelRows;
  const invalidateRequests = () => {
    editorGeneration.current += 1;
    setFetching(false);
    setTesting(false);
    setFetchResult(null);
    setTestResult(null);
  };

  const openEditor = (existingName?: string, sourceProviders: ProviderView[] = providers) => {
    setSaveResult(null);
    setInlineOAuth(null);
    invalidateRequests();
    const provider = existingName
      ? sourceProviders.find((item) => item.name === existingName)
      : undefined;
    const nextName = existingName || "";
    const nextBaseUrl = provider?.baseUrl || "";
    const nextApiType = provider?.api ?? "openai-completions";
    const nextModelRows = provider?.models.length
      ? provider.models.map((model) => configModelToRow(model))
      : [emptyModelRow()];
    const nextOptionRows = Object.entries(provider?.options || {}).map(
      ([key, value]) => ({ key, value: stringifyOptionValue(value) }),
    );
    let nextKeyHint = t("Enter an API key before fetching models or saving.");
    if (provider?.keyState === "stored") {
      nextKeyHint =
        t("A key is already saved for this provider. Leave blank to keep it, or paste a new key to replace it.");
    } else if (provider?.keyState === "oauth") {
      nextKeyHint =
        t("Signed in via OAuth.");
    } else if (provider?.keyState === "env-set") {
      nextKeyHint =
        t("An environment-variable key is configured and available in this process. Leave blank to keep it.");
    } else if (provider?.keyState === "env-missing") {
      nextKeyHint =
        t("An environment-variable key is configured but not available in this process. Enter a key or env var name before fetching models.");
    } else if (provider?.models.length) {
      nextKeyHint =
        t("No key is saved for this provider yet. Enter a key (or env var name) before saving.");
    }
    editorBaseline.current = editorFingerprint({
      name: nextName,
      baseUrl: nextBaseUrl,
      apiType: nextApiType,
      apiKey: "",
      keyStorage: "literal",
      modelRows: nextModelRows,
      optionRows: nextOptionRows,
    });
    setAddingProvider(false);
    setEditingName(existingName ?? null);
    setEditorOpen(true);
    setName(nextName);
    setBaseUrl(nextBaseUrl);
    setApiType(nextApiType);
    setApiKey("");
    setKeyStorage("literal");
    setModelRows(nextModelRows);
    setOptionRows(nextOptionRows);
    setKeyUrl(null);
    setKeyHint(nextKeyHint);
    setActivePreset(null);
    setActiveRegionId(undefined);
    const keyReady =
      provider?.keyState === "stored" || provider?.keyState === "env-set";
    setConnDrawerOpen(!existingName || !keyReady);
    setExpandedModels(existingName ? new Set() : new Set(nextModelRows.map((_, i) => i)));
  };

  const applyProviderTarget = (target: string) => {
    invalidateRequests();
    setPendingProviderTarget(null);
    if (target.startsWith("oauth:")) {
      const providerId = target.slice("oauth:".length) as ProviderAuthId;
      if (providers.some((item) => item.name === providerId)) {
        openEditor(providerId);
        setInlineOAuth(providerId);
      } else {
        setInlineOAuth(null);
        setEditorOpen(false);
        setAddingProvider(true);
      }
    } else if (target === "add") {
      setInlineOAuth(null);
      setEditorOpen(false);
      setEditingName(null);
      setAddingProvider(true);
    } else if (target === "close") {
      if (editingName) openEditor(editingName);
      else {
        setInlineOAuth(null);
        setEditorOpen(false);
        setAddingProvider(true);
      }
    } else {
      openEditor(target.slice("provider:".length));
    }
  };

  const requestProviderTarget = (target: string) => {
    if (editorDirty) setPendingProviderTarget(target);
    else applyProviderTarget(target);
  };

  const discardPrompt = (target: string) =>
    pendingProviderTarget === target ? (
      <div className="provider-discard-confirm">
        <span>{t("Discard unsaved provider changes?")}</span>
        <div>
          <button type="button" onClick={() => setPendingProviderTarget(null)}>
            {t("Cancel")}
          </button>
          <button type="button" className="danger" onClick={() => applyProviderTarget(target)}>
            {t("Discard")}
          </button>
        </div>
      </div>
    ) : null;

  const closeEditor = () => requestProviderTarget("close");

  useEffect(() => {
    if (loading || initialized.current) return;
    initialized.current = true;
    if (providers.length === 0) {
      setAddingProvider(true);
      return;
    }
    const initial =
      providers.find((provider) => provider.active) ?? providers[0];
    if (initial) openEditor(initial.name);
    // Initial selection is deliberately one-shot; later clicks own the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const applyPreset = (
    preset: ProviderPresetItem,
    regionId?: PresetRegionId,
    options?: { preserveModels?: boolean },
  ) => {
    const region = resolvePresetRegion(preset, regionId);
    const nextName = region?.providerName ?? preset.providerName ?? preset.id;
    const nextBaseUrl = region?.baseUrl ?? preset.baseUrl ?? "";
    const nextApiType = region?.api ?? preset.api;
    const nextRows = options?.preserveModels
      ? modelRowsRef.current
      : preset.models.map((model) => configModelToRow(model));
    setActivePreset(preset);
    setActiveRegionId(region?.id);
    setName(nextName);
    setBaseUrl(nextBaseUrl);
    setApiType(nextApiType);
    if (!options?.preserveModels) {
      setModelRows(nextRows);
      setExpandedModels(new Set());
      setOptionRows([]);
    }
    setKeyStorage("literal");
    setKeyHint(t("Paste the provider API key."));
    setKeyUrl(region?.keyUrl ?? preset.keyUrl ?? null);
    setConnDrawerOpen(true);
    return {
      name: nextName,
      baseUrl: nextBaseUrl,
      apiType: nextApiType,
      modelRows: nextRows,
      optionRows: options?.preserveModels ? optionRows : [],
    };
  };

  // Pick a preset card → prefill a NEW provider and open the editor inline.
  const pickPreset = (preset: ProviderPresetItem, regionId?: PresetRegionId) => {
    invalidateRequests();
    setSaveResult(null);
    setAddingProvider(false);
    setEditingName(null);
    setApiKey("");
    const applied = applyPreset(preset, regionId);
    editorBaseline.current = editorFingerprint({
      name: applied.name,
      baseUrl: applied.baseUrl,
      apiType: applied.apiType,
      apiKey: "",
      keyStorage: "literal",
      modelRows: applied.modelRows,
      optionRows: applied.optionRows,
    });
    setEditorOpen(true);
  };

  const saveProvider = async () => {
    if (saving) return;
    const trimmedName = name.trim();
    const models: ConfigModel[] = modelRows
      .map((row) => rowToConfigModel(row))
      .filter((row): row is ConfigModel => row !== null);

    const options: Record<string, unknown> = {};
    for (const row of optionRows) {
      const key = row.key.trim();
      const raw = row.value.trim();
      if (!key) continue;
      options[key] = parseOptionValue(raw);
    }

    if (!trimmedName) {
      showToast(t("Provider name is required"), true);
      return;
    }
    if (models.length === 0) {
      showToast(t("At least one model is required"), true);
      return;
    }

    setSaving(true);
    setSaveResult(null);
    try {
      const saved = await upsertConfigProvider(trimmedName, {
        models,
        ...(editingOAuth
          ? {}
          : {
              baseUrl: baseUrl.trim() || undefined,
              api: apiType,
              ...(Object.keys(options).length ? { options } : {}),
              ...(apiKey ? { apiKey, keyStorage } : {}),
            }),
      });
      const successText = editingName
        ? t("Saved {name}", { name: trimmedName })
        : t("Added {name}", { name: trimmedName });
      showToast(successText);
      setSaveResult({
        text: saved.warning ? `${successText}. ${saved.warning}` : successText,
        kind: saved.warning ? "warning" : "success",
      });
      const savedName = trimmedName;
      const savedBaseUrl = baseUrl.trim();
      setName(savedName);
      setBaseUrl(savedBaseUrl);
      setApiKey("");
      editorBaseline.current = editorFingerprint({
        name: savedName,
        baseUrl: savedBaseUrl,
        apiType,
        apiKey: "",
        keyStorage,
        modelRows,
        optionRows,
      });
      setEditingName(trimmedName);
      setEditorOpen(true);
      setAddingProvider(false);
      setPendingProviderTarget(null);
      const refreshResults = await Promise.allSettled([
        refresh(),
        Promise.resolve(onConfigChanged?.()),
      ]);
      if (refreshResults.some((result) => result.status === "rejected")) {
        setSaveResult({
          text: `${successText}. ${t("Saved, but the current status could not be refreshed. Reload Settings to retry.")}`,
          kind: "warning",
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Save failed");
      showToast(message, true);
      setSaveResult({ text: message, kind: "error" });
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    const trimmedName = name.trim();
    const trimmedBaseUrl = baseUrl.trim();
    if (!trimmedName || (!editingOAuth && (!trimmedBaseUrl || !firstModelId))) {
      setTestResult({
        ok: false,
        message: editingOAuth
          ? t("Provider name is needed first.")
          : t("Provider name, Base URL, and at least one model id are needed first."),
      });
      return;
    }
    const generation = editorGeneration.current;
    const modelGeneration = testedModelGeneration.current;
    const current = () => generation === editorGeneration.current && modelGeneration === testedModelGeneration.current;
    setTesting(true);
    setTestResult(null);
    setFetchResult(null);
    try {
      const result = editingOAuth
        ? await testConnectionFromDraft({ provider: trimmedName })
        : await testConnectionFromDraft({
            provider: trimmedName,
            baseUrl: trimmedBaseUrl,
            api: apiType,
            ...(apiKey ? { apiKey, keyStorage } : {}),
            modelId: firstModelId,
          });
      if (!current()) return;
      const message =
        result.verification === "oauth-models"
          ? t("OAuth connected — verified live model list ({count} models).", {
              count: String(result.modelCount),
            })
          : result.verification === "oauth-credentials"
            ? t("OAuth credentials verified. Send a message to test a specific model.")
            : t("Connected — {modelId} answered.", { modelId: result.modelId });
      setTestResult({ ok: true, message });
    } catch (err) {
      if (!current()) return;
      setTestResult({
        ok: false,
        message: friendlyConnectionError(err),
      });
    } finally {
      if (current()) setTesting(false);
    }
  };

  const disconnectOAuth = (providerName: string) => {
    app.requestConfirm({
      message: t('Disconnect OAuth login for "{name}"?', { name: providerName }),
      confirmLabel: t("Disconnect"),
      onConfirm: () => {
        void (async () => {
          try {
            await logoutProviderAuth(providerName as ProviderAuthId);
            setInlineOAuth(null);
            showToast(t("Disconnected {name}", { name: providerName }));
            const [nextProviders] = await Promise.all([refresh(), onConfigChanged?.()]);
            const stillPresent = nextProviders.find((item) => item.name === providerName);
            if (stillPresent) {
              openEditor(providerName, nextProviders);
            } else if (nextProviders.length > 0) {
              const fallback = nextProviders.find((item) => item.active) ?? nextProviders[0];
              openEditor(fallback.name, nextProviders);
            } else {
              setEditorOpen(false);
              setEditingName(null);
              setAddingProvider(true);
            }
          } catch (err) {
            showToast(
              err instanceof Error ? err.message : t("Disconnect failed"),
              true,
            );
          }
        })();
      },
    });
  };

  const fetchModels = async () => {
    if (fetching) return;
    const trimmedName = name.trim();
    const trimmedBaseUrl = baseUrl.trim();
    if (!trimmedName) {
      setFetchResult({
        ok: false,
        message: t("Provider name is required before fetching models."),
      });
      return;
    }
    if (!editingOAuth && !trimmedBaseUrl) {
      setFetchResult({
        ok: false,
        message: t("Base URL is required before fetching models."),
      });
      return;
    }
    const generation = editorGeneration.current;
    setFetching(true);
    setFetchResult(null);
    setTestResult(null);
    try {
      const data = editingOAuth
        ? { ...(await fetchSavedProviderModels(trimmedName)), unclassifiedModelIds: [] }
        : await fetchModelsFromDraft({
            provider: trimmedName,
            baseUrl: trimmedBaseUrl,
            api: apiType,
            ...(apiKey ? { apiKey } : {}),
            ...(apiKey ? { keyStorage } : {}),
          });
      if (generation !== editorGeneration.current) return;
      const freshRows = (data.models ?? []).map(configModelToRow);
      const additions = (current: ModelRow[]) => {
        const existing = new Set(current.map((row) => row.id.trim()));
        return freshRows.filter((row) => {
          if (existing.has(row.id)) return false;
          existing.add(row.id);
          return true;
        });
      };
      const added = additions(modelRowsRef.current).length;
      setModelRows((current) => {
        if (generation !== editorGeneration.current) return current;
        const fresh = additions(current);
        return fresh.length ? [...current, ...fresh] : current;
      });
      // Report what changed, not what came back: fetching twice adds nothing
      // the second time, and "fetched 40 models" would read like it did.
      setFetchResult({
        ok: data.unclassifiedModelIds.length === 0,
        message: data.unclassifiedModelIds.length
          ? added
            ? t("Added {count} new models; {skipped} have limited metadata", {
                count: String(added),
                skipped: String(data.unclassifiedModelIds.length),
              })
            : t("{count} models have limited metadata", {
                count: String(data.unclassifiedModelIds.length),
              })
          : added
            ? t("Added {count} new models", { count: String(added) })
            : t("No new models — the list is already up to date"),
      });
    } catch (err) {
      if (generation === editorGeneration.current) setFetchResult({ ok: false, message: friendlyFetchError(err) });
    } finally {
      if (generation === editorGeneration.current) setFetching(false);
    }
  };

  const modelActionResult = fetchResult ?? testResult;
  // Reconnect is the failed-refresh action (IA doc): the active provider is
  // a reconnect target only when its OAuth is actually unusable. A healthy
  // connected account manages instead — its editor offers Sign in again.
  // OAuth providers are whichever providers report keyState "oauth" — no
  // second id list to keep in sync (the server's PROVIDER_AUTH_IDS owns it).
  const reconnectTarget =
    status?.activeProvider &&
    status.activeUsable === false &&
    providers.find((provider) => provider.name === status.activeProvider)
      ?.keyState === "oauth"
      ? `oauth:${status.activeProvider}`
      : null;

  const statusSummary = (
    <>
      {loading ? (
        <HintText>{t("Loading…")}</HintText>
      ) : error ? (
        <HintText className="text-danger">{error}</HintText>
      ) : status ? (
        <div
          className="active-model-summary"
        >
          <span>
            {status.activeUsable ? (
              <span className="text-success">{t("Ready.")}</span>
            ) : status.anyUsable ? (
              <span>{t("No default model.")}</span>
            ) : (
              <span>{t("No provider has a key yet.")}</span>
            )}
          </span>
          <div className="default-model-picker active-model-inline" ref={defaultMenuRef}>
            <span>{t("Session default model:")}</span>
          <ModelPicker
            open={defaultMenuOpen}
            onToggle={() => setDefaultMenuOpen((value) => !value)}
            defaultTarget
            modelOverride={
              status.activeProvider && status.activeModel
                ? { provider: status.activeProvider, modelId: status.activeModel, thinkingLevel: status.activeThinkingLevel }
                : null
            }
            setModel={async (value) => {
              if (!value) return;
              const { provider, modelId, thinkingLevel } = value;
              try {
                setStatus(await setActiveModel(provider, modelId, thinkingLevel));
                await onConfigChanged?.();
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : t("Could not change model"),
                  true,
                );
              }
            }}
          />
          </div>
        </div>
      ) : null}
      {status?.activeIssue ? (
        <div className="mt-1 flex items-center gap-2">
          <HintText className="text-warning">{status.activeIssue}</HintText>
          {reconnectTarget ? (
            <button
              type="button"
              className="link-btn"
              onClick={() => requestProviderTarget(reconnectTarget)}
            >
              {t("Reconnect")}
            </button>
          ) : null}
          {reconnectTarget ? discardPrompt(reconnectTarget) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <div>
      <div>
        <div className="model-config-heading">
          <h2>{t("Models")}</h2>
          <div className="model-config-status">{statusSummary}</div>
        </div>
        <p className="sub">{t("Configure providers and models.")}</p>

        <div className="model-config-layout">
          <aside className="provider-master" aria-label={t("Configured providers")}>
            <button
              type="button"
              className="add-provider-primary"
              onClick={() => requestProviderTarget("add")}
            >
              <i className="ph ph-plus" aria-hidden />
              {t("Add provider")}
            </button>
            {discardPrompt("add")}
            <button
              type="button"
              className="chatbot-config-hint"
              onClick={shell.openExternalAiSetup}
            >
                <i className="ph ph-chats-circle" aria-hidden />
                {t("Let a chatbot write the config")}
            </button>
            <p className="provider-master-heading provider-section-label">
              {t("Configured providers")}
            </p>
            <div className="provider-master-list">
              {providers.length === 0 ? (
                <p className="provider-empty-note">{t("No providers yet.")}</p>
              ) : null}
              {[...providers]
                .sort((a, b) => {
                  const authOrder =
                    Number(b.keyState === "oauth") - Number(a.keyState === "oauth");
                  if (authOrder !== 0) return authOrder;
                  if (a.active !== b.active) return a.active ? -1 : 1;
                  return a.name.localeCompare(b.name);
                })
                .map((provider) => {
                  const target = `provider:${provider.name}`;
                  return (
                    <div className="provider-master-entry" key={provider.name}>
                      <button
                        type="button"
                        className={cn(
                          "provider-master-row",
                          editingName === provider.name && !addingProvider && "on",
                        )}
                        onClick={() => {
                          if (editingName === provider.name && !addingProvider) return;
                          requestProviderTarget(target);
                        }}
                      >
                        <span className="provider-master-name">{provider.name}</span>
                        {provider.keyState === "oauth" ? (
                          <span className="provider-oauth-mark">{t("OAuth")}</span>
                        ) : null}
                        {provider.active ? (
                          <i className="ph ph-check provider-active-check" data-tip={t("Active")} />
                        ) : null}
                      </button>
                      {discardPrompt(target)}
                    </div>
                  );
                })}
            </div>
          </aside>
          <section className="provider-detail">
            {addingProvider ? (
              <div className="provider-add-panel">
                {renderAddOAuth ? (
                  <>
                    <p className="provider-section-label">
                      {t("Sign in with an official account (OAuth)")}
                    </p>
                    {renderAddOAuth({
                      onSelectProvider: (providerName) => requestProviderTarget(`provider:${providerName}`),
                      onConnected: async (provider) => {
                        const [nextProviders] = await Promise.all([refresh(), onConfigChanged?.()]);
                        showToast(t("Connected to {name}", { name: provider }));
                        if (nextProviders.some((item) => item.name === provider)) {
                          openEditor(provider, nextProviders);
                        }
                      },
                    })}
                    <div className="provider-add-divider" />
                  </>
                ) : null}
                <p className="provider-section-label">
                  {t("Connect with an API key (custom)")}
                </p>
                <button
                  type="button"
                  className="provider-custom-row"
                  onClick={() => openEditor()}
                >
                  <span>
                    <strong>{t("Configure a custom provider")}</strong>
                  </span>
                  <i className="ph ph-caret-right" aria-hidden />
                </button>
                <div className="provider-add-divider" />
                <p className="provider-section-label">
                  {t("Connect quickly with an API key (quick setup)")}
                </p>
                <div className="preset-search-wrap">
                  <i className="ph ph-magnifying-glass" aria-hidden="true" />
                  <TextInput
                    value={presetQuery}
                    onChange={(event) => setPresetQuery(event.target.value)}
                    placeholder={t("Search providers, plans, or regions (e.g. kimi global, cn)...")}
                    aria-label={t("Search providers")}
                  />
                  {presetQuery ? (
                    <button
                      type="button"
                      className="preset-search-clear"
                      aria-label={t("Clear search")}
                      onClick={() => setPresetQuery("")}
                    >
                      <i className="ph ph-x" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                {(() => {
                  const isSearching = presetQuery.trim().length > 0;
                  const { primary, payg } = filterProviderPresets(presetQuery);
                  const renderPresetRow = (entry: { preset: ProviderPresetItem; matchedRegion?: PresetRegionId }) => (
                    <button
                      type="button"
                      key={entry.preset.id}
                      className="provider-preset-row"
                      onClick={() => pickPreset(entry.preset, entry.matchedRegion)}
                    >
                      <span>
                        <strong>
                          {t(entry.preset.brand)}
                          <span className="preset-kind-tag">{t(entry.preset.kindLabel)}</span>
                          {entry.preset.regions ? (
                            <span className="preset-kind-tag subtle">{t("Multi-region")}</span>
                          ) : null}
                        </strong>
                        {entry.preset.description ? <small>{t(entry.preset.description)}</small> : null}
                      </span>
                      <i className="ph ph-caret-right" aria-hidden />
                    </button>
                  );
                  return (
                    <div className="provider-preset-list">
                      {primary.map(renderPresetRow)}
                      {isSearching && payg.length > 0 ? (
                        <>
                          <p className="preset-secondary-heading">{t("Pay-as-you-go APIs")}</p>
                          <div className="preset-secondary-group">
                            {payg.map(renderPresetRow)}
                          </div>
                        </>
                      ) : null}
                      {!isSearching && payg.length > 0 ? (
                        <>
                          <button
                            type="button"
                            className="preset-more-toggle"
                            onClick={() => setShowMorePayg((prev) => !prev)}
                          >
                            {showMorePayg
                              ? t("Hide pay-as-you-go APIs")
                              : t("Show more pay-as-you-go APIs ({count})", { count: String(payg.length) })}
                            <i className={showMorePayg ? "ph ph-caret-up" : "ph ph-caret-down"} aria-hidden="true" />
                          </button>
                          {showMorePayg ? (
                            <div className="preset-secondary-group">
                              {payg.map(renderPresetRow)}
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      {primary.length === 0 && payg.length === 0 ? (
                        <p className="provider-empty-note">{t("No matching preset providers.")}</p>
                      ) : null}
                    </div>
                  );
                })()}
              </div>
            ) : null}

        {editorOpen ? (
          <div className="provider-editor">
            <div className="provider-editor-head">
              <h3 className="text-[length:var(--fs-title)] font-semibold text-ink">
                {editingName ? editingName : t("New provider")}
              </h3>
              {editingName && !editingOAuth ? (
                <button
                  type="button"
                  className="provider-delete"
                  onClick={() => {
                    const name = editingName;
                    if (!name) return;
                    app.requestConfirm({
                      message: t('Delete provider "{name}" and its saved key?', { name }),
                      confirmLabel: t("Delete"),
                      onConfirm: () => {
                        void (async () => {
                          try {
                            await deleteConfigProvider(name);
                            showToast(t("Deleted {name}", { name }));
                            initialized.current = false;
                            setEditorOpen(false);
                            setEditingName(null);
                            await Promise.all([refresh(), onConfigChanged?.()]);
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : t("Delete failed"),
                              true,
                            );
                          }
                        })();
                      },
                    });
                  }}
                >
                  {t("Delete")}
                </button>
              ) : null}
            </div>


            <div className="mt-4 space-y-4">
              {editingOAuth ? (
                <div className="space-y-2">
                  <div className="provider-default-note flex items-center justify-between gap-3">
                    <span>
                      {reconnectTarget === `oauth:${editingName}` ? t("Needs sign-in.") : t("Connected.")}
                      {editingName ? ` · ${editingName}` : ""}
                    </span>
                    <div className="provider-oauth-actions">
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setInlineOAuth(editingName as ProviderAuthId)}
                      >
                        {reconnectTarget === `oauth:${editingName}`
                          ? t("Reconnect")
                          : t("Sign in again")}
                      </button>
                      <button
                        type="button"
                        className="link-btn danger"
                        onClick={() => editingName && disconnectOAuth(editingName)}
                      >
                        {t("Disconnect")}
                      </button>
                    </div>
                  </div>
                  {inlineOAuth && inlineOAuth === editingName ? (
                    <OAuthFlowPanel
                      providerId={inlineOAuth}
                      onConnected={async (provider) => {
                        setInlineOAuth(null);
                        showToast(t("Connected to {name}", { name: provider }));
                        const [nextProviders] = await Promise.all([refresh(), onConfigChanged?.()]);
                        if (nextProviders.some((item) => item.name === provider)) {
                          openEditor(provider, nextProviders);
                        }
                      }}
                      onCancel={() => setInlineOAuth(null)}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="space-y-3">
                  {editingName ? (
                    <div className="conn-summary-strip">
                      <span className="conn-summary-text">
                        <span
                          className={cn(
                            "conn-status-dot",
                            editingProvider?.keyState !== "stored" &&
                              editingProvider?.keyState !== "env-set" &&
                              "warn",
                          )}
                          aria-hidden="true"
                        />
                        <strong>
                          {editingProvider?.keyState === "stored" || editingProvider?.keyState === "env-set"
                            ? t("Connected · API key saved")
                            : t("API key needed")}
                        </strong>
                        <span className="conn-summary-meta">{apiType}</span>
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setConnDrawerOpen((prev) => !prev)}
                      >
                        {connDrawerOpen ? t("Hide connection settings ▴") : t("Connection settings ▾")}
                      </button>
                    </div>
                  ) : null}

                  {!editingName && activePreset?.regions ? (
                    <div className="preset-region-row">
                      <span className="preset-region-label">{t("Region")}</span>
                      <div className="segmented-control" role="tablist" aria-label={t("Region")}>
                        {activePreset.regions.map((region) => (
                          <button
                            key={region.id}
                            type="button"
                            role="tab"
                            aria-selected={activeRegionId === region.id}
                            className={cn("segmented-btn", activeRegionId === region.id && "on")}
                            onClick={() => {
                              invalidateRequests();
                              applyPreset(activePreset, region.id, { preserveModels: true });
                            }}
                          >
                            {t(region.label)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {connDrawerOpen ? (
                    <div className={cn("space-y-4", editingName && "conn-drawer-panel")}>
                      <FieldFrame
                        label={t("Provider name")}
                        hint={t("A short unique name. Use letters, numbers, dash, dot, or underscore.")}
                      >
                        <TextInput value={name} onChange={(event) => { invalidateRequests(); setName(event.target.value); }} disabled={Boolean(editingName)} autoComplete="off" />
                      </FieldFrame>
                      <FieldFrame label={t("Base URL")}>
                        <TextInput value={baseUrl} onChange={(event) => { invalidateRequests(); setBaseUrl(event.target.value); }} autoComplete="off" />
                      </FieldFrame>
                      <FieldFrame label={t("API type")}>
                        <MenuSelect
                          ariaLabel={t("API type")}
                          value={apiType}
                          options={[
                            { value: "openai-completions", label: t("openai-completions (most compatible)") },
                            { value: "openai-responses", label: t("openai-responses") },
                            { value: "anthropic-messages", label: t("anthropic-messages") },
                            { value: "google-generative-ai", label: t("google-generative-ai") },
                          ]}
                          onChange={(value) => { invalidateRequests(); setApiType(value as ApiType); }}
                        />
                      </FieldFrame>
                      <FieldFrame label={t("API key")} hint={keyHint}>
                        <TextInput type="password" value={apiKey} onChange={(event) => { invalidateRequests(); setApiKey(event.target.value); }} autoComplete="off" />
                        {keyUrl ? <a className="mt-2 inline-flex items-center gap-1 text-[length:var(--fs-secondary)] text-text-secondary underline underline-offset-2 hover:text-ink" href={keyUrl} target="_blank" rel="noreferrer">{t("Where do I get a key?")}</a> : null}
                        <div className="mt-2 flex gap-4 text-[length:var(--fs-secondary)] text-text-secondary">
                          <label className="flex items-center gap-1"><input type="radio" checked={keyStorage === "literal"} onChange={() => { invalidateRequests(); setKeyStorage("literal"); }} />{t("Save my key on this computer")}</label>
                          <label className="flex items-center gap-1" data-tip={t("Advanced: store only the name of an environment variable that holds the key, not the key itself.")}><input type="radio" checked={keyStorage === "env"} onChange={() => { invalidateRequests(); setKeyStorage("env"); }} />{t("Use an environment variable (advanced)")}</label>
                        </div>
                      </FieldFrame>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[length:var(--fs-title)] font-semibold text-ink">{t("Models")}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="link-btn"
                      disabled={testing}
                      onClick={() => void testConnection()}
                    >
                      {testing ? t("Testing…") : t("Test connection")}
                    </button>
                    {modelRows.length > 0 ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const allOpen =
                            modelRows.length > 0 &&
                            modelRows.every((_, idx) => expandedModels.has(idx));
                          setExpandedModels(
                            allOpen ? new Set() : new Set(modelRows.map((_, idx) => idx)),
                          );
                        }}
                      >
                        {modelRows.length > 0 &&
                        modelRows.every((_, idx) => expandedModels.has(idx))
                          ? t("Collapse all details")
                          : t("Expand all details")}
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" disabled={fetching} onClick={() => void fetchModels()}>
                    {fetching ? t("Fetching…") : t("Fetch model list")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setModelRows((prev) => {
                        const nextIndex = prev.length;
                        setExpandedModels((old) => new Set(old).add(nextIndex));
                        return [...prev, emptyModelRow()];
                      })
                    }
                  >
                    {t("+ Add model")}
                  </Button>
                </div>
                {modelActionResult ? (
                  <HintText
                    className={modelActionResult.ok ? "text-success" : "text-warning"}
                  >
                    {modelActionResult.message}
                  </HintText>
                ) : manualModelListHint(name.trim()) ? (
                  <HintText>{manualModelListHint(name.trim())}</HintText>
                ) : null}
                {modelRows.map((row, index) => {
                  const isExpanded = expandedModels.has(index);
                  const isTextOnly = row.input !== undefined && !row.input.includes("image");
                  const effectiveLevels =
                    row.thinkingLevels ?? row.availableThinkingLevels;
                  const levelCount = effectiveLevels.filter((l) => l !== "off").length;
                  const toggleRow = () =>
                    setExpandedModels((prev) => {
                      const next = new Set(prev);
                      if (next.has(index)) next.delete(index);
                      else next.add(index);
                      return next;
                    });
                  return (
                    <div key={index} className="model-config-card">
                      <div
                        className="model-config-summary"
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={toggleRow}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            toggleRow();
                          }
                        }}
                      >
                        <span className="model-config-caret" aria-hidden="true">
                          <i className={isExpanded ? "ph ph-caret-down" : "ph ph-caret-right"} />
                        </span>
                        <span className="model-config-title">
                          {row.name.trim() || row.id.trim() || t("New model")}
                        </span>
                        {row.contextWindow ? (
                          <span className="model-mini-badge">
                            {Number(row.contextWindow) >= 1000
                              ? `${Math.round(Number(row.contextWindow) / 1000)}K`
                              : row.contextWindow}
                          </span>
                        ) : null}
                        {levelCount > 0 ? (
                          <span className="model-mini-badge">
                            {t("{count} effort levels", { count: String(levelCount) })}
                          </span>
                        ) : null}
                        {isTextOnly ? (
                          <span className="model-mini-badge warn">{t("Text only")}</span>
                        ) : null}
                        <button
                          type="button"
                          className="model-row-remove"
                          aria-label={t("Remove")}
                          onClick={(event) => {
                            event.stopPropagation();
                            setModelRows((prev) => prev.filter((_, i) => i !== index));
                            setExpandedModels((prev) => {
                              const next = new Set<number>();
                              for (const i of prev) {
                                if (i < index) next.add(i);
                                else if (i > index) next.add(i - 1);
                              }
                              return next;
                            });
                          }}
                        >
                          <i className="ph ph-x" aria-hidden="true" />
                        </button>
                      </div>

                      {isExpanded ? (
                        <div className="model-config-body">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <TextInput
                              placeholder={t("model id (required)")}
                              value={row.id}
                              onChange={(event) =>
                                setModelRows((prev) =>
                                  prev.map((item, i) =>
                                    i === index ? { ...item, id: event.target.value } : item,
                                  ),
                                )
                              }
                            />
                            <TextInput
                              placeholder={t("display name")}
                              value={row.name}
                              onChange={(event) =>
                                setModelRows((prev) =>
                                  prev.map((item, i) =>
                                    i === index ? { ...item, name: event.target.value } : item,
                                  ),
                                )
                              }
                            />
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label className="space-y-1 text-[length:var(--fs-secondary)] text-text-secondary">
                              <span>{t("Context window")}</span>
                              <TextInput
                                type="number"
                                min="1"
                                placeholder={t("tokens")}
                                value={row.contextWindow}
                                onChange={(event) =>
                                  setModelRows((prev) =>
                                    prev.map((item, i) =>
                                      i === index
                                        ? { ...item, contextWindow: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </label>
                            <label className="space-y-1 text-[length:var(--fs-secondary)] text-text-secondary">
                              <span>{t("Max output tokens")}</span>
                              <TextInput
                                type="number"
                                min="1"
                                placeholder={t("tokens")}
                                value={row.maxTokens}
                                onChange={(event) =>
                                  setModelRows((prev) =>
                                    prev.map((item, i) =>
                                      i === index
                                        ? { ...item, maxTokens: event.target.value }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            </label>
                          </div>

                          <div className="model-effort-editor">
                            <span className="inline-flex items-center gap-1">
                              {t("Available thinking effort")}
                              <InfoPopover ariaLabel={t("About thinking effort levels")}>
                                <p>
                                  {t(
                                    "Check the exact levels when known for accurate control.",
                                  )}
                                </p>
                                <p>
                                  {t(
                                    "If unsure, start with low / high / max; most providers map these to the closest supported level.",
                                  )}
                                </p>
                                {presetDocs ? (
                                  <div className="info-popover-meta">
                                    <a
                                      href={presetDocs.docsUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      {t("View {name} docs ↗", { name: presetDocs.brand })}
                                    </a>
                                    <span>
                                      {t("{date} verified", { date: presetDocs.docsVerified })}
                                    </span>
                                  </div>
                                ) : null}
                              </InfoPopover>
                            </span>
                            <div className="model-effort-levels">
                              {THINKING_LEVEL_OPTIONS.map((level) => {
                                const enabled = effectiveLevels.includes(level);
                                return (
                                  <label key={level}>
                                    <input
                                      type="checkbox"
                                      checked={enabled}
                                      onChange={(event) =>
                                        setModelRows((previous) =>
                                          previous.map((item, itemIndex) => {
                                            if (itemIndex !== index) return item;
                                            const levels = new Set(
                                              item.thinkingLevels ??
                                                item.availableThinkingLevels,
                                            );
                                            if (event.target.checked) levels.add(level);
                                            else levels.delete(level);
                                            const thinkingLevels =
                                              THINKING_LEVEL_OPTIONS.filter((candidate) =>
                                                levels.has(candidate),
                                              );
                                            return {
                                              ...item,
                                              reasoning:
                                                item.reasoning ||
                                                thinkingLevels.some(
                                                  (candidate) => candidate !== "off",
                                                ),
                                              thinkingLevels,
                                            };
                                          }),
                                        )
                                      }
                                    />
                                    {level}
                                  </label>
                                );
                              })}
                            </div>
                            {effectiveLevels.length === 0 ? (
                              <div className="effort-quick-hint">
                                <span>{t("No levels detected. Not sure?")}</span>
                                <button
                                  type="button"
                                  className="effort-quick-btn"
                                  onClick={() =>
                                    setModelRows((previous) =>
                                      previous.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? {
                                              ...item,
                                              reasoning: true,
                                              thinkingLevels: ["low", "high", "max"],
                                            }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  {t("Apply common: low / high / max")}
                                </button>
                              </div>
                            ) : null}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <HintText>
                                {t("The composer offers only the checked levels.")}
                              </HintText>
                              {row.thinkingLevels !== undefined ? (
                                <button
                                  type="button"
                                  className="text-[length:var(--fs-secondary)] text-text-muted underline"
                                  onClick={() =>
                                    setModelRows((previous) =>
                                      previous.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? { ...item, thinkingLevels: undefined }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  {t("Use fetched levels")}
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <div className="model-image-row">
                            <span className="inline-flex items-center gap-1 text-[length:var(--fs-secondary)] text-text-secondary">
                              {t("Image input")}
                              <InfoPopover ariaLabel={t("About image input")}>
                                <p>
                                  {t(
                                    "Most new models support images, so this defaults to Supports images. Switch to Text only for rare text-only models.",
                                  )}
                                </p>
                              </InfoPopover>
                            </span>
                            <div className="segmented-control" role="tablist" aria-label={t("Image input")}>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={!isTextOnly}
                                className={cn("segmented-btn", !isTextOnly && "on")}
                                onClick={() =>
                                  setModelRows((prev) =>
                                    prev.map((item, i) =>
                                      i === index ? { ...item, input: ["text", "image"] } : item,
                                    ),
                                  )
                                }
                              >
                                {t("Supports images")}
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={isTextOnly}
                                className={cn("segmented-btn", isTextOnly && "on")}
                                onClick={() =>
                                  setModelRows((prev) =>
                                    prev.map((item, i) =>
                                      i === index ? { ...item, input: ["text"] } : item,
                                    ),
                                  )
                                }
                              >
                                {t("Text only")}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {!editingOAuth ? <details className="config-advanced space-y-2" open={optionRows.length > 0}>
                <summary className="cursor-pointer text-[length:var(--fs-secondary)] font-semibold text-ink">
                  {t("Advanced options")}
                </summary>
                {optionRows.map((row, index) => (
                  <div key={index} className="grid grid-cols-[2fr_1fr_auto] gap-2">
                    <TextInput
                      placeholder={t("option key")}
                      value={row.key}
                      onChange={(event) =>
                        setOptionRows((prev) =>
                          prev.map((item, i) =>
                            i === index ? { ...item, key: event.target.value } : item
                          )
                        )
                      }
                    />
                    <TextInput
                      placeholder={t("value")}
                      value={row.value}
                      onChange={(event) =>
                        setOptionRows((prev) =>
                          prev.map((item, i) =>
                            i === index
                              ? { ...item, value: event.target.value }
                              : item
                          )
                        )
                      }
                    />
                    <Button
                      variant="ghost"
                      className="text-danger"
                      aria-label={t("Remove")}
                      onClick={() =>
                        setOptionRows((prev) => prev.filter((_, i) => i !== index))
                      }
                    >
                      <i className="ph ph-x" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  variant="secondary"
                  onClick={() =>
                    setOptionRows((prev) => [...prev, { key: "", value: "" }])
                  }
                >
                  {t("+ Add option")}
                </Button>
              </details> : null}

              {discardPrompt("close")}
              {saveResult ? (
                <p
                  role={saveResult.kind === "error" ? "alert" : "status"}
                  className={cn(
                    "text-[length:var(--fs-secondary)]",
                    saveResult.kind === "error"
                      ? "text-danger"
                      : saveResult.kind === "warning"
                        ? "text-warning"
                        : "text-text-secondary",
                  )}
                >
                  {saveResult.text}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={closeEditor} disabled={saving}>
                  {t("Cancel")}
                </Button>
                <Button
                  variant="primary"
                  disabled={saving}
                  onClick={() => void saveProvider()}
                >
                  {saving ? t("Saving...") : t("Save provider")}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
          {!addingProvider && !editorOpen ? (
            <p className="provider-empty-note">
              {t("Choose a provider to see its configuration.")}
            </p>
          ) : null}
          </section>
        </div>
      </div>

      {toast ? (
        <div
          className={cn(
            "fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-md px-4 py-2 text-[length:var(--fs-secondary)] text-surface",
            toast.error ? "bg-danger" : "bg-ink"
          )}
          style={{ boxShadow: "var(--shadow-popup)" }}
        >
          <span>{toast.text}</span>
          {toast.error ? (
            <button
              className="text-surface/80 hover:text-surface"
              aria-label={t("Dismiss")}
              onClick={() => setToast(null)}
            >
              <i className="ph ph-x" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}


