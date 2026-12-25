export interface NestedToolCall {
  callId: string;
  toolName: string;
  path?: string | null;
  args?: string;
  status: "running" | "finished" | "failed" | "cancelled";
  durationMs?: number;
  error?: string;
  progressText?: string;
  backgroundCommandId?: string;
}

/**
 * Extracts nested tool calls recorded by Pi's codemode tool (`details.calls`)
 * into Alt Theory's display shape so both live completion and history reload
 * keep batch calls collapsed under their parent script row.
 */
export function nestedCallsFromDetails(
  details: unknown,
  resolveBackgroundCommandId?: (callId: string) => string | undefined,
): NestedToolCall[] | undefined {
  if (!details || typeof details !== "object") return undefined;
  const rawCalls = (details as { calls?: unknown }).calls;
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined;
  const result: NestedToolCall[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const item = rawCalls[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      id?: unknown;
      name?: unknown;
      args?: unknown;
      status?: unknown;
      durationMs?: unknown;
      error?: unknown;
      backgroundCommandId?: unknown;
    };
    const toolName = typeof rec.name === "string" && rec.name ? rec.name : "tool";
    const callId = typeof rec.id === "string" && rec.id ? rec.id : `nested-${i}`;
    const status: NestedToolCall["status"] =
      rec.status === "ok"
        ? "finished"
        : rec.status === "error"
          ? "failed"
          : rec.status === "cancelled"
            ? "cancelled"
            : "running";
    const entry: NestedToolCall = { callId, toolName, status };
    if (typeof rec.args === "string" && rec.args.trim()) entry.args = rec.args.trim();
    if (typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs)) {
      entry.durationMs = Math.round(rec.durationMs);
    }
    if (typeof rec.error === "string" && rec.error.trim()) entry.error = rec.error.trim();
    const bgId =
      typeof rec.backgroundCommandId === "string" && rec.backgroundCommandId.trim()
        ? rec.backgroundCommandId.trim()
        : resolveBackgroundCommandId?.(callId);
    if (bgId) entry.backgroundCommandId = bgId;
    result.push(entry);
  }
  return result.length > 0 ? result : undefined;
}
