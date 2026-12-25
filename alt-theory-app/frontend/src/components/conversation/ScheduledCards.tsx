import { useState } from "react";
import type { ScheduledMessageRecord } from "../../../../shared/scheduled-messages";
import { useConversationContext } from "@/context/ConversationContext";
import { t } from "@/i18n";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Formats a scheduled or reset timestamp in the user's local timezone.
 * Shows "Today HH:mm", "Tomorrow HH:mm", or "MM-DD HH:mm" when across days.
 */
export function formatLocalScheduleTime(ts: number, nowMs = Date.now()): string {
  const d = new Date(ts);
  const now = new Date(nowMs);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return t("Today {time}", { time: hhmm });
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (isTomorrow) return t("Tomorrow {time}", { time: hhmm });
  const datePart = d.getFullYear() === now.getFullYear()
    ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return `${datePart} ${hhmm}`;
}

export function toDatetimeLocalValue(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromDatetimeLocalValue(value: string): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function ScheduleComposePopover({
  sessionId,
  initialText,
  initialScheduledAt,
  attachments,
  continueFromBreakpoint = false,
  proactiveGuidance,
  title,
  onCreated,
  onClose,
}: {
  sessionId: string;
  initialText: string;
  initialScheduledAt: number;
  attachments?: string[];
  continueFromBreakpoint?: boolean;
  proactiveGuidance?: boolean;
  title?: string;
  onCreated: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [timeStr, setTimeStr] = useState(() => toDatetimeLocalValue(initialScheduledAt));
  const [preventSleep, setPreventSleep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasAttachments = Boolean(attachments?.length);
  const effectiveContinue = continueFromBreakpoint && !text.trim() && !hasAttachments;

  const submit = async () => {
    const scheduledAt = fromDatetimeLocalValue(timeStr);
    if (!scheduledAt) {
      setError(t("Please choose a valid date and time."));
      return;
    }
    if (!text.trim() && !hasAttachments && !effectiveContinue) {
      setError(t("Please enter a message to schedule."));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/scheduled-messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: text.trim(),
          scheduledAt,
          attachments: hasAttachments ? attachments : undefined,
          continueFromBreakpoint: effectiveContinue,
          ...(typeof proactiveGuidance === "boolean" ? { proactiveGuidance } : {}),
          preventSleep,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || t("Could not schedule message."));
      }
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not schedule message."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="schedule-popover" role="dialog" aria-label={title ?? t("Schedule message")}>
      <div className="schedule-popover-head">
        <strong>{title ?? t("Schedule message")}</strong>
        <button type="button" className="queued-prompt-action" onClick={onClose}>
          {t("Cancel")}
        </button>
      </div>
      <div className="schedule-popover-row">
        <label className="schedule-time-label">
          <span>{t("Send time")}</span>
          <input
            type="datetime-local"
            value={timeStr}
            onChange={(e) => setTimeStr(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="queued-prompt-action"
          onClick={() => setTimeStr(toDatetimeLocalValue(Date.now() + 30 * 60_000))}
        >
          {t("In 30 min")}
        </button>
        <button
          type="button"
          className="queued-prompt-action"
          onClick={() => setTimeStr(toDatetimeLocalValue(Date.now() + 60 * 60_000))}
        >
          {t("In 1 hour")}
        </button>
      </div>
      <textarea
        className="schedule-popover-text"
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          continueFromBreakpoint
            ? t("Leave empty to continue from breakpoint, or type a new message…")
            : hasAttachments
              ? t("Optional message to send with attached files…")
              : t("Message to send when the time arrives…")
        }
      />
      {hasAttachments ? (
        <div className="schedule-popover-note">
          <i className="ph ph-paperclip" aria-hidden="true" />{" "}
          {attachments!.map((p) => p.split(/[\\/]/).pop() || p).join(", ")}
        </div>
      ) : null}
      <label className="schedule-sleep-toggle">
        <input
          type="checkbox"
          checked={preventSleep}
          onChange={(e) => setPreventSleep(e.target.checked)}
        />
        <span>{t("Prevent computer from sleeping automatically while waiting")}</span>
      </label>
      <div className="schedule-popover-note">
        {t("Closing the window still sends; sleep or quit catches up after resuming.")}
      </div>
      {error ? <div className="schedule-popover-error">{error}</div> : null}
      <div className="schedule-popover-actions">
        <button
          type="button"
          className="schedule-confirm-btn"
          disabled={submitting}
          onClick={() => { void submit(); }}
        >
          {submitting ? t("Scheduling…") : t("Confirm schedule")}
        </button>
      </div>
    </div>
  );
}

export function ScheduledCards({
  onRestoreDraft,
}: {
  onRestoreDraft?: (text: string, attachments?: string[]) => void;
}) {
  const conversation = useConversationContext();
  const items = conversation.scheduledMessages;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editTimeStr, setEditTimeStr] = useState("");
  const [editPreventSleep, setEditPreventSleep] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!items || items.length === 0) return null;

  const beginEdit = (item: ScheduledMessageRecord) => {
    setEditingId(item.id);
    setEditText(item.text);
    setEditTimeStr(toDatetimeLocalValue(item.scheduledAt));
    setEditPreventSleep(Boolean(item.preventSleep));
  };

  const saveEdit = async (id: string) => {
    const scheduledAt = fromDatetimeLocalValue(editTimeStr);
    if (!scheduledAt) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/scheduled-messages/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: editText.trim(),
          scheduledAt,
          preventSleep: editPreventSleep,
        }),
      });
      if (res.ok) setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const cancelItem = async (id: string) => {
    setBusyId(id);
    try {
      await fetch(`/api/scheduled-messages/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (editingId === id) setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="queued-prompts scheduled-prompts" aria-label={t("Scheduled messages")}>
      {items.map((item) => {
        const isEditing = editingId === item.id;
        const isFailed = item.status === "failed";
        const timeLabel = formatLocalScheduleTime(item.scheduledAt);
        return (
          <div className={`queued-prompt scheduled-prompt${isFailed ? " failed" : ""}`} key={item.id}>
            {isEditing ? (
              <div className="schedule-inline-edit">
                <div className="schedule-popover-row">
                  <input
                    type="datetime-local"
                    value={editTimeStr}
                    onChange={(e) => setEditTimeStr(e.target.value)}
                  />
                  <label className="schedule-sleep-toggle">
                    <input
                      type="checkbox"
                      checked={editPreventSleep}
                      onChange={(e) => setEditPreventSleep(e.target.checked)}
                    />
                    <span>{t("Prevent automatic sleep")}</span>
                  </label>
                </div>
                <input
                  type="text"
                  className="schedule-inline-input"
                  value={editText}
                  placeholder={
                    item.continueFromBreakpoint
                      ? t("Leave empty to continue from breakpoint, or type a new message…")
                      : undefined
                  }
                  onChange={(e) => setEditText(e.target.value)}
                />
                <div className="schedule-popover-actions">
                  <button
                    type="button"
                    className="queued-prompt-action"
                    disabled={busyId === item.id}
                    onClick={() => void saveEdit(item.id)}
                  >
                    {t("Save")}
                  </button>
                  <button
                    type="button"
                    className="queued-prompt-action"
                    onClick={() => setEditingId(null)}
                  >
                    {t("Cancel")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <i className={`ph ${isFailed ? "ph-warning" : "ph-calendar-blank"}`} aria-hidden="true" />
                <span className="scheduled-time">
                  {isFailed
                    ? t("Not sent ({reason})", { reason: item.errorReason || t("delivery failed") })
                    : t("Send {time}", { time: timeLabel })}
                </span>
                <span className="queued-prompt-text" data-tip={item.text || undefined}>
                  {item.text ||
                    (item.continueFromBreakpoint
                      ? t("Continue from breakpoint")
                      : t("{count} attachment(s)", { count: item.attachments?.length ?? 0 }))}
                  {item.attachments?.length && item.text
                    ? ` (+${item.attachments.length})` : ""}
                </span>
                {item.status === "delivering" ? (
                  <span role="status">{t("Sending…")}</span>
                ) : isFailed ? (
                  <>
                    {onRestoreDraft && (item.text || item.attachments?.length) ? (
                      <button
                        type="button"
                        className="queued-prompt-action"
                        onClick={() => {
                          onRestoreDraft(item.text, item.attachments);
                          void cancelItem(item.id);
                        }}
                      >
                        {t("Copy to input")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="queued-prompt-action"
                      disabled={busyId === item.id}
                      onClick={() => void cancelItem(item.id)}
                    >
                      {t("Dismiss")}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="queued-prompt-action"
                      disabled={busyId === item.id}
                      onClick={() => beginEdit(item)}
                    >
                      {t("Edit")}
                    </button>
                    <button
                      type="button"
                      className="queued-prompt-action"
                      disabled={busyId === item.id}
                      onClick={() => void cancelItem(item.id)}
                    >
                      {t("Cancel")}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
