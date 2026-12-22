import { appendFileSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import type { MailAssignment } from "./agent-mail-delivery.js";
import { noteSessionCatalogChange } from "../core/data-dir.js";
import type { SystemPromptCaptureRef } from "../core/system-prompt-capture.js";
import type { InvokedSkill, OfferedSkill, ReadSkill } from "../shared/skill-usage.js";

export type RunStatus =
  | "accepted"
  | "completed"
  | "failed"
  | "interrupted"
  /** Legacy persisted value. New writes use interrupted + interruptionCause. */
  | "aborted"
  | "deleted"
  | "superseded";

export type InterruptionCause =
  /** The user pressed Stop. */
  | "user_abort"
  /** The user selected another message or retried the current turn. */
  | "user_continuation"
  /** The lead conversation called interrupt_agent on this child. */
  | "lead_abort"
  /** The app died mid-turn; reconciled on next open. */
  | "process_exit"
  | "needs_human_input"
  | "unknown";

export interface HumanInputNeeded {
  kind: "confirm" | "select" | "input";
  title: string;
  message?: string;
  options?: string[];
}

export interface TurnOutcome {
  stopReason: "stop" | "length" | "toolUse" | "aborted" | "error" | null;
  truncated: boolean;
  hasFinalText: boolean;
  finalAssistantEntryId: string | null;
  finalAssistantRowId: string | null;
}

export interface RunRecord {
  schemaVersion: 1;
  recordType: "run";
  sessionId: string;
  branchId: string;
  turnId: string;
  revisionId: string;
  runId: string;
  status: RunStatus;
  interruptionCause?: InterruptionCause | null;
  /** The sender to notify if an accepted mail-triggered run is interrupted on reopen. */
  mailAssignment?: MailAssignment;
  humanInput?: HumanInputNeeded;
  piSessionFile: string | null;
  userEntryId: string | null;
  assistantEntryIds: string[];
  turnOutcome?: TurnOutcome;
  supersedesRunId: string | null;
  acceptedAt: string;
  completedAt: string | null;
  /** Present on runs recorded with experiment evidence (older runs omit it). */
  evidenceVersion?: 1;
  offeredSkills?: OfferedSkill[];
  invokedSkills?: InvokedSkill[];
  readSkills?: ReadSkill[];
  /** Distinct system prompt texts sent during this run, in first-seen order. */
  systemPrompts?: SystemPromptCaptureRef[];
}

export function runOutcome(
  run: Pick<RunRecord, "status">,
): "completed" | "interrupted" | "failed" | null {
  if (run.status === "completed") return "completed";
  if (run.status === "failed") return "failed";
  if (run.status === "interrupted" || run.status === "aborted") {
    return "interrupted";
  }
  return null;
}

export function runInterruptionCause(
  run: Pick<RunRecord, "status" | "interruptionCause">,
): InterruptionCause | null {
  return runOutcome(run) === "interrupted"
    ? (run.interruptionCause ?? "unknown")
    : null;
}

export function appendRunRecord(
  recordsDir: string,
  record: Omit<RunRecord, "schemaVersion" | "recordType">
): RunRecord {
  const value: RunRecord = {
    schemaVersion: 1,
    recordType: "run",
    ...record,
  };
  appendFileSync(runsPath(recordsDir), `${JSON.stringify(value)}\n`, "utf-8");
  noteSessionCatalogChange(recordsDir);
  return value;
}

export function readRunRecords(recordsDir: string): RunRecord[] {
  const path = runsPath(recordsDir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf-8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RunRecord)
    .filter(
      (record) =>
        record.schemaVersion === 1 && record.recordType === "run"
    );
}

export function latestRunSnapshots(recordsDir: string): RunRecord[] {
  const latest = new Map<string, RunRecord>();
  for (const record of readRunRecords(recordsDir)) {
    latest.set(record.runId, record);
  }
  return [...latest.values()];
}

export function findSessionRun(recordsDir: string, runId?: string, branchId?: string): RunRecord | undefined {
  const runs = latestRunSnapshots(recordsDir);
  if (runId !== undefined) return runs.find((run) => run.runId === runId);
  return branchId === undefined ? runs.at(-1) : runs.reverse().find((run) => run.branchId === branchId);
}

function runsPath(recordsDir: string): string {
  return join(recordsDir, "runs.jsonl");
}
