export type ShellFailureKind = "blocked" | "timeout" | "aborted" | "failed";

const SHELL_TOOL_NAMES = new Set(["bash", "powershell", "shell", "shell_command"]);

export function isShellToolName(toolName: string | null | undefined): boolean {
  if (!toolName) return false;
  return SHELL_TOOL_NAMES.has(toolName.toLowerCase());
}

/**
 * Classify an errored shell tool result solely from its text so live SSE,
 * persisted JSONL reload, and Markdown export always agree.
 *
 * - `failed`: the command ran and exited with an error / non-zero status.
 * - `timeout`: the command ran and timed out.
 * - `aborted`: the command ran and was aborted mid-execution.
 * - `blocked`: stopped by approval or security policy BEFORE execution.
 */
export function classifyShellFailure(
  toolName: string | null | undefined,
  isError: boolean,
  text: string | null | undefined,
): ShellFailureKind | undefined {
  if (!isError || !isShellToolName(toolName)) return undefined;
  const trimmed = (text ?? "").trim();
  if (!trimmed) return "failed";

  // Check Pi's trailing execution status lines FIRST so command output that
  // happens to contain words like "Blocked —" is never misclassified as blocked.
  const lastLine = trimmed.split(/\r?\n/).at(-1)?.trim() ?? "";
  if (/^Command exited with code -?\d+$/.test(lastLine)) return "failed";
  if (lastLine === "Command terminated without an exit code") return "failed";
  if (/^Command timed out after \S+ seconds(?:\.|$)/.test(lastLine)) return "timeout";
  if (lastLine === "Command aborted" || lastLine === "Operation aborted") return "aborted";

  // Security-extension / approval pre-execution blocks (core/security-extension.ts).
  if (
    trimmed.startsWith("Smart approval denied this action: ") ||
    trimmed.startsWith("Blocked — ") ||
    trimmed.startsWith('Blocked "') ||
    trimmed.startsWith('Blocked network destination "') ||
    trimmed.startsWith("Access to credential path denied: ") ||
    trimmed.endsWith(" — not approved by the user") ||
    / — not approved by the user \(user note: [\s\S]+\)$/.test(trimmed) ||
    trimmed.endsWith(" — the run was stopped before the user answered") ||
    trimmed.endsWith(" — requires user approval, and no approval dialog is available right now.") ||
    / — the approval timed out(?:; | again; )/.test(trimmed)
  ) {
    return "blocked";
  }

  return "failed";
}
