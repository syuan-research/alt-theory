import { randomUUID } from "crypto";
import { appendFileSync, mkdirSync } from "fs";
import { join, resolve } from "path";
import { noteSessionCatalogChange } from "../core/data-dir.js";

export type SessionEventType =
  | "session_created"
  | "session_opened_existing"
  | "session_resumed"
  | "resume_warning"
  | "kb_selected"
  | "role_preset_selected"
  | "role_preset_selected_next_session"
  | "profile_selected_next_session"
  | "soul_selected"
  | "mode_selected"
  | "full_access_changed"
  | "smart_approval_changed"
  /** Pre-v1.5.1 session-level additional dirs; the mechanism is gone, the
   *  events of old conversations stay readable. */
  | "workspace_dir_added"
  | "workspace_repointed"
  | "skill_invoked"
  | "session_forked"
  | "session_forked_from"
  | "related_session_created"
  | "related_session_promoted"
  | "related_session_unlisted"
  | "mainline_promoted"
  | "subagent_spawned"
  | "subagent_dispatch_ended"
  | "visibility_changed"
  | "latest_turn_deleted"
  | "run_completed"
  | "run_failed"
  | "run_aborted"
  | "model_fallback";

export interface SessionEventInput {
  sessionId: string;
  type: SessionEventType;
  details?: Record<string, boolean | number | string | null>;
}

export interface SessionEvent extends SessionEventInput {
  eventId: string;
  timestamp: string;
}

export function appendSessionEvent(
  recordsDir: string,
  input: SessionEventInput
): SessionEvent {
  const resolvedRecordsDir = resolve(recordsDir);
  const event: SessionEvent = {
    eventId: randomUUID(),
    timestamp: new Date().toISOString(),
    ...input,
  };

  mkdirSync(resolvedRecordsDir, { recursive: true });
  appendFileSync(
    join(resolvedRecordsDir, "session-events.jsonl"),
    `${JSON.stringify(event)}\n`,
    "utf-8"
  );
  if (event.type === "run_completed" || event.type === "run_failed" || event.type === "run_aborted") {
    noteSessionCatalogChange(resolvedRecordsDir);
  }
  return event;
}
