import type {
  AbComparisonRecord,
  SessionDetailResponse,
  SessionSummary,
} from "./types";

export interface AbArmConfig {
  label?: string | null;
  selectorOverrides?: {
    rolePresetSlug?: string | null;
    kbDomain?: string;
    soulSlug?: string | null;
    customInstructionRef?: string | null;
  };
}

export async function generateAbComparison(
  sessionId: string,
  prompt: string,
  arms: AbArmConfig[]
): Promise<AbComparisonRecord> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/ab-comparisons/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, arms }),
    }
  );
  const body = (await res.json().catch(() => ({}))) as {
    record?: AbComparisonRecord;
    error?: string;
  };
  if (!res.ok || !body.record) {
    throw new Error(body.error || `A/B generation failed (${res.status})`);
  }
  return body.record;
}

export async function chooseAbCandidate(
  sessionId: string,
  comparisonId: string,
  selectedCandidateId: string,
  notes?: string
): Promise<AbComparisonRecord> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/ab-comparisons/${encodeURIComponent(comparisonId)}/choice`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selectedCandidateId, notes }),
    }
  );
  const body = (await res.json().catch(() => ({}))) as {
    record?: AbComparisonRecord;
    error?: string;
  };
  if (!res.ok || !body.record) {
    throw new Error(body.error || `Recording choice failed (${res.status})`);
  }
  return body.record;
}

export interface SessionDisplayName {
  alias: string;
  snippet: string;
}

export async function fetchSessionList(): Promise<SessionSummary[]> {
  const res = await fetch("/api/sessions");
  if (!res.ok) {
    throw new Error(`Session list failed (${res.status})`);
  }
  const data = (await res.json()) as { sessions?: SessionSummary[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function stopAgents(scope: "current" | "family" | "all", sessionId?: string): Promise<void> {
  const res = await fetch("/api/agents/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope, sessionId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Could not stop agents (${res.status})`);
  }
}

export async function searchSessionContent(query: string, signal: AbortSignal): Promise<string[]> {
  const params = new URLSearchParams({ query });
  const res = await fetch(`/api/sessions/search-content?${params}`, { signal });
  if (!res.ok) throw new Error(`Conversation search failed (${res.status})`);
  const data = (await res.json()) as { sessionIds?: string[] };
  return Array.isArray(data.sessionIds) ? data.sessionIds : [];
}

/** A tool call's whole result, read from the history on demand. */
export async function fetchToolResult(sessionId: string, toolCallId: string, entryId?: string | null): Promise<string> {
  const after = entryId ? `?after=${encodeURIComponent(entryId)}` : "";
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/tool-result/${encodeURIComponent(toolCallId)}${after}`,
  );
  if (!res.ok) throw new Error(`Tool result failed (${res.status})`);
  return ((await res.json()) as { text: string }).text;
}

export async function fetchToolInput(sessionId: string, toolCallId: string, entryId: string, signal: AbortSignal): Promise<string> {
  const query = new URLSearchParams({ entryId });
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/tool-input/${encodeURIComponent(toolCallId)}?${query}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Tool input failed (${res.status})`);
  return ((await res.json()) as { text: string }).text;
}

export async function fetchSessionDetail(
  sessionId: string
): Promise<SessionDetailResponse> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    throw new Error(`Session detail failed (${res.status})`);
  }
  return res.json() as Promise<SessionDetailResponse>;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Delete failed (${res.status})`);
  }
}

export async function deleteSessionFamily(sessionId: string): Promise<string[]> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/family`,
    { method: "DELETE" },
  );
  const body = (await res.json().catch(() => ({}))) as {
    deletedSessionIds?: string[];
    error?: string;
  };
  if (!res.ok) throw new Error(body.error || `Delete failed (${res.status})`);
  return body.deletedSessionIds ?? [];
}

export async function fetchTrashSessions(): Promise<SessionSummary[]> {
  const res = await fetch("/api/sessions/trash");
  if (!res.ok) throw new Error(`Trash list failed (${res.status})`);
  const data = (await res.json()) as { sessions?: SessionSummary[] };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function restoreSession(sessionId: string): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/restore`,
    { method: "POST" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Restore failed (${res.status})`);
  }
}

export async function permanentlyDeleteSession(
  sessionId: string,
  files: "keep" | "delete" = "keep",
): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/permanent?files=${files}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Permanent delete failed (${res.status})`);
  }
}

export async function saveSessionAlias(
  sessionId: string,
  alias: string
): Promise<void> {
  const content = JSON.stringify(
    {
      schemaVersion: 1,
      alias,
      updatedAt: new Date().toISOString(),
    },
    null,
    2
  );
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/files/content`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root: "records", path: "ui-alias.json", content }),
    }
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Rename failed (${res.status})`);
  }
}

export function normalizeSessionAlias(value: string): string {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

export async function setRelatedSessionListed(sessionId: string, listed: boolean): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/list-membership`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listed }),
    }
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `List membership change failed (${res.status})`);
  }
}

/** M4b role swap: this conversation becomes the tree's listed representative. */
export async function promoteToMainline(sessionId: string): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/promote-mainline`,
    { method: "POST" }
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Promotion failed (${res.status})`);
  }
}

/**
 * Recall one queued message (card 11 follow-up). Returns the text and the
 * staged attachment paths it was queued with so the caller can put both back
 * in the editor, or null when Pi already delivered it — either way the card
 * goes.
 */
export async function retractQueuedText(
  sessionId: string,
  text: string
): Promise<{ text: string; attachments: string[] } | null> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/queue/retract`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }
  );
  const body = (await res.json().catch(() => ({}))) as {
    text?: unknown;
    attachments?: unknown;
  };
  if (!res.ok || typeof body.text !== "string") return null;
  return {
    text: body.text,
    attachments: Array.isArray(body.attachments)
      ? body.attachments.filter((item): item is string => typeof item === "string")
      : [],
  };
}

/** Reader marks (highlight / underline / strikethrough) on a conversation's text. */
export interface TextMark {
  id: string;
  row: string;
  kind: "hl-1" | "hl-2" | "hl-3" | "hl-4" | "hl-5" | "under" | "strike";
  quote: string;
  prefix: string;
  suffix: string;
  /** The reader's note, edited in the same card as a bookmark's note. */
  note?: string;
  /** Reserved for annotation-level tags. */
  tags?: string[];
  /** Reserved for the Important flag. */
  flagged?: boolean;
}

export interface NodeBookmark {
  row: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  /** The latest message when the bookmark was made. */
  at?: { row: string; text: string };
  /** Reserved for annotation-level tags. */
  tags?: string[];
  /** Reserved for the Important flag. */
  flagged?: boolean;
}

export interface SessionAnnotations {
  bookmarks: NodeBookmark[];
  marks: TextMark[];
}

/** Scope of the collection pane: this conversation, or extended to its family, project or every conversation. */
export type MarkedScope = "this" | "family" | "project" | "all";

/** One bookmark or mark with the text it points at (backend history-tools markedItems). */
export interface MarkedItem {
  id?: string;
  sessionId: string;
  row: string;
  /** Position in the conversation; -1 = not on the current branch. */
  order: number;
  timestamp: string | null;
  role: "user" | "assistant" | "thinking" | "tool" | "toolResult" | "mail" | "system" | null;
  kind: "bookmark" | TextMark["kind"];
  text: string;
  note?: string;
  thinking?: boolean;
  createdAt?: string;
  at?: { row: string; text: string };
  tags?: string[];
  flagged?: boolean;
}

export async function fetchMarkedItems(sessionId: string | null, scope: MarkedScope): Promise<MarkedItem[]> {
  const url = sessionId
    ? `/api/sessions/${encodeURIComponent(sessionId)}/marked?scope=${scope}`
    : "/api/marked";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Collection failed (${res.status})`);
  return ((await res.json()) as { items: MarkedItem[] }).items;
}

export async function fetchSessionAnnotations(sessionId: string): Promise<SessionAnnotations> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/annotations`);
  if (!res.ok) throw new Error(`Annotations failed (${res.status})`);
  return (await res.json()) as SessionAnnotations;
}

export async function fetchBookmarks(sessionId: string): Promise<NodeBookmark[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/bookmarks`);
  if (!res.ok) throw new Error(`Bookmarks failed (${res.status})`);
  return ((await res.json()) as { bookmarks: NodeBookmark[] }).bookmarks;
}

export async function saveBookmark(
  sessionId: string,
  row: string,
  note: string | null,
  patch?: { tags?: string[]; flagged?: boolean },
): Promise<NodeBookmark[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/bookmarks`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ row, note, ...(patch ?? {}) }),
  });
  if (!res.ok) throw new Error(`Saving bookmark failed (${res.status})`);
  return ((await res.json()) as { bookmarks: NodeBookmark[] }).bookmarks;
}

export async function fetchMarks(sessionId: string): Promise<TextMark[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/marks`);
  if (!res.ok) throw new Error(`Marks failed (${res.status})`);
  return ((await res.json()) as { marks: TextMark[] }).marks;
}

export async function saveMarks(sessionId: string, marks: TextMark[]): Promise<void> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/marks`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ marks }),
  });
  if (!res.ok) throw new Error(`Saving marks failed (${res.status})`);
}

export async function patchSessionMarks(
  sessionId: string,
  ops: { upsert?: TextMark[]; removeIds?: string[] },
): Promise<TextMark[]> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/marks`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ops),
  });
  if (!res.ok) throw new Error(`Saving marks failed (${res.status})`);
  return ((await res.json()) as { marks: TextMark[] }).marks;
}
