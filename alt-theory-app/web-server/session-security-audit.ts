/**
 * General session security-audit reader.
 *
 * Reads quiet scoped-auto boundary events from a session's persisted
 * `records/security-audit.jsonl` without any Lab-specific dependencies.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getSessionDirs } from "../core/data-dir.js";

export interface ScopedAutoAuditEvent {
  timestamp: string;
  toolName: string;
  action: "denied" | "reviewer-allowed" | "reviewer-denied";
  rule: string;
  detail: string;
}

export function readScopedAutoAuditEvents(dataDir: string, sessionId: string): ScopedAutoAuditEvent[] {
  const dirs = getSessionDirs(dataDir, sessionId);
  if (!dirs) return [];
  const auditPath = join(dirs.recordsDir, "security-audit.jsonl");
  if (!existsSync(auditPath)) return [];
  const events: ScopedAutoAuditEvent[] = [];
  for (const line of readFileSync(auditPath, "utf-8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as {
        timestamp?: string;
        toolName?: string;
        action?: string;
        rule?: string;
        detail?: string;
      };
      if (
        (parsed.action === "denied" || parsed.action === "reviewer-allowed" || parsed.action === "reviewer-denied") &&
        typeof parsed.rule === "string" &&
        parsed.rule.includes("scoped-auto")
      ) {
        events.push({
          timestamp: typeof parsed.timestamp === "string" ? parsed.timestamp : "",
          toolName: typeof parsed.toolName === "string" ? parsed.toolName : "unknown",
          action: parsed.action,
          rule: parsed.rule,
          detail: typeof parsed.detail === "string" ? parsed.detail : "",
        });
      }
    } catch {
      // Skip malformed audit lines.
    }
  }
  return events;
}
