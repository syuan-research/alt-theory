import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "../core/data-dir.js";
import type {
  CreateScheduledMessageInput,
  ScheduledMessageRecord,
  UpdateScheduledMessageInput,
} from "../shared/scheduled-messages.js";

const STORE_FILE = "scheduled-messages.json";
/** Cap setTimeout delay below 32-bit signed int limit (~24.8 days) and re-arm. */
const MAX_TIMER_DELAY_MS = 60 * 60 * 1000;

interface PersistedScheduledMessages {
  version: 1;
  items: ScheduledMessageRecord[];
}

export type ScheduledDeliveryHandler = (item: ScheduledMessageRecord) => Promise<void>;

export interface ScheduledMessageServiceOptions {
  dataDir: string;
  deliver: ScheduledDeliveryHandler;
  /** Controllable clock for deterministic tests; defaults to Date.now. */
  now?: () => number;
  /** Disable automatic timer arming when driven manually in tests. */
  disableTimers?: boolean;
}

function makeScheduleId(): string {
  return `sched_${randomBytes(5).toString("hex")}`;
}

export class ScheduledMessageService {
  private readonly filePath: string;
  private readonly deliver: ScheduledDeliveryHandler;
  private readonly now: () => number;
  private readonly disableTimers: boolean;
  private readonly items = new Map<string, ScheduledMessageRecord>();
  private readonly inFlight = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, items: ScheduledMessageRecord[]) => void>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(options: ScheduledMessageServiceOptions) {
    this.filePath = join(options.dataDir, STORE_FILE);
    this.deliver = options.deliver;
    this.now = options.now ?? (() => Date.now());
    this.disableTimers = options.disableTimers === true;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<PersistedScheduledMessages>;
      if (!Array.isArray(parsed?.items)) return;
      for (const raw of parsed.items) {
        if (
          raw &&
          typeof raw.id === "string" &&
          typeof raw.sessionId === "string" &&
          typeof raw.scheduledAt === "number" &&
          Number.isFinite(raw.scheduledAt) &&
          typeof raw.text === "string"
        ) {
          // If the app crashed mid-delivery, recover "delivering" back to "pending" only if not delivered/cancelled.
          const status = raw.status === "delivering" ? "pending" : raw.status;
          this.items.set(raw.id, { ...raw, status });
        }
      }
    } catch {
      // Corrupt store file should not crash startup.
    }
  }

  private persist(): void {
    const payload: PersistedScheduledMessages = {
      version: 1,
      items: Array.from(this.items.values()),
    };
    writeJsonAtomic(this.filePath, payload);
  }

  subscribe(listener: (sessionId: string, items: ScheduledMessageRecord[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(sessionId: string): void {
    const visible = this.list(sessionId);
    for (const listener of this.listeners) {
      try {
        listener(sessionId, visible);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  /** Visible items for a session (pending, delivering, and retrievable failed items). */
  list(sessionId?: string): ScheduledMessageRecord[] {
    const out: ScheduledMessageRecord[] = [];
    for (const item of this.items.values()) {
      if (sessionId && item.sessionId !== sessionId) continue;
      if (item.status === "pending" || item.status === "delivering" || item.status === "failed") {
        out.push({ ...item });
      }
    }
    return out.sort((a, b) => a.scheduledAt - b.scheduledAt);
  }

  get(id: string): ScheduledMessageRecord | undefined {
    const found = this.items.get(id);
    return found ? { ...found } : undefined;
  }

  pendingCount(sessionId?: string): number {
    let count = 0;
    for (const item of this.items.values()) {
      if (item.status === "pending" || item.status === "delivering") {
        if (!sessionId || item.sessionId === sessionId) count++;
      }
    }
    return count;
  }

  needsPreventSleep(): boolean {
    for (const item of this.items.values()) {
      if ((item.status === "pending" || item.status === "delivering") && item.preventSleep) {
        return true;
      }
    }
    return false;
  }

  create(input: CreateScheduledMessageInput): ScheduledMessageRecord {
    const text = input.text.trim();
    const hasAttachments = Boolean(input.attachments?.length);
    if (!text && !hasAttachments && !input.continueFromBreakpoint) {
      throw new Error("Scheduled message text cannot be empty.");
    }
    if (!Number.isFinite(input.scheduledAt)) {
      throw new Error("Invalid scheduled time.");
    }
    const ts = this.now();
    const record: ScheduledMessageRecord = {
      id: makeScheduleId(),
      sessionId: input.sessionId,
      scheduledAt: Math.floor(input.scheduledAt),
      text,
      ...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
      ...(input.continueFromBreakpoint ? { continueFromBreakpoint: true } : {}),
      ...(input.continueFromBreakpoint && input.targetRunId ? { targetRunId: input.targetRunId } : {}),
      ...(typeof input.proactiveGuidance === "boolean" ? { proactiveGuidance: input.proactiveGuidance } : {}),
      ...(input.preventSleep ? { preventSleep: true } : {}),
      status: "pending",
      createdAt: ts,
      updatedAt: ts,
    };
    this.items.set(record.id, record);
    this.persist();
    this.notify(record.sessionId);
    this.armTimer();
    return { ...record };
  }

  update(id: string, patch: UpdateScheduledMessageInput): ScheduledMessageRecord {
    const current = this.items.get(id);
    if (!current) throw new Error(`Scheduled message not found: ${id}`);
    if (current.status !== "pending") {
      throw new Error(`Cannot edit scheduled message in status "${current.status}".`);
    }
    const nextText = patch.text !== undefined ? patch.text.trim() : current.text;
    const hasAttachments = Boolean(current.attachments?.length);
    // Editing a breakpoint-continue schedule to add explicit text converts it to a normal scheduled prompt.
    const nextContinue = nextText ? false : Boolean(current.continueFromBreakpoint);
    if (!nextText && !hasAttachments && !nextContinue) {
      throw new Error("Scheduled message text cannot be empty.");
    }
    const nextScheduledAt = patch.scheduledAt !== undefined ? Math.floor(patch.scheduledAt) : current.scheduledAt;
    if (!Number.isFinite(nextScheduledAt)) {
      throw new Error("Invalid scheduled time.");
    }
    const updated: ScheduledMessageRecord = {
      ...current,
      text: nextText,
      scheduledAt: nextScheduledAt,
      continueFromBreakpoint: nextContinue ? true : undefined,
      targetRunId: nextContinue ? current.targetRunId : undefined,
      ...(patch.preventSleep !== undefined ? { preventSleep: patch.preventSleep } : {}),
      updatedAt: this.now(),
    };
    if (!updated.continueFromBreakpoint) {
      delete updated.continueFromBreakpoint;
      delete updated.targetRunId;
    }
    this.items.set(id, updated);
    this.persist();
    this.notify(updated.sessionId);
    this.armTimer();
    return { ...updated };
  }

  cancel(id: string): ScheduledMessageRecord | null {
    const current = this.items.get(id);
    if (!current) return null;
    if (current.status === "delivered" || current.status === "cancelled") {
      return { ...current };
    }
    const next: ScheduledMessageRecord = {
      ...current,
      status: "cancelled",
      updatedAt: this.now(),
    };
    this.items.set(id, next);
    this.persist();
    this.notify(next.sessionId);
    this.armTimer();
    return { ...next };
  }

  /** Cancel all pending or failed scheduled items belonging to a session (e.g. on session delete). */
  cancelSession(sessionId: string): number {
    let count = 0;
    const ts = this.now();
    for (const [id, item] of this.items) {
      if (item.sessionId !== sessionId) continue;
      if (item.status === "pending" || item.status === "failed") {
        this.items.set(id, { ...item, status: "cancelled", updatedAt: ts });
        count++;
      }
    }
    if (count > 0) {
      this.persist();
      this.notify(sessionId);
      this.armTimer();
    }
    return count;
  }

  /**
   * Unified idempotent delivery check shared by startup catch-up, powerMonitor
   * resume wake catch-up, and due timers. Never delivers the same item twice
   * and never resurrects cancelled items.
   */
  async checkDue(overrideNow?: number): Promise<{ delivered: string[]; failed: string[] }> {
    const currentNow = overrideNow ?? this.now();
    const due = Array.from(this.items.values())
      .filter((item) => item.status === "pending" && item.scheduledAt <= currentNow && !this.inFlight.has(item.id))
      .sort((a, b) => a.scheduledAt - b.scheduledAt);

    const delivered: string[] = [];
    const failed: string[] = [];

    for (const item of due) {
      const latest = this.items.get(item.id);
      if (!latest || latest.status !== "pending" || this.inFlight.has(item.id)) continue;

      this.inFlight.add(item.id);
      latest.status = "delivering";
      latest.updatedAt = this.now();
      this.persist();
      this.notify(latest.sessionId);

      try {
        await this.deliver({ ...latest });
        const after = this.items.get(item.id);
        if (after && after.status === "delivering") {
          after.status = "delivered";
          after.deliveredAt = this.now();
          after.updatedAt = after.deliveredAt;
          this.persist();
          this.notify(after.sessionId);
          delivered.push(item.id);
        }
      } catch (err) {
        const after = this.items.get(item.id);
        if (after && after.status === "delivering") {
          after.status = "failed";
          after.errorReason = err instanceof Error ? err.message : String(err);
          after.updatedAt = this.now();
          this.persist();
          this.notify(after.sessionId);
          failed.push(item.id);
        }
      } finally {
        this.inFlight.delete(item.id);
      }
    }

    this.armTimer();
    return { delivered, failed };
  }

  armTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.stopped || this.disableTimers) return;

    let earliest = Infinity;
    for (const item of this.items.values()) {
      if (item.status === "pending" && !this.inFlight.has(item.id)) {
        if (item.scheduledAt < earliest) earliest = item.scheduledAt;
      }
    }
    if (!Number.isFinite(earliest)) return;

    const delay = Math.max(0, Math.min(MAX_TIMER_DELAY_MS, earliest - this.now()));
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.checkDue();
    }, delay);
    this.timer.unref?.();
  }

  /** Start scheduling loop and run startup overdue catch-up. */
  start(): void {
    this.stopped = false;
    void this.checkDue();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
