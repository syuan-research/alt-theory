/**
 * Stage 2 (and Stage 4 ready): Wide-Prose Result Reader & Comparison.
 *
 * Prioritizes reading full original outputs at comfortable width with a short
 * condition switcher at the top, plus Primary Deliverable / Full Transcript /
 * Config & Diff tabs, quiet boundary logs, and a side-by-side comparison mode.
 */

import { useEffect, useMemo, useState } from "react";
import {
  fetchProfileSessionDetail,
  fetchProfileSystemPrompts,
  labArtifactUrl,
  type LabArtifactRecord,
  type LabAttempt,
  type LabExperimentDetail,
  type LabSessionRead,
} from "@/api/lab";
import { openProfileSession } from "@/lib/native";

interface LabResultsViewProps {
  detail: LabExperimentDetail;
  /** Optional callback to send a selected passage or attempt citation to the right-pane chat (Stage 3/4). */
  onCiteToChat?: (citation: {
    label: string;
    attemptId: string;
    rowId?: string;
    artifactPath?: string;
    quote: string;
  }) => void;
  /** Optional external jump target (e.g. clicking a citation in right-pane chat). */
  focusTarget?: { attemptId?: string; rowId?: string; artifactPath?: string } | null;
  /** Reports currently viewed attempt to update the right-pane Context Pill. */
  onActiveAttemptChange?: (attempt: LabAttempt | null) => void;
  /** Stage 5: Re-run this attempt's condition (e.g. after editing a Skill or instruction). */
  onRerunAttempt?: (attempt: LabAttempt) => void;
  /** Stage 5: Duplicate this condition into the Plan as a new variant to iterate and compare. */
  onIterateAttempt?: (attempt: LabAttempt) => void;
}

type ReaderSubTab = "deliverable" | "transcript" | "config";

function ArtifactPreview({
  expId,
  attemptId,
  artifact,
}: {
  expId: string;
  attemptId: string;
  artifact: LabArtifactRecord;
}) {
  const url = labArtifactUrl(expId, attemptId, artifact.relativePath);
  const [textContent, setTextContent] = useState<string | null>(null);

  useEffect(() => {
    if (artifact.kind !== "markdown" && artifact.kind !== "text") {
      setTextContent(null);
      return;
    }
    let cancelled = false;
    void fetch(url)
      .then((r) => r.text())
      .then((t) => {
        if (!cancelled) setTextContent(t);
      })
      .catch(() => {
        if (!cancelled) setTextContent("(Could not load text preview)");
      });
    return () => {
      cancelled = true;
    };
  }, [url, artifact.kind]);

  if (artifact.kind === "html") {
    return (
      <iframe
        title={artifact.relativePath}
        src={url}
        sandbox="allow-scripts"
        style={{ width: "100%", height: 560, border: "1px solid rgba(0,0,0,0.1)", borderRadius: 8, background: "#fff" }}
      />
    );
  }
  if (artifact.kind === "svg" || artifact.kind === "image") {
    return (
      <div style={{ padding: 12, background: "#fff", border: "1px solid rgba(0,0,0,0.08)", borderRadius: 8, textAlign: "center" }}>
        <img src={url} alt={artifact.relativePath} style={{ maxWidth: "100%", maxHeight: 540, objectFit: "contain" }} />
      </div>
    );
  }
  if (artifact.kind === "markdown" || artifact.kind === "text") {
    return (
      <pre
        style={{
          whiteSpace: "pre-wrap",
          fontFamily: artifact.kind === "markdown" ? "inherit" : "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: 13.8,
          lineHeight: 1.65,
          background: "#fff",
          padding: 18,
          borderRadius: 10,
          border: "1px solid rgba(0,0,0,0.08)",
          margin: 0,
        }}
      >
        {textContent ?? "Loading…"}
      </pre>
    );
  }
  return (
    <div className="lab-card">
      <a href={url} target="_blank" rel="noreferrer">
        Open {artifact.relativePath}
      </a>
    </div>
  );
}

function AttemptPane({
  detail,
  attempt,
  subTab,
  selectedArtifactPath,
  onSelectArtifact,
  onCiteToChat,
  highlightedRowId,
}: {
  detail: LabExperimentDetail;
  attempt: LabAttempt;
  subTab: ReaderSubTab;
  selectedArtifactPath: string | null;
  onSelectArtifact: (path: string) => void;
  onCiteToChat?: LabResultsViewProps["onCiteToChat"];
  highlightedRowId?: string;
}) {
  const [transcript, setTranscript] = useState<LabSessionRead | null>(null);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [systemPromptText, setSystemPromptText] = useState<string | null>(null);
  const [loadingSystemPrompt, setLoadingSystemPrompt] = useState(false);

  useEffect(() => {
    if (subTab !== "transcript" || !attempt.sessionId) return;
    let cancelled = false;
    setLoadingTranscript(true);
    void fetchProfileSessionDetail(attempt.profile, attempt.sessionId, { full: true })
      .then((res) => {
        if (!cancelled) setTranscript(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingTranscript(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, attempt.profile, attempt.sessionId]);

  useEffect(() => {
    setSystemPromptText(null);
  }, [attempt.attemptId]);

  const handleLoadSystemPrompt = async () => {
    if (!attempt.sessionId) return;
    setLoadingSystemPrompt(true);
    try {
      const info = await fetchProfileSystemPrompts(attempt.profile, attempt.sessionId, {
        runId: attempt.runId,
      });
      const primary = info.versions?.[0];
      setSystemPromptText(primary?.text ?? info.missingReason ?? "No system prompt recorded.");
    } catch (err) {
      setSystemPromptText(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSystemPrompt(false);
    }
  };

  const activeArtifact = useMemo(() => {
    if (!attempt.artifacts.length) return null;
    if (selectedArtifactPath) {
      const exact = attempt.artifacts.find((a) => a.relativePath === selectedArtifactPath);
      if (exact) return exact;
    }
    return attempt.artifacts[0];
  }, [attempt.artifacts, selectedArtifactPath]);

  const handleCiteSelection = (rowId?: string, fallbackText?: string) => {
    if (!onCiteToChat) return;
    const sel = window.getSelection()?.toString().trim();
    const quote = sel || (fallbackText ?? attempt.finalText ?? "").slice(0, 280);
    if (!quote) return;
    onCiteToChat({
      label: attempt.label,
      attemptId: attempt.attemptId,
      rowId,
      artifactPath: activeArtifact?.relativePath,
      quote,
    });
  };

  if (subTab === "deliverable") {
    return (
      <div>
        {attempt.error ? (
          <div style={{ padding: "10px 12px", background: "#fef2f2", color: "#991b1b", borderRadius: 8, marginBottom: 12 }}>
            Error: {attempt.error}
          </div>
        ) : null}

        {attempt.artifacts.length > 0 ? (
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6, marginBottom: 8 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {attempt.artifacts.map((art) => (
                  <button
                    key={art.relativePath}
                    type="button"
                    className={`lab-mark-chip ${activeArtifact?.relativePath === art.relativePath ? "active" : ""}`}
                    style={
                      activeArtifact?.relativePath === art.relativePath
                        ? { background: "#1f1e1a", color: "#fff", borderColor: "#1f1e1a" }
                        : undefined
                    }
                    onClick={() => onSelectArtifact(art.relativePath)}
                  >
                    {art.relativePath}
                  </button>
                ))}
              </div>
              {onCiteToChat && activeArtifact ? (
                <button
                  type="button"
                  className="lab-btn ghost sm"
                  onClick={() => handleCiteSelection(undefined, `Artifact: ${activeArtifact.relativePath}`)}
                >
                  <i className="ph ph-quotes" /> Cite Artifact
                </button>
              ) : null}
            </div>
            {activeArtifact ? (
              <ArtifactPreview expId={detail.meta.id} attemptId={attempt.attemptId} artifact={activeArtifact} />
            ) : null}
          </div>
        ) : null}

        {attempt.finalText ? (
          <div className="lab-card" style={{ padding: "16px 20px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#55575c" }}>Final Assistant Reply</span>
              {onCiteToChat ? (
                <button
                  type="button"
                  className="lab-btn ghost sm"
                  onClick={() => handleCiteSelection(undefined, attempt.finalText)}
                >
                  <i className="ph ph-quotes" /> Cite to Chat
                </button>
              ) : null}
            </div>
            <div className="lab-row-body">{attempt.finalText}</div>
          </div>
        ) : attempt.status === "running" || attempt.status === "queued" ? (
          <div className="lab-empty">Condition is {attempt.status}…</div>
        ) : !attempt.artifacts.length ? (
          <div className="lab-empty">No output captured yet.</div>
        ) : null}
      </div>
    );
  }

  if (subTab === "transcript") {
    if (!attempt.sessionId) return <div className="lab-empty">No session recorded for this attempt yet.</div>;
    if (loadingTranscript) return <div className="lab-empty">Loading full trace…</div>;
    if (!transcript) return <div className="lab-empty">Could not load conversation trace.</div>;
    return (
      <div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
          <button
            type="button"
            className="lab-btn sm"
            onClick={() => void openProfileSession(attempt.profile, attempt.sessionId!)}
          >
            <i className="ph ph-arrow-square-out" /> Open in {attempt.profile === "daily" ? "Daily" : "Isolated"}
          </button>
        </div>
        {transcript.rows.map((row) => (
          <div
            key={row.row}
            className={`lab-row ${row.role === "user" ? "user" : "assistant"} ${
              highlightedRowId === row.row ? "highlighted" : ""
            }`}
          >
            <div className="lab-row-head">
              <strong>
                {row.role === "user" ? "User" : "Assistant"} · {row.row}
              </strong>
              {onCiteToChat ? (
                <button
                  type="button"
                  className="lab-btn ghost sm"
                  onClick={() => handleCiteSelection(row.row, row.fullText ?? row.text)}
                >
                  <i className="ph ph-quotes" /> Cite
                </button>
              ) : null}
            </div>
            {row.thinking ? (
              <details style={{ marginBottom: 8, fontSize: 12.5, color: "#55575c" }}>
                <summary style={{ cursor: "pointer" }}>Thinking</summary>
                <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "6px 0 0" }}>{row.thinking}</pre>
              </details>
            ) : null}
            <div className="lab-row-body">{row.fullText ?? row.text}</div>
          </div>
        ))}
      </div>
    );
  }

  // Config & Provenance Diff tab
  const cfg = attempt.effectiveConfig;
  const actual = attempt.actualExecution;
  return (
    <div>
      {attempt.configDiffs && attempt.configDiffs.length > 0 ? (
        <div
          className="lab-card"
          style={{ background: "#fffbeb", borderColor: "#f59e0b" }}
        >
          <div style={{ fontSize: 12, fontWeight: 600, color: "#92400e", marginBottom: 6 }}>
            Planned vs. Actual Execution Diffs ({attempt.configDiffs.length})
          </div>
          {attempt.configDiffs.map((diff, i) => (
            <div key={i} style={{ fontSize: 12.5, color: "#78350f", padding: "2px 0" }}>
              • {diff}
            </div>
          ))}
        </div>
      ) : null}

      <div className="lab-card">
        <div style={{ fontSize: 12, fontWeight: 600, color: "#55575c", marginBottom: 8 }}>
          Planned vs. Actual Execution Provenance
        </div>
        <div style={{ fontSize: 12.5, lineHeight: 1.75 }}>
          <div>
            <strong>Attempt:</strong> {attempt.attemptId} · <strong>Profile:</strong> {attempt.profile} ·{" "}
            <strong>Status:</strong> {attempt.status}
            {actual?.interruptionCause ? ` (${actual.interruptionCause})` : ""}
          </div>
          {attempt.durationMs !== undefined ? (
            <div><strong>Duration:</strong> {(attempt.durationMs / 1000).toFixed(1)}s</div>
          ) : null}
          <div>
            <strong>Model:</strong> Planned {cfg.model ? `${cfg.model.provider}/${cfg.model.modelId}` : "(default)"}
            {actual?.modelId ? ` → Actual ${actual.provider ?? ""}/${actual.modelId}` : ""}
          </div>
          <div>
            <strong>Role:</strong> Planned {cfg.rolePresetSlug || cfg.roleFile || "(default)"}
            {actual?.rolePresetSlug || actual?.roleFile
              ? ` → Actual ${actual.rolePresetSlug || actual.roleFile}`
              : ""}
          </div>
          <div>
            <strong>ALTTHEORY.md (E1):</strong> Planned {cfg.appContextFile || "(profile default)"}
            {actual?.appContextPath
              ? ` → Actual ${actual.appContextPath} (${actual.appContextSource ?? "custom"})`
              : actual?.appContextSource
                ? ` → Actual (${actual.appContextSource})`
                : ""}
          </div>
          <div>
            <strong>Skills (E2):</strong>{" "}
            {cfg.noSkills
              ? "noSkills"
              : cfg.onlySkills?.length
                ? `only [${cfg.onlySkills.join(", ")}]`
                : cfg.skill
                  ? `invoked /skill:${cfg.skill}`
                  : "default"}
            {cfg.skillDirs?.length ? ` · extra dirs: ${cfg.skillDirs.join(", ")}` : ""}
          </div>
          {actual ? (
            <div style={{ paddingLeft: 12, color: "#4b5563" }}>
              <div>Provided ({actual.skillsProvided.length}): {actual.skillsProvided.join(", ") || "(none)"}</div>
              {actual.skillsInvoked.length > 0 ? (
                <div>Invoked: {actual.skillsInvoked.join(", ")}</div>
              ) : null}
              {actual.skillsRead.length > 0 ? (
                <div>Read SKILL.md: {actual.skillsRead.join(", ")}</div>
              ) : null}
            </div>
          ) : null}
          <div><strong>Permission:</strong> {cfg.permissionMode || "scoped-auto"}</div>
          <div>
            <strong>Input Mode:</strong> {cfg.derivedKind || "blank"}
            {cfg.attachmentCount ? ` (+${cfg.attachmentCount} attachment(s) replayed)` : ""}
          </div>
          {cfg.sourceSessionId ? (
            <div>
              <strong>Source Conversation:</strong> [{cfg.sourceProfile}] {cfg.sourceSessionId}
              {cfg.sourceRowId ? ` @ ${cfg.sourceRowId} (${cfg.startPointMode})` : ""}
            </div>
          ) : null}
          {attempt.workspaceDir ? (
            <div><strong>Workspace:</strong> <code>{attempt.workspaceDir}</code></div>
          ) : null}
        </div>
      </div>

      {actual?.subagents && actual.subagents.length > 0 ? (
        <div className="lab-card">
          <div style={{ fontSize: 12, fontWeight: 600, color: "#55575c", marginBottom: 6 }}>
            Spawned Subagents ({actual.subagents.length})
          </div>
          {actual.subagents.map((sub) => (
            <div
              key={sub.sessionId}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, padding: "4px 0", borderBottom: "1px solid rgba(0,0,0,0.05)" }}
            >
              <div>
                <strong>{sub.title || sub.sessionId}</strong>
                {sub.role ? ` · ${sub.role}` : ""}
                {sub.modelId ? ` · ${sub.provider ?? ""}/${sub.modelId}` : ""}
                {sub.status ? ` · ${sub.status}` : ""}
              </div>
              <button
                type="button"
                className="lab-btn ghost sm"
                onClick={() => void openProfileSession(attempt.profile, sub.sessionId)}
              >
                Open
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {attempt.inputFiles && attempt.inputFiles.length > 0 ? (
        <div className="lab-card">
          <div style={{ fontSize: 12, fontWeight: 600, color: "#55575c", marginBottom: 6 }}>
            Copied Input Files ({attempt.inputFiles.length}) — Excluded from Output Artifacts
          </div>
          <div style={{ fontSize: 12, color: "#55575c" }}>
            {attempt.inputFiles.map((f) => f.relativePath).join(", ")}
          </div>
        </div>
      ) : null}

      {attempt.sessionId ? (
        <div className="lab-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: "#55575c" }}>
              Actual Sent System Prompt
              {actual?.systemPromptChars ? ` (${actual.systemPromptChars.toLocaleString()} chars)` : ""}
            </span>
            <button
              type="button"
              className="lab-btn sm"
              disabled={loadingSystemPrompt}
              onClick={() => void handleLoadSystemPrompt()}
            >
              {loadingSystemPrompt ? "Loading…" : systemPromptText ? "Reload" : "Inspect Full System Prompt"}
            </button>
          </div>
          {systemPromptText ? (
            <pre
              style={{
                whiteSpace: "pre-wrap",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                fontSize: 12,
                maxHeight: 360,
                overflow: "auto",
                background: "#fafafa",
                padding: 10,
                borderRadius: 6,
                margin: 0,
              }}
            >
              {systemPromptText}
            </pre>
          ) : null}
        </div>
      ) : null}

      <div className="lab-card">
        <div style={{ fontSize: 12, fontWeight: 600, color: "#55575c", marginBottom: 6 }}>Actual Sent Prompt</div>
        <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, margin: 0 }}>{cfg.prompt}</pre>
      </div>

      {attempt.boundaryEvents.length > 0 ? (
        <div className="lab-card">
          <div style={{ fontSize: 12, fontWeight: 600, color: "#991b1b", marginBottom: 6 }}>
            Boundary Events ({attempt.boundaryEvents.length})
          </div>
          {attempt.boundaryEvents.map((ev, idx) => (
            <div key={idx} style={{ fontSize: 12.5, padding: "4px 0", borderBottom: "1px solid rgba(0,0,0,0.05)" }}>
              <strong>[{ev.action}]</strong> {ev.toolName} ({ev.rule}): {ev.detail}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function LabResultsView({
  detail,
  onCiteToChat,
  focusTarget,
  onActiveAttemptChange,
  onRerunAttempt,
  onIterateAttempt,
}: LabResultsViewProps) {
  const attempts = useMemo(() => [...detail.attempts].reverse(), [detail.attempts]);
  const [selectedId, setSelectedId] = useState<string | null>(attempts[0]?.attemptId ?? null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"single" | "side-by-side" | "table">("single");
  const [subTab, setSubTab] = useState<ReaderSubTab>("deliverable");
  const [selectedArtifactPath, setSelectedArtifactPath] = useState<string | null>(null);

  useEffect(() => {
    if (focusTarget?.attemptId && attempts.some((a) => a.attemptId === focusTarget.attemptId)) {
      setSelectedId(focusTarget.attemptId);
      setViewMode("single");
      if (focusTarget.rowId) setSubTab("transcript");
      if (focusTarget.artifactPath) {
        setSubTab("deliverable");
        setSelectedArtifactPath(focusTarget.artifactPath);
      }
      return;
    }
    if (!selectedId || !attempts.some((a) => a.attemptId === selectedId)) {
      setSelectedId(attempts[0]?.attemptId ?? null);
    }
  }, [attempts, selectedId, focusTarget]);

  const primaryAttempt = attempts.find((a) => a.attemptId === selectedId) ?? attempts[0] ?? null;
  const secondaryAttempt = attempts.find((a) => a.attemptId === compareId) ?? attempts[1] ?? null;

  useEffect(() => {
    onActiveAttemptChange?.(primaryAttempt);
  }, [primaryAttempt, onActiveAttemptChange]);

  if (attempts.length === 0) {
    return (
      <div className="lab-empty" style={{ marginTop: 64 }}>
        No runs yet. Switch to <strong>Plan &amp; Run</strong> to execute one or more conditions.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {/* Compact Condition Switcher + View Mode Bar */}
      <div
        style={{
          padding: "8px 16px",
          borderBottom: "1px solid rgba(0,0,0,0.08)",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          background: "#fafafa",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          {attempts.map((att) => (
            <button
              key={att.attemptId}
              type="button"
              className="lab-mark-chip"
              style={
                att.attemptId === primaryAttempt?.attemptId && viewMode !== "table"
                  ? { background: "#1f1e1a", color: "#fff", borderColor: "#1f1e1a" }
                  : undefined
              }
              onClick={() => {
                setSelectedId(att.attemptId);
                setSelectedArtifactPath(null);
              }}
            >
              <span
                className="lab-dot"
                style={{
                  background:
                    att.status === "completed"
                      ? "#2e8b57"
                      : att.status === "failed"
                        ? "#dc2626"
                        : att.status === "running"
                          ? "#2563eb"
                          : att.status === "awaiting_approval"
                            ? "#d97706"
                            : att.status === "interrupted"
                              ? "#ea580c"
                              : "#9aa0a6",
                }}
              />
              {att.label}
              {att.configDiffs && att.configDiffs.length > 0 ? " *" : ""}
              {att.boundaryEvents.length > 0 ? ` (${att.boundaryEvents.length}!)` : ""}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {primaryAttempt && onRerunAttempt ? (
            <button
              type="button"
              className="lab-btn sm"
              onClick={() => onRerunAttempt(primaryAttempt)}
              title="Re-run this condition (e.g. after editing a Skill or instruction)"
            >
              <i className="ph ph-arrow-clockwise" /> Re-run
            </button>
          ) : null}
          {primaryAttempt && onIterateAttempt ? (
            <button
              type="button"
              className="lab-btn sm"
              onClick={() => onIterateAttempt(primaryAttempt)}
              title="Duplicate this condition into the Plan to tweak Skill/prompt and compare"
            >
              <i className="ph ph-git-branch" /> Iterate
            </button>
          ) : null}
          {viewMode !== "table" ? (
            <>
              <button
                type="button"
                className={`lab-btn sm ${subTab === "deliverable" ? "primary" : "ghost"}`}
                onClick={() => setSubTab("deliverable")}
              >
                Deliverable
              </button>
              <button
                type="button"
                className={`lab-btn sm ${subTab === "transcript" ? "primary" : "ghost"}`}
                onClick={() => setSubTab("transcript")}
              >
                Trace
              </button>
              <button
                type="button"
                className={`lab-btn sm ${subTab === "config" ? "primary" : "ghost"}`}
                onClick={() => setSubTab("config")}
              >
                Config &amp; Diff
              </button>
            </>
          ) : null}
          <span style={{ opacity: 0.25 }}>|</span>
          <button
            type="button"
            className={`lab-btn sm ${viewMode === "single" ? "primary" : "ghost"}`}
            onClick={() => setViewMode("single")}
          >
            Single
          </button>
          {attempts.length >= 2 ? (
            <button
              type="button"
              className={`lab-btn sm ${viewMode === "side-by-side" ? "primary" : "ghost"}`}
              onClick={() => {
                setViewMode("side-by-side");
                if (!compareId || compareId === primaryAttempt?.attemptId) {
                  const other = attempts.find((a) => a.attemptId !== primaryAttempt?.attemptId);
                  if (other) setCompareId(other.attemptId);
                }
              }}
            >
              Side-by-Side
            </button>
          ) : null}
          <button
            type="button"
            className={`lab-btn sm ${viewMode === "table" ? "primary" : "ghost"}`}
            onClick={() => setViewMode("table")}
          >
            Table
          </button>
        </div>
      </div>

      {/* Main Reader Area */}
      <div className="lab-scroll">
        {viewMode === "table" ? (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(0,0,0,0.12)" }}>
                <th style={{ padding: "8px 10px" }}>Condition</th>
                <th style={{ padding: "8px 10px" }}>Status</th>
                <th style={{ padding: "8px 10px" }}>Model</th>
                <th style={{ padding: "8px 10px" }}>Skill / Role</th>
                <th style={{ padding: "8px 10px" }}>Duration</th>
                <th style={{ padding: "8px 10px" }}>Artifacts</th>
                <th style={{ padding: "8px 10px" }}>Preview</th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((a) => (
                <tr
                  key={a.attemptId}
                  style={{ borderBottom: "1px solid rgba(0,0,0,0.06)", cursor: "pointer" }}
                  onClick={() => {
                    setSelectedId(a.attemptId);
                    setViewMode("single");
                  }}
                >
                  <td style={{ padding: "8px 10px", fontWeight: 500 }}>{a.label}</td>
                  <td style={{ padding: "8px 10px" }}>{a.status}</td>
                  <td style={{ padding: "8px 10px" }}>
                    {a.effectiveConfig.model ? `${a.effectiveConfig.model.provider}/${a.effectiveConfig.model.modelId}` : "default"}
                  </td>
                  <td style={{ padding: "8px 10px" }}>
                    {[a.effectiveConfig.skill, a.effectiveConfig.rolePresetSlug].filter(Boolean).join(" / ") || "—"}
                  </td>
                  <td style={{ padding: "8px 10px" }}>
                    {a.durationMs !== undefined ? `${(a.durationMs / 1000).toFixed(1)}s` : "—"}
                  </td>
                  <td style={{ padding: "8px 10px" }}>{a.artifacts.length}</td>
                  <td style={{ padding: "8px 10px", maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {a.error ? `Error: ${a.error}` : a.answerPreview || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : viewMode === "side-by-side" && primaryAttempt && secondaryAttempt ? (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            <div>
              <div style={{ marginBottom: 8, fontWeight: 600 }}>{primaryAttempt.label}</div>
              <AttemptPane
                detail={detail}
                attempt={primaryAttempt}
                subTab={subTab}
                selectedArtifactPath={selectedArtifactPath}
                onSelectArtifact={setSelectedArtifactPath}
                onCiteToChat={onCiteToChat}
              />
            </div>
            <div>
              <div style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontWeight: 600 }}>Compare with:</span>
                <select
                  className="lab-select"
                  style={{ width: "auto" }}
                  value={secondaryAttempt.attemptId}
                  onChange={(e) => setCompareId(e.target.value)}
                >
                  {attempts.map((a) => (
                    <option key={a.attemptId} value={a.attemptId}>
                      {a.label} ({a.status})
                    </option>
                  ))}
                </select>
              </div>
              <AttemptPane
                detail={detail}
                attempt={secondaryAttempt}
                subTab={subTab}
                selectedArtifactPath={null}
                onSelectArtifact={() => {}}
                onCiteToChat={onCiteToChat}
              />
            </div>
          </div>
        ) : primaryAttempt ? (
          <div style={{ maxWidth: 880, margin: "0 auto", paddingBottom: 48 }}>
            <AttemptPane
              detail={detail}
              attempt={primaryAttempt}
              subTab={subTab}
              selectedArtifactPath={selectedArtifactPath}
              onSelectArtifact={setSelectedArtifactPath}
              onCiteToChat={onCiteToChat}
              highlightedRowId={focusTarget?.attemptId === primaryAttempt.attemptId ? focusTarget.rowId : undefined}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
