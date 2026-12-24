export type BackgroundCommandStatus = "running" | "completed" | "failed" | "stopped";

export interface BackgroundCommandSnapshot {
  id: string;
  sessionId: string;
  toolCallId?: string;
  shell: "bash" | "powershell";
  command: string;
  cwd: string;
  status: BackgroundCommandStatus;
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  error?: string;
  totalBytes: number;
  lastLine?: string;
  tailPreview?: string;
  fullOutputPath?: string;
  /** True once control was handed back to the caller while still running. */
  yielded: boolean;
}

export interface BackgroundCommandOutputSlice {
  id: string;
  status: BackgroundCommandStatus;
  exitCode?: number | null;
  offset: number;
  nextOffset: number;
  totalBytes: number;
  output: string;
  hasMore: boolean;
  fullOutputPath?: string;
}

export function backgroundCommandIdFromDetails(details: unknown): string | undefined {
  if (!details || typeof details !== "object") return undefined;
  const candidate = (details as { backgroundCommandId?: unknown }).backgroundCommandId;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : undefined;
}
