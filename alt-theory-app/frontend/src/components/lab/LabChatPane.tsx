/**
 * Stage 3 & Stage 4: Real Embedded Alt Theory Conversation Pane for the Lab Right Rail.
 *
 * Uses Daily's real session backend (`/api/external/v1/sessions/...`) so any
 * existing Daily conversation — or a fresh Agent Designer conversation — can
 * collaborate with the user, call native Lab tools (`lab_update_plan`,
 * `lab_run_experiment`, `lab_inspect_attempt`, etc.), and stay synced with the
 * main Daily window.
 *
 * Browsing in Lab never triggers model turns. The explicit Context Pill shows
 * what Lab focus + quoted citations will be frozen onto the next message on send.
 * Clicking `[attempt:...]` or `[artifact:...]` tokens in chat jumps the center
 * pane directly back to that exact attempt, row, or artifact.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchProfileSessions, type LabProfileSessionItem } from "@/api/lab";
import { openProfileSession } from "@/lib/native";

export interface LabCitationItem {
  id: string;
  label: string;
  attemptId?: string;
  materialId?: string;
  rowId?: string;
  artifactPath?: string;
  quote: string;
}

export interface LabContextSnapshot {
  experimentId?: string;
  experimentTitle?: string;
  planRevision?: number;
  activeTab: "materials" | "plan" | "results";
  selectedMaterialLabel?: string;
  selectedAttemptId?: string;
  selectedAttemptLabel?: string;
}

export interface LabJumpTarget {
  attemptId?: string;
  rowId?: string;
  artifactPath?: string;
}

interface LabChatPaneProps {
  contextSnapshot: LabContextSnapshot;
  queuedCitations: LabCitationItem[];
  onRemoveCitation: (id: string) => void;
  onClearCitations: () => void;
  onJumpToTarget: (target: LabJumpTarget) => void;
  onLabMutated: () => void;
}

interface ExternalSessionDetail {
  sessionId: string;
  run?: {
    runId?: string;
    status?: string;
  } | null;
  pending?: Array<{
    requestId: string;
    kind?: string;
    toolName?: string;
    summary?: string;
    detail?: string;
  }>;
  transcript?: Array<{
    id?: string;
    role: string;
    text?: string;
    thinking?: string;
    toolName?: string;
    timestamp?: string;
  }>;
}

const CITATION_TOKEN_RE = /\[(attempt|artifact):([a-zA-Z0-9_-]+)(?:(#|:)([^\]]+))?\]/g;

function renderTextWithCitations(
  raw: string,
  onJump: (target: LabJumpTarget) => void,
): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  CITATION_TOKEN_RE.lastIndex = 0;
  while ((match = CITATION_TOKEN_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      parts.push(raw.slice(lastIndex, match.index));
    }
    const kind = match[1];
    const attemptId = match[2];
    const sep = match[3];
    const rest = match[4];
    const full = match[0];
    const target: LabJumpTarget =
      kind === "artifact"
        ? { attemptId, artifactPath: rest }
        : sep === "#"
          ? { attemptId, rowId: rest }
          : { attemptId };
    parts.push(
      <button
        key={`${match.index}-${full}`}
        type="button"
        className="lab-mark-chip"
        style={{
          display: "inline-flex",
          verticalAlign: "baseline",
          padding: "1px 6px",
          margin: "0 2px",
          fontSize: 11.5,
          background: "#eff6ff",
          borderColor: "#bfdbfe",
          color: "#1d4ed8",
        }}
        onClick={() => onJump(target)}
        title={`Jump to ${full}`}
      >
        <i className="ph ph-arrow-elbow-down-right" style={{ fontSize: 11 }} /> {full.slice(1, -1)}
      </button>,
    );
    lastIndex = match.index + full.length;
  }
  if (lastIndex < raw.length) {
    parts.push(raw.slice(lastIndex));
  }
  return parts;
}

async function labChatFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/lab/chat${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function LabChatPane({
  contextSnapshot,
  queuedCitations,
  onRemoveCitation,
  onClearCitations,
  onJumpToTarget,
  onLabMutated,
}: LabChatPaneProps) {
  const [sessions, setSessions] = useState<LabProfileSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState<ExternalSessionDetail | null>(null);
  const [input, setInput] = useState("");
  const [attachContext, setAttachContext] = useState(true);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const prevStatusRef = useRef<string | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadSessions = useCallback(async () => {
    try {
      const { sessions: list } = await fetchProfileSessions({ profile: "daily" });
      setSessions(list.slice(0, 60));
    } catch {
      // ignore
    }
  }, []);

  const loadActiveSession = useCallback(
    async (sid: string) => {
      try {
        const data = await labChatFetch<ExternalSessionDetail>(`/sessions/${encodeURIComponent(sid)}`);
        setSessionState(data);
        const curStatus = data.run?.status;
        if (
          (prevStatusRef.current === "accepted" || prevStatusRef.current === "running") &&
          curStatus &&
          curStatus !== "accepted" &&
          curStatus !== "running"
        ) {
          onLabMutated();
        }
        prevStatusRef.current = curStatus;
      } catch (err) {
        setChatError(err instanceof Error ? err.message : String(err));
      }
    },
    [onLabMutated],
  );

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (!activeSessionId) {
      setSessionState(null);
      prevStatusRef.current = undefined;
      return;
    }
    void loadActiveSession(activeSessionId);
  }, [activeSessionId, loadActiveSession]);

  const isRunning = sessionState?.run?.status === "accepted" || sessionState?.run?.status === "running";

  useEffect(() => {
    if (!activeSessionId || !isRunning) return;
    const timer = setInterval(() => {
      void loadActiveSession(activeSessionId);
    }, 1500);
    return () => clearInterval(timer);
  }, [activeSessionId, isRunning, loadActiveSession]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [sessionState?.transcript?.length]);

  const createConversation = async (rolePresetSlug?: string) => {
    setChatError(null);
    try {
      const title =
        rolePresetSlug === "role-agent-designer"
          ? contextSnapshot.experimentTitle
            ? `Agent Designer · ${contextSnapshot.experimentTitle.slice(0, 36)}`
            : "Agent Designer"
          : contextSnapshot.experimentTitle
            ? `Lab · ${contextSnapshot.experimentTitle.slice(0, 40)}`
            : "Lab Conversation";
      const created = await labChatFetch<{ sessionId: string }>("/sessions", {
        method: "POST",
        body: JSON.stringify({
          title,
          settings: {
            mode: "work",
            ...(rolePresetSlug ? { rolePresetSlug } : {}),
          },
        }),
      });
      await loadSessions();
      setActiveSessionId(created.sessionId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed && queuedCitations.length === 0) return;
    setChatError(null);
    setSending(true);
    try {
      let sid = activeSessionId;
      if (!sid) {
        const created = await labChatFetch<{ sessionId: string }>("/sessions", {
          method: "POST",
          body: JSON.stringify({
            title: contextSnapshot.experimentTitle
              ? `Agent Designer · ${contextSnapshot.experimentTitle.slice(0, 36)}`
              : "Agent Designer",
            settings: { mode: "work", rolePresetSlug: "role-agent-designer" },
          }),
        });
        sid = created.sessionId;
        setActiveSessionId(sid);
        void loadSessions();
      }

      // Freeze explicit context pill + queued citations on send (never on browse)
      const headerLines: string[] = [];
      if (attachContext && contextSnapshot.experimentId) {
        const parts = [
          `experiment_id=${contextSnapshot.experimentId}`,
          contextSnapshot.experimentTitle ? `title="${contextSnapshot.experimentTitle}"` : null,
          contextSnapshot.planRevision !== undefined ? `plan_revision=${contextSnapshot.planRevision}` : null,
          `tab=${contextSnapshot.activeTab}`,
          contextSnapshot.selectedAttemptId
            ? `viewing=[attempt:${contextSnapshot.selectedAttemptId}] (${contextSnapshot.selectedAttemptLabel ?? ""})`
            : contextSnapshot.selectedMaterialLabel
              ? `viewing_material="${contextSnapshot.selectedMaterialLabel}"`
              : null,
        ].filter(Boolean);
        headerLines.push(`[Lab Context: ${parts.join(" | ")}]`);
      }
      for (const cite of queuedCitations) {
        const token = cite.artifactPath && cite.attemptId
          ? `[artifact:${cite.attemptId}:${cite.artifactPath}]`
          : cite.attemptId && cite.rowId
            ? `[attempt:${cite.attemptId}#${cite.rowId}]`
            : cite.attemptId
              ? `[attempt:${cite.attemptId}]`
              : `[material:${cite.label}]`;
        headerLines.push(`> Cited ${token} (${cite.label}): ${cite.quote.replace(/\s+/g, " ").slice(0, 320)}`);
      }

      const fullPrompt = headerLines.length > 0 ? `${headerLines.join("\n")}\n\n${trimmed}` : trimmed;
      await labChatFetch(`/sessions/${encodeURIComponent(sid)}/prompts`, {
        method: "POST",
        body: JSON.stringify({ text: fullPrompt }),
      });
      setInput("");
      if (queuedCitations.length > 0) onClearCitations();
      prevStatusRef.current = "accepted";
      await loadActiveSession(sid);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleStop = async () => {
    if (!activeSessionId) return;
    try {
      await labChatFetch(`/sessions/${encodeURIComponent(activeSessionId)}/interrupt`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadActiveSession(activeSessionId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRespondApproval = async (requestId: string, decision: "allow" | "deny") => {
    if (!activeSessionId) return;
    try {
      await labChatFetch(
        `/sessions/${encodeURIComponent(activeSessionId)}/requests/${encodeURIComponent(requestId)}/respond`,
        {
          method: "POST",
          body: JSON.stringify({ decision }),
        },
      );
      await loadActiveSession(activeSessionId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropSession = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    const raw = (e.dataTransfer.getData("text/plain") || e.dataTransfer.getData("text/uri-list") || "").trim();
    if (!raw) return;
    const match = raw.match(/alttheory:\/\/session\/([a-zA-Z0-9_-]+)/);
    const droppedId = match ? match[1] : sessions.find((s) => s.sessionId === raw)?.sessionId;
    if (droppedId) {
      setActiveSessionId(droppedId);
    }
  };

  const transcript = sessionState?.transcript ?? [];
  const pending = sessionState?.pending ?? [];

  return (
    <aside className="lab-chat" onDragOver={(e) => e.preventDefault()} onDrop={handleDropSession}>
      {/* Header: Pick existing Daily conversation or start Agent Designer */}
      <div className="lab-chat-head" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <strong style={{ fontSize: 12.5 }}>Conversation</strong>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="lab-btn sm primary"
              onClick={() => void createConversation("role-agent-designer")}
              title="Start a new Agent Designer conversation in Daily"
            >
              + Agent Designer
            </button>
            <button
              type="button"
              className="lab-btn sm"
              onClick={() => void createConversation()}
              title="Start a new general conversation in Daily"
            >
              + New
            </button>
            {activeSessionId ? (
              <button
                type="button"
                className="lab-btn ghost sm"
                onClick={() => void openProfileSession("daily", activeSessionId)}
                title="Open this conversation in Daily window"
              >
                <i className="ph ph-arrow-square-out" />
              </button>
            ) : null}
          </div>
        </div>
        <select
          className="lab-select"
          value={activeSessionId ?? ""}
          onChange={(e) => setActiveSessionId(e.target.value || null)}
        >
          <option value="">Select an existing Daily conversation…</option>
          {sessions.map((s) => (
            <option key={s.sessionId} value={s.sessionId}>
              {s.title || s.sessionId}
            </option>
          ))}
        </select>
      </div>

      {/* Transcript Stream */}
      <div
        ref={scrollRef}
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}
      >
        {chatError ? (
          <div style={{ padding: "6px 10px", background: "#fef2f2", color: "#991b1b", borderRadius: 6, fontSize: 12 }}>
            {chatError}
          </div>
        ) : null}

        {!activeSessionId ? (
          <div className="lab-empty" style={{ marginTop: 28, fontSize: 12.5 }}>
            Pick an existing Daily conversation above, or click <strong>+ Agent Designer</strong> to co-edit this
            experiment&apos;s plan, inspect results, and iterate on Skills or prompts.
          </div>
        ) : transcript.length === 0 ? (
          <div className="lab-empty" style={{ marginTop: 28, fontSize: 12.5 }}>
            Conversation ready. It has native access to Lab experiments, plans, and attempts.
          </div>
        ) : (
          transcript
            .filter((m) => m.role === "user" || m.role === "assistant")
            .map((msg, idx) => (
              <div
                key={msg.id ?? idx}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  fontSize: 12.8,
                  lineHeight: 1.55,
                  background: msg.role === "user" ? "#f4f2ec" : "#fff",
                  border: "1px solid rgba(0,0,0,0.08)",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                <div style={{ fontSize: 11, fontWeight: 600, color: "#6b7280", marginBottom: 3 }}>
                  {msg.role === "user" ? "You" : "Assistant"}
                </div>
                {msg.thinking ? (
                  <details style={{ marginBottom: 6, fontSize: 11.5, color: "#6b7280" }}>
                    <summary style={{ cursor: "pointer" }}>Thinking</summary>
                    <div style={{ marginTop: 4 }}>{msg.thinking}</div>
                  </details>
                ) : null}
                <div>{renderTextWithCitations(msg.text ?? "", onJumpToTarget)}</div>
              </div>
            ))
        )}

        {/* Pending tool approvals */}
        {pending.map((req) => (
          <div
            key={req.requestId}
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "#fffbeb",
              border: "1px solid #f59e0b",
              fontSize: 12,
            }}
          >
            <div style={{ fontWeight: 600, color: "#92400e", marginBottom: 4 }}>
              Approval needed: {req.toolName || req.kind || "Action"}
            </div>
            {req.summary || req.detail ? (
              <div style={{ color: "#78350f", marginBottom: 6 }}>{req.summary || req.detail}</div>
            ) : null}
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="lab-btn sm primary"
                onClick={() => void handleRespondApproval(req.requestId, "allow")}
              >
                Allow
              </button>
              <button
                type="button"
                className="lab-btn sm"
                onClick={() => void handleRespondApproval(req.requestId, "deny")}
              >
                Deny
              </button>
            </div>
          </div>
        ))}

        {isRunning ? (
          <div style={{ fontSize: 12, color: "#2563eb", display: "flex", alignItems: "center", gap: 6 }}>
            <span className="lab-dot" style={{ background: "#2563eb" }} /> Thinking / running tools…
          </div>
        ) : null}
      </div>

      {/* Explicit Context Pill + Queued Citations + Composer */}
      <div style={{ borderTop: "1px solid rgba(0,0,0,0.08)", padding: "8px 10px", background: "#fafafa" }}>
        {contextSnapshot.experimentId ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
              padding: "4px 8px",
              borderRadius: 6,
              background: attachContext ? "#eff6ff" : "#f3f4f6",
              border: `1px solid ${attachContext ? "#bfdbfe" : "rgba(0,0,0,0.08)"}`,
              fontSize: 11.5,
              color: attachContext ? "#1e40af" : "#6b7280",
              marginBottom: 6,
            }}
          >
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer", overflow: "hidden" }}>
              <input
                type="checkbox"
                checked={attachContext}
                onChange={(e) => setAttachContext(e.target.checked)}
              />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                Context: {contextSnapshot.experimentTitle?.slice(0, 22) || contextSnapshot.experimentId} ·{" "}
                {contextSnapshot.activeTab}
                {contextSnapshot.selectedAttemptLabel ? ` · ${contextSnapshot.selectedAttemptLabel.slice(0, 18)}` : ""}
              </span>
            </label>
          </div>
        ) : null}

        {queuedCitations.length > 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
            {queuedCitations.map((c) => (
              <span
                key={c.id}
                className="lab-badge"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "#fef3c7",
                  color: "#92400e",
                  maxWidth: "100%",
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}>
                  “{c.label}”: {c.quote.slice(0, 36)}…
                </span>
                <button
                  type="button"
                  style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, color: "#92400e" }}
                  onClick={() => onRemoveCitation(c.id)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <textarea
            className="lab-textarea"
            rows={3}
            placeholder="Ask Agent Designer to adjust the plan, compare outputs, or diagnose a failure… (Ctrl+Enter to send)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11, color: "#7a7d84" }}>Context freezes only on send</span>
            <div style={{ display: "flex", gap: 6 }}>
              {isRunning ? (
                <button type="button" className="lab-btn sm" onClick={() => void handleStop()}>
                  <i className="ph ph-stop" /> Stop
                </button>
              ) : null}
              <button
                type="button"
                className="lab-btn sm primary"
                disabled={sending || (!input.trim() && queuedCitations.length === 0)}
                onClick={() => void handleSend()}
              >
                <i className="ph ph-paper-plane-right" /> Send
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
