import { t } from "@/i18n";
export function shortId(sessionId: string): string {
  if (!sessionId) return "—";
  return sessionId.length > 12 ? `${sessionId.slice(0, 8)}…` : sessionId;
}

export function fmtTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type TimestampInput = string | number | Date | null | undefined;

function timestampDate(value: TimestampInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date
    ? new Date(value.getTime())
    : typeof value === "number"
      ? new Date(value)
      : /^\d{10,}$/.test(value)
        ? new Date(Number(value))
        : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

function sameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Absolute message time: HH:mm today, YYYY-MM-DD HH:mm on another day. */
export function messageTimeLabel(value: TimestampInput, now: Date = new Date()): string | null {
  const date = timestampDate(value);
  if (!date) return null;
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (sameCalendarDay(date, now)) return time;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${time}`;
}

/** A start–end message time range; a same-day range keeps one date prefix. */
export function messageTimeRangeLabel(
  startValue: TimestampInput,
  endValue: TimestampInput,
  now: Date = new Date(),
): string | null {
  const start = timestampDate(startValue);
  const end = timestampDate(endValue);
  if (!start && !end) return null;
  if (!start) return messageTimeLabel(end!.getTime(), now);
  if (!end) return messageTimeLabel(start.getTime(), now);
  const startTime = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
  const endTime = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
  if (sameCalendarDay(start, end)) {
    const datePart = sameCalendarDay(start, now) ? "" : `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())} `;
    return startTime === endTime ? `${datePart}${startTime}` : `${datePart}${startTime}–${endTime}`;
  }
  return `${messageTimeLabel(start.getTime(), now)}–${messageTimeLabel(end.getTime(), now)}`;
}

/**
 * Conversational last-edited label for session rows (owner 2026-09-25):
 * coarse on purpose — anything under an hour is "just now"; then hours,
 * days, calendar-complete weeks (only ever 1-4), months (1-12), years. No
 * 5-week or 13-month steps because month and year boundaries use complete
 * calendar units. Computed at render time only; no ticking refresh.
 */
export function relativeTimeLabel(
  value: string | null | undefined,
  now = Date.now(),
): string | null {
  if (!value) return null;
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return null;
  const ms = Math.max(now - then, 0);
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return t("Just now");
  if (hours < 24) return t("{count}h ago", { count: hours });
  const start = new Date(then);
  const end = new Date(now);
  const months = completeMonths(start, end);
  if (months < 1) {
    const days = Math.floor(ms / 86_400_000);
    if (days < 7) return t("{count}d ago", { count: days });
    return t("{count}w ago", { count: Math.floor(days / 7) });
  }
  if (months < 12) return t("{count}mo ago", { count: months });
  return t("{count}y ago", { count: completeYears(start, end) });
}

/** Whole calendar months between start and end: the probe clamps overflows
 * (Jan 31 + 1 month lands on Mar 1) back to the last fully elapsed month. */
function completeMonths(start: Date, end: Date): number {
  let months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  const probe = new Date(start);
  probe.setMonth(start.getMonth() + months);
  if (probe.getTime() > end.getTime()) months -= 1;
  return Math.max(months, 0);
}

function completeYears(start: Date, end: Date): number {
  let years = end.getFullYear() - start.getFullYear();
  const probe = new Date(start);
  probe.setFullYear(start.getFullYear() + years);
  if (probe.getTime() > end.getTime()) years -= 1;
  return Math.max(years, 0);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A date for a file name (owner 2026-11-26): 2026年11月26日 in Chinese; in
 *  English the month as a word, so day and month never swap between readers. */
export function fileNameDate(date: Date, lang: string): string {
  const [y, m, d] = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  return lang.startsWith("zh") ? `${y}年${m}月${d}日` : `${d} ${MONTHS[m - 1]} ${y}`;
}
