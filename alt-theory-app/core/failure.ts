/**
 * Failure envelope (v1.5 round 1, review card 2; WP 4 quota distinction).
 *
 * One shape for every failure the app reports — run_failed, a refused WS
 * request, an extension notice — and the one classifier the fallback rule
 * table matches on. Text patterns live here only; every other module asks
 * for the kind. `message` is the producer's own text, kept for diagnosis;
 * the client renders the kind in plain words and shows this text beside it.
 */

export type FailureKind =
  | "network"
  /** A stored OAuth login could not be refreshed: reconnect the account. */
  | "auth-refresh"
  | "auth"
  | "rate-limit"
  | "provider"
  | "busy"
  | "aborted"
  /** The thing the request named is gone — a queued text Pi already delivered. */
  | "not_found"
  | "unknown";

export interface Failure {
  /** What was being done: "run", or the WS request type that was refused. */
  operation: string;
  kind: FailureKind;
  /** The producer's original text (provider, Pi, or Alt's own validation). */
  message: string;
  retryable: boolean;
  /** True only when the error contains concrete quota/usage-limit exhaustion evidence (not ordinary short 429). */
  quotaExhausted?: boolean;
  /** Reliable ISO timestamp when quota is expected to reset, if parsed from the error. */
  quotaResetAt?: string | null;
}

const KIND_PATTERNS: Array<[FailureKind, RegExp]> = [
  ["network", /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket hang up|UND_ERR|network (error|is unavailable)/i],
  ["auth-refresh", /oauth refresh failed|refresh[ _-]?token/i],
  ["auth", /\b401\b|\b403\b|invalid api key|incorrect api key|authentication|unauthori[sz]ed|no api key|oauth refresh failed/i],
  ["rate-limit", /\b429\b|rate.?limit|too many requests|quota|usage limit|credit balance|out of credits|spend limit|plan limit/i],
  ["provider", /\b5\d\d\b|overloaded|internal server error|bad gateway|service unavailable/i],
];

const QUOTA_EXHAUSTION_RE =
  /\b(?:insufficient[_ ]quota|quota[_ ]exceeded|quota exhausted|exceeded your (?:(?:current|daily|weekly|monthly|plan|api) )?quota|usage limit|weekly limit|daily limit|monthly limit|plan limit|spend limit|billing hard limit|credit balance (?:is )?too low|out of credits|reached your (?:usage|message|token|plan) limit|hit your (?:usage|message|token|plan) limit)\b|額度已用完|额度已用完|配额已用尽|配額已用盡/i;

const RESET_ISO_TIMESTAMP_RE =
  /(?:(?:reset(?:s|ting)?|available|try again|retry|resumes?|until|after)\s*(?:at|after|on|:)?\s*|(?:reset[_ -]?(?:at|time)|retry[_ -]?after|available[_ -]?at)["']?\s*[:=]\s*["']?)(20\d{2}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/i;

const RESET_IN_DURATION_RE =
  /(?:reset(?:s|ting)?|available|try again|retry)\s+(?:in|after)\s+(?:(\d+)\s*(?:days?|d)\s*)?(?:(\d+)\s*(?:hours?|hrs?|h)\s*)?(?:(\d+)\s*(?:minutes?|mins?|m))?/i;

const RESET_AT_TIME_RE =
  /(?:reset(?:s|ting)?|available|try again|retry|resumes?)\s+(?:at|after)\s+(\d{1,2}):(\d{2})(?:\s*(am|pm))?(?:\s*(UTC|GMT|Z|PST|PDT|PT|MST|MDT|MT|CST|CDT|CT|EST|EDT|ET|JST|HKT|SGT|CET|CEST|BST|IST|[+-]\d{2}:?\d{2}))?/i;

const FIXED_TZ_OFFSET_MINUTES: Record<string, number> = {
  UTC: 0,
  GMT: 0,
  Z: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
  JST: 540,
  HKT: 480,
  SGT: 480,
  CET: 60,
  CEST: 120,
  BST: 60,
  IST: 330,
};

const DST_TZ_IANA: Record<string, string> = {
  PT: "America/Los_Angeles",
  MT: "America/Denver",
  CT: "America/Chicago",
  ET: "America/New_York",
};

function parseTimezoneOffsetMinutes(token: string | undefined, nowMs: number): number | null {
  if (!token) return null;
  const upper = token.trim().toUpperCase();
  if (upper in FIXED_TZ_OFFSET_MINUTES) return FIXED_TZ_OFFSET_MINUTES[upper];

  const offsetMatch = upper.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (offsetMatch) {
    const sign = offsetMatch[1] === "-" ? -1 : 1;
    const hours = Number(offsetMatch[2]);
    const mins = Number(offsetMatch[3]);
    if (hours <= 14 && mins < 60) return sign * (hours * 60 + mins);
    return null;
  }

  const iana = DST_TZ_IANA[upper];
  if (iana) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: iana,
        timeZoneName: "shortOffset",
      }).formatToParts(new Date(nowMs));
      const tzName = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
      const m = tzName.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
      if (m) {
        const sign = m[1] === "-" ? -1 : 1;
        return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
      }
      if (tzName === "GMT") return 0;
    } catch {
      // Fallback if Intl timezone lookup is unavailable.
    }
  }
  return null;
}

const RETRYABLE = new Set<FailureKind>(["network", "rate-limit", "provider"]);

/** Classify producer text. Interruption is never read from text (see run finalizers). */
export function failureKind(message: string): FailureKind {
  const matched = KIND_PATTERNS.find(([, pattern]) => pattern.test(message))?.[0] ?? "unknown";
  // Provider quota/billing errors sometimes arrive with HTTP 403/402; keep failureKind aligned with quotaExhausted.
  if (matched !== "network" && matched !== "auth-refresh" && isQuotaExhaustionMessage(message)) {
    return "rate-limit";
  }
  return matched;
}

/** Detect whether a failure message carries concrete quota exhaustion evidence (distinct from ordinary 429). */
export function isQuotaExhaustionMessage(message: string): boolean {
  return QUOTA_EXHAUSTION_RE.test(message);
}

/**
 * Extract a reliable quota reset timestamp (ISO string) from provider error text.
 * Returns null if no reliable reset time can be determined.
 */
export function parseQuotaResetAt(message: string, nowMs = Date.now()): string | null {
  const isoMatch = message.match(RESET_ISO_TIMESTAMP_RE);
  if (isoMatch) {
    const parsed = Date.parse(isoMatch[1]);
    if (Number.isFinite(parsed) && parsed > nowMs - 60_000 && parsed <= nowMs + 31 * 24 * 60 * 60_000) {
      return new Date(parsed).toISOString();
    }
  }

  const durMatch = message.match(RESET_IN_DURATION_RE);
  if (durMatch) {
    const days = durMatch[1] ? Number(durMatch[1]) : 0;
    const hours = durMatch[2] ? Number(durMatch[2]) : 0;
    const minutes = durMatch[3] ? Number(durMatch[3]) : 0;
    const totalMs = ((days * 24 + hours) * 60 + minutes) * 60_000;
    // Only treat durations >= 1 minute as a quota reset window (short second-scale backoff is ordinary rate-limit).
    if (totalMs >= 60_000 && totalMs <= 30 * 24 * 60 * 60_000) {
      return new Date(nowMs + totalMs).toISOString();
    }
  }

  const atMatch = message.match(RESET_AT_TIME_RE);
  if (atMatch) {
    let hour = Number(atMatch[1]);
    const minute = Number(atMatch[2]);
    const meridiem = atMatch[3]?.toLowerCase();
    const tzToken = atMatch[4];
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const tzOffsetMinutes = parseTimezoneOffsetMinutes(tzToken, nowMs);
      if (tzOffsetMinutes !== null) {
        const offsetMs = tzOffsetMinutes * 60_000;
        const shiftedNow = new Date(nowMs + offsetMs);
        const targetShiftedMs = Date.UTC(
          shiftedNow.getUTCFullYear(),
          shiftedNow.getUTCMonth(),
          shiftedNow.getUTCDate(),
          hour,
          minute,
          0,
          0,
        );
        let candidateMs = targetShiftedMs - offsetMs;
        if (candidateMs <= nowMs) {
          candidateMs += 24 * 60 * 60_000;
        }
        return new Date(candidateMs).toISOString();
      }
      const candidate = new Date(nowMs);
      candidate.setSeconds(0, 0);
      candidate.setHours(hour, minute, 0, 0);
      if (candidate.getTime() <= nowMs) {
        candidate.setDate(candidate.getDate() + 1);
      }
      return candidate.toISOString();
    }
  }

  return null;
}

export function isFailure(value: unknown): value is Failure {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Failure).kind === "string" &&
    typeof (value as Failure).operation === "string" &&
    typeof (value as Failure).message === "string"
  );
}

export function describeFailure(error: unknown, operation: string, nowMs = Date.now()): Failure {
  if (isFailure(error)) return error;
  const message =
    error instanceof Error ? error.message : error ? String(error) : "Unknown error";
  const kind: FailureKind =
    error instanceof Error && error.name === "AbortError"
      ? "aborted"
      : (error as { code?: string } | null)?.code === "session_busy"
        ? "busy"
        : failureKind(message);
  const quotaExhausted = kind === "rate-limit" && isQuotaExhaustionMessage(message);
  const quotaResetAt = quotaExhausted ? parseQuotaResetAt(message, nowMs) : null;
  return {
    operation,
    kind,
    message,
    retryable: RETRYABLE.has(kind),
    ...(quotaExhausted ? { quotaExhausted: true } : {}),
    ...(quotaResetAt ? { quotaResetAt } : {}),
  };
}

/** Throw a failure envelope as an Error so `catch` and `describeFailure` share one object. */
export function throwFailure(
  operation: string,
  kind: FailureKind,
  message: string,
): never {
  throw Object.assign(new Error(message), {
    operation,
    kind,
    retryable: RETRYABLE.has(kind),
  });
}
