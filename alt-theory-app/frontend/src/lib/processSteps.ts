import type { TranscriptMessage } from "@/api/types";
import { isAgentTool } from "../../../shared/agent-tool-inspection";
import { isShellToolName } from "../../../shared/shell-outcome";

/** A transcript row that belongs to the quiet process run around a reply. */
export type ProcessMessageLike = Pick<
  TranscriptMessage,
  "role" | "text" | "thinking" | "toolName" | "subagentAction"
>;

export interface ProcessStats {
  thinking: number;
  read: number;
  edit: number;
  commands: number;
  subagents: number;
  /** Tool rows outside the named buckets above; shown as a plain step count. */
  other: number;
}

/**
 * Tool rows and thinking-only assistant rows form one process run.
 * A reply with text closes the run; a message with thinking and text is a
 * reply, not a step.
 */
export function isProcessMessage(message: ProcessMessageLike): boolean {
  if (message.role === "tool") return true;
  return message.role === "assistant" && !message.text.trim() && Boolean(message.thinking?.trim());
}

const READ_TOOLS = new Set(["read", "grep", "find", "ls"]);
const EDIT_TOOLS = new Set(["edit", "write", "multi_edit", "str_replace", "imagegen"]);

/** Counts for the one-line process summary (the counts duplicate the icon meanings). */
export function processStats(messages: ProcessMessageLike[]): ProcessStats {
  const stats: ProcessStats = { thinking: 0, read: 0, edit: 0, commands: 0, subagents: 0, other: 0 };
  for (const message of messages) {
    if (message.thinking?.trim()) stats.thinking += 1;
    if (message.role !== "tool") continue;
    const name = message.toolName ?? "";
    if (message.subagentAction || (name && isAgentTool(name))) stats.subagents += 1;
    else if (isShellToolName(name)) stats.commands += 1;
    else if (READ_TOOLS.has(name)) stats.read += 1;
    else if (EDIT_TOOLS.has(name)) stats.edit += 1;
    else stats.other += 1;
  }
  return stats;
}

/** Short runs stay plain; only a finished run of three or more steps gets a summary. */
export function isEligibleProcessGroup(stepCount: number, complete: boolean): boolean {
  return complete && stepCount >= 3;
}

export type RowPiece =
  | { kind: "row"; index: number }
  | { kind: "process"; indexes: number[] };

/** Split consecutive row indexes into single rows and process runs. */
export function groupProcessIndexes(
  indexes: number[],
  isProcess: (index: number) => boolean,
): RowPiece[] {
  const pieces: RowPiece[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length) {
      pieces.push({ kind: "process", indexes: run });
      run = [];
    }
  };
  for (const index of indexes) {
    if (isProcess(index)) run.push(index);
    else {
      flush();
      pieces.push({ kind: "row", index });
    }
  }
  flush();
  return pieces;
}
