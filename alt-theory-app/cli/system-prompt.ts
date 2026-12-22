import { integer, value, type Flags } from "./args.js";
import { sessionPath } from "./client.js";
import { receipt, type Receipt } from "./collaboration.js";
import { ensureClient } from "./desktop.js";

export async function systemPrompt(dataDir: string, flags: Flags, sessionId: string): Promise<Receipt> {
  const client = await ensureClient(dataDir);
  const params = new URLSearchParams();
  const row = value(flags, "row");
  const run = value(flags, "run");
  if (row) params.set("rowId", row);
  if (run) params.set("runId", run);
  const queryText = params.toString();
  const info = await client.request<{
    sessionId: string;
    runId: string | null;
    entryId: string | null;
    versions: Array<{
      source: string;
      at: string | null;
      model: string | null;
      provider: string | null;
      chars: number;
      text: string | null;
      missingReason?: string;
      note?: string;
    }>;
    skills: { provided: unknown[]; invoked: unknown[]; read: unknown[] };
    missingReason: string | null;
  }>(sessionPath(sessionId) + "/system-prompts" + (queryText ? "?" + queryText : ""));
  const versionNumber = integer(flags, "version", 1, 1, 9999);
  const version = info.versions[versionNumber - 1];
  if (!version) {
    const message = info.missingReason ?? "No system prompt version is available.";
    return receipt("missing", 1, { sessionId, info, error: message, lines: [message] });
  }
  const header = [
    "Session: " + sessionId + (info.runId ? " | " + info.runId : ""),
    version.source === "history"
      ? "Reconstructed from session history (no per-request capture existed for this run)."
      : `Version ${versionNumber}/${info.versions.length}`,
    ...(info.versions.length > 1 ? [`Versions: ${info.versions.length} (use --version N to choose another)`] : []),
    ...(version.provider || version.model ? [`Model: ${[version.provider, version.model].filter(Boolean).join("/")}`] : []),
  ];
  if (version.text === null) {
    const message = version.missingReason ?? info.missingReason ?? "The system prompt text is missing.";
    return receipt("missing", 1, {
      sessionId, runId: info.runId, entryId: info.entryId, version: versionNumber,
      versions: info.versions.length, source: version.source, error: message,
      lines: [...header, message],
    });
  }
  return receipt("ok", 0, {
    sessionId,
    runId: info.runId,
    entryId: info.entryId,
    version: versionNumber,
    versions: info.versions.length,
    source: version.source,
    chars: version.chars,
    skills: info.skills,
    text: version.text,
    lines: [...header, "", version.text],
  });
}
