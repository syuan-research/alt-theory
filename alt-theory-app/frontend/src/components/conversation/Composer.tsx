import { useEffect, useRef, useState } from "react";
import { useWheelScrollX } from "@/lib/useWheelScrollX";
import { useApp, useAppLive } from "@/context/AppProvider";
import { updateDraft, useDraft } from "@/lib/draft";
import { useConversationContext } from "@/context/ConversationContext";
import { useShell } from "@/context/ShellContext";
import { Grab } from "@/components/ui/Grab";
import { ApprovalDock } from "@/components/conversation/ApprovalDock";
import { ModelChip } from "@/components/conversation/ModelChip";
import { PermissionChip } from "@/components/conversation/PermissionChip";
import { useComposerRow } from "@/components/conversation/useComposerRow";
import { ContextRing } from "@/components/conversation/ContextRing";
import { CtxPicker } from "@/components/conversation/CtxPicker";
import { ComposerDeck } from "@/components/conversation/ComposerDeck";
import { SteerBar, SteerDrawer } from "@/components/conversation/SteerBar";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";
import { QueuedCards } from "@/components/conversation/QueuedCards";
import { ScheduleComposePopover, ScheduledCards } from "@/components/conversation/ScheduledCards";
import { hasRunNotes, NoticeLine, RunStatusSlot } from "@/components/conversation/RunNotes";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { SlashPalette, SkillDraftChip, useSlashCommands, useSlashPalette } from "@/components/conversation/SlashPalette";
import { KB_OFF_VALUE } from "@/lib/constants";
import { useComposerAttachments } from "./useComposerAttachments";
import { t } from "@/i18n";
import { useAutosizeTextarea } from "@/lib/autosizeTextarea";
import { dismissApprovalHint, useApprovalReviewer } from "@/lib/approvalReviewer";
import { promptWithSessionReferences } from "@/lib/sessionDrag";
import { openPromptQuickSave } from "@/lib/promptQuickSave";
import { ConversationReferences } from "./ConversationReferences";
import { GuidancePicker } from "./GuidancePicker";
import { ComposerSuggestion } from "./ComposerSuggestion";
import { useComposerSuggestion } from "@/hooks/useComposerSuggestion";
import { getProactiveGuidanceForConversation, useGuidancePreferences } from "@/lib/guidancePreferences";
import { ROLE_FILE_SNAPSHOT_NAME } from "../../../../shared/role-file";

type MenuKey = "model" | "role" | "kb" | "guidance" | "presetcfg" | "perm" | null;
const SHOW_HELP_STARTERS = false;

/** Composer variant: `empty` = new-conversation (mode via cards, no switch). */
export function Composer({ variant, placement = "center" }: {
  variant: "empty" | "live";
  placement?: "center" | "right";
}) {
  const app = useApp();
  const appLive = useAppLive();
  const conv = useConversationContext();
  const shell = useShell();
  const right = placement === "right";
  const prefPrefix = right ? "alt-right-" : "alt-";
  const frontKey = `${prefPrefix}deck-front`;
  const foldedKey = `${prefPrefix}composer-folded`;
  // The editor subscribes directly to this conversation's draft so keystrokes
  // never propagate through ConversationContext or MainViewContext.
  const { draft: convDraft, saveFailed: draftSaveFailed } = useDraft(conv.draftKey);
  const draft = convDraft.text;
  const stagedWorkspacePaths = convDraft.attachments;
  const stagedSessions = convDraft.sessions;
  const setDraft = conv.setDraftText;
  const [menu, setMenu] = useState<MenuKey>(null);
  const sendMenu = useContextMenu();
  const [scheduleDraft, setScheduleDraft] = useState<{
    sessionId: string;
    initialText: string;
    initialScheduledAt: number;
    attachments?: string[];
    continueFromBreakpoint: boolean;
    proactiveGuidance: boolean;
    title?: string;
  } | null>(null);
  useEffect(() => {
    setScheduleDraft((prev) => (prev && prev.sessionId !== conv.sessionId ? null : prev));
  }, [conv.sessionId]);
  // Preset toolbar (v1.4 round 1): open state survives reloads; the active
  // press/lock state lives in AppProvider so it survives pane switches.
  // The deck's front card (set / steer / desk) survives reloads; "alt-preset-open" was its first form.
  const [deckFront, setDeckFront] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(frontKey);
      if (saved === "set" || saved === "steer") return saved;
      return !right && window.localStorage.getItem("alt-preset-open") === "1" ? "steer" : "set";
    }
    catch { return "set"; }
  });
  const presetOpen = deckFront === "steer";
  const [steerDrawerOpen, setSteerDrawerOpen] = useState(false);
  const [stagedPromptIds, setStagedPromptIds] = useState<string[]>([]);
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [steerToast, setSteerToast] = useState<{ text: string; onEdit?: () => void; onUndo?: () => void } | null>(null);
  useEffect(() => {
    if (!steerToast) return;
    const id = window.setTimeout(() => setSteerToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [steerToast]);
  useEffect(() => {
    if (!presetOpen) setSteerDrawerOpen(false);
  }, [presetOpen]);
  useEffect(() => {
    setStagedPromptIds([]);
    setExpandedPromptId(null);
  }, [conv.draftKey]);
  const toggleStagedPrompt = (promptId: string) => {
    setStagedPromptIds((cur) => {
      if (cur.includes(promptId)) {
        if (expandedPromptId === promptId) setExpandedPromptId(null);
        return cur.filter((id) => id !== promptId);
      }
      return [...cur, promptId];
    });
  };
  // Folded, the composer keeps only the message and the send button (owner 2026-11-27).
  const [folded, setFoldedState] = useState(() => { try { return window.localStorage.getItem(foldedKey) === "1"; } catch { return false; } });
  const [deckHoverHold, setDeckHoverHold] = useState(false);
  useEffect(() => {
    if (!deckHoverHold) return;
    const release = () => setDeckHoverHold(false);
    window.addEventListener("pointermove", release, { once: true });
    return () => window.removeEventListener("pointermove", release);
  }, [deckHoverHold]);
  const setFolded = (next: boolean) => {
    setFoldedState(next);
    setMenu(null);
    // Folding drops the deck under a still pointer (the handle sits below its spines):
    // keep this composer's spines quiet until the pointer moves (scoped to .composer-col).
    setDeckHoverHold(true);
    try { window.localStorage.setItem(foldedKey, next ? "1" : "0"); } catch { /* per-device convenience */ }
  };
  const toggleFoldOnBlank = useFoldOnBlankDoubleClick(!folded, () => setFolded(!folded), { toggle: true });
  const [moreHelpStarters, setMoreHelpStarters] = useState(false);
  const [helpQuestionArmed, setHelpQuestionArmed] = useState(false);
  const bringFront = (key: string) => {
    setDeckFront(key);
    try { window.localStorage.setItem(frontKey, key); } catch { /* per-device convenience */ }
  };
  const rowRef = useRef<HTMLDivElement>(null);
  const steerChipsRef = useRef<HTMLDivElement>(null);
  useWheelScrollX(steerChipsRef, presetOpen);
  const rowClassName = useComposerRow(rowRef);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const wandRef = useRef<HTMLButtonElement>(null);

  // Grow with content up to the CSS max-height (~8 lines), then scroll.
  useAutosizeTextarea(textareaRef, draft);

  // Close menus on outside click (mirrors the prototype's body-click close).
  useEffect(() => {
    if (!menu) return;
    const onDoc = (e: MouseEvent) => {
      if (!rowRef.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenu(null);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [menu]);

  const slashCommands = useSlashCommands({
    live: variant === "live",
    onSelectPrompt: toggleStagedPrompt,
  });

  const palette = useSlashPalette({ draft, commands: slashCommands, setDraft });

  // Close the slash/skills palette on outside click or Escape.
  useEffect(() => {
    if (!palette.open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (paletteRef.current?.contains(target) ||
          wandRef.current?.contains(target) ||
          textareaRef.current?.contains(target))
      ) {
        return;
      }
      palette.dismiss();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      palette.dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
    };
  }, [palette.open, palette.dismiss]);

  // Text handed back — Stop's unsent queue (card 11), a refused or lost
  // send — is already in this conversation's draft; the editor takes focus.
  useEffect(() => {
    if (conv.draftReturns) window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [conv.draftReturns]);

  const interactive = conv.sessionReady;
  const hasText = draft.trim().length > 0;
  const [composing, setComposing] = useState(false);
  const canAttach = interactive;
  const fileInput = useRef<HTMLInputElement>(null);
  const { attachCopies, dragOver, dropHandlers, onPaste } = useComposerAttachments();
  // Permission (owner 2026-09-25): read-only / Ask / Full. On the draft
  // screen the choice applies once the first message materializes the
  // session.
  const altControlsDisabled = app.runtimeMode === "native-pi";
  const stopping = conv.runState.stopping || conv.runState.jumping !== null;
  const canSend =
    interactive && !stopping &&
    (hasText || stagedWorkspacePaths.length > 0 || stagedSessions.length > 0 || stagedPromptIds.length > 0);
  const presetKey = conv.draftKey;
  const presetState = appLive.presetStates[presetKey];

  /**
   * Send what is typed plus staged prompts and files.
   * User prompts are sent verbatim as the user's own words (no wrapper).
   */
  const assembleDraft = () => {
    const typed = palette.prompt.trim();
    const attachments = [...stagedWorkspacePaths];
    const sessions = [...stagedSessions];
    const promptBodies = stagedPromptIds
      .map((id) => (app.discovery?.prompts ?? []).find((p) => p.id === id)?.body.trim())
      .filter((b): b is string => Boolean(b));
    const hasContent = Boolean(typed || attachments.length || sessions.length || promptBodies.length);
    if (!hasContent) return { typed, text: "", attachments, hasContent: false };
    const body = [...promptBodies, promptWithSessionReferences(typed, sessions)].filter(Boolean).join("\n\n");
    const pending = app.pendingPreset(presetKey);
    const combined = pending?.texts.length ? [...pending.texts, body].filter(Boolean).join("\n\n") : body;
    const text = pending?.invoke ? `/skill:${pending.invoke} ${combined}` : combined;
    return { typed, text, attachments, hasContent: true };
  };

  const sendDraft = (): boolean => {
    if (palette.runImmediate()) return true;
    const assembled = assembleDraft();
    if (!assembled.hasContent) return false;
    const sent = conv.prompt(assembled.text, assembled.attachments, assembled.typed);
    if (sent) {
      app.presetSent(presetKey);
      setStagedPromptIds([]);
      setExpandedPromptId(null);
    }
    return sent;
  };

  // Nothing to send after a stopped or failed turn: the send button continues
  // that turn from where it broke off (owner 2026-11-26), and so does Enter.
  const canContinue = interactive && !canSend && !helpQuestionArmed && Boolean(conv.recovery?.canContinue) && !conv.isRunning;
  const handleSubmit = () => {
    if (stopping) return;
    if (canContinue) {
      conv.continueLatest();
      return;
    }
    // A help question carries no files: staged ones stay for the next message.
    const attachments = helpQuestionArmed ? [] : [...stagedWorkspacePaths];
    const sent = helpQuestionArmed
      ? conv.invokeSkill("at-alt-theory-help", draft)
      : sendDraft();
    if (sent) {
      conv.clearDraft(attachments);
      setHelpQuestionArmed(false);
    }
  };
  const approval = conv.approvals.find(
    (request) => request.sessionId === conv.sessionId,
  );
  const hasPendingQuestion = conv.questions.some(
    (request) => request.sessionId === conv.sessionId,
  );
  const guidance = useGuidancePreferences(conv.sessionId);
  const composerIdle =
    variant === "live" &&
    interactive &&
    !hasText &&
    !composing &&
    !palette.open &&
    stagedWorkspacePaths.length === 0 &&
    stagedSessions.length === 0 &&
    stagedPromptIds.length === 0;
  const suggestionState = useComposerSuggestion({
    sessionId: conv.sessionId,
    messages: conv.messages,
    completedRunCount: conv.completedRunCount,
    isRunning: conv.isRunning,
    hasPendingApproval: Boolean(approval),
    hasPendingQuestion,
    enabled: guidance.suggestionsEnabled,
    preferences: guidance.suggestionPrefs,
    composerIdle,
  });
  const acceptSuggestion = (text: string) => {
    suggestionState.markAccepted();
    setDraft(text);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    }, 0);
  };

  const stageHelpQuestion = (question: string) => {
    setHelpQuestionArmed(true);
    setDraft((current) =>
      current.trim() ? current.trimEnd() + "\n\n" + question : question,
    );
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const applyGeneralKnowledgeWork = () => {
    if (app.runtimeMode !== "alt-theory") return;
    conv.switchRolePreset(null);
    conv.switchKb(KB_OFF_VALUE);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  };

  // ctx-line labels
  // A switch chosen mid-run renders as the chosen value plus the pending
  // mark (same rule as deferred mode/model switches).
  const roleSlug = conv.selectors.rolePresetSlug;
  const roleFile = conv.rolePresetFile;
  const savedRoleFile = conv.savedRolePresetFile;
  const roleLabel = roleFile
    ? t("Role file: {name}", { name: roleFile.displayName })
    : roleSlug
      ? (app.discovery?.rolePresets.find(
          (r) => r.slug === roleSlug,
        )?.userLabel ??
        app.discovery?.rolePresets.find(
          (r) => r.slug === roleSlug,
        )?.displayName ??
        roleSlug)
      : "No role";
  const kbDomain = conv.selectors.currentDomain;
  const kbOff = kbDomain === KB_OFF_VALUE;
  const kbLabel = kbOff
    ? t("No knowledge base")
    : t(app.discovery?.kbDomains.find(
        (k) => k.slug === kbDomain,
      )?.displayName ?? "Knowledge base");

  const toggle = (key: MenuKey) => {
    palette.dismiss();
    setMenu((prev) => (prev === key ? null : key));
  };
  const openScheduleComposer = (scheduledAt: number, opts?: { continueFromBreakpoint?: boolean; title?: string }) => {
    const sessionId = conv.sessionId;
    if (!sessionId) return;
    const assembled = assembleDraft();
    const isContinue = Boolean(opts?.continueFromBreakpoint) && !assembled.hasContent;
    setScheduleDraft({
      sessionId,
      initialText: isContinue ? "" : assembled.text,
      initialScheduledAt: scheduledAt,
      attachments: isContinue || assembled.attachments.length === 0 ? undefined : assembled.attachments,
      continueFromBreakpoint: isContinue,
      proactiveGuidance: getProactiveGuidanceForConversation(sessionId),
      title: opts?.title,
    });
  };
  const sendContextMenuProps = sendMenu.bind(
    () => [
      {
        label: t("Send in 30 minutes"),
        icon: "ph-clock",
        onSelect: () => openScheduleComposer(Date.now() + 30 * 60_000, { continueFromBreakpoint: canContinue }),
      },
      {
        label: t("Send in 1 hour"),
        icon: "ph-clock",
        onSelect: () => openScheduleComposer(Date.now() + 60 * 60_000, { continueFromBreakpoint: canContinue }),
      },
      {
        label: t("Custom time…"),
        icon: "ph-calendar-blank",
        onSelect: () => openScheduleComposer(Date.now() + 30 * 60_000, { continueFromBreakpoint: canContinue }),
      },
    ],
    { enabled: Boolean(conv.sessionId) },
  );
  const needsModel = !right &&
    app.localConfig !== null &&
    !app.localConfig.activeUsable &&
    !conv.modelOverride &&
    !conv.currentSessionModel;
  // Smart approval on auto: say which model reviews, until the user picks
  // one or turns the hint off for good (ruling G).
  const reviewer = useApprovalReviewer();
  const reviewerHint = !right &&
    (conv.permission === "smart" || conv.permission === "smart-strict") && reviewer !== null && reviewer.reviewer === null && !reviewer.hintDismissed;

  return (
    <div className={right ? "composer-wrap right-composer-wrap" : "composer-wrap"}>
      <div className={`composer-col${deckHoverHold ? " deck-hover-hold" : ""}`}>
        {approval ? (
          <ApprovalDock
            request={approval}
            sessionId={conv.sessionId}
            onRespond={conv.respondApproval}
          />
        ) : null}

        {hasRunNotes(conv, true, draftSaveFailed) || reviewerHint || needsModel ? (
          <div className="composer-notes">
            <RunStatusSlot tips={!right} />
            <NoticeLine
              onScheduleContinue={conv.sessionId ? (resetAtMs) => {
                const targetTime = resetAtMs && resetAtMs > Date.now() ? resetAtMs : Date.now() + 30 * 60_000;
                openScheduleComposer(targetTime, {
                  continueFromBreakpoint: true,
                  title: t("Schedule continue"),
                });
              } : undefined}
              onSwitchModel={() => toggle("model")}
            />
            {needsModel ? (
              <span className="danger">
                {app.localConfig?.anyUsable
                  ? t("Choose a model for this conversation, or set a default in Settings.")
                  : t("No usable model is configured.")}{" "}
                <button
                  type="button"
                  className="flat"
                  onClick={() => shell.openSettings("models")}
                >
                  {t("Open Settings → Models")}
                </button>
                {" · "}
                <button
                  type="button"
                  className="flat"
                  onClick={shell.openExternalAiSetup}
                >
                  {t("Ask another AI to help configure it")}
                </button>
              </span>
            ) : null}
            {reviewerHint ? (
              <span>
                {t("Smart approval uses the conversation model by default.")}{" "}
                <button
                  type="button"
                  className="flat"
                  onClick={() => {
                    shell.openSettings("general");
                    // The reviewer card sits below the fold of General.
                    window.setTimeout(() => document.getElementById("approval-reviewer")?.scrollIntoView({ block: "center" }), 300);
                  }}
                >
                  {t("Set reviewer (recommended)")}
                </button>
                {" · "}
                <button type="button" className="flat" onClick={dismissApprovalHint}>
                  {t("Don't show again")}
                </button>
              </span>
            ) : null}
          </div>
        ) : null}

        <SkillDraftChip palette={palette} />
        {stagedPromptIds.length > 0 ? (
          <div className="staged-prompts" aria-label={t("Selected prompts")}>
            <div className="staged-prompts-row">
              {stagedPromptIds.map((id) => {
                const prompt = (app.discovery?.prompts ?? []).find((p) => p.id === id);
                if (!prompt) return null;
                const expanded = expandedPromptId === id;
                return (
                  <span
                    className={`staged-prompt-chip${expanded ? " expanded" : ""}`}
                    key={id}
                    onClick={() => setExpandedPromptId(expanded ? null : id)}
                  >
                    <i className="ph ph-chat-centered-text" aria-hidden="true" />
                    <span>{prompt.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleStagedPrompt(id);
                      }}
                      aria-label={t("Remove prompt")}
                    >
                      <i className="ph ph-x" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
            {expandedPromptId ? (() => {
              const prompt = (app.discovery?.prompts ?? []).find((p) => p.id === expandedPromptId);
              return prompt ? <div className="staged-prompt-preview">{prompt.body}</div> : null;
            })() : null}
          </div>
        ) : null}
        <ConversationReferences />
        {stagedWorkspacePaths.length > 0 ? (
          <div className="staged-attachments" aria-label={t("Attached files")}>
            {stagedWorkspacePaths.map((path) => (
              <span className="attachment-chip" key={path} data-tip={path}>
                <i className="ph ph-paperclip" aria-hidden="true" />
                <span>{path.split(/[\\/]/).pop() || path}</span>
                <button
                  type="button"
                  onClick={() => conv.unstage([path])}
                  data-tip={t("Remove attached file")}
                  aria-label={t("Remove attached file")}
                >
                  <i className="ph ph-x" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <QueuedCards onEdit={() => window.setTimeout(() => textareaRef.current?.focus(), 0)} />
        <ScheduledCards
          onRestoreDraft={(text, attachments) => {
            setDraft(text);
            if (attachments?.length) conv.stage(...attachments);
            window.setTimeout(() => textareaRef.current?.focus(), 0);
          }}
        />
        {scheduleDraft && scheduleDraft.sessionId === conv.sessionId ? (
          <ScheduleComposePopover
            key={scheduleDraft.sessionId}
            sessionId={scheduleDraft.sessionId}
            initialText={scheduleDraft.initialText}
            initialScheduledAt={scheduleDraft.initialScheduledAt}
            attachments={scheduleDraft.attachments}
            continueFromBreakpoint={scheduleDraft.continueFromBreakpoint}
            proactiveGuidance={scheduleDraft.proactiveGuidance}
            title={scheduleDraft.title}
            onCreated={() => {
              const targetSessionId = scheduleDraft.sessionId;
              const wasContinue = scheduleDraft.continueFromBreakpoint;
              const sentAttachments = scheduleDraft.attachments ?? [];
              setScheduleDraft((prev) => (prev?.sessionId === targetSessionId ? null : prev));
              if (!wasContinue) {
                updateDraft(targetSessionId, (draft) => ({
                  ...draft,
                  text: "",
                  attachments: draft.attachments.filter((path) => !sentAttachments.includes(path)),
                  sessions: [],
                }));
                app.presetSent(presetKey);
                if (conv.sessionId === targetSessionId) {
                  setStagedPromptIds([]);
                  setExpandedPromptId(null);
                }
              }
            }}
            onClose={() => setScheduleDraft(null)}
          />
        ) : null}

        {!right && steerToast ? (
          <div className="steer-toast" role="status">
            <span>{steerToast.text}</span>
            {steerToast.onEdit ? (
              <button type="button" className="flat" onClick={() => { steerToast.onEdit?.(); setSteerToast(null); }}>
                {t("Edit")}
              </button>
            ) : null}
            {steerToast.onUndo ? (
              <button type="button" className="flat" onClick={() => { steerToast.onUndo?.(); setSteerToast(null); }}>
                {t("Undo")}
              </button>
            ) : null}
          </div>
        ) : null}

        {!right ? (
          <SteerDrawer
            open={presetOpen && steerDrawerOpen}
            onClose={() => setSteerDrawerOpen(false)}
            fromChat={variant === "live"}
          />
        ) : null}

        <ComposerDeck
          awayKey={`${prefPrefix}deck-away`}
          front={deckFront === "steer" ? "steer" : "set"}
          onFront={bringFront}
          cards={[
            {
              key: "set",
              name: t("Role and knowledge"),
              icon: "ph-user-circle",
              content: (
                <>
                  <CtxPicker
                    className="role-picker"
                    icon="ph-user-circle"
                    label={roleLabel}
                    open={menu === "role"}
                    onToggle={() => toggle("role")}
                    disabled={altControlsDisabled}
                    pending={conv.pendingChanges.rolePresetSlug !== undefined || conv.pendingChanges.rolePresetFromFile !== undefined}
                  >
                    {roleFile || savedRoleFile ? (
                      <button
                        type="button"
                        className="mi"
                        aria-current={roleFile ? "true" : undefined}
                        data-tip={t("View role file")}
                        onClick={() => {
                          if (conv.sessionId) {
                            shell.openTarget({
                              kind: "file",
                              sessionId: conv.sessionId,
                              root: "records",
                              path: ROLE_FILE_SNAPSHOT_NAME,
                            });
                          }
                          setMenu(null);
                        }}
                      >
                        <span>
                          {roleFile
                            ? t("Role file: {name}", { name: roleFile.displayName })
                            : t("View saved role file: {name}", { name: savedRoleFile!.displayName })}
                        </span>
                        {roleFile ? <i className="ph ph-check check" /> : <i className="ph ph-file-text" />}
                      </button>
                    ) : null}
                    {!roleFile && savedRoleFile ? (
                      <button
                        type="button"
                        className="mi"
                        onClick={() => (conv.switchRolePreset(null, true), setMenu(null))}
                      >
                        <span>{t("Restore saved role file: {name}", { name: savedRoleFile.displayName })}</span>
                        <i className="ph ph-arrow-counter-clockwise" />
                      </button>
                    ) : null}
                    {roleFile || savedRoleFile ? <div className="sep" /> : null}
                    {(app.discovery?.rolePresets ?? []).map((r) => (
                      <button type="button" key={r.slug} className="mi" aria-current={roleSlug === r.slug ? "true" : undefined} onClick={() => (conv.switchRolePreset(r.slug), setMenu(null))}>
                        <span>{r.userLabel || r.displayName}</span>
                        {roleSlug === r.slug ? <i className="ph ph-check check" /> : null}
                      </button>
                    ))}
                    {app.discovery?.rolePresets.length ? <div className="sep" /> : null}
                    <button type="button" className="mi" aria-current={!roleSlug && !roleFile ? "true" : undefined} onClick={() => (conv.switchRolePreset(null), setMenu(null))}>
                      <span>{t("No role")}</span>
                      {!roleSlug && !roleFile ? <i className="ph ph-check check" /> : null}
                    </button>
                  </CtxPicker>
                  <CtxPicker
                    className="kb-picker"
                    icon="ph-book-open"
                    label={kbLabel}
                    open={menu === "kb"}
                    onToggle={() => toggle("kb")}
                    disabled={altControlsDisabled}
                    pending={conv.pendingChanges.kbDomain !== undefined}
                  >
                    {(app.discovery?.kbDomains ?? [])
                      .filter((k) => k.slug !== KB_OFF_VALUE)
                      .map((k) => (
                        <button type="button" key={k.slug} className="mi" onClick={() => (conv.switchKb(k.slug), setMenu(null))}>
                          <span>{t(k.displayName)}</span>
                          {kbDomain === k.slug ? <i className="ph ph-check check" /> : null}
                        </button>
                      ))}
                    <div className="sep" />
                    <button type="button" className="mi" onClick={() => (conv.switchKb(KB_OFF_VALUE), setMenu(null))}>
                      <span>{t("No knowledge base")}</span>
                      {kbOff ? <i className="ph ph-check check" /> : null}
                    </button>
                  </CtxPicker>
                  <GuidancePicker
                    sessionId={conv.sessionId}
                    open={menu === "guidance"}
                    onToggle={() => toggle("guidance")}
                    canGenerateSuggestion={suggestionState.canGenerate}
                    onGenerateSuggestion={() => {
                      setMenu(null);
                      suggestionState.generate();
                    }}
                  />
                </>
              ),
            },
            {
              key: "steer",
              name: t("Steer"),
              icon: "ph-lightning",
              tone: "blue" as const,
              live: Boolean(presetState || stagedPromptIds.length > 0),
              content: (
                <SteerBar
                  right={right}
                  interactive={interactive}
                  presetKey={presetKey}
                  steerChipsRef={steerChipsRef}
                  drawerOpen={steerDrawerOpen}
                  onToggleDrawer={(next) => setSteerDrawerOpen((cur) => (next === undefined ? !cur : next))}
                  stagedPromptIds={stagedPromptIds}
                  onTogglePrompt={toggleStagedPrompt}
                  onToast={setSteerToast}
                />
              ),
            },
          ]}
        />

        <SlashPalette palette={palette} containerRef={paletteRef} />
        <ComposerSuggestion
          suggestion={suggestionState.suggestion}
          refreshing={suggestionState.refreshing}
          onAccept={acceptSuggestion}
          onRefresh={suggestionState.refresh}
          onDismiss={suggestionState.dismiss}
        />

        {variant === "empty" && SHOW_HELP_STARTERS ? (
          <div className="empty-help-starters">
            <div className="starter-grid">
              {[
                t("Help me connect a model or API provider."),
                t("What can Alt Theory do, and which permission should I choose?"),
                t("What Skills are available, and what words trigger them?"),
                t("What are subagents, and when will Alt use one?"),
                ...(moreHelpStarters
                  ? [
                      t("How do Branch and BTW differ?"),
                      t("How do roles and knowledge sets change a conversation?"),
                    ]
                  : []),
              ].map((question) => (
                <button key={question} onClick={() => stageHelpQuestion(question)}>
                  {question}
                </button>
              ))}
            </div>
            <div className="starter-foot">
              <button
                className="starter-more"
                onClick={() => setMoreHelpStarters((open) => !open)}
              >
                {moreHelpStarters ? t("Fewer questions") : t("More questions")}
              </button>
              <button
                className="general-work-preset"
                disabled={app.runtimeMode !== "alt-theory"}
                data-tip={t("Temporary preset: no role and no knowledge base. You can edit every choice before Send.")}
                onClick={applyGeneralKnowledgeWork}
              >
                <i className="ph ph-briefcase" />
                {t("General knowledge work")}
              </button>
            </div>
          </div>
        ) : null}

        <div
          className={`composer${folded ? " folded" : ""}${dragOver ? " file-drag-over" : ""}`}
          {...dropHandlers}
          {...toggleFoldOnBlank}
        >
          <Grab className="composer-grab" folded={folded} onFold={setFolded} toward="down" fullEdge />
          <textarea
            ref={textareaRef}
            rows={1}
            onPaste={onPaste}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            value={palette.text}
            onChange={(e) => {
              palette.setText(e.target.value);
              palette.reset();
            }}
            placeholder={!interactive ? t("Connecting…") : right ? t("Reply here") : t("Message Alt. Type / for commands.")}
            disabled={!interactive}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || composing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                if (menu) setMenu(null);
                else if (palette.open) palette.dismiss();
                else if (steerDrawerOpen) setSteerDrawerOpen(false);
                else if (conv.isRunning && !stopping) conv.abort();
                return;
              }
              if (palette.onKeyDown(e)) return;
              if (
                e.key === "Tab" &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                !menu &&
                !palette.open &&
                !hasText &&
                suggestionState.suggestion
              ) {
                e.preventDefault();
                acceptSuggestion(suggestionState.suggestion);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />
          <div
            className={rowClassName}
            ref={rowRef}
          >
            {/* commands and skills: opens the / palette, same as typing / */}
            <button
              ref={wandRef}
              className="flat"
              data-tip={t("Commands and skills…")}
              aria-expanded={palette.open}
              onClick={(e) => {
                e.stopPropagation();
                setMenu(null);
                if (palette.open) {
                  palette.dismiss();
                } else {
                  palette.browse();
                  textareaRef.current?.focus();
                }
              }}
            >
              <i className="ph ph-magic-wand" />
            </button>
            {!right && hasText ? (
              <button
                type="button"
                className="flat"
                data-tip={t("Save draft as prompt")}
                aria-label={t("Save draft as prompt")}
                onClick={() => openPromptQuickSave({ body: draft.trim(), fromChat: variant === "live", pinByDefault: true })}
              >
                <i className="ph ph-chat-centered-text" aria-hidden="true" />
              </button>
            ) : null}
            {/* First-level attach, in every conversation. */}
            {canAttach ? (
              <>
                <button
                  className="flat"
                  data-tip={t("Add a file: copied into this conversation's folder and converted to text")}
                  aria-label={t("Add a file")}
                  onClick={() => fileInput.current?.click()}
                >
                  <i className="ph ph-paperclip" />
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => {
                    attachCopies([...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
              </>
            ) : null}
            <PermissionChip
              open={menu === "perm"}
              onToggle={() => toggle("perm")}
              onClose={() => setMenu(null)}
            />

            <ModelChip
              open={menu === "model"}
              onToggle={() => toggle("model")}
            />
            <ContextRing />

            {conv.isRunning ? (
              <>
                <button
                  className="send"
                  disabled={!canSend}
                  onClick={handleSubmit}
                  {...sendContextMenuProps}
                  aria-label={t("Queue message")}
                  data-tip={t("Queue message")}
                >
                  <i className="ph ph-arrow-up" />
                </button>
                <button
                  className="send stop"
                  disabled={stopping}
                  aria-label={stopping ? t("Stopping…") : t("Stop")}
                  data-tip={stopping ? t("Stopping…") : t("Stop")}
                  onClick={() => conv.abort()}
                >
                  <i className={stopping ? "ph ph-hourglass" : "ph ph-square"} />
                </button>
              </>
            ) : (
              canContinue ? (
                <button
                  className="send continue"
                  onClick={handleSubmit}
                  {...sendContextMenuProps}
                  data-tip={t("Continue the last answer from where it stopped")}
                >
                  <span>{t("Continue")}</span>
                </button>
              ) : (
                <button
                  className="send"
                  disabled={!canSend}
                  onClick={handleSubmit}
                  {...sendContextMenuProps}
                  aria-label={t("Send")}
                  data-tip={t("Send")}
                >
                  <i className="ph ph-arrow-up" />
                </button>
              )
            )}
          </div>
        </div>
      </div>
      {sendMenu.element}
    </div>
  );
}
