import { useEffect, useState } from "react";
import { RunMark } from "@/components/ui/RunMark";
import { useConversationContext } from "@/context/ConversationContext";
import { useDraft } from "@/lib/draft";
import { t } from "@/i18n";
import { GENERAL_TIPS, productTipText } from "@/config/productTips";
import { noticeText, noticeWarns } from "@/lib/runState";
import { formatTurnElapsed, resolveTurnStartedAt, useTurnTiming } from "@/lib/turnTiming";
import { formatLocalScheduleTime } from "@/components/conversation/ScheduledCards";

/**
 * Rotating tips for the status slot (alpha.6): waiting is when a user has
 * attention to spare, so this is where the app says what it can do — but
 * only things that already exist and that the user drives themselves.
 * Second-class by design (owner 2026-10-29): the text surfaces inside the
 * status line and only when that line has no label; it never occupies its
 * own row again. Short turns should not flash a tip at all.
 */
const FIRST_DELAY_MS = 2000;
/** Owner: +3s so tips are readable while a turn runs (was 7s). */
const ROTATE_MS = 10000;

export function RunElapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return <>{formatTurnElapsed(now - since)}</>;
}

function useRotatingTip(active: boolean): string {
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    const start = window.setTimeout(() => {
      setIndex(Math.floor(Math.random() * GENERAL_TIPS.length));
      setVisible(true);
    }, FIRST_DELAY_MS);
    return () => window.clearTimeout(start);
  }, [active]);
  useEffect(() => {
    if (!visible) return;
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % GENERAL_TIPS.length);
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [visible]);
  // Stable text swap in place; remounting on every tip change nudged the band.
  return visible ? productTipText(GENERAL_TIPS[index]) : "";
}

/**
 * The band's one status line (v1.10.x / WP 1): fixed height, and the single
 * animated spinner + live M:SS turn timer per conversation. The left side keeps
 * the spinner and elapsed timer pinned on narrow windows; the right side shows
 * the current phase/activity label first, then rotating tips when enabled.
 */
export function RunStatusSlot({ tips = false }: { tips?: boolean }) {
  const conversation = useConversationContext();
  const { phase, label, detail } = conversation.runState;
  const turnTiming = useTurnTiming(conversation.sessionId, conversation.serverRunning);
  const [localStart, setLocalStart] = useState<number | null>(() =>
    conversation.isRunning ? Date.now() : null,
  );
  useEffect(() => {
    if (!conversation.isRunning) {
      setLocalStart(null);
      return;
    }
    setLocalStart((prev) => prev ?? Date.now());
  }, [conversation.isRunning, conversation.sessionId]);
  const tip = useRotatingTip(conversation.isRunning && tips);
  if (phase === "disconnected" || phase === "error") {
    return (
      <span className="run-phase-slot">
        <span>{label}</span>
      </span>
    );
  }
  if (!conversation.isRunning) return null;
  const runningSince = resolveTurnStartedAt(
    turnTiming.runningSince,
    conversation.serverRunning,
    conversation.isRunning,
    localStart,
  );
  const text = detail || (tips ? tip : "");
  return (
    <span className="run-phase-slot" data-tip={text || undefined}>
      <span className="run-phase">
        <RunMark />
        {runningSince != null ? (
          <span className="run-phase-elapsed">
            <RunElapsed since={runningSince} />
          </span>
        ) : null}
        {text ? <span className="run-phase-text">{text}</span> : null}
      </span>
    </span>
  );
}

/**
 * The conversation's latest notice (run outcome, refusal, extension, UI) —
 * and, while it lasts, that its draft could not be saved on this device.
 * After a Stop, the branch hint rides the same line (owner 2026-11-26: one
 * line carries the notices).
 */
export function NoticeLine({
  onScheduleContinue,
  onSwitchModel,
}: {
  onScheduleContinue?: (resetAtMs: number | null) => void;
  onSwitchModel?: () => void;
} = {}) {
  const { notice, draftKey, lastFailure, isRunning, stoppedByUser, needsHumanInput } = useConversationContext();
  const { saveFailed: draftSaveFailed } = useDraft(draftKey);
  const stopHint = stoppedByUser && !isRunning
    ? t("Editing after Stop won't branch. Use /branch if needed.")
    : needsHumanInput && !isRunning
      ? t("Paused waiting for your approval. Press Continue to resume.")
      : "";
  const unsaved = draftSaveFailed ? (
    <span className="run-tip">
      <i className="ph ph-warning" aria-hidden="true" />
      {t("This draft could not be saved on this device; it is kept only until the app closes.")}
    </span>
  ) : null;
  if (!isRunning && lastFailure?.quotaExhausted) {
    const parsedReset = lastFailure.quotaResetAt ? Date.parse(lastFailure.quotaResetAt) : Number.NaN;
    const resetAtMs = Number.isFinite(parsedReset) ? parsedReset : null;
    const summary = resetAtMs != null
      ? t("Model quota exhausted, expected to reset at {time}.", { time: formatLocalScheduleTime(resetAtMs) })
      : t("Model quota exhausted.");
    return (
      <>
        {unsaved}
        <span className="run-tip run-notice quota-notice">
          <i className="ph ph-warning" aria-hidden="true" />
          <span>{summary}</span>
          {onScheduleContinue ? (
            <button
              type="button"
              className="flat quota-notice-action"
              onClick={() => onScheduleContinue(resetAtMs)}
            >
              {t("Schedule continue")}
            </button>
          ) : null}
          {onSwitchModel ? (
            <button
              type="button"
              className="flat quota-notice-action"
              onClick={onSwitchModel}
            >
              {t("Switch model")}
            </button>
          ) : null}
        </span>
      </>
    );
  }
  const body = !isRunning && lastFailure
    ? { kind: "run-failed" as const, failure: lastFailure, interrupted: false }
    : notice?.body;
  if (!body) {
    return (
      <>
        {unsaved}
        {stopHint ? <span className="run-tip">{stopHint}</span> : null}
      </>
    );
  }
  const icon = body.kind === "text" ? body.icon : noticeWarns(body) ? "warning" : undefined;
  return (
    <>
    {unsaved}
    <span className="run-tip run-notice">
      {icon ? (
        <i
          className={`ph ${
            icon === "warning" ? "ph-warning" : icon === "bookmark" ? "ph-bookmark-simple" : "ph-export"
          }`}
          aria-hidden="true"
        />
      ) : null}
      <span>{noticeText(body)}{stopHint ? <span className="run-tip-more"> · {stopHint}</span> : null}</span>
    </span>
    </>
  );
}

/** Whether any of the rows above has something to show. `continueInSend`: the
 *  caller offers Continue on its send button, so that alone needs no row. */
export function hasRunNotes(
  conversation: ReturnType<typeof useConversationContext>,
  continueInSend = false,
  draftSaveFailed = false,
): boolean {
  const { phase } = conversation.runState;
  return Boolean(
    conversation.isRunning ||
      phase === "disconnected" ||
      phase === "error" ||
      conversation.notice ||
      conversation.lastFailure ||
      draftSaveFailed ||
      (conversation.stoppedByUser && !conversation.isRunning) ||
      (conversation.needsHumanInput && !conversation.isRunning) ||
      (!continueInSend && conversation.recovery?.canContinue),
  );
}
