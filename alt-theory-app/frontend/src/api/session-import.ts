export interface ImportSourceSession {
  sourceId: string;
  sourceSessionId: string;
  name: string | null;
  cwd: string;
  projectDir?: string;
  cwdAvailable: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number | null;
  preview: string;
  repeat: "new" | "unchanged" | "changed";
  importedSessionId: string | null;
  importCount: number;
}

export interface ImportResult {
  sourceId: string;
  status:
    | "ready"
    | "imported"
    | "imported_with_transformations"
    | "unchanged"
    | "conflict"
    | "needs_workspace"
    | "source_changed"
    | "refused"
    | "failed";
  sessionId: string | null;
  transformations?: string[];
  recordType?: string;
  count?: number;
  reason?: string;
  error?: string;
  projectCandidates?: Array<{ id: string; name?: string; primaryDir: string }>;
  projectId?: string | null;
  workspacePrimaryDir?: string;
  compaction?: { hasSourceSummary: boolean; canGenerate: boolean; revision: string };
  generatedSummary?: string;
  recentShortened?: boolean;
  summaryFallbackModel?: string;
}

/**
 * The single frontend harness list. It must match the backend adapter table
 * (`IMPORT_HARNESSES` in web-server/session-import.ts); a backend test
 * asserts the two agree. The dialog renders the served list from
 * GET /api/session-import/harnesses rather than this constant.
 */
export const IMPORTABLE_HARNESSES = [
  "pi",
  "codex",
  "opencode",
  "grok-build",
  "claude-code",
  "antigravity",
  "minimax-code",
  "deepseek-harness",
] as const;

export type ImportableHarness = (typeof IMPORTABLE_HARNESSES)[number];

export interface ImportHarnessInfo {
  harness: string;
  status: string;
}

export async function fetchImportHarnesses(): Promise<ImportHarnessInfo[]> {
  const response = await fetch("/api/session-import/harnesses");
  const body = (await response.json().catch(() => ({}))) as {
    harnesses?: ImportHarnessInfo[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.error || `Harness list failed (${response.status})`);
  }
  return body.harnesses ?? [];
}

export async function fetchImportSessions(
  harness: ImportableHarness,
  signal?: AbortSignal,
): Promise<ImportSourceSession[]> {
  const response = await fetch(`/api/session-import/${harness}/sessions`, { cache: "no-store", signal });
  const body = (await response.json().catch(() => ({}))) as {
    sessions?: ImportSourceSession[];
    error?: string;
  };
  if (!response.ok) throw new Error(body.error || `Discovery failed (${response.status})`);
  return body.sessions ?? [];
}

export async function searchImportSessions(harness: ImportableHarness, query: string, signal: AbortSignal) {
  const params = new URLSearchParams({ query });
  const response = await fetch(`/api/session-import/${harness}/search?${params}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Conversation search failed");
  return await response.json() as { pending: boolean; matches: { sourceId: string; excerpt: string }[] };
}

export async function submitSessionImport(args: {
  harness: ImportableHarness;
  sourceId: string;
  preflightOnly: boolean;
  workspaceOverride?: string;
  projectId?: string;
  fromCompaction?: boolean;
  compactionRevision?: string;
  generateSummary?: boolean;
  summary?: string;
  signal?: AbortSignal;
}): Promise<ImportResult> {
  const response = await fetch(`/api/session-import/${args.harness}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: args.signal,
    body: JSON.stringify({
      selection: "selected",
      sourceIds: [args.sourceId],
      preflightOnly: args.preflightOnly,
      projectId: args.projectId,
      fromCompaction: args.fromCompaction,
      compactionRevision: args.compactionRevision,
      generateSummary: args.generateSummary,
      summary: args.summary,
      changedSourcePolicy: "copy",
      ...(args.workspaceOverride
        ? { workspaceOverrides: { [args.sourceId]: args.workspaceOverride } }
        : {}),
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    results?: ImportResult[];
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    throw Object.assign(new Error(body.error || `Import failed (${response.status})`), {
      status: response.status, code: body.code,
    });
  }
  const result = body.results?.[0];
  if (!result) throw new Error("Import returned no result");
  return result;
}
