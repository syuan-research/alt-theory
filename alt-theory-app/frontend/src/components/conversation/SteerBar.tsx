import { useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from "react";
import { importPromptFileApi, importPromptTextApi, trashPromptApi } from "@/api/config";
import type { PromptAsset } from "@/api/types";
import { PRESET_TURNS, useApp, useAppLive } from "@/context/AppProvider";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { currentLang, t } from "@/i18n";
import { pathsFromDroppedFiles } from "@/lib/native";
import {
  buildRefinePromptText,
  openPromptQuickSave,
  prefillIndependentChat,
} from "@/lib/promptQuickSave";
import { useWheelScrollX } from "@/lib/useWheelScrollX";
import { WORKSPACE_PATH_MIME } from "@/lib/workspace";

type CatalogKind = "bundled" | "personal" | "prompt";
type FilterTab = "all" | CatalogKind;

interface SteerItem {
  id: string;
  name: string;
  label: string;
  description: string;
  kind: CatalogKind;
  sourceLabel: string;
  prompt?: PromptAsset;
}

export function SteerBar({
  right,
  interactive,
  presetKey,
  steerChipsRef,
  drawerOpen,
  onToggleDrawer,
  stagedPromptIds,
  onTogglePrompt,
  onToast,
}: {
  right: boolean;
  interactive: boolean;
  presetKey: string;
  steerChipsRef: RefObject<HTMLDivElement | null>;
  drawerOpen: boolean;
  onToggleDrawer: (next?: boolean) => void;
  stagedPromptIds: string[];
  onTogglePrompt: (promptId: string) => void;
  onToast: (toast: { text: string; onEdit?: () => void; onUndo?: () => void } | null) => void;
}) {
  const app = useApp();
  const appLive = useAppLive();
  const conv = useConversationContext();
  const main = useMainView();
  const shell = useShell();
  const ctxMenu = useContextMenu();

  const presetState = appLive.presetStates[presetKey];
  const [replacingIdx, setReplacingIdx] = useState<number | null>(null);
  const [replaceQuery, setReplaceQuery] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const promptChipsRef = useRef<HTMLDivElement>(null);
  const twoRow = !right && app.steerLayout === "two-row";
  useWheelScrollX(steerChipsRef, twoRow);
  useWheelScrollX(promptChipsRef, twoRow);

  useEffect(() => {
    if (replacingIdx !== null) {
      window.setTimeout(() => replaceInputRef.current?.focus(), 0);
    }
  }, [replacingIdx]);

  const catalog = useMemo<SteerItem[]>(() => {
    const items: SteerItem[] = [];
    for (const skill of app.discovery?.skills ?? []) {
      if (skill.enabled === false) continue;
      const isBundled = skill.source === "alt-theory";
      items.push({
        id: skill.name,
        name: skill.name,
        label: skill.displayName ?? skill.name,
        description: skill.description ?? "",
        kind: isBundled ? "bundled" : "personal",
        sourceLabel: skill.sourceLabel ?? (isBundled ? "Alt Theory" : t("My skills")),
      });
    }
    for (const prompt of app.discovery?.prompts ?? []) {
      items.push({
        id: prompt.id,
        name: prompt.name,
        label: prompt.name,
        description: prompt.description,
        kind: "prompt",
        sourceLabel: prompt.sourceLabel,
        prompt,
      });
    }
    return items;
  }, [app.discovery]);

  const catalogById = useMemo(() => new Map(catalog.map((item) => [item.id, item])), [catalog]);

  const pinnedItems = useMemo(
    () =>
      app.presetButtons.map((id, idx) => ({
        id,
        idx,
        item: catalogById.get(id) ?? null,
      })),
    [app.presetButtons, catalogById],
  );

  const openPromptInRightPane = (prompt: PromptAsset) => {
    shell.openTarget({ kind: "file", sessionId: null, root: "local", path: prompt.path }, "edit");
  };

  const refinePromptInIndependentChat = (prompt: PromptAsset) => {
    const isZh = currentLang().startsWith("zh");
    const prefill = buildRefinePromptText(prompt.name, prompt.path, isZh);
    prefillIndependentChat(
      {
        openApp: shell.openApp,
        startNewSession: main.startNewSession,
        requestConfirm: app.requestConfirm,
      },
      prefill,
    );
  };

  const applyReplace = (newId: string) => {
    if (replacingIdx === null) return;
    const next = [...app.presetButtons];
    const existingIdx = next.indexOf(newId);
    if (existingIdx >= 0 && existingIdx !== replacingIdx) {
      [next[replacingIdx], next[existingIdx]] = [next[existingIdx], next[replacingIdx]];
    } else {
      next[replacingIdx] = newId;
    }
    app.setPresetButtons(next);
    setReplacingIdx(null);
    setReplaceQuery("");
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const workspacePath = e.dataTransfer?.getData(WORKSPACE_PATH_MIME)?.trim();
    if (workspacePath && /\.(md|txt)$/i.test(workspacePath)) {
      try {
        const res = await importPromptFileApi({ sourcePath: workspacePath, pinToSteer: true });
        await Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]);
        const saved = res.prompt;
        onToast({
          text: t("Added \"{name}\" and pinned to Steer", { name: saved.name }),
          onEdit: () => openPromptInRightPane(saved),
          onUndo: () => {
            void trashPromptApi(saved.path).then(() =>
              Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]),
            );
          },
        });
      } catch {
        /* ignore unreadable workspace drop */
      }
      return;
    }
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => /\.(md|txt)$/i.test(f.name));
    if (!files.length) return;
    try {
      let lastPrompt: PromptAsset | null = null;
      for (const file of files) {
        const [nativePath] = pathsFromDroppedFiles([file]);
        if (nativePath) {
          const res = await importPromptFileApi({ sourcePath: nativePath, pinToSteer: true });
          lastPrompt = res.prompt;
        } else {
          const text = await file.text();
          const res = await importPromptTextApi({ fileName: file.name, content: text, pinToSteer: true });
          lastPrompt = res.prompt;
        }
      }
      await Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]);
      if (lastPrompt) {
        const saved = lastPrompt;
        onToast({
          text: t("Added \"{name}\" and pinned to Steer", { name: saved.name }),
          onEdit: () => openPromptInRightPane(saved),
          onUndo: () => {
            void trashPromptApi(saved.path).then(() =>
              Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]),
            );
          },
        });
      }
    } catch {
      /* ignore unreadable drop */
    }
  };

  const renderChip = (entry: { id: string; idx: number; item: SteerItem | null }) => {
    const { id, idx, item } = entry;
    if (replacingIdx === idx) {
      return (
        <span className="steer-replace-wrap" key={`replace-${idx}`}>
          <input
            ref={replaceInputRef}
            className="steer-replace-input"
            value={replaceQuery}
            placeholder={t("Search replacement…")}
            onChange={(e) => setReplaceQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setReplacingIdx(null);
                setReplaceQuery("");
              }
            }}
          />
          <button
            type="button"
            className="flat"
            onClick={() => { setReplacingIdx(null); setReplaceQuery(""); }}
            aria-label={t("Cancel")}
          >
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </span>
      );
    }

    const isPrompt = item?.kind === "prompt" || id.startsWith("prompt:");
    const isStaged = isPrompt && stagedPromptIds.includes(id);
    const active = !isPrompt && presetState?.name === id ? presetState : null;
    const label = item?.label ?? (id.startsWith("prompt:") ? id.slice("prompt:".length) : id);
    const tipLine = item?.description ? `${label} — ${item.description}` : label;

    return (
      <button
        key={id}
        type="button"
        className={`steer-chip${isPrompt ? " prompt" : ""}${isStaged ? " staged" : ""}${active ? (active.locked ? " locked" : " on") : ""}`}
        disabled={!interactive}
        data-tip={
          active
            ? `${tipLine}\n${active.locked
              ? t("Locked — click to release on your next message")
              : t("Active for {count} more turns — click to lock", { count: active.turnsLeft })}`
            : tipLine
        }
        onClick={() => {
          if (isPrompt) onTogglePrompt(id);
          else app.pressPreset(presetKey, id);
        }}
        onContextMenu={(e) => {
          if (right) return;
          e.preventDefault();
          const prompt = item?.prompt;
          ctxMenu.openAt(e.clientX, e.clientY, [
            {
              label: t("Replace with…"),
              onSelect: () => {
                onToggleDrawer(false);
                setReplacingIdx(idx);
                setReplaceQuery("");
              },
            },
            ...(prompt
              ? [
                  {
                    label: t("Open in right pane"),
                    onSelect: () => openPromptInRightPane(prompt),
                  },
                  {
                    label: t("Ask Alt to refine (independent chat)"),
                    onSelect: () => refinePromptInIndependentChat(prompt),
                  },
                ]
              : []),
            {
              label: t("Remove from Steer"),
              onSelect: () => app.setPresetButtons(app.presetButtons.filter((entryId) => entryId !== id)),
            },
            ...(prompt && prompt.source === "user-prompts"
              ? [
                  {
                    label: t("Move to Trash"),
                    danger: true,
                    onSelect: () =>
                      void trashPromptApi(prompt.path).then(() =>
                        Promise.all([app.refreshDiscovery(), app.refreshSteerSettings()]),
                      ),
                  },
                ]
              : []),
          ]);
        }}
      >
        <span className={`steer-dot ${item?.kind ?? (isPrompt ? "prompt" : "bundled")}`} aria-hidden="true" />
        <span className="steer-label">{label}</span>
        {active?.locked ? (
          <i className="ph ph-lock-simple" aria-hidden="true" />
        ) : active ? (
          <span className="steer-meter" aria-hidden="true">
            {Array.from({ length: PRESET_TURNS }, (_, index) => (
              <i key={index} className={index < active.turnsLeft ? "f" : undefined} />
            ))}
          </span>
        ) : null}
      </button>
    );
  };

  const replaceMatches = useMemo(() => {
    if (replacingIdx === null) return [];
    const q = replaceQuery.trim().toLowerCase();
    return catalog.filter(
      (item) =>
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
  }, [replacingIdx, replaceQuery, catalog]);

  const skillEntries = pinnedItems.filter((e) => !(e.item?.kind === "prompt" || e.id.startsWith("prompt:")));
  const promptEntries = pinnedItems.filter((e) => e.item?.kind === "prompt" || e.id.startsWith("prompt:"));

  return (
    <div
      className={`steer-bar-root${twoRow ? " two-row" : ""}${dragOver ? " drag-over" : ""}`}
      onDragOver={(e) => {
        const types = e.dataTransfer?.types ?? [];
        if (types.includes("Files") || types.includes(WORKSPACE_PATH_MIME)) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      {replacingIdx !== null ? (
        <div className="steer-replace-popover" role="listbox">
          {replaceMatches.length === 0 ? (
            <div className="steer-replace-empty">{t("No matching skills or prompts")}</div>
          ) : (
            replaceMatches.map((item) => (
              <button
                key={item.id}
                type="button"
                className="mi"
                onClick={() => applyReplace(item.id)}
              >
                <span className="steer-replace-row">
                  <span className={`steer-dot ${item.kind}`} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                <span className="steer-replace-src">{item.sourceLabel}</span>
              </button>
            ))
          )}
        </div>
      ) : null}

      {!right ? (
        <button
          type="button"
          className={`steer-gear-btn${drawerOpen ? " open" : ""}`}
          data-tip={t("Manage Steer buttons")}
          aria-label={t("Manage Steer buttons")}
          aria-expanded={drawerOpen}
          onClick={() => {
            setReplacingIdx(null);
            onToggleDrawer();
          }}
        >
          <i className="ph ph-gear" aria-hidden="true" />
        </button>
      ) : null}

      {!twoRow ? (
        <div className="steer-chips" ref={steerChipsRef}>
          {pinnedItems.map(renderChip)}
        </div>
      ) : (
        <div className="steer-two-rows">
          <div className="steer-subrow">
            <i className="ph ph-sparkle steer-row-icon" data-tip={t("Skills")} aria-hidden="true" />
            <div className="steer-chips" ref={steerChipsRef}>
              {skillEntries.map(renderChip)}
            </div>
          </div>
          <div className="steer-subrow">
            <i className="ph ph-chat-teardrop-text steer-row-icon" data-tip={t("Prompts")} aria-hidden="true" />
            <div className="steer-chips" ref={promptChipsRef}>
              {promptEntries.length > 0 ? (
                promptEntries.map(renderChip)
              ) : (
                <button
                  type="button"
                  className="steer-empty-add"
                  data-tip={t("Create a prompt, or drop a .md / .txt file here")}
                  onClick={() => openPromptQuickSave({ body: "", fromChat: Boolean(conv.sessionId), pinByDefault: true })}
                >
                  <i className="ph ph-plus" aria-hidden="true" />
                  <span>{t("Add prompt")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {ctxMenu.element}
    </div>
  );
}

/** Expandable drawer opened by the Steer gear icon, anchored directly above the deck. */
export function SteerDrawer({
  open,
  onClose,
  fromChat,
}: {
  open: boolean;
  onClose: () => void;
  fromChat: boolean;
}) {
  const app = useApp();
  const shell = useShell();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");

  // Esc closes the drawer (placed before early return to keep hook order stable).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(".find-bar, .ctx-menu")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const personalSkills = (app.discovery?.skills ?? []).filter(
    (s) => s.enabled !== false && s.source !== "alt-theory",
  );
  const items: SteerItem[] = [
    ...(app.discovery?.prompts ?? []).map((prompt) => ({
      id: prompt.id,
      name: prompt.name,
      label: prompt.name,
      description: prompt.description,
      kind: "prompt" as const,
      sourceLabel: prompt.sourceLabel,
      prompt,
    })),
    ...(app.discovery?.skills ?? [])
      .filter((s) => s.enabled !== false)
      .map((skill) => ({
        id: skill.name,
        name: skill.name,
        label: skill.displayName ?? skill.name,
        description: skill.description ?? "",
        kind: (skill.source === "alt-theory" ? "bundled" : "personal") as CatalogKind,
        sourceLabel: skill.sourceLabel ?? (skill.source === "alt-theory" ? "Alt Theory" : t("My skills")),
      })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (tab !== "all" && item.kind !== tab) return false;
    return (
      !q ||
      item.label.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
    );
  });

  const togglePin = (id: string) => {
    const picked = app.presetButtons.includes(id);
    app.setPresetButtons(
      picked ? app.presetButtons.filter((n) => n !== id) : [...app.presetButtons, id],
    );
  };

  return (
    <div className="steer-drawer" role="region" aria-label={t("Manage Steer buttons")}>
      <div className="steer-drawer-top">
        <input
          type="text"
          className="steer-drawer-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("Search skills or prompts…")}
          autoFocus
        />
        {(
          [
            ["all", t("All")],
            ["prompt", t("Prompts")],
            ["personal", t("My skills")],
            ["bundled", t("Built-in")],
          ] as Array<[FilterTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`steer-drawer-tab${tab === key ? " active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {personalSkills.length === 0 && (tab === "all" || tab === "personal") ? (
        <div className="steer-drawer-empty">
          <span>{t("No personal skills found?")}</span>
          <button
            type="button"
            className="flat"
            onClick={() => {
              onClose();
              shell.openSettings("skills");
            }}
          >
            {t("Add or scan skill folders")}
          </button>
        </div>
      ) : null}

      <div className="steer-drawer-grid">
        {filtered.map((item) => {
          const picked = app.presetButtons.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              className={`steer-drawer-item${picked ? " on" : ""}`}
              data-tip={item.description ? `${item.sourceLabel} — ${item.description}` : item.sourceLabel}
              onClick={() => togglePin(item.id)}
            >
              <span className={`steer-dot ${item.kind}`} aria-hidden="true" />
              <span>{item.label}</span>
              <i className={`ph ${picked ? "ph-check" : "ph-plus"}`} aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <div className="steer-drawer-foot">
        <div className="steer-drawer-foot-left">
          <button
            type="button"
            className="flat"
            onClick={() => {
              onClose();
              openPromptQuickSave({ body: "", fromChat, pinByDefault: true });
            }}
          >
            <i className="ph ph-plus" aria-hidden="true" /> {t("New prompt")}
          </button>
          <button
            type="button"
            className="flat"
            onClick={() => app.setSteerLayout(app.steerLayout === "two-row" ? "single" : "two-row")}
          >
            {app.steerLayout === "two-row" ? t("Layout: Two rows") : t("Layout: Single row")}
          </button>
          <button
            type="button"
            className="flat"
            onClick={() => {
              onClose();
              shell.openSettings("skills");
            }}
          >
            <i className="ph ph-sliders-horizontal" aria-hidden="true" /> {t("Skills & Prompts settings…")}
          </button>
        </div>
        <button type="button" className="flat" onClick={onClose}>
          {t("Done")}
        </button>
      </div>
    </div>
  );
}
