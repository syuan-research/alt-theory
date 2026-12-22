import { basename, resolve } from "node:path";
import { canonicalPathKey } from "../core/path-verdict.js";
import { getSessionDirs } from "../core/data-dir.js";
import { readAppSettings } from "../web-server/app-settings.js";
import {
  conversationLines, markedItems, matchesTerms, queryTerms, readConversationRows,
  titleOf, type ReadOptions,
} from "../web-server/history-reading.js";
import { LocalHistory, type HistoryReadResult } from "../web-server/local-history.js";
import { HISTORY_SOURCES, historyReference, parseHistoryReference, type HistoryRole, type HistorySource, type HistorySession } from "../web-server/history-ref.js";
import type { HistoryQuery, HistorySearchResult } from "../web-server/local-history-index.js";
import { historyMarkdown } from "../web-server/history-export.js";
import { findSessionRun, type RunRecord } from "../web-server/run-records.js";
import { familyMemberIds, listSessionSummaries, readAgentHistory, readSessionSummary, type SessionSummary } from "../web-server/session-store.js";
import { choice, integer, value, type Flags } from "./args.js";
import { atomicWrite, commandPrefix, quote, receipt } from "./collaboration.js";
import { optionalClient, selectProject, sessionPath, type Reading } from "./client.js";

function namedProjects(dataDir: string) {
  return (readAppSettings(dataDir).workingFolders?.projects ?? []).map((project) => ({
    ...project, projectId: project.id, name: project.name ?? basename(project.primaryDir),
    secondaryDirs: project.secondaryDirs ?? [],
  }));
}

async function withOfflineHistory<T>(dataDir: string, use: (history: LocalHistory) => Promise<T>) {
  const history = new LocalHistory({ dataDir });
  try { return await use(history); }
  finally { await history.close(); }
}

function sourceChoice(flags: Flags, allowAll: boolean) {
  return (choice(flags, "source", allowAll ? ["all", ...HISTORY_SOURCES] : HISTORY_SOURCES) ?? "alt-theory") as HistorySource | "all";
}

function queryDate(flags: Flags, name: string) {
  const val = value(flags, name);
  if (val === undefined) return;
  if (!Number.isFinite(Date.parse(val))) throw new Error("Use an ISO date for --" + name + ".");
  return new Date(val).toISOString();
}

export async function sessions(dataDir: string, flags: Flags, query = "") {
  const limit = integer(flags, "limit", 20, 1, Number.MAX_SAFE_INTEGER);
  const source = sourceChoice(flags, true);
  const role = choice(flags, "role", ["user", "assistant"]) as HistoryRole | undefined;
  const offset = integer(flags, "offset", 0, 0, Number.MAX_SAFE_INTEGER);
  const project = value(flags, "project");
  const dir = project === undefined ? undefined : canonicalPathKey(selectProject(namedProjects(dataDir), project).primaryDir);
  const family = value(flags, "family");
  const relatives = family === undefined ? undefined : new Set(familyMemberIds(dataDir, family));
  const ref = value(flags, "ref");
  const markedSession = value(flags, "marks") || undefined;
  if (source !== "alt-theory" && (family !== undefined || ref !== undefined || flags.marks !== undefined)) {
    throw new Error("Use --source alt-theory with --family, --ref, or --marks.");
  }
  const terms = queryTerms(query);
  const needsCatalog = (!terms.length && source === "alt-theory") || flags.marks !== undefined || relatives || ref !== undefined;
  const summaries = (needsCatalog ? listSessionSummaries(dataDir, { writeCache: false }).sessions : [])
    .filter((item) => (markedSession === undefined || markedSession === item.sessionId) &&
      (!relatives || relatives.has(item.sessionId)) &&
      (dir === undefined || (item.workspacePrimaryDir && canonicalPathKey(item.workspacePrimaryDir) === dir)) &&
      (ref === undefined || item.externalOrigin?.externalRef === ref))
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  if (flags.marks !== undefined) {
    const items = markedItems(dataDir, summaries.map((item) => item.sessionId))
      .filter((item) => matchesTerms([item.text, item.note, ...(item.tags ?? [])].filter(Boolean).join(" "), terms)).slice(0, limit);
    return receipt("ok", 0, { items, lines: items.map((item) => [
      item.sessionId + " [" + item.row + "]", item.kind, item.text.replace(/\s+/g, " "), item.note,
    ].filter(Boolean).join(" | ")) });
  }
  if (terms.length || source !== "alt-theory" || flags.since !== undefined || flags.until !== undefined) {
    if (query.length > 256) throw new Error("Keep the search within 256 characters.");
    const client = optionalClient(dataDir);
    const input: HistoryQuery = {
      query, sources: source === "all" ? [...HISTORY_SOURCES] : [source], role, offset, limit: Math.min(limit, 200),
      projectDir: dir, since: queryDate(flags, "since"), until: queryDate(flags, "until"),
      sessionIds: relatives || ref !== undefined ? summaries.map((session) => session.sessionId) : undefined,
    };
    const wait = flags["wait-index"] === true;
    const found = client
      ? await client.request<HistorySearchResult>("/history/search", "POST", { ...input, wait },
        AbortSignal.timeout(wait ? 120_000 : 10_000))
      : await withOfflineHistory(dataDir, (history) => history.search(input, { wait, offline: true,
        signal: AbortSignal.timeout(wait ? 120_000 : 10_000) }));
    const prefix = commandPrefix(flags);
    const hits = found.matches.flatMap((group) => group.hits.map((hit) => ({
      ...hit, read: prefix + " read " + quote(hit.reference),
    })));
    return receipt("ok", 0, { ...found, hits, lines: [
      ...found.matches.flatMap((group) => [
        [group.session.source, group.session.title, group.session.sessionId, group.session.updatedAt].filter(Boolean).join(" | "),
        ...hits.filter((hit) => hit.source === group.session.source && hit.sessionId === group.session.sessionId)
          .map((hit) => "  " + hit.kind + " | " + hit.excerpt + "\n  " + hit.read),
        ...(group.locations.length > group.hits.length ? ["  More rows: " + group.locations.filter((id) => !group.hits.some((hit) => hit.row === id)).join(", ")] : []),
      ]),
      ...(found.coverage.pending ? ["Indexing is in progress. Results may be incomplete. Repeat the search or use --wait-index."] : []),
      ...(found.coverage.disabledSources?.length ? ["Search other apps' local conversations is turned off in Settings."] : []),
      ...(found.coverage.unreadable ? [found.coverage.unreadable + " conversations could not be read."] : []),
      ...(found.coverage.unavailableSources.length ? ["Sources unavailable: " + found.coverage.unavailableSources.join(", ")] : []),
      ...(!found.matches.length && !found.coverage.pending && !found.coverage.disabledSources?.length
        ? [terms.length ? "No matching conversations." : "No conversations found."] : []),
      ...(found.more ? ["More conversations match. Use --offset " + found.nextOffset + "."] : []),
    ] });
  }
  const client = optionalClient(dataDir);
  const activity = new Map<string, string>();
  if (client) {
    const online = await client.request<{ sessions: Array<SessionSummary & { runStatus: string }> }>("/sessions");
    for (const item of online.sessions) activity.set(item.sessionId, item.runStatus);
  }
  const projects = namedProjects(dataDir);
  const listed = summaries.slice(offset, offset + limit).map((item) => {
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

export async function read(dataDir: string, flags: Flags, input: string, batch?: {
  exportedAt: Date; documents: string[]; history: LocalHistory;
}) {
  const reference = parseHistoryReference(input);
  const source = reference?.source ?? sourceChoice(flags, false) as HistorySource;
  const id = reference?.sessionId ?? input;
  const before = value(flags, "before");
  const after = value(flags, "after");
  const from = value(flags, "from");
  const to = value(flags, "to");
  const row = value(flags, "row") ?? (before || after || from || to || flags.all ? undefined : reference?.row);
  if ([row !== undefined, before !== undefined, after !== undefined, Boolean(from || to), Boolean(flags.all)].filter(Boolean).length > 1) {
    throw new Error("Choose --row, --before, --after, --from/--to, or --all.");
  }
  if (flags.full && !row) throw new Error("--full needs --row.");
  const output = value(flags, "export");
  const options: ReadOptions = {
    row, before, after, from, to, count: integer(flags, "count", row ? flags.full ? 0 : 5 : 20, row ? 0 : 1, 200),
    full: Boolean(flags.full), all: Boolean(flags.all || (output && !row && !before && !after && !from && !to)),
    thinking: Boolean(flags.thinking), export: output !== undefined,
    tools: Boolean(flags.tools), toolInput: Boolean(flags["tool-input"]), toolOutput: Boolean(flags["tool-output"]),
  };
  const client = optionalClient(dataDir);
  const params = new URLSearchParams();
  for (const [name, setting] of Object.entries(options)) if (setting !== undefined) params.set(name, String(setting));
  const readCommand = commandPrefix(flags) + " read " + quote(historyReference({ source, sessionId: id }));
  const detail = (flags.tools ? " --tools" : "") + (flags["tool-input"] ? " --tool-input" : "") +
    (flags["tool-output"] ? " --tool-output" : "") + (flags.thinking ? " --thinking" : "") +
    (flags.count ? " --count " + options.count : "");
  const navigation = (view: HistoryReadResult["view"]) => ({
    ...(view.previous ? { earlier: readCommand + " --before " + quote(view.previous) + detail } : {}),
    ...(view.next ? { later: readCommand + " --after " + quote(view.next) + detail } : {}),
    ...(row && !flags.full ? { full: readCommand + " --row " + quote(row) + " --full" } : {}),
  });
  const finish = async (session: HistorySession, view: HistoryReadResult["view"]) => {
    if (view.missing) throw new Error("Row " + view.missing + " is not in the visible conversation.");
    if (output !== undefined) {
      const document = historyMarkdown(session, view, batch?.exportedAt);
      if (batch) batch.documents.push(document);
      else await atomicWrite(output, document);
      return receipt("ok", 0, { session, outputPath: resolve(output), lines: ["Wrote " + resolve(output)] });
    }
  };
  if (source !== "alt-theory") {
    const ref = { source, sessionId: id };
    const { session, view } = client
      ? await client.request<HistoryReadResult>("/history/" + source + "/" + encodeURIComponent(id) + "?" + params)
      : batch ? await batch.history.read(ref, options) : await withOfflineHistory(dataDir, (history) => history.read(ref, options));
    const written = await finish(session, view);
    if (written) return written;
    const nav = navigation(view);
    return receipt("ok", 0, { context: session, view, navigation: nav, lines: [
      "# Session Context", session.title + " (" + historyReference(session) + ")",
      "Workspace | " + [session.projectDir, session.cwd].filter(Boolean).join(" | "),
      "", "## Transcript", ...conversationLines(view.rows),
      ...(view.clipped ? ["Text marked as shortened can be read with --row <id> --full."] : []),
      ...Object.entries(nav).map(([key, command]) => key + " | " + command),
    ] });
  }
  let reading: Pick<Reading, "view" | "snapshot" | "summary" | "live"> & {
    run: Pick<RunRecord, "runId" | "turnOutcome"> & { status: string } | null;
  };
  if (client) {
    reading = await client.request<Reading>(sessionPath(id) + "/reading?" + params);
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
  const written = await finish({
    sessionId: id, source, title: titleOf(summary), cwd: snapshot.workspacePrimaryDir ?? "",
    updatedAt: summary?.updatedAt ?? "", createdAt: summary?.createdAt ?? "",
  }, view);
  if (written) return written;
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
      ...(collection.get(entry.rowId ?? "") ?? []).filter((item) => item.note).map((item) => "  " + item.kind + " note — " + item.note),
    ]),
    ...(live?.text || (options.thinking && live?.thinking)
      ? ["", "## In progress", ...(options.thinking && live?.thinking ? [live.thinking] : []), live!.text] : []),
  ];
  const nav = navigation(view);
  return receipt("ok", 0, { context, view, live: live && (options.thinking ? live : { ...live, thinking: undefined }),
    lines: [...lines, ...Object.entries(nav).map(([key, command]) => key + " | " + command)], navigation: nav });
}

export async function readMany(dataDir: string, flags: Flags, refs: string[]) {
  const output = value(flags, "export")!;
  await withOfflineHistory(dataDir, async (history) => {
    const batch = { exportedAt: new Date(), documents: [] as string[], history };
    for (const ref of refs) await read(dataDir, flags, ref, batch);
    await atomicWrite(output, batch.documents.join("\n---\n\n"));
  });
  return receipt("ok", 0, { outputPath: resolve(output), conversations: refs.length, lines: ["Wrote " + resolve(output)] });
}
