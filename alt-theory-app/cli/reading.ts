import { basename, resolve } from "node:path";
import { canonicalPathKey } from "../core/path-verdict.js";
import { getSessionDirs } from "../core/data-dir.js";
import { readAppSettings } from "../web-server/app-settings.js";
import {
  conversationLines, markedItems, matchesTerms, queryTerms, readConversationRows,
  searchConversationRows, titleOf, type ReadOptions,
} from "../web-server/history-reading.js";
import { findSessionRun, type RunRecord } from "../web-server/run-records.js";
import { familyMemberIds, listSessionSummaries, readAgentHistory, readSessionSummary, type SessionSummary } from "../web-server/session-store.js";
import { integer, value, type Flags } from "./args.js";
import { atomicWrite, commandPrefix, quote, receipt } from "./collaboration.js";
import { optionalClient, selectProject, sessionPath, type Reading } from "./client.js";

function namedProjects(dataDir: string) {
  return (readAppSettings(dataDir).workingFolders?.projects ?? []).map((project) => ({
    ...project, projectId: project.id, name: project.name ?? basename(project.primaryDir),
    secondaryDirs: project.secondaryDirs ?? [],
  }));
}

export async function sessions(dataDir: string, flags: Flags, query = "") {
  const limit = integer(flags, "limit", 20, 1, Number.MAX_SAFE_INTEGER);
  const project = value(flags, "project");
  const dir = project === undefined ? undefined : canonicalPathKey(selectProject(namedProjects(dataDir), project).primaryDir);
  const family = value(flags, "family");
  const relatives = family === undefined ? undefined : new Set(familyMemberIds(dataDir, family));
  const ref = value(flags, "ref");
  const markedSession = value(flags, "marks") || undefined;
  const summaries = listSessionSummaries(dataDir, { writeCache: false }).sessions
    .filter((item) => (markedSession === undefined || markedSession === item.sessionId) &&
      (!relatives || relatives.has(item.sessionId)) &&
      (dir === undefined || (item.workspacePrimaryDir && canonicalPathKey(item.workspacePrimaryDir) === dir)) &&
      (ref === undefined || item.externalOrigin?.externalRef === ref))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const terms = queryTerms(query);
  if (flags.marks !== undefined) {
    const items = markedItems(dataDir, summaries.map((item) => item.sessionId))
      .filter((item) => matchesTerms([item.text, item.note, ...(item.tags ?? [])].filter(Boolean).join(" "), terms)).slice(0, limit);
    return receipt("ok", 0, { items, lines: items.map((item) => [
      item.sessionId + " [" + item.row + "]", item.kind, item.text.replace(/\s+/g, " "), item.note,
    ].filter(Boolean).join(" | ")) });
  }
  if (terms.length) {
    const found = await searchConversationRows(dataDir, summaries, query, limit);
    return receipt("ok", 0, { ...found, lines: found.hits.map((item) =>
      item.sessionId + (item.row ? " [" + item.row + "]" : "") + " | " + item.kind + " | " + item.excerpt) });
  }
  const client = optionalClient(dataDir);
  const activity = new Map<string, string>();
  if (client) {
    const online = await client.request<{ sessions: Array<SessionSummary & { runStatus: string }> }>("/sessions");
    for (const item of online.sessions) activity.set(item.sessionId, item.runStatus);
  }
  const projects = namedProjects(dataDir);
  const listed = summaries.slice(0, limit).map((item) => {
    const diskRun = findSessionRun(getSessionDirs(dataDir, item.sessionId)!.recordsDir);
    const state = activity.get(item.sessionId) ?? "idle";
    const active = state === "idle" ? diskRun?.status === "accepted" ? "stale_accepted" : item.status : state;
    const projectName = item.workspacePrimaryDir && projects.find((p) =>
      canonicalPathKey(p.primaryDir) === canonicalPathKey(item.workspacePrimaryDir!))?.name;
    return { ...item, activity: active, project: projectName || null };
  });
  return receipt("ok", 0, { sessions: listed, lines: listed.map((item) => [
    item.sessionId, item.activity, item.updatedAt ?? "-", item.project ?? item.workspacePrimaryDir ?? "-",
    (item.model ? item.provider + "/" + item.model : "unknown") + " (" + (item.effectiveThinking?.level ?? "unknown") + ")",
    titleOf(item),
  ].join(" | ")) });
}

export async function read(dataDir: string, flags: Flags, id: string) {
  const row = value(flags, "row");
  const before = value(flags, "before");
  if ([row !== undefined, before !== undefined, Boolean(flags.all)].filter(Boolean).length > 1) {
    throw new Error("Choose one of --row, --before, or --all.");
  }
  if (flags.full && !row) throw new Error("--full needs --row.");
  const output = value(flags, "export");
  const options: ReadOptions = {
    row, before, count: integer(flags, "count", row ? flags.full ? 0 : 5 : 20, row ? 0 : 1, 200),
    full: Boolean(flags.full), all: Boolean(flags.all || (output && !row && !before)),
    thinking: Boolean(flags.thinking), export: output !== undefined,
  };
  const client = optionalClient(dataDir);
  let reading: Pick<Reading, "view" | "snapshot" | "summary" | "live"> & {
    run: Pick<RunRecord, "runId" | "turnOutcome"> & { status: string } | null;
  };
  if (client) {
    const query = new URLSearchParams();
    for (const [name, setting] of Object.entries(options)) if (setting !== undefined) query.set(name, String(setting));
    reading = await client.request<Reading>(sessionPath(id) + "/reading?" + query);
  } else {
    const history = readAgentHistory(dataDir, id);
    const summary = readSessionSummary(dataDir, id, false);
    if (!history || !summary || summary.deletedAt) throw new Error("Unknown conversation " + id + ".");
    const last = findSessionRun(getSessionDirs(dataDir, id)!.recordsDir);
    reading = { summary, snapshot: history.snapshot, live: null,
      run: last ? { runId: last.runId, status: last.humanInput ? "needs_human_input" : last.status, turnOutcome: last.turnOutcome } : null,
      view: readConversationRows(dataDir, id, options, history.messages),
    };
  }
  const { view, summary, snapshot, run, live } = reading;
  if (view.missing) throw new Error("Row " + view.missing + " is not in the visible conversation.");
  const workspace = snapshot.workspacePrimaryDir;
  const project = workspace ? namedProjects(dataDir).find((p) => canonicalPathKey(p.primaryDir) === canonicalPathKey(workspace)) : undefined;
  const counts = { bookmarks: view.marks.filter((item) => item.kind === "bookmark").length,
    marks: view.marks.filter((item) => item.kind !== "bookmark").length };
  const activity = snapshot.status === "idle" && run?.status === "accepted" ? "stale_accepted" : snapshot.status;
  const context = {
    sessionId: id, title: titleOf(summary), activity, lastRun: run,
    cwd: snapshot.workspace?.primaryDir ?? workspace ?? null, project: project?.name ?? null,
    model: snapshot.currentModel ?? null, effectiveThinking: snapshot.thinking ?? null,
    role: snapshot.rolePresetSlug ?? null, kb: snapshot.currentDomain ?? null, soul: snapshot.soulSlug ?? null,
    forkedFrom: summary?.forkedFrom ?? null, ...counts,
  };
  const collection = new Map<string, typeof view.marks>();
  for (const item of view.marks) {
    const group = collection.get(item.row) ?? [];
    group.push(item);
    collection.set(item.row, group);
  }
  const index = view.marks.map((item) => "- [" + item.row + "] " + item.kind +
    (item.note ? " — " + item.note : ""));
  const lines = [
    "# Session Context", context.title + " (" + id + ")",
    "Activity | " + (activity === "stale_accepted" ? "stale_accepted (process not running)" : activity) +
      " | Last run | " + (run ? run.runId + " " + run.status + (run.turnOutcome?.truncated ? " (truncated)" : "") : "none"),
    "Workspace | " + [context.project, context.cwd].filter(Boolean).join(" | "),
    "Model | " + (context.model ? context.model.provider + "/" + context.model.modelId : "unknown") +
      " | Thinking | " + (context.effectiveThinking?.level ?? "unknown"),
    "Role | " + (context.role ?? "none") + " | KB | " + (context.kb ?? "none") + " | Soul | " + (context.soul ?? "none"),
    "Family | " + (context.forkedFrom ? context.forkedFrom.purpose + " from " + context.forkedFrom.sessionId : "root"),
    "Bookmarks | " + counts.bookmarks + " | Marks | " + counts.marks,
    ...(index.length && !row && !before ? ["", "## Collection", ...index] : []),
    "", "## Transcript",
    ...view.rows.flatMap((entry) => [
      ...conversationLines([entry]),
      ...(row && entry.rowId === row.replace(/#thinking$/, "") && entry.toolInput && flags.full ? ["Tool input", entry.toolInput] : []),
      ...(collection.get(entry.rowId ?? "") ?? []).filter((item) => item.note).map((item) => "  " + item.kind + " note — " + item.note),
    ]),
    ...(live?.text || live?.thinking ? ["", "## In progress", ...(live.thinking ? [live.thinking] : []), live.text] : []),
  ];
  const readCommand = commandPrefix(flags) + " read " + quote(id);
  const next = row && !flags.full ? readCommand + " --row " + quote(row) + " --full" :
    view.previous ? readCommand + " --before " + quote(view.previous) +
      (flags.count && options.count ? " --count " + options.count : "") + (flags.thinking ? " --thinking" : "") : undefined;
  if (output !== undefined) {
    await atomicWrite(output, lines.join("\n") + "\n");
    return receipt("ok", 0, { context, outputPath: resolve(output), lines: ["Wrote " + resolve(output)], next });
  }
  return receipt("ok", 0, { context, view, live, lines, next });
}
