import { existsSync, readFileSync } from "fs";
import { getSessionDirs } from "../core/data-dir.js";
import { readCapturedSystemPrompt } from "../core/system-prompt-capture.js";
import { latestRunSnapshots, type RunRecord } from "./run-records.js";
import { readSessionDetail } from "./session-store.js";
import { parseOfferedSkillsFromSystemPrompt, type InvokedSkill, type OfferedSkill, type ReadSkill } from "../shared/skill-usage.js";

export interface SystemPromptVersion {
  sha256: string | null;
  source: "captured" | "history";
  at: string | null;
  model: string | null;
  provider: string | null;
  api: string | null;
  chars: number;
  text: string | null;
  missingReason?: string;
  note?: string;
}

export interface SystemPromptInfo {
  sessionId: string;
  runId: string | null;
  entryId: string | null;
  rowId: string | null;
  status: string | null;
  versions: SystemPromptVersion[];
  skills: {
    provided: OfferedSkill[];
    invoked: InvokedSkill[];
    read: ReadSkill[];
  };
  missingReason: string | null;
}

export interface SystemPromptQuery {
  entryId?: string;
  rowId?: string;
  runId?: string;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block === "string") return block;
      if (block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string") {
        return (block as { text: string }).text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
}

interface PiHistoryEntry {
  id?: string;
  parentId?: string | null;
  type?: string;
  timestamp?: number | string;
  message?: {
    role?: string;
    content?: unknown;
    sections?: Record<string, unknown>;
    model?: string;
    provider?: string;
    api?: string;
  };
}

/** Rebuild the effective system prompt recorded in Pi history before a given answer. */
export function reconstructSystemPromptFromHistory(
  piSessionFile: string,
  targetEntryId: string | null,
): { text: string; model: string | null; provider: string | null; api: string | null } | null {
  if (!piSessionFile || !existsSync(piSessionFile)) return null;
  const entries: PiHistoryEntry[] = [];
  for (const line of readFileSync(piSessionFile, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line) as PiHistoryEntry);
    } catch {
      // Skip damaged history lines.
    }
  }
  const byId = new Map<string, PiHistoryEntry>();
  for (const entry of entries) if (typeof entry.id === "string") byId.set(entry.id, entry);
  let target: PiHistoryEntry | undefined = targetEntryId ? byId.get(targetEntryId) : undefined;
  if (!target) target = [...entries].reverse().find((entry) => entry.message?.role === "assistant");
  if (!target) return null;
  const path: PiHistoryEntry[] = [];
  let current: PiHistoryEntry | undefined = target;
  const guard = new Set<string>();
  while (current) {
    if (current.id && guard.has(current.id)) break;
    if (current.id) guard.add(current.id);
    path.push(current);
    current = current.type === "session"
      ? undefined
      : typeof current.parentId === "string"
        ? byId.get(current.parentId)
        : undefined;
  }
  path.reverse();
  let content = "";
  const sections = new Map<string, string>();
  let sawSystem = false;
  let model: string | null = null;
  let provider: string | null = null;
  let api: string | null = null;
  for (const entry of path) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (!message) continue;
    if (message.role === "assistant") {
      model = typeof message.model === "string" ? message.model : model;
      provider = typeof message.provider === "string" ? message.provider : provider;
      api = typeof message.api === "string" ? message.api : api;
      continue;
    }
    if (message.role !== "system") continue;
    sawSystem = true;
    const text = messageText(message.content);
    if (text.trim()) content = text;
    if (message.sections && typeof message.sections === "object") {
      for (const [name, value] of Object.entries(message.sections)) {
        if (value === null) sections.delete(name);
        else if (typeof value === "string") sections.set(name, value);
      }
    }
  }
  if (!sawSystem) return null;
  const parts = [content, ...sections.values()].filter((part) => part.length > 0);
  const text = parts.join("\n\n");
  if (!text.trim()) return null;
  return { text, model, provider, api };
}

function findRunForQuery(runs: RunRecord[], query: SystemPromptQuery): RunRecord | undefined {
  if (query.runId) return runs.find((run) => run.runId === query.runId);
  if (query.entryId) {
    const matched = runs.find((run) => run.assistantEntryIds?.includes(query.entryId!) || run.userEntryId === query.entryId);
    if (matched) return matched;
  }
  if (query.rowId) {
    const matched = runs.find((run) =>
      run.turnOutcome?.finalAssistantRowId === query.rowId || run.assistantEntryIds?.includes(query.rowId!));
    if (matched) return matched;
  }
  if (query.entryId || query.rowId) return undefined;
  return runs.at(-1);
}

export function readSessionSystemPromptInfo(
  dataDir: string,
  sessionId: string,
  query: SystemPromptQuery = {},
): SystemPromptInfo | null {
  const dirs = getSessionDirs(dataDir, sessionId);
  if (!dirs) return null;
  const recordsDir = dirs.recordsDir;
  const runs = latestRunSnapshots(recordsDir);
  const run = findRunForQuery(runs, query);
  const entryId = query.entryId ?? (run?.assistantEntryIds?.length ? run.assistantEntryIds.at(-1)! : null);
  const base: SystemPromptInfo = {
    sessionId,
    runId: run?.runId ?? null,
    entryId,
    rowId: query.rowId ?? null,
    status: run?.status ?? null,
    versions: [],
    skills: {
      provided: run?.offeredSkills ?? [],
      invoked: run?.invokedSkills ?? [],
      read: run?.readSkills ?? [],
    },
    missingReason: null,
  };
  if (run?.systemPrompts && run.systemPrompts.length > 0) {
    const seen = new Set<string>();
    for (const ref of run.systemPrompts) {
      if (seen.has(ref.sha256)) continue;
      seen.add(ref.sha256);
      const text = readCapturedSystemPrompt(recordsDir, ref.sha256);
      base.versions.push({
        sha256: ref.sha256,
        source: "captured",
        at: ref.at || null,
        model: ref.model,
        provider: ref.provider,
        api: ref.api,
        chars: text?.length ?? ref.chars,
        text,
        ...(text === null ? { missingReason: "The saved system prompt text is missing." } : {}),
      });
    }
    if (base.skills.provided.length === 0 && base.versions[0]?.text) {
      base.skills.provided = parseOfferedSkillsFromSystemPrompt(base.versions[0].text);
    }
    if (!base.versions.some((version) => version.text !== null)) {
      base.missingReason = "The saved system prompt text is missing.";
    }
    return base;
  }
  if (run?.evidenceVersion === 1) {
    base.missingReason = "No system prompt was captured for this run.";
    return base;
  }
  // Legacy run (or no run record): reuse the recorded system message in Pi history.
  const detail = readSessionDetail(dataDir, sessionId);
  const piSessionFile = run?.piSessionFile ?? detail?.pi.sessionFile ?? null;
  const reconstructed = reconstructSystemPromptFromHistory(piSessionFile, entryId);
  if (reconstructed) {
    base.versions.push({
      sha256: null,
      source: "history",
      at: run?.acceptedAt ?? null,
      model: reconstructed.model ?? null,
      provider: reconstructed.provider,
      api: reconstructed.api,
      chars: reconstructed.text.length,
      text: reconstructed.text,
      note: "Reconstructed from the session history's recorded system prompt sections.",
    });
    if (base.skills.provided.length === 0) {
      base.skills.provided = parseOfferedSkillsFromSystemPrompt(reconstructed.text);
    }
    return base;
  }
  base.missingReason = run
    ? "This run has no saved system prompt, and the session history does not contain one."
    : query.entryId || query.rowId || query.runId
      ? "No saved system prompt is associated with this answer."
      : "This conversation has no recorded run yet.";
  return base;
}
