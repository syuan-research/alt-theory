import { IMPORT_HARNESSES } from "./session-import-shared.js";

export const HISTORY_SOURCES = ["alt-theory", ...IMPORT_HARNESSES] as const;
export type HistorySource = (typeof HISTORY_SOURCES)[number];
export type HistoryRole = "user" | "assistant";

export interface HistoryRef {
  source: HistorySource;
  sessionId: string;
  row?: string;
}

export interface HistorySession extends Omit<HistoryRef, "row"> {
  title: string;
  cwd: string;
  projectDir?: string;
  updatedAt: string;
  createdAt: string;
  importId?: string;
}

export function isHistorySource(source: string): source is HistorySource {
  return (HISTORY_SOURCES as readonly string[]).includes(source);
}

export function historyReference(ref: HistoryRef) {
  const session = ref.source === "alt-theory" ? ref.sessionId : ref.source + "/" + encodeURIComponent(ref.sessionId);
  return "conversation:" + session + (ref.row ? "#" + ref.row : "");
}

export function parseHistoryReference(value: string): HistoryRef | undefined {
  if (!value.startsWith("conversation:")) return;
  const [name, row] = value.slice("conversation:".length).split("#", 2);
  const slash = name.indexOf("/");
  if (slash < 0) return name ? { source: "alt-theory", sessionId: name, row } : undefined;
  const source = name.slice(0, slash);
  const id = name.slice(slash + 1);
  return isHistorySource(source) && id ? { source, sessionId: decodeURIComponent(id), row } : undefined;
}
