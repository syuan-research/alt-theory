import type { TranscriptMessage } from "@/api/types";
import { isAgentTool } from "../../../shared/agent-tool-inspection";
import { isShellToolName } from "../../../shared/shell-outcome";

/** A transcript row with the fields the tokenizer and summary read. */
export type ProcessMessageLike = Pick<
  TranscriptMessage,
  "role" | "text" | "thinking" | "toolName" | "subagentAction" | "stopReason" | "question"
> & { timestamp?: string | null };

export interface ProcessStats {
  thinking: number;
  read: number;
  edit: number;
  commands: number;
  subagents: number;
  /** Tool rows outside the named buckets above; shown as a plain step count. */
  other: number;
}

export type ProcessPart = "thinking" | "tool";
export type RowPart = "full" | "reply";

/**
 * One renderable piece of a transcript row. An assistant row with thinking
 * and reply text splits into a thinking step and a reply row, so every
 * thinking block lives in the process run above the answer.
 */
export type TranscriptToken =
  | { kind: "process"; index: number; part: ProcessPart }
  | { kind: "row"; index: number; part: RowPart };

export type ProcessToken = { index: number; part: ProcessPart };

export type TokenPiece =
  | { kind: "row"; index: number; part: RowPart }
  | { kind: "process"; tokens: ProcessToken[] };

export interface ProcessStep {
  part: ProcessPart;
  message: ProcessMessageLike;
}

/**
 * Split visible row indexes into tokens in transcript order.
 * Tool rows and every thinking block are process tokens; a text reply is a
 * row token ("reply" when the row also carried thinking, "full" otherwise).
 */
export function transcriptTokens(
  messages: ProcessMessageLike[],
  indexes: number[],
): TranscriptToken[] {
  const tokens: TranscriptToken[] = [];
  for (const index of indexes) {
    const message = messages[index];
    if (message.role === "tool") {
      // A question card is conversation content, not a collapsible process step.
      if (message.question) {
        tokens.push({ kind: "row", index, part: "full" });
        continue;
      }
      tokens.push({ kind: "process", index, part: "tool" });
      continue;
    }
    if (message.role === "assistant" && message.thinking?.trim()) {
      tokens.push({ kind: "process", index, part: "thinking" });
      const hasReply = Boolean(message.text.trim()) || message.stopReason === "length";
      if (hasReply) tokens.push({ kind: "row", index, part: "reply" });
      continue;
    }
    tokens.push({ kind: "row", index, part: "full" });
  }
  return tokens;
}

/** Split tokens into single rows and consecutive process runs. */
export function groupProcessTokens(tokens: TranscriptToken[]): TokenPiece[] {
  const pieces: TokenPiece[] = [];
  let run: ProcessToken[] = [];
  const flush = () => {
    if (run.length) {
      pieces.push({ kind: "process", tokens: run });
      run = [];
    }
  };
  for (const token of tokens) {
    if (token.kind === "process") run.push({ index: token.index, part: token.part });
    else {
      flush();
      pieces.push({ kind: "row", index: token.index, part: token.part });
    }
  }
  flush();
  return pieces;
}

const READ_TOOLS = new Set(["read", "grep", "find", "ls"]);
const EDIT_TOOLS = new Set(["edit", "write", "multi_edit", "str_replace", "imagegen"]);

/** Counts for the one-line process summary. */
export function processStats(steps: ProcessStep[]): ProcessStats {
  const stats: ProcessStats = { thinking: 0, read: 0, edit: 0, commands: 0, subagents: 0, other: 0 };
  for (const { part, message } of steps) {
    if (part === "thinking") {
      stats.thinking += 1;
      continue;
    }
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
