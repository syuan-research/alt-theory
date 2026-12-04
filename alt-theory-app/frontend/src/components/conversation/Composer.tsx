import { useEffect, useRef, useState } from "react";
import { useWheelScrollX } from "@/lib/useWheelScrollX";
import { PRESET_TURNS, useApp, useAppLive } from "@/context/AppProvider";
import { useDraft } from "@/lib/draft";
import { useConversationContext } from "@/context/ConversationContext";
import { useShell } from "@/context/ShellContext";
import { PendingMark } from "@/components/ui/PendingMark";
import { Grab } from "@/components/ui/Grab";
import { ApprovalDock } from "@/components/conversation/ApprovalDock";
import { ModelChip } from "@/components/conversation/ModelChip";
import { PermissionChip } from "@/components/conversation/PermissionChip";
import { useComposerRow } from "@/components/conversation/useComposerRow";
import { ContextRing } from "@/components/conversation/ContextRing";
import { CtxPicker } from "@/components/conversation/CtxPicker";
import { ComposerDeck } from "@/components/conversation/ComposerDeck";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";
import { DESK_ICON, DeskChips, useDeskDrop, useDeskPlaces } from "@/components/shell/Desks";
import { useMainView } from "@/context/MainView";
import { QueuedCards } from "@/components/conversation/QueuedCards";
import { hasRunNotes, NoticeLine, RunStatusSlot } from "@/components/conversation/RunNotes";
import { SlashPalette, SkillDraftChip, useSlashCommands, useSlashPalette } from "@/components/conversation/SlashPalette";
import { KB_OFF_VALUE } from "@/lib/constants";
import { useComposerAttachments } from "./useComposerAttachments";
import { isWithheld, type SessionVisibility } from "@/api/types";
import { t } from "@/i18n";
import { useAutosizeTextarea } from "@/lib/autosizeTextarea";
import { dismissApprovalHint, useApprovalReviewer } from "@/lib/approvalReviewer";
import { promptWithSessionReferences } from "@/lib/sessionDrag";
import { ConversationReferences } from "./ConversationReferences";

type MenuKey = "model" | "role" | "kb" | "presetcfg" | "perm" | null;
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
  // Preset toolbar (v1.4 round 1): open state survives reloads; the active
  // press/lock state lives in AppProvider so it survives pane switches.
  // The deck's front card (set / steer / desk) survives reloads; "alt-preset-open" was its first form.
  const [deckFront, setDeckFront] = useState<string>(() => {
    try {
      return window.localStorage.getItem(frontKey)
        ?? (!right && window.localStorage.getItem("alt-preset-open") === "1" ? "steer" : "set");
    }
    catch { return "set"; }
  });
  const presetOpen = deckFront === "steer";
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
  const main = useMainView();
  const deskPlaces = useDeskPlaces();
  const deskDrop = useDeskDrop();
  const showDesks = !right && deskPlaces.includes("deck") && main.workspaces.length > 0;
  const deskChipsRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const steerChipsRef = useRef<HTMLDivElement>(null);
  useWheelScrollX(steerChipsRef, presetOpen);
  useWheelScrollX(deskChipsRef, deckFront === "desk" && showDesks);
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

  const slashCommands = useSlashCommands({ live: variant === "live" });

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
  const canAttach = interactive;
  const fileInput = useRef<HTMLInputElement>(null);
  const { attachCopies, dragOver, dropHandlers, onPaste } = useComposerAttachments();
  // Permission (owner 2026-09-25): read-only / Ask / Full. On the draft
  // screen the choice applies once the first message materializes the
  // session.
  const altControlsDisabled = app.runtimeMode === "native-pi";
  const canSend =
    interactive &&
    (hasText || stagedWorkspacePaths.length > 0 || stagedSessions.length > 0);
  const showVisibility = !right && app.viewMode === "researcher";
  const presetState = conv.sessionId ? appLive.presetStates[conv.sessionId] : undefined;
  const withheld = isWithheld(conv.selectors.visibility);

  /**
   * Send what is typed plus the staged files. An armed Steer preset of this
   * conversation rides along: its announcements lead the text, and an armed
   * press goes as the actual /skill: invoke (owner 2026-08-04).
   */
  const sendDraft = (): boolean => {
    if (palette.runImmediate()) return true;
    const typed = palette.prompt.trim();
    const attachments = [...stagedWorkspacePaths];
    const sessions = [...stagedSessions];
    if (!typed && attachments.length === 0 && sessions.length === 0) return false;
    const body = promptWithSessionReferences(typed, sessions);
    const pending = app.pendingPreset(conv.sessionId);
    // Merge AFTER the empty-guard, and also for attachment-only sends (opus
    // B4: the announcement must never be silently discarded while the
    // button still claims to be active).
    const text = pending?.texts.length ? [...pending.texts, body].filter(Boolean).join("\n\n") : body;
    const sent = conv.prompt(pending?.invoke ? `/skill:${pending.invoke} ${text}` : text, attachments, typed);
    if (sent) app.presetSent(conv.sessionId);
    return sent;
  };

  // Nothing to send after a stopped or failed turn: the send button continues
  // that turn from where it broke off (owner 2026-11-26), and so does Enter.
  const canContinue = interactive && !canSend && !helpQuestionArmed && Boolean(conv.recovery?.canContinue) && !conv.isRunning;
  const handleSubmit = () => {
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
  const roleLabel = roleSlug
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

  // The marker changes nothing about what is kept.
  const switchVisibility = (visibility: SessionVisibility) => {
    if (!conv.switchVisibility(visibility)) return;
    if (visibility === "no-export") {
      conv.notify({
        kind: "text",
        icon: "bookmark",
        text: t("Marked as not for export. Nothing is deleted or sent anywhere — this only affects what a future export includes."),
      });
    }
  };

  const toggle = (key: MenuKey) => {
    palette.dismiss();
    setMenu((prev) => (prev === key ? null : key));
  };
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
            onRespond={conv.respondApproval}
          />
        ) : null}

        {hasRunNotes(conv, true, draftSaveFailed) || reviewerHint || needsModel ? (
          <div className="composer-notes">
            <RunStatusSlot tips={!right} />
            <NoticeLine />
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

        <ComposerDeck
          awayKey={`${prefPrefix}deck-away`}
          front={(deckFront === "steer" && variant !== "live") || (deckFront === "desk" && !showDesks) ? "set" : deckFront}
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
                    pending={conv.pendingChanges.rolePresetSlug !== undefined}
                  >
                    {(app.discovery?.rolePresets ?? []).map((r) => (
                      <button type="button" key={r.slug} className="mi" onClick={() => (conv.switchRolePreset(r.slug), setMenu(null))}>
                        <span>{r.userLabel || r.displayName}</span>
                        {roleSlug === r.slug ? <i className="ph ph-check check" /> : null}
                      </button>
                    ))}
                    {app.discovery?.rolePresets.length ? <div className="sep" /> : null}
                    <button type="button" className="mi" onClick={() => (conv.switchRolePreset(null), setMenu(null))}>
                      <span>{t("No role")}</span>
                      {!roleSlug ? <i className="ph ph-check check" /> : null}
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
                  {showVisibility ? (
                    <button
                      className="ctx-item"
                      onClick={() => switchVisibility(withheld ? "exportable" : "no-export")}
                      data-tip={t("A marker only: nothing here is hidden, sent anywhere, or deleted. It sets whether a future export includes this conversation.")}
                    >
                      <i className={withheld ? "ph ph-lock-simple" : "ph ph-share-network"} />
                      {withheld ? t("Not for export") : t("Exportable")}
                      <PendingMark when={conv.pendingChanges.visibility !== undefined} />
                    </button>
                  ) : null}
                </>
              ),
            },
            ...(variant === "live"
              ? [{
                  key: "steer",
                  name: t("Steer"),
                  icon: "ph-lightning",
                  tone: "blue" as const,
                  live: Boolean(presetState),
                  content: (
                    <>
                      {/* The gear takes the card's left end (owner 2026-11-27): the card's own icon is on its spine. */}
                      {!right && <CtxPicker
                        className="steer-config"
                        icon="ph-gear"
                        label={t("Choose buttons")}
                        open={menu === "presetcfg"}
                        onToggle={() => toggle("presetcfg")}
                      >
                        {(app.discovery?.skills ?? [])
                          // Steer offers bundled skills only for now (owner 2026-08-05,
                          // tentative): steer semantics are written for them; most
                          // users don't author their own skills yet.
                          .filter((skill) => skill.source === "alt-theory")
                          .filter((skill) => skill.enabled !== false)
                          .map((skill) => {
                            const picked = app.presetButtons.includes(skill.name);
                            return (
                              <button
                                type="button"
                                key={skill.name}
                                className={`mi${!picked && app.presetButtons.length >= 5 ? " disabled" : ""}`}
                                onClick={() =>
                                  app.setPresetButtons(
                                    picked
                                      ? app.presetButtons.filter((n) => n !== skill.name)
                                      : app.presetButtons.length >= 5
                                        ? app.presetButtons
                                        : [...app.presetButtons, skill.name],
                                  )
                                }
                              >
                                <span>{skill.displayName ?? skill.name}</span>
                                {picked ? <i className="ph ph-check check" /> : null}
                              </button>
                            );
                          })}
                      </CtxPicker>}
                      <div className="steer-chips" ref={steerChipsRef}>
                        {app.presetButtons.map((name) => {
                          const active = presetState?.name === name ? presetState : null;
                          // Tooltip = this skill's own job (owner 2026-08-05); what
                          // "steer" means lives on the card's lead icon.
                          const skill = (app.discovery?.skills ?? []).find((item) => item.name === name);
                          const label = skill?.displayName ?? name;
                          const skillLine = skill?.description ? `${label} — ${skill.description}` : label;
                          return (
                            <button
                              key={name}
                              type="button"
                              className={`steer-chip${active ? (active.locked ? " locked" : " on") : ""}`}
                              disabled={!interactive}
                              data-tip={
                                active
                                  ? `${skillLine}\n${active.locked
                                    ? t("Locked — click to release on your next message")
                                    : t("Active for {count} more turns — click to lock", { count: active.turnsLeft })}`
                                  : skillLine
                              }
                              onClick={() => conv.sessionId && app.pressPreset(conv.sessionId, name)}
                            >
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
                        })}
                      </div>
                    </>
                  ),
                }]
              : []),
            ...(showDesks
              ? [{ key: "desk", name: t("Desks"), icon: DESK_ICON, tone: "desk" as const, content: <DeskChips chipsRef={deskChipsRef} />, dropHandlers: deskDrop }]
              : []),
          ]}
        />

        <SlashPalette palette={palette} containerRef={paletteRef} />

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
            value={palette.text}
            onChange={(e) => {
              palette.setText(e.target.value);
              palette.reset();
            }}
            placeholder={!interactive ? t("Connecting…") : right ? t("Reply here") : t("Message Alt. Type / for commands.")}
            disabled={!interactive}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                if (menu) setMenu(null);
                else if (palette.open) palette.dismiss();
                else if (conv.isRunning) conv.abort();
                return;
              }
              if (palette.onKeyDown(e)) return;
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
                  aria-label={t("Queue message")}
                  data-tip={t("Queue message")}
                >
                  <i className="ph ph-arrow-up" />
                </button>
                <button
                  className="send stop"
                  onClick={() => conv.abort()}
                  data-tip={t("Stop")}
                >
                  <i className="ph ph-square" />
                </button>
              </>
            ) : (
              canContinue ? (
                <button
                  className="send continue"
                  onClick={handleSubmit}
                  data-tip={t("Continue the last answer from where it stopped")}
                >
                  <span>{t("Continue")}</span>
                </button>
              ) : (
                <button
                  className="send"
                  disabled={!canSend}
                  onClick={handleSubmit}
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
    </div>
  );
}
