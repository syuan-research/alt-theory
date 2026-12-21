import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { getSessionDirs } from "../core/data-dir.js";
import { getImportAdapter, type ImportDiscoveredSession, type ImportDiscoveryArgs, type ImportHarness } from "./session-import.js";
import { markedItems, titleOf } from "./history-reading.js";
import { readSessionSummary, readVisibleTranscript } from "./session-store.js";
import { rowKind } from "../frontend/src/lib/sessionView.js";
import type { SourceReadParts } from "./source-history-rows.js";
import type { HistorySession } from "./history-ref.js";

export interface HistoryDocument {
  row?: string;
  kind: string;
  text: string;
}

function statVersion(path: string) {
  const info = statSync(path, { throwIfNoEntry: false });
  return info ? info.size + ":" + info.mtimeMs : "-";
}

export function nativeHistoryVersion(dataDir: string, id: string) {
  const dirs = getSessionDirs(dataDir, id);
  if (!dirs) return "";
  const names = existsSync(dirs.piSessionDir) ? readdirSync(dirs.piSessionDir) : [];
  return [
    ...["session.json", "assembly-manifest.json", "ui-alias.json", "marks.json", "runs.jsonl", "deleted.json"]
      .map((name) => statVersion(join(dirs.recordsDir, name))),
    ...names.filter((name) => name.endsWith(".jsonl")).sort().map((name) => name + ":" + statVersion(join(dirs.piSessionDir, name))),
  ].join("|");
}

export function readNativeHistory(dataDir: string, sessionId: string, searchOnly = false) {
  const summary = readSessionSummary(dataDir, sessionId, false);
  if (!summary || summary.deletedAt) return null;
  const rows = readVisibleTranscript(dataDir, sessionId, searchOnly ? { searchOnly } : undefined);
  const session: HistorySession = {
    source: "alt-theory", sessionId, title: titleOf(summary),
    cwd: summary.workspacePrimaryDir ?? "", updatedAt: summary.updatedAt ?? "", createdAt: summary.createdAt ?? "",
  };
  const notes = markedItems(dataDir, [sessionId], new Map([[sessionId, rows]]));
  return { session, rows, notes };
}

export function documentRows(rows: ReturnType<typeof readVisibleTranscript>): HistoryDocument[] {
  return rows.flatMap((row) => {
    const kind = rowKind(row);
    return !row.attachmentOnly && ["user", "assistant", "mail"].includes(kind) && row.text.trim()
      ? [{ row: row.rowId, kind, text: row.text }] : [];
  });
}

export async function discoverHistorySource(
  dataDir: string, source: ImportHarness, locations?: Partial<ImportDiscoveryArgs>,
) {
  const adapter = getImportAdapter(source);
  const found = await (adapter.discoverHistory ?? adapter.discover)({ ...locations, dataDir, harness: source });
  // Some harnesses keep both an archive and the live file for the same id.
  const sessions = new Map<string, ImportDiscoveredSession>();
  for (const item of found) {
    const previous = sessions.get(item.sourceSessionId);
    if (!previous || item.updatedAt > previous.updatedAt) sessions.set(item.sourceSessionId, item);
  }
  return sessions;
}

export function externalHistoryVersion(item: ImportDiscoveredSession) {
  return JSON.stringify([item.sourceId, item.sourceStore, item.sourceVersion, item.updatedAt, item.name, item.cwd, item.projectDir]);
}

export function readExternalHistory(source: ImportHarness, item: ImportDiscoveredSession, detail: SourceReadParts) {
  const rows = getImportAdapter(source).read(item, detail);
  const title = item.name?.trim() || item.preview || rows.find((row) => row.role === "user")?.text || "(untitled)";
  const session: HistorySession = {
    source, sessionId: item.sourceSessionId, title: title.replace(/\s+/g, " ").slice(0, 160),
    cwd: item.cwd, projectDir: item.projectDir, updatedAt: item.updatedAt, createdAt: item.createdAt, importId: item.sourceId,
  };
  return { session, rows, notes: [] };
}
