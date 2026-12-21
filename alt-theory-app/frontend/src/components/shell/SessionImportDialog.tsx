import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pickDirectory } from "@/lib/native";
import {
  fetchImportHarnesses,
  fetchImportSessions,
  searchImportSessions,
  submitSessionImport,
  type ImportHarnessInfo,
  type ImportableHarness,
  type ImportResult,
  type ImportSourceSession,
} from "@/api/session-import";
import { Button } from "@/components/ui/Button";
import { MenuSelect } from "@/components/ui/MenuSelect";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { folderLabel } from "@/lib/sessionList";
import { flashInList, locateInList } from "@/lib/listLocate";
import { notifyBackground } from "@/lib/notify";
import { t } from "@/i18n";
import { quickFindScore, quickFindTerms } from "../../../../shared/quick-find";
import { stripWindowsPathNamespace } from "../../../../shared/windows-path";

// Literals keep the i18n key extraction working; the served list decides
// which entries appear.
function harnessLabel(harness: string): string {
  switch (harness as ImportableHarness) {
    case "pi":
      return t("Pi");
    case "codex":
      return t("Codex (ChatGPT)");
    case "opencode":
      return t("OpenCode");
    case "grok-build":
      return t("Grok Build");
    case "claude-code":
      return t("Claude Code");
    case "antigravity":
      return t("Antigravity");
    case "minimax-code":
      return t("MiniMax Code");
    case "deepseek-harness":
      return "DeepSeek Harness";
    default:
      return harness;
  }
}

const compactionDetailPrefixes = [
  "Source compaction detected:",
  "Current history is selected with OpenCode compaction semantics.",
  "Claude Code plaintext compact summaries",
  "Current Grok compaction metadata",
  "MiniMax Code restores earlier messages",
];

const importDetailMessages: Array<[string | RegExp, string, (string | null)?]> = [
  ["Source compaction detected:", "Earlier messages remain visible. The imported conversation continues from after the original compaction."],
  ["Current history is selected with OpenCode compaction semantics.", "The original summary and retained messages provide the context for continuing."],
  ["Claude Code plaintext compact summaries", "The original summary is used when continuing. Earlier messages remain visible."],
  ["Current Grok compaction metadata", "Earlier compaction records are saved separately."],
  ["Child agent sessions are indexed", "Subagent records are saved separately from the main conversation.", null],
  ["Claude Code subagent JSONL", "Subagent records are saved separately from the main conversation.", null],
  ["Codex inter-agent messages", "Messages between agents outside the main conversation are saved separately.", null],
  ["Only the current root conversation lineage", "The current branch is imported. Other branches are saved separately.", "The current branch is imported."],
  ["Current chat_history.jsonl", "The current branch is imported. Other branches are saved separately.", "The current branch is imported."],
  ["Some source content could not be replayed", "Some content appears as placeholders. The original records are saved separately.", "Some content appears as placeholders."],
  ["Non-image attached files", "Non-image attachments appear as placeholders."],
  ["Tool-result attachments are replayed", "Embedded images in tool results are imported. Other attachments appear as placeholders."],
  ["The exact Grok tool_result image schema", "Some images from tool results appear as placeholders."],
  ["Compacted tool output uses", "Tool output cleared in the original conversation appears as a placeholder."],
  ["Provider-side backend tool calls", "Some tool activity is shown without its original results."],
  ["Antigravity imports the recoverable conversation.", "Antigravity imports the recoverable messages and tool activity. Unsupported content stays in the source records.", null],
  ["This older Antigravity conversation", "The older Antigravity transcript may contain truncated text or tool output."],
  ["MiniMax Code restores earlier messages", "Earlier messages are restored from MiniMax Code’s saved snapshots. Continuation uses its saved summary."],
  ["MiniMax Code could not recover all earlier messages", "Some earlier MiniMax Code messages are unavailable. Continuation uses its saved summary."],
  ["MiniMax Code runtime and custom records", "MiniMax Code runtime records are saved separately.", null],
  ["DeepSeek Harness runtime records", "DeepSeek Harness runtime records are saved separately.", null],
  [/^\d+ Codex turn\(s\) were removed/, "Turns undone in the original conversation are saved separately.", null],
];

type ImportForm = {
  harness: ImportableHarness;
  sourceId: string;
  workspaceOverride: string;
  projectOverride: string;
  fromCompaction: boolean;
  supplementSummary: boolean;
  preview: ImportResult;
};

type ImportJob = {
  id: number;
  title: string;
  form: ImportForm;
} & (
  | { status: "running" }
  | { status: "done"; sessionId: string; recentShortened?: boolean; summaryFallbackModel?: string }
  | { status: "failed"; error: string; needsCheck?: boolean; needsModel?: boolean }
);

function ImportDetails({ items, compaction, fromCompaction, supplementSummary, originalFolder }: {
  items: string[];
  compaction?: ImportResult["compaction"];
  fromCompaction: boolean;
  supplementSummary: boolean;
  originalFolder: string;
}) {
  const details = compaction ? [
    fromCompaction
      ? t("Earlier messages will be left out of this import.")
      : t("The available conversation history is kept."),
    compaction.hasSourceSummary
      ? t("The source summary is used when continuing.")
      : supplementSummary
        ? t("A new summary is used when continuing.")
        : t("The source summary is unavailable."),
  ] : [];
  details.push(...items.flatMap((item) => {
    if (compaction && compactionDetailPrefixes.some((prefix) => item.startsWith(prefix))) return [];
    const match = importDetailMessages.find(([pattern]) =>
      typeof pattern === "string" ? item.startsWith(pattern) : pattern.test(item)
    );
    const label = fromCompaction && match?.[2] !== undefined ? match[2] : match?.[1];
    return label ? [t(label)] : [];
  }));
  const unique = [...new Set(details)];
  if (!unique.length && !originalFolder) return null;
  return (
    <details className="mt-2 text-text-secondary">
      <summary className="cursor-pointer">
        {t("Import details")}
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {unique.map((item) => <li key={item}>{item}</li>)}
        {originalFolder && (
          <li className="break-all text-xs text-text-muted">
            {t("Original working folder: {path}", { path: originalFolder })}
          </li>
        )}
      </ul>
    </details>
  );
}

export function SessionImportDialog({
  open,
  onClose,
  noticeHost,
}: {
  open: boolean;
  onClose: () => void;
  noticeHost: HTMLDivElement | null;
}) {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const currentView = useRef({ main, shell });
  currentView.current = { main, shell };
  const [harness, setHarness] = useState<ImportableHarness>("opencode");
  const [harnessOptions, setHarnessOptions] = useState<ImportHarnessInfo[]>([]);
  const [sessions, setSessions] = useState<ImportSourceSession[]>([]);
  const currentSessions = useRef(sessions);
  currentSessions.current = sessions;
  const [sourceId, setSourceId] = useState("");
  const [query, setQuery] = useState("");
  const [bodySearch, setBodySearch] = useState<{ harness: ImportableHarness; query: string; matches: Map<string, string>; pending: boolean }>();
  const [workspaceOverride, setWorkspaceOverride] = useState("");
  const [projectOverride, setProjectOverride] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fromCompaction, setFromCompaction] = useState(false);
  const [supplementSummary, setSupplementSummary] = useState(false);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const nextJobId = useRef(0);
  const locatedJobs = useRef(new Map<number, boolean>());
  const retryJob = useRef<Extract<ImportJob, { status: "failed" }> | null>(null);
  const checkRequest = useRef<AbortController | null>(null);
  const compaction = result?.compaction;

  useLayoutEffect(() => {
    for (const job of jobs) {
      if (job.status !== "done" || locatedJobs.current.has(job.id)) continue;
      const show = shell.surface !== "settings" && !shell.leftCollapsed && !shell.searchOpen;
      locatedJobs.current.set(job.id, show && Boolean(flashInList(job.sessionId)));
    }
  }, [jobs, shell.surface, shell.leftCollapsed, shell.searchOpen]);

  useEffect(() => {
    if (!open) return;
    void fetchImportHarnesses()
      .then((next) => {
        setHarnessOptions(next);
        setHarness((current) =>
          next.some((info) => info.harness === current)
            ? current
            : ((next[0]?.harness as ImportableHarness | undefined) ?? current),
        );
      })
      .catch(() => setHarnessOptions([]));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const retry = retryJob.current;
    if (retry && retry.form.harness !== harness) return;
    retryJob.current = null;
    const controller = new AbortController();
    setQuery("");
    setBusy(true);
    setError(retry?.needsCheck ? t("The source changed. Run Import check again.") : "");
    setWorkspaceOverride(retry?.form.workspaceOverride ?? "");
    setProjectOverride(retry?.form.projectOverride ?? "");
    setFromCompaction(retry?.form.fromCompaction ?? false);
    setSupplementSummary(retry?.form.supplementSummary ?? false);
    setResult(retry && !retry.needsCheck ? retry.form.preview : null);
    if (retry) setSourceId(retry.form.sourceId);
    void fetchImportSessions(harness, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setSessions(next);
        if (retry && !next.some((session) => session.sourceId === retry.form.sourceId)) {
          setResult(null);
          setFromCompaction(false);
          setSupplementSummary(false);
          setWorkspaceOverride("");
          setProjectOverride("");
        }
        setSourceId((current) => next.some((session) => session.sourceId === current)
          ? current : next[0]?.sourceId || "");
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setSessions([]);
        setResult(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      checkRequest.current?.abort();
    };
  }, [open, harness]);

  useEffect(() => {
    const term = query.trim();
    if (!open || busy || !term) return;
    const controller = new AbortController();
    let timer: number;
    const requested = new Set<string>();
    const search = () => {
      void searchImportSessions(harness, term, controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        setBodySearch({ harness, query: term, matches: new Map(result.matches.map(({ sourceId, excerpt }) => [sourceId, excerpt])), pending: result.pending });
        const newIds = result.matches.filter(({ sourceId }) =>
          !requested.has(sourceId) && !currentSessions.current.some((session) => session.sourceId === sourceId));
        if (newIds.length) {
          for (const { sourceId } of newIds) requested.add(sourceId);
          void fetchImportSessions(harness, controller.signal).then((next) => {
            if (!controller.signal.aborted) setSessions(next);
          }).catch(() => {});
        }
        if (result.pending) timer = window.setTimeout(search, 1000);
      }).catch(() => {
        if (!controller.signal.aborted) setBodySearch({ harness, query: term, matches: new Map(), pending: false });
      });
    };
    timer = window.setTimeout(search, 240);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, harness, query, busy]);
  const bodyResult = bodySearch?.harness === harness && bodySearch.query === query.trim() ? bodySearch : undefined;
  const visibleSessions = useMemo(() => {
    const terms = quickFindTerms(query);
    if (!terms.length) return sessions;
    return sessions.filter((session) => bodyResult?.matches.has(session.sourceId) || quickFindScore(terms, [
      { text: session.name, weight: 1 },
      { text: session.preview, weight: 1 },
      { text: session.cwd, weight: 1 },
      { text: session.projectDir, weight: 1 },
      { text: session.sourceSessionId, weight: 1 },
    ]) > 0);
  }, [query, sessions, bodyResult]);

  const workspaceGroups = useMemo(() => {
    const groups = new Map<string, ImportSourceSession[]>();
    for (const session of visibleSessions) {
      const key = stripWindowsPathNamespace(session.projectDir || session.cwd || "");
      const group = groups.get(key) ?? [];
      group.push(session);
      groups.set(key, group);
    }
    return [...groups.entries()]
      .sort(([, a], [, b]) => b[0]!.updatedAt.localeCompare(a[0]!.updatedAt))
      .map(([cwd, group]) => ({
        cwd,
        label: cwd ? folderLabel(cwd) : t("Standalone conversations"),
        sessions: group,
      }));
  }, [visibleSessions]);

  useEffect(() => {
    if (!open || busy || visibleSessions.some((session) => session.sourceId === sourceId)) {
      return;
    }
    setSourceId(visibleSessions[0]?.sourceId ?? "");
    setWorkspaceOverride("");
    setProjectOverride("");
    setFromCompaction(false);
    setSupplementSummary(false);
    setResult(null);
  }, [open, busy, sourceId, visibleSessions]);

  const selected = useMemo(
    () => sessions.find((session) => session.sourceId === sourceId) ?? null,
    [sessions, sourceId],
  );
  const originalFolder = selected?.cwd ? stripWindowsPathNamespace(selected.cwd) : "";
  const groupFolder = selected?.projectDir ? stripWindowsPathNamespace(selected.projectDir) : originalFolder;
  const distinctOriginalFolder = originalFolder !== groupFolder ? originalFolder : "";

  const checkImport = async () => {
    if (!sourceId) return;
    const controller = new AbortController();
    checkRequest.current = controller;
    setBusy(true);
    setError("");
    try {
      const next = await submitSessionImport({
        harness,
        sourceId,
        preflightOnly: true,
        workspaceOverride: workspaceOverride || undefined,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setResult(next);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (checkRequest.current === controller) checkRequest.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const removeJob = (id: number) => {
    locatedJobs.current.delete(id);
    setJobs((current) => current.filter((job) => job.id !== id));
  };

  const returnToImport = (job: Extract<ImportJob, { status: "failed" }>) => {
    retryJob.current = job;
    removeJob(job.id);
    setBusy(true);
    setHarness(job.form.harness);
    shell.setImportOpen(true);
  };

  const openImported = (job: Extract<ImportJob, { status: "done" }>) => {
    shell.openApp();
    main.openCatalogSession(job.sessionId);
    if (!locatedJobs.current.get(job.id)) locateInList(job.sessionId);
    removeJob(job.id);
  };

  const openCompactionSettings = () => {
    shell.openSettings("general");
    requestAnimationFrame(() => {
      const row = document.getElementById("compaction-model");
      row?.scrollIntoView({ block: "center" });
      row?.focus({ preventScroll: true });
    });
  };

  const importConversation = async () => {
    if (!selected || result?.status !== "ready") return;
    const form: ImportForm = {
      harness, sourceId, workspaceOverride, projectOverride, preview: result,
      fromCompaction: Boolean(compaction && fromCompaction),
      supplementSummary: Boolean(compaction?.canGenerate && !compaction.hasSourceSummary && supplementSummary),
    };
    const title = selected.name || selected.preview || selected.sourceSessionId;
    const job = { id: ++nextJobId.current, title, form };
    const updateJob = (next: ImportJob) => setJobs((current) =>
      current.some(({ id }) => id === job.id)
        ? current.map((item) => item.id === job.id ? next : item)
        : [...current, next],
    );
    if (form.supplementSummary) updateJob({ ...job, status: "running" });
    onClose();
    try {
      const generated = form.supplementSummary ? await submitSessionImport({
        harness, sourceId, preflightOnly: true, generateSummary: true, compactionRevision: compaction?.revision,
      }) : undefined;
      const next = await submitSessionImport({
        harness,
        sourceId,
        preflightOnly: false,
        workspaceOverride: workspaceOverride || undefined,
        projectId: projectOverride || result.projectId || undefined,
        fromCompaction: form.fromCompaction,
        compactionRevision: compaction?.revision,
        summary: generated?.generatedSummary,
      });
      if (!next.sessionId || !["imported", "imported_with_transformations", "unchanged"].includes(next.status)) {
        const needsCheck = next.status === "source_changed";
        const error = needsCheck ? t("The source changed. Run Import check again.")
          : next.error || next.reason || t("Import status: {status}", { status: next.status });
        updateJob({ ...job, status: "failed", error, needsCheck });
        notifyBackground(t("Import failed"), title);
        return;
      }
      await Promise.all([app.refreshSessions(), app.refreshWorkingFolders()]);
      if (form.supplementSummary) {
        updateJob({
          ...job, status: "done", sessionId: next.sessionId,
          recentShortened: generated?.recentShortened, summaryFallbackModel: generated?.summaryFallbackModel,
        });
        notifyBackground(t("Import completed"), title);
        return;
      }
      currentView.current.shell.openApp();
      currentView.current.main.openCatalogSession(next.sessionId);
    } catch (reason) {
      const needsModel = reason instanceof Error && "code" in reason && reason.code === "compaction_model_required";
      const needsCheck = !needsModel && reason instanceof Error && "status" in reason && reason.status === 409;
      updateJob({
        ...job, status: "failed", needsCheck, needsModel,
        error: needsModel ? t("Choose a compaction model or set a default model.")
          : reason instanceof Error ? reason.message : String(reason),
      });
      notifyBackground(t("Import failed"), title);
    }
  };

  const canImport = result?.status === "ready";
  const alreadyImported = result?.status === "unchanged" && result.sessionId;

  if (!open) return noticeHost && jobs.length > 0 ? createPortal(
      jobs.map((job) => (
          <div key={job.id} className="global-notice import-notice" role={job.status === "failed" ? "alert" : "status"}>
            <i className={job.status === "failed" ? "ph ph-warning-circle" : job.status === "done" ? "ph ph-check-circle" : "ph ph-download-simple"} aria-hidden="true" />
            <div className="import-notice-message">
              <div className="truncate" title={job.title}>
                {t(job.status === "running" ? "Importing in the background: {name}" : job.status === "done"
                  ? "Imported {name}" : "Could not import {name}", { name: job.title })}
              </div>
              {job.status === "failed" && <div className="import-notice-detail">{job.error}</div>}
              {job.status === "done" && job.recentShortened && (
                <div className="import-notice-detail">{t("The summary uses the newest material that fit the model context.")}</div>
              )}
              {job.status === "done" && job.summaryFallbackModel && (
                <div className="import-notice-detail">{t("Summary generated with the default model ({model}).", { model: job.summaryFallbackModel })}</div>
              )}
            </div>
            {job.status === "done" ? (
              <button type="button" className="import-notice-action" onClick={() => openImported(job)}>{t("Open")}</button>
            ) : job.status === "failed" ? (
              <div className="flex shrink-0 flex-wrap justify-end">
                {job.needsModel && (
                  <button type="button" className="import-notice-action" onClick={openCompactionSettings}>{t("Open Settings")}</button>
                )}
                <button type="button" className="import-notice-action" onClick={() => returnToImport(job)}>{t("Return to import")}</button>
              </div>
            ) : null}
            {job.status !== "running" && (
              <button type="button" className="import-notice-dismiss" aria-label={t("Close notification")} onClick={() => removeJob(job.id)}>
                <i className="ph ph-x" aria-hidden="true" />
              </button>
            )}
          </div>
      )), noticeHost,
  ) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-import-title"
        className="ui-dialog max-h-[calc(100vh-2rem)] w-full max-w-2xl overflow-y-auto p-5 pt-0 [-webkit-app-region:no-drag]"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <header className="sticky top-0 z-[51] -mx-5 flex items-center justify-between gap-2 bg-[var(--surface)] px-5 pt-4 pb-2">
          <h2 id="session-import-title" className="text-[length:var(--fs-title)] font-semibold text-ink">
            {t("Import a conversation")}
          </h2>
          <Button variant="ghost" autoFocus aria-label={t("Close")} onClick={onClose}>
            <i className="ph ph-x" aria-hidden="true" />
          </Button>
        </header>
        <div className="mt-2 text-sm font-medium text-ink">
          <div>{t("Source")}</div>
          <div className="mt-1">
            <MenuSelect
              ariaLabel={t("Source")}
              value={harness}
              disabled={busy}
              options={harnessOptions.map((info) => ({
                value: info.harness,
                label: harnessLabel(info.harness),
              }))}
              onChange={(value) => {
                setHarness(value as ImportableHarness);
                setSessions([]);
                setSourceId("");
                setQuery("");
                setWorkspaceOverride("");
                setResult(null);
                setProjectOverride("");
              }}
            />
          </div>
        </div>

        <label className="mt-3 block text-sm font-medium text-ink">
          {t("Search")}
          <input
            type="search"
            className="ui-field mt-1"
            placeholder={t("Title, folder, or conversation text")}
            value={query}
            disabled={busy}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || !query) return;
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }}
          />
        </label>

        <div className="mt-3 text-sm text-ink">
          <div id="session-import-conversations" className="font-medium">{t("Conversation")}</div>
          <div className="ui-field ui-listbox mt-1" role="radiogroup" aria-labelledby="session-import-conversations">
            {workspaceGroups.length === 0 ? (
              <p className="text-text-muted">{query.trim() && (!bodyResult || bodyResult.pending) ? t("Searching conversations…") : t("No matching conversations")}</p>
            ) : workspaceGroups.map((group) => (
              <div key={group.cwd} role="group" aria-label={group.label} className="pb-1">
                <div className="flex items-baseline gap-2 px-2 py-1">
                  <span className="max-w-[60%] shrink-0 truncate font-semibold" title={group.label}>{group.label}</span>
                  {group.cwd && (
                    <span className="min-w-0 truncate text-xs text-text-muted" title={group.cwd}>{group.cwd}</span>
                  )}
                </div>
                {group.sessions.map((session) => {
                  const title = (session.name || session.preview || session.sourceSessionId).trim().replace(/\s+/g, " ");
                  return (
                    <label key={session.sourceId} className="relative block">
                      <input
                        className="peer sr-only"
                        type="radio"
                        name="session-import-source"
                        checked={sourceId === session.sourceId}
                        disabled={busy}
                        onChange={() => {
                          setSourceId(session.sourceId);
                          setWorkspaceOverride("");
                          setResult(null);
                          setProjectOverride("");
                          setFromCompaction(false);
                          setSupplementSummary(false);
                        }}
                      />
                      <span
                        className="block cursor-pointer truncate rounded-sm py-0.5 pl-6 pr-2 hover:bg-[var(--hover)] peer-checked:bg-[var(--row-active)] peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-ink peer-disabled:cursor-default"
                        title={bodyResult?.matches.get(session.sourceId) ?? title}
                      >
                        {harness !== "codex" && session.messageCount !== null && `${session.messageCount} messages · `}
                        {title}
                        {bodyResult?.matches.has(session.sourceId) && (
                          <span className="block truncate text-xs text-text-muted">{bodyResult.matches.get(session.sourceId)}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {selected ? (
          <p className="mt-2 text-xs text-text-muted">
            {t("Updated {date}", { date: new Date(selected.updatedAt).toLocaleString() })}
          </p>
        ) : null}

        {selected?.repeat === "changed" ? (
          <p className="mt-2 text-sm text-ink">
            {t("This conversation has new activity. Import it as a separate copy.")}
          </p>
        ) : null}
        {selected?.repeat === "unchanged" ? (
          <p className="mt-2 text-sm text-ink">
            {t("This version has already been imported. You can import another copy.")}
          </p>
        ) : null}
        {selected && !result ? (
          <p className="mt-2 text-sm text-ink">
            {t("Use Import check to see whether this conversation can be imported and what will be kept.")}
          </p>
        ) : null}

        {selected && !selected.cwdAvailable ? (
          <div className="mt-3 rounded-md border border-warning/30 bg-warning/5 p-3 text-sm text-text-secondary">
            <p>{t("The original working folder is unavailable. Choose a folder to continue the import.")}</p>
            {!result && distinctOriginalFolder && (
              <p className="mt-1 break-all text-xs text-text-muted">
                {t("Original working folder: {path}", { path: distinctOriginalFolder })}
              </p>
            )}
            {workspaceOverride ? (
              <p className="mt-1 break-all text-xs text-text-muted">
                {t("Selected folder: {path}", { path: stripWindowsPathNamespace(workspaceOverride) })}
              </p>
            ) : null}
            <Button
              variant="secondary"
              className="mt-2"
              disabled={busy}
              onClick={async () => {
                // The desktop's folder dialog; a path prompt in a browser.
                const path = await pickDirectory(t("Full path of the folder to use for this import:"));
                if (!path) return;
                setWorkspaceOverride(path);
                setResult(null);
                setProjectOverride("");
                setFromCompaction(false);
                setSupplementSummary(false);
              }}
            >
              {workspaceOverride ? t("Change folder…") : t("Choose working folder…")}
            </Button>
          </div>
        ) : null}

        {result?.status === "ready" ? (
          <div className="mt-4 text-sm">
            <p className="font-semibold text-ink">{t("Can be imported")}</p>
            {compaction ? (
              <div className="mt-3 space-y-2">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={fromCompaction}
                    disabled={busy}
                    onChange={(event) => setFromCompaction(event.target.checked)}
                  />
                  {t("Import from the latest compaction")}
                </label>
                {!compaction.hasSourceSummary && compaction.canGenerate && (
                  <>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={supplementSummary}
                        disabled={busy}
                        onChange={(event) => setSupplementSummary(event.target.checked)}
                      />
                      {t("Add summary")}
                    </label>
                    {supplementSummary && (
                      <p className="text-text-secondary">
                        {t("Generating the summary takes a moment and continues in the background.")}
                      </p>
                    )}
                  </>
                )}
              </div>
            ) : null}
            <ImportDetails
              items={result.transformations ?? []}
              compaction={compaction}
              fromCompaction={fromCompaction}
              supplementSummary={supplementSummary}
              originalFolder={distinctOriginalFolder}
            />
            {(result.projectCandidates?.length ?? 0) > 1 ? (
              <div className="mt-3">
                <div>{t("Import into project")}</div>
                <MenuSelect
                  ariaLabel={t("Import into project")}
                  value={projectOverride || result.projectId || ""}
                  disabled={busy}
                  options={result.projectCandidates!.map((project) => ({
                    value: project.id,
                    label: project.name || folderLabel(project.primaryDir),
                    detail: stripWindowsPathNamespace(project.primaryDir),
                  }))}
                  onChange={setProjectOverride}
                />
              </div>
            ) : result.workspacePrimaryDir ? (
              <p className="mt-3 text-text-secondary" data-tip={stripWindowsPathNamespace(result.workspacePrimaryDir)}>
                {t(result.projectId ? "Import into project: {name}" : "Create project and import: {name}", {
                  name: result.projectCandidates?.[0]?.name || folderLabel(result.workspacePrimaryDir),
                })}
              </p>
            ) : null}
          </div>
        ) : null}
        {result?.status === "refused" ? (
          <div className="mt-4 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
            <p>{t("Alt Theory cannot import this conversation safely yet.")}</p>
            <details className="mt-2">
              <summary className="cursor-pointer">{t("Technical reason")}</summary>
              <p className="mt-1">
                {result.count} {result.recordType} {t("record(s). {reason}", { reason: result.reason || "" })}
              </p>
            </details>
          </div>
        ) : null}
        {result && !["ready", "refused"].includes(result.status) ? (
          <p className="mt-4 text-sm text-text-secondary">
            {result.status === "unchanged"
              ? t("This exact source version is already imported.")
              : result.error || t("Import status: {status}", { status: result.status })}
          </p>
        ) : null}
        {error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t("Cancel")}</Button>
          {alreadyImported ? (
            <Button
              variant="primary"
              onClick={() => {
                main.openCatalogSession(String(result.sessionId));
                onClose();
              }}
            >
              {t("Open imported conversation")}
            </Button>
          ) : canImport ? (
            <Button variant="primary" disabled={busy} onClick={() => void importConversation()}>
              {supplementSummary && compaction?.canGenerate && !compaction.hasSourceSummary
                ? t("Background import") : t("Import and open")}
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={
                busy ||
                !sourceId ||
                (!selected?.cwdAvailable && !workspaceOverride)
              }
              onClick={() => void checkImport()}
            >
              {busy ? t("Checking…") : t("Import check")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
