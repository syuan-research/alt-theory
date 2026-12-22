/**
 * Alt Theory Lab — Independent Window Root.
 *
 * Hosted by the Daily process via `/?surface=lab[&exp=<expId>]`.
 * Stage 1: Materials, Bookmarks/Marks & Candidate Start Points.
 * Stage 2: Base + Overrides Plan Builder, Derived Context Editor, Batch Execution,
 *          and Wide-Prose Result Reader & Comparison.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addLabMaterials,
  addLabStartPoint,
  createLabExperiment,
  deleteLabExperiment,
  fetchLabCatalog,
  fetchLabExperiment,
  fetchLabProfiles,
  fetchLabStatus,
  fetchProfileSessionDetail,
  fetchProfileSessions,
  listLabExperiments,
  removeLabMaterial,
  removeLabStartPoint,
  runLabBatch,
  updateLabExperiment,
  updateLabPlan,
  type LabAttempt,
  type LabCatalog,
  type LabExperimentDetail,
  type LabExperimentListItem,
  type LabMaterialRef,
  type LabPlan,
  type LabProfileId,
  type LabProfileInfo,
  type LabProfileSessionItem,
  type LabSessionRead,
} from "@/api/lab";
import { onLabTarget, openProfileSession, takeLabTarget } from "@/lib/native";
import { LabChatPane, type LabCitationItem, type LabJumpTarget } from "./LabChatPane";
import { LabPlanView } from "./LabPlanView";
import { LabResultsView } from "./LabResultsView";
import "./LabApp.css";

type CenterTab = "materials" | "plan" | "results";

function initialExpIdFromUrl(): string | null {
  try {
    return new URLSearchParams(window.location.search).get("exp");
  } catch {
    return null;
  }
}

export function LabApp() {
  const [profiles, setProfiles] = useState<LabProfileInfo[]>([]);
  const [catalog, setCatalog] = useState<LabCatalog>({ models: [], roles: [], skills: [] });
  const [experiments, setExperiments] = useState<LabExperimentListItem[]>([]);
  const [activeExpId, setActiveExpId] = useState<string | null>(initialExpIdFromUrl);
  const [detail, setDetail] = useState<LabExperimentDetail | null>(null);
  const [loadingExp, setLoadingExp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [centerTab, setCenterTab] = useState<CenterTab>("materials");
  const [rightTab, setRightTab] = useState<"chat" | "notes">("chat");
  const [runningCount, setRunningCount] = useState(0);
  const [activeAttempt, setActiveAttempt] = useState<LabAttempt | null>(null);
  const [queuedCitations, setQueuedCitations] = useState<LabCitationItem[]>([]);
  const [focusTarget, setFocusTarget] = useState<LabJumpTarget | null>(null);

  // Selected material & loaded transcript
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [sessionRead, setSessionRead] = useState<LabSessionRead | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [highlightedRow, setHighlightedRow] = useState<string | null>(null);

  // Add Material picker modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerProfile, setPickerProfile] = useState<LabProfileId | "all">("all");
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerLink, setPickerLink] = useState("");
  const [pickerSessions, setPickerSessions] = useState<LabProfileSessionItem[]>([]);
  const [pickerSelected, setPickerSelected] = useState<Set<string>>(new Set());

  // New experiment inline input
  const [creatingTitle, setCreatingTitle] = useState("");
  const [showCreateBox, setShowCreateBox] = useState(false);

  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const refreshList = useCallback(async (selectId?: string | null) => {
    try {
      const [{ profiles: p }, { experiments: list }, cat] = await Promise.all([
        fetchLabProfiles(),
        listLabExperiments(),
        fetchLabCatalog().catch(() => ({ models: [], roles: [], skills: [] })),
      ]);
      setProfiles(p);
      setExperiments(list);
      setCatalog(cat);
      setActiveExpId((prev) => {
        if (selectId) return selectId;
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshDetail = useCallback(async (expId: string, silent = false) => {
    if (!silent) setLoadingExp(true);
    try {
      const [data, st] = await Promise.all([
        fetchLabExperiment(expId),
        fetchLabStatus(expId).catch(() => ({ activeBatch: null })),
      ]);
      setDetail(data);
      setRunningCount(st.activeBatch?.runningCount ?? 0);
      setSelectedMaterialId((prev) => {
        if (prev && data.meta.materials.some((m) => m.id === prev)) return prev;
        return data.meta.materials[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) setLoadingExp(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const target = await takeLabTarget();
      await refreshList(target?.expId ?? initialExpIdFromUrl());
    })();
    return onLabTarget((target) => {
      void refreshList(target.expId ?? undefined);
    });
  }, [refreshList]);

  useEffect(() => {
    if (!activeExpId) {
      setDetail(null);
      setSelectedMaterialId(null);
      setSessionRead(null);
      setRunningCount(0);
      return;
    }
    void refreshDetail(activeExpId);
  }, [activeExpId, refreshDetail]);

  // Refresh catalog whenever the active plan's target profile changes (Item 6 / P1-2)
  const targetProfile = detail?.plan.base.profile ?? "isolated";
  useEffect(() => {
    let cancelled = false;
    void fetchLabCatalog(targetProfile)
      .then((cat) => {
        if (!cancelled) setCatalog(cat);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [targetProfile]);

  // Live poll while any attempt is queued, running, or awaiting approval
  const hasActiveAttempts = useMemo(() => {
    if (runningCount > 0) return true;
    return Boolean(
      detail?.attempts.some(
        (a) => a.status === "queued" || a.status === "running" || a.status === "awaiting_approval",
      ),
    );
  }, [detail, runningCount]);

  useEffect(() => {
    if (!activeExpId || !hasActiveAttempts) return;
    const timer = setInterval(() => {
      void refreshDetail(activeExpId, true);
    }, 2000);
    return () => clearInterval(timer);
  }, [activeExpId, hasActiveAttempts, refreshDetail]);

  const selectedMaterial: LabMaterialRef | null = useMemo(() => {
    if (!detail || !selectedMaterialId) return null;
    return detail.meta.materials.find((m) => m.id === selectedMaterialId) ?? null;
  }, [detail, selectedMaterialId]);

  useEffect(() => {
    if (!selectedMaterial) {
      setSessionRead(null);
      return;
    }
    let cancelled = false;
    setLoadingSession(true);
    setHighlightedRow(null);
    void fetchProfileSessionDetail(selectedMaterial.profile, selectedMaterial.sessionId, { full: true })
      .then((data) => {
        if (!cancelled) setSessionRead(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMaterial?.profile, selectedMaterial?.sessionId]);

  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void fetchProfileSessions({ profile: pickerProfile, q: pickerQuery, limit: 80 })
        .then(({ sessions }) => {
          if (!cancelled) setPickerSessions(sessions);
        })
        .catch(() => {});
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pickerOpen, pickerProfile, pickerQuery]);

  const handleCreateExperiment = async () => {
    const title = creatingTitle.trim() || undefined;
    try {
      const created = await createLabExperiment({ title });
      setCreatingTitle("");
      setShowCreateBox(false);
      setCenterTab("plan");
      await refreshList(created.meta.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteExperiment = async (expId: string) => {
    if (!window.confirm("Delete this Lab experiment and its local plan?")) return;
    try {
      await deleteLabExperiment(expId);
      await refreshList(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddPickedMaterials = async () => {
    if (!activeExpId) return;
    const items: Array<{ profile?: LabProfileId; sessionId?: string; link?: string; title?: string }> = [];
    if (pickerLink.trim()) items.push({ link: pickerLink.trim() });
    for (const key of pickerSelected) {
      const [profile, sessionId] = key.split("::");
      const match = pickerSessions.find((s) => s.profile === profile && s.sessionId === sessionId);
      items.push({ profile: profile as LabProfileId, sessionId, title: match?.title });
    }
    if (items.length === 0) return;
    try {
      const { meta, added } = await addLabMaterials(activeExpId, items);
      setDetail((prev) => (prev ? { ...prev, meta } : prev));
      if (added[0]) {
        setSelectedMaterialId(added[0].id);
        setCenterTab("materials");
      }
      setPickerSelected(new Set());
      setPickerLink("");
      setPickerOpen(false);
      void refreshList(activeExpId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddStartPoint = async (rowId: string, mode: "before_user" | "after_row") => {
    if (!activeExpId || !selectedMaterial) return;
    const label = mode === "before_user" ? `Retry @ ${rowId}` : `Continue @ ${rowId}`;
    try {
      const { meta } = await addLabStartPoint(activeExpId, selectedMaterial.id, {
        label,
        rowId,
        mode,
      });
      setDetail((prev) => (prev ? { ...prev, meta } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveStartPoint = async (materialId: string, startPointId: string) => {
    if (!activeExpId) return;
    try {
      const { meta } = await removeLabStartPoint(activeExpId, materialId, startPointId);
      setDetail((prev) => (prev ? { ...prev, meta } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveMaterial = async (materialId: string) => {
    if (!activeExpId) return;
    try {
      const { meta } = await removeLabMaterial(activeExpId, materialId);
      setDetail((prev) => (prev ? { ...prev, meta } : prev));
      if (selectedMaterialId === materialId) {
        setSelectedMaterialId(meta.materials[0]?.id ?? null);
      }
      void refreshList(activeExpId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlanUpdated = (plan: LabPlan) => {
    setDetail((prev) => (prev ? { ...prev, plan } : prev));
  };

  const handleCiteToChat = useCallback((citation: Omit<LabCitationItem, "id">) => {
    setQueuedCitations((prev) => [
      ...prev,
      { ...citation, id: `cite-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    ]);
    setRightTab("chat");
  }, []);

  const handleJumpToTarget = useCallback((target: LabJumpTarget) => {
    if (target.attemptId) {
      setCenterTab("results");
      setFocusTarget({ ...target });
    }
  }, []);

  const handleRerunAttempt = useCallback(
    async (attempt: LabAttempt) => {
      if (!activeExpId) return;
      try {
        await runLabBatch(activeExpId, [attempt.planItemId]);
        void refreshDetail(activeExpId, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [activeExpId, refreshDetail],
  );

  const handleIterateAttempt = useCallback(
    async (attempt: LabAttempt) => {
      if (!detail) return;
      const srcItem = detail.plan.items.find((i) => i.id === attempt.planItemId);
      const nextItem = srcItem
        ? {
            ...srcItem,
            id: "",
            label: `${srcItem.label} (v2)`,
            enabled: true,
            overrides: { ...srcItem.overrides },
            createdAt: "",
            updatedAt: "",
          }
        : {
            id: "",
            label: `${attempt.label} (v2)`,
            enabled: true,
            prompt: attempt.effectiveConfig.prompt,
            overrides: {
              model: attempt.effectiveConfig.model,
              rolePresetSlug: attempt.effectiveConfig.rolePresetSlug,
              skill: attempt.effectiveConfig.skill,
              appContextFile: attempt.effectiveConfig.appContextFile,
              skillDirs: attempt.effectiveConfig.skillDirs,
              onlySkills: attempt.effectiveConfig.onlySkills,
            },
            createdAt: "",
            updatedAt: "",
          };
      try {
        const { plan: next } = await updateLabPlan(detail.meta.id, {
          expectedRevision: detail.plan.revision,
          items: [...detail.plan.items, nextItem],
        });
        setDetail((prev) => (prev ? { ...prev, plan: next } : prev));
        setCenterTab("plan");
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [detail],
  );

  const jumpToRow = (rowId: string) => {
    setCenterTab("materials");
    setHighlightedRow(rowId);
    const el = rowRefs.current.get(rowId);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const isoProfile = profiles.find((p) => p.id === "isolated");

  return (
    <div className="lab-root">
      <header className="lab-topbar">
        <div className="lab-topbar-left">
          <span className="lab-brand">
            <i className="ph ph-flask" aria-hidden="true" />
            Alt Theory Lab
          </span>
          {profiles.map((p) => (
            <span key={p.id} className="lab-profile-pill" title={p.dataDir}>
              <span className={`lab-dot ${p.online ? "online" : ""}`} />
              {p.label} {p.online ? "Online" : "Offline"}
            </span>
          ))}
        </div>
        <div className="lab-topbar-right">
          {isoProfile?.configDiffs && isoProfile.configDiffs.length > 0 ? (
            <span className="lab-profile-pill" title={isoProfile.configDiffs.join("\n")}>
              Config drift in Isolated
            </span>
          ) : null}
          <button
            type="button"
            className="lab-btn primary sm"
            onClick={() => setShowCreateBox((v) => !v)}
          >
            <i className="ph ph-plus" aria-hidden="true" /> New Lab
          </button>
        </div>
      </header>

      {error ? (
        <div style={{ padding: "8px 16px", background: "#fef2f2", color: "#991b1b", fontSize: 12.5 }}>
          {error}
          <button
            type="button"
            className="lab-btn ghost sm"
            style={{ marginLeft: 8 }}
            onClick={() => setError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="lab-body">
        {/* Left column: Experiment list & Materials */}
        <aside className="lab-col lab-left">
          <div className="lab-section-head">
            <span>Experiments ({experiments.length})</span>
            <button
              type="button"
              className="lab-btn ghost sm"
              onClick={() => void refreshList(activeExpId)}
              title="Refresh"
            >
              <i className="ph ph-arrows-clockwise" />
            </button>
          </div>
          {showCreateBox ? (
            <div style={{ padding: "10px 12px", borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
              <input
                className="lab-input"
                placeholder="Experiment title..."
                value={creatingTitle}
                onChange={(e) => setCreatingTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateExperiment();
                }}
                autoFocus
              />
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <button type="button" className="lab-btn primary sm" onClick={() => void handleCreateExperiment()}>
                  Create
                </button>
                <button type="button" className="lab-btn ghost sm" onClick={() => setShowCreateBox(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          <div className="lab-scroll" style={{ flex: "0 1 38%", borderBottom: "1px solid rgba(0,0,0,0.08)" }}>
            {experiments.length === 0 ? (
              <div className="lab-empty">No experiments yet. Click “New Lab” to start.</div>
            ) : (
              experiments.map((exp) => (
                <button
                  key={exp.id}
                  type="button"
                  className={`lab-exp-item ${exp.id === activeExpId ? "active" : ""}`}
                  onClick={() => setActiveExpId(exp.id)}
                >
                  <span className="lab-exp-title">{exp.title}</span>
                  <span className="lab-exp-meta">
                    {exp.materials.length} materials · {exp.itemCount} planned · {exp.attemptCount} runs
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="lab-section-head">
            <span>Materials ({detail?.meta.materials.length ?? 0})</span>
            {detail ? (
              <button type="button" className="lab-btn sm" onClick={() => setPickerOpen(true)}>
                <i className="ph ph-plus" /> Add
              </button>
            ) : null}
          </div>
          <div className="lab-scroll">
            {!detail ? (
              <div className="lab-empty">Select or create an experiment.</div>
            ) : detail.meta.materials.length === 0 ? (
              <div className="lab-empty">
                No conversations curated yet. Add one from Daily or Isolated, or paste an{" "}
                <code>alttheory://</code> link.
              </div>
            ) : (
              detail.meta.materials.map((mat) => (
                <div
                  key={mat.id}
                  className={`lab-exp-item ${mat.id === selectedMaterialId && centerTab === "materials" ? "active" : ""}`}
                  onClick={() => {
                    setSelectedMaterialId(mat.id);
                    setCenterTab("materials");
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span className={`lab-badge ${mat.profile}`}>{mat.profile}</span>
                    <button
                      type="button"
                      className="lab-btn ghost sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemoveMaterial(mat.id);
                      }}
                      title="Remove material"
                    >
                      <i className="ph ph-x" />
                    </button>
                  </div>
                  <span className="lab-exp-title">{mat.title || mat.sessionId}</span>
                  <span className="lab-exp-meta">
                    {mat.startPoints.length} start point{mat.startPoints.length === 1 ? "" : "s"}
                  </span>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Center column: Materials | Plan & Run | Results */}
        <main className="lab-col lab-center">
          {!detail ? (
            <div className="lab-empty" style={{ marginTop: 80 }}>
              Create or choose a Lab experiment on the left to inspect real conversations, configure runs, and compare outputs.
            </div>
          ) : loadingExp ? (
            <div className="lab-empty">Loading experiment…</div>
          ) : (
            <>
              <div className="lab-tabs">
                <button
                  type="button"
                  className={`lab-tab ${centerTab === "materials" ? "active" : ""}`}
                  onClick={() => setCenterTab("materials")}
                >
                  Materials ({detail.meta.materials.length})
                </button>
                <button
                  type="button"
                  className={`lab-tab ${centerTab === "plan" ? "active" : ""}`}
                  onClick={() => setCenterTab("plan")}
                >
                  Plan &amp; Run ({detail.plan.items.length})
                </button>
                <button
                  type="button"
                  className={`lab-tab ${centerTab === "results" ? "active" : ""}`}
                  onClick={() => setCenterTab("results")}
                >
                  Results ({detail.attempts.length})
                  {hasActiveAttempts ? " · Running" : ""}
                </button>
              </div>

              {centerTab === "plan" ? (
                <LabPlanView
                  detail={detail}
                  catalog={catalog}
                  runningCount={runningCount}
                  onPlanUpdated={handlePlanUpdated}
                  onBatchStarted={() => {
                    setCenterTab("results");
                    void refreshDetail(detail.meta.id, true);
                  }}
                  onError={setError}
                />
              ) : centerTab === "results" ? (
                <LabResultsView
                  detail={detail}
                  focusTarget={focusTarget}
                  onActiveAttemptChange={setActiveAttempt}
                  onCiteToChat={handleCiteToChat}
                  onRerunAttempt={(att) => void handleRerunAttempt(att)}
                  onIterateAttempt={(att) => void handleIterateAttempt(att)}
                />
              ) : !selectedMaterial ? (
                <div className="lab-transcript">
                  <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>{detail.meta.title}</h2>
                  <p style={{ color: "#55575c", margin: "0 0 16px" }}>
                    {detail.meta.description ||
                      "Curate real conversations from Daily or Isolated, mark candidate start points, or switch to Plan & Run to start a fresh task."}
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="lab-btn primary" onClick={() => setPickerOpen(true)}>
                      <i className="ph ph-plus" /> Add Conversations
                    </button>
                    <button type="button" className="lab-btn" onClick={() => setCenterTab("plan")}>
                      Go to Plan &amp; Run
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div
                    style={{
                      padding: "10px 16px",
                      borderBottom: "1px solid rgba(0,0,0,0.08)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className={`lab-badge ${selectedMaterial.profile}`}>{selectedMaterial.profile}</span>
                        <strong style={{ fontSize: 14.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {sessionRead?.title || selectedMaterial.title || selectedMaterial.sessionId}
                        </strong>
                      </div>
                      <div style={{ fontSize: 12, color: "#7a7d84", marginTop: 2 }}>
                        {selectedMaterial.sessionId} · {sessionRead?.totalRows ?? 0} messages
                        {sessionRead?.summary?.model
                          ? ` · ${sessionRead.summary.provider ? `${sessionRead.summary.provider}/` : ""}${sessionRead.summary.model}`
                          : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="lab-btn sm"
                      onClick={() => void openProfileSession(selectedMaterial.profile, selectedMaterial.sessionId)}
                    >
                      <i className="ph ph-arrow-square-out" /> Open in {selectedMaterial.profile === "daily" ? "Daily" : "Isolated"}
                    </button>
                  </div>

                  {sessionRead && sessionRead.marks.length > 0 ? (
                    <div className="lab-marks-strip">
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: "#55575c", alignSelf: "center" }}>
                        Marks ({sessionRead.marks.length}):
                      </span>
                      {sessionRead.marks.map((mark) => (
                        <button
                          key={mark.id}
                          type="button"
                          className="lab-mark-chip"
                          onClick={() => mark.rowId && jumpToRow(mark.rowId)}
                          title={mark.note || mark.quote || mark.excerpt || ""}
                        >
                          <i className="ph ph-bookmark-simple" />
                          {mark.label || mark.note?.slice(0, 32) || mark.rowId || "Mark"}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="lab-scroll">
                    {loadingSession ? (
                      <div className="lab-empty">Reading conversation from {selectedMaterial.profile}…</div>
                    ) : !sessionRead ? (
                      <div className="lab-empty">Conversation could not be read.</div>
                    ) : (
                      <div className="lab-transcript">
                        {sessionRead.rows.map((row) => {
                          const isUser = row.role === "user";
                          const isMarked = sessionRead.marks.some((m) => m.rowId === row.row);
                          return (
                            <div
                              key={row.row}
                              ref={(el) => {
                                if (el) rowRefs.current.set(row.row, el);
                                else rowRefs.current.delete(row.row);
                              }}
                              className={`lab-row ${isUser ? "user" : "assistant"} ${
                                highlightedRow === row.row ? "highlighted" : ""
                              }`}
                            >
                              <div className="lab-row-head">
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <strong>{isUser ? "User" : "Assistant"}</strong>
                                  <span style={{ opacity: 0.7 }}>{row.row}</span>
                                  {isMarked ? <span className="lab-badge">Marked</span> : null}
                                </div>
                                <div style={{ display: "flex", gap: 6 }}>
                                  {isUser ? (
                                    <button
                                      type="button"
                                      className="lab-btn sm"
                                      onClick={() => void handleAddStartPoint(row.row, "before_user")}
                                    >
                                      Retry from here
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="lab-btn ghost sm"
                                    onClick={() => void handleAddStartPoint(row.row, "after_row")}
                                  >
                                    Continue after
                                  </button>
                                  <button
                                    type="button"
                                    className="lab-btn ghost sm"
                                    onClick={() => {
                                      const sel = window.getSelection()?.toString().trim();
                                      handleCiteToChat({
                                        label: `${selectedMaterial.title?.slice(0, 22) || selectedMaterial.sessionId} · ${row.row}`,
                                        materialId: selectedMaterial.id,
                                        rowId: row.row,
                                        quote: sel || (row.fullText ?? row.text).slice(0, 280),
                                      });
                                    }}
                                    title="Cite this passage to the right-pane conversation"
                                  >
                                    <i className="ph ph-quotes" />
                                  </button>
                                </div>
                              </div>
                              <div className="lab-row-body">{row.fullText ?? row.text}</div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </main>

        {/* Right column: Live Alt Theory Conversation (default) + Start Points & Notes */}
        <aside className="lab-col lab-right">
          <div className="lab-section-head" style={{ padding: "6px 10px" }}>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className={`lab-btn sm ${rightTab === "chat" ? "primary" : "ghost"}`}
                onClick={() => setRightTab("chat")}
              >
                Chat
              </button>
              <button
                type="button"
                className={`lab-btn sm ${rightTab === "notes" ? "primary" : "ghost"}`}
                onClick={() => setRightTab("notes")}
              >
                Notes{selectedMaterial?.startPoints.length ? ` (${selectedMaterial.startPoints.length})` : ""}
              </button>
            </div>
            {detail ? (
              <button
                type="button"
                className="lab-btn ghost sm"
                onClick={() => void handleDeleteExperiment(detail.meta.id)}
                title="Delete experiment"
              >
                <i className="ph ph-trash" />
              </button>
            ) : null}
          </div>
          {rightTab === "chat" ? (
            <LabChatPane
              contextSnapshot={{
                experimentId: detail?.meta.id,
                experimentTitle: detail?.meta.title,
                planRevision: detail?.plan.revision,
                activeTab: centerTab,
                selectedMaterialLabel: selectedMaterial?.title || selectedMaterial?.sessionId,
                selectedAttemptId: centerTab === "results" ? activeAttempt?.attemptId : undefined,
                selectedAttemptLabel: centerTab === "results" ? activeAttempt?.label : undefined,
              }}
              queuedCitations={queuedCitations}
              onRemoveCitation={(id) => setQueuedCitations((prev) => prev.filter((c) => c.id !== id))}
              onClearCitations={() => setQueuedCitations([])}
              onJumpToTarget={handleJumpToTarget}
              onLabMutated={() => {
                if (activeExpId) void refreshDetail(activeExpId, true);
                void refreshList(activeExpId);
              }}
            />
          ) : (
            <div className="lab-scroll">
              {detail ? (
                <>
                  <div className="lab-card">
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "#55575c" }}>
                      Experiment Goal
                    </div>
                    <textarea
                      className="lab-textarea"
                      rows={3}
                      placeholder="What are you comparing or trying to improve?"
                      defaultValue={detail.meta.description ?? ""}
                      key={detail.meta.id}
                      onBlur={(e) => {
                        const nextDesc = e.target.value;
                        if (nextDesc !== (detail.meta.description ?? "")) {
                          void updateLabExperiment(detail.meta.id, { description: nextDesc }).then(({ meta }) =>
                            setDetail((prev) => (prev ? { ...prev, meta } : prev)),
                          );
                        }
                      }}
                    />
                  </div>

                  {selectedMaterial ? (
                    <div className="lab-card">
                      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: "#55575c" }}>
                        Candidate Start Points ({selectedMaterial.startPoints.length})
                      </div>
                      {selectedMaterial.startPoints.length === 0 ? (
                        <div style={{ fontSize: 12.5, color: "#7a7d84" }}>
                          Mark “Retry from here” or “Continue after” on any message in the transcript.
                        </div>
                      ) : (
                        selectedMaterial.startPoints.map((sp) => (
                          <div
                            key={sp.id}
                            style={{
                              padding: "7px 9px",
                              borderRadius: 7,
                              border: "1px solid rgba(0,0,0,0.08)",
                              marginBottom: 6,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 6,
                            }}
                          >
                            <button
                              type="button"
                              className="lab-btn ghost sm"
                              style={{ padding: 0, textAlign: "left" }}
                              onClick={() => sp.rowId && jumpToRow(sp.rowId)}
                            >
                              <span>{sp.label}</span>
                            </button>
                            <button
                              type="button"
                              className="lab-btn ghost sm"
                              onClick={() => void handleRemoveStartPoint(selectedMaterial.id, sp.id)}
                            >
                              <i className="ph ph-x" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="lab-empty">Select an experiment to view its notes and candidate start points.</div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Add Material Modal */}
      {pickerOpen ? (
        <div className="lab-modal-backdrop" onClick={() => setPickerOpen(false)}>
          <div className="lab-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lab-modal-head">
              <span>Add Conversations to Lab</span>
              <button type="button" className="lab-btn ghost sm" onClick={() => setPickerOpen(false)}>
                <i className="ph ph-x" />
              </button>
            </div>
            <div className="lab-modal-body">
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: "block", fontSize: 12, color: "#55575c", marginBottom: 4 }}>
                  Paste an Alt Theory link (optional)
                </label>
                <input
                  className="lab-input"
                  placeholder="alttheory://session/... or alttheory-lab://session/..."
                  value={pickerLink}
                  onChange={(e) => setPickerLink(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <select
                  className="lab-select"
                  style={{ width: 140 }}
                  value={pickerProfile}
                  onChange={(e) => setPickerProfile(e.target.value as LabProfileId | "all")}
                >
                  <option value="all">All Profiles</option>
                  <option value="daily">Daily</option>
                  <option value="isolated">Isolated</option>
                </select>
                <input
                  className="lab-input"
                  placeholder="Search conversations by title, folder, model, or ref…"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                />
              </div>

              <div style={{ maxHeight: 340, overflowY: "auto", border: "1px solid rgba(0,0,0,0.08)", borderRadius: 8 }}>
                {pickerSessions.length === 0 ? (
                  <div className="lab-empty">No matching conversations found.</div>
                ) : (
                  pickerSessions.map((sess) => {
                    const key = `${sess.profile}::${sess.sessionId}`;
                    const checked = pickerSelected.has(key);
                    return (
                      <label
                        key={key}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "8px 12px",
                          borderBottom: "1px solid rgba(0,0,0,0.05)",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setPickerSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            });
                          }}
                        />
                        <span className={`lab-badge ${sess.profile}`}>{sess.profile}</span>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {sess.title}
                          </div>
                          <div style={{ fontSize: 11.5, color: "#7a7d84" }}>
                            {sess.messageCount ?? 0} msgs · {sess.markCount} marks · {(sess.updatedAt ?? "").slice(0, 16)}
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
                <button type="button" className="lab-btn ghost" onClick={() => setPickerOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="lab-btn primary"
                  disabled={pickerSelected.size === 0 && !pickerLink.trim()}
                  onClick={() => void handleAddPickedMaterials()}
                >
                  Add {pickerSelected.size > 0 ? `(${pickerSelected.size})` : ""}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
