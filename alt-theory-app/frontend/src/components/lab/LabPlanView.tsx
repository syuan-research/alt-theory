/**
 * Stage 2: Base + Overrides Plan Builder, Derived Context Editor, and Batch Execution Controls.
 */

import { useState } from "react";
import {
  fetchProfileSessionDetail,
  runLabBatch,
  stopLabBatch,
  updateLabPlan,
  type LabCatalog,
  type LabDerivedContext,
  type LabDerivedMessage,
  type LabExperimentDetail,
  type LabPermissionMode,
  type LabPlan,
  type LabPlanItem,
  type LabProfileId,
  type LabRunBaseConfig,
  type LabWorkspaceMode,
} from "@/api/lab";

interface LabPlanViewProps {
  detail: LabExperimentDetail;
  catalog: LabCatalog;
  runningCount: number;
  onPlanUpdated: (plan: LabPlan) => void;
  onBatchStarted: () => void;
  onError: (msg: string) => void;
}

function modelKey(m?: { provider: string; modelId: string } | null): string {
  return m ? `${m.provider}/${m.modelId}` : "";
}

function parseModelKey(raw: string): { provider: string; modelId: string } | null {
  const idx = raw.indexOf("/");
  if (idx <= 0) return null;
  return { provider: raw.slice(0, idx), modelId: raw.slice(idx + 1) };
}

export function LabPlanView({
  detail,
  catalog,
  runningCount,
  onPlanUpdated,
  onBatchStarted,
  onError,
}: LabPlanViewProps) {
  const { meta, plan } = detail;
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [editingDerivedItemId, setEditingDerivedItemId] = useState<string | null>(null);
  const [derivedDraft, setDerivedDraft] = useState<LabDerivedContext | null>(null);
  const [loadingSourceForEdit, setLoadingSourceForEdit] = useState(false);

  const commitPlan = async (patch: { base?: Partial<LabRunBaseConfig>; items?: LabPlanItem[] }) => {
    setSaving(true);
    try {
      const { plan: next } = await updateLabPlan(meta.id, {
        expectedRevision: plan.revision,
        ...patch,
      });
      onPlanUpdated(next);
    } catch (err) {
      const e = err as Error & { code?: string; current?: LabPlan };
      if (e.code === "PLAN_REVISION_CONFLICT" && e.current) {
        onPlanUpdated(e.current);
        onError("The plan was updated elsewhere (e.g. by an agent). Refreshed to the latest revision — please re-apply your edit.");
      } else {
        onError(e.message || String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddBlankCondition = () => {
    const idx = plan.items.length + 1;
    const item: LabPlanItem = {
      id: "",
      label: `Condition ${idx}`,
      enabled: true,
      prompt: "",
      overrides: {},
      createdAt: "",
      updatedAt: "",
    };
    void commitPlan({ items: [...plan.items, item] });
  };

  const handleAddFromStartPoint = (materialId: string, startPointId: string) => {
    const mat = meta.materials.find((m) => m.id === materialId);
    const sp = mat?.startPoints.find((s) => s.id === startPointId);
    if (!mat || !sp) return;
    const item: LabPlanItem = {
      id: "",
      label: `${mat.title?.slice(0, 28) || mat.sessionId} · ${sp.label || sp.rowId || "fork"}`,
      enabled: true,
      materialId,
      startPointId,
      derivedContext: sp.derivedContext,
      overrides: {},
      createdAt: "",
      updatedAt: "",
    };
    void commitPlan({ items: [...plan.items, item] });
  };

  const handleDuplicateItem = (item: LabPlanItem) => {
    const copy: LabPlanItem = {
      ...item,
      id: "",
      label: `${item.label} (copy)`,
      overrides: { ...item.overrides },
      createdAt: "",
      updatedAt: "",
    };
    void commitPlan({ items: [...plan.items, copy] });
  };

  const handleUpdateItem = (itemId: string, updater: (it: LabPlanItem) => LabPlanItem) => {
    const next = plan.items.map((it) => (it.id === itemId ? updater(it) : it));
    void commitPlan({ items: next });
  };

  const handleRemoveItem = (itemId: string) => {
    void commitPlan({ items: plan.items.filter((it) => it.id !== itemId) });
  };

  const openDerivedEditor = async (item: LabPlanItem) => {
    setEditingDerivedItemId(item.id);
    if (item.derivedContext) {
      setDerivedDraft({
        ...item.derivedContext,
        priorMessages: [...(item.derivedContext.priorMessages ?? [])],
      });
      return;
    }
    // Load real source conversation messages up to the start point so user can lightly edit or rewrite
    const mat = item.materialId ? meta.materials.find((m) => m.id === item.materialId) : undefined;
    const sp = mat && item.startPointId ? mat.startPoints.find((s) => s.id === item.startPointId) : undefined;
    if (mat && sp?.rowId) {
      setLoadingSourceForEdit(true);
      try {
        const read = await fetchProfileSessionDetail(mat.profile, mat.sessionId, { full: true });
        const idx = read.rows.findIndex((r) => r.row === sp.rowId);
        const priorRows = idx >= 0 ? (sp.mode === "before_user" ? read.rows.slice(0, idx) : read.rows.slice(0, idx + 1)) : [];
        const priorMessages: LabDerivedMessage[] = priorRows.map((r, i) => ({
          id: `dm-${i}`,
          role: r.role === "user" ? "user" : "assistant",
          content: r.fullText ?? r.text,
          sourceRowId: r.row,
        }));
        const trigger =
          item.prompt ||
          (sp.mode === "before_user" && idx >= 0 ? read.rows[idx].fullText ?? read.rows[idx].text : plan.base.prompt || "");
        setDerivedDraft({
          kind: "edited_context",
          priorMessages,
          prompt: trigger,
          inspirationNote: `Derived from [${mat.profile}] ${mat.title || mat.sessionId} @ ${sp.rowId}`,
        });
      } catch (err) {
        onError(err instanceof Error ? err.message : String(err));
        setDerivedDraft({ kind: "edited_context", priorMessages: [], prompt: item.prompt || plan.base.prompt || "" });
      } finally {
        setLoadingSourceForEdit(false);
      }
      return;
    }
    setDerivedDraft({
      kind: "edited_context",
      priorMessages: [],
      prompt: item.prompt || plan.base.prompt || "",
    });
  };

  const saveDerivedDraft = () => {
    if (!editingDerivedItemId || !derivedDraft) return;
    handleUpdateItem(editingDerivedItemId, (it) => ({
      ...it,
      derivedContext: derivedDraft,
      prompt: derivedDraft.prompt,
    }));
    setEditingDerivedItemId(null);
    setDerivedDraft(null);
  };

  const handleRunAll = async (itemIds?: string[]) => {
    setRunning(true);
    try {
      await runLabBatch(meta.id, itemIds);
      onBatchStarted();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleStop = async () => {
    try {
      await stopLabBatch(meta.id);
      onBatchStarted();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const allStartPoints = meta.materials.flatMap((m) =>
    m.startPoints.map((sp) => ({ material: m, startPoint: sp })),
  );

  return (
    <div className="lab-scroll">
      <div style={{ maxWidth: 880, margin: "0 auto", paddingBottom: 48 }}>
        {/* Action Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div>
            <strong style={{ fontSize: 15 }}>Run Arrangement</strong>
            <span style={{ marginLeft: 8, fontSize: 12, color: "#7a7d84" }}>
              Plan rev {plan.revision} {saving ? "· Saving…" : ""}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {runningCount > 0 ? (
              <button type="button" className="lab-btn" onClick={() => void handleStop()}>
                <i className="ph ph-stop" /> Stop ({runningCount} running)
              </button>
            ) : null}
            <button
              type="button"
              className="lab-btn primary"
              disabled={running || plan.items.filter((i) => i.enabled !== false).length === 0}
              onClick={() => void handleRunAll()}
            >
              <i className="ph ph-play" /> Run Enabled ({plan.items.filter((i) => i.enabled !== false).length})
            </button>
          </div>
        </div>

        {/* Base Configuration Card */}
        <div className="lab-card">
          <div style={{ fontSize: 12, fontWeight: 600, color: "#55575c", marginBottom: 10 }}>
            BASE DEFAULTS (inherited by all conditions unless overridden)
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8, marginBottom: 10 }}>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Profile</label>
              <select
                className="lab-select"
                value={plan.base.profile}
                onChange={(e) => void commitPlan({ base: { profile: e.target.value as LabProfileId } })}
              >
                <option value="isolated">Isolated (recommended)</option>
                <option value="daily">Daily</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Model</label>
              <select
                className="lab-select"
                value={modelKey(plan.base.model)}
                onChange={(e) => void commitPlan({ base: { model: parseModelKey(e.target.value) } })}
              >
                <option value="">Profile default</option>
                {catalog.models.map((m) => (
                  <option key={m.label} value={m.label}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Role</label>
              <select
                className="lab-select"
                value={plan.base.rolePresetSlug ?? ""}
                onChange={(e) => void commitPlan({ base: { rolePresetSlug: e.target.value || null } })}
              >
                <option value="">Default role</option>
                {catalog.roles.map((r) => (
                  <option key={r.slug} value={r.slug}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Skill</label>
              <select
                className="lab-select"
                value={plan.base.skill ?? ""}
                onChange={(e) => void commitPlan({ base: { skill: e.target.value || null } })}
              >
                <option value="">None</option>
                {catalog.skills.map((s) => (
                  <option key={`${s.source}:${s.name}`} value={s.name}>
                    {s.name} ({s.source})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Permissions</label>
              <select
                className="lab-select"
                value={plan.base.permissionMode}
                onChange={(e) => void commitPlan({ base: { permissionMode: e.target.value as LabPermissionMode } })}
              >
                <option value="scoped-auto">Scoped Auto (isolated writes, no popups)</option>
                <option value="smart-approval">Smart Approval</option>
                <option value="ask">Ask</option>
                <option value="full-access">Full Access</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Workspace</label>
              <select
                className="lab-select"
                value={plan.base.workspaceMode}
                onChange={(e) => void commitPlan({ base: { workspaceMode: e.target.value as LabWorkspaceMode } })}
              >
                <option value="isolated">Isolated per attempt</option>
                <option value="project-in-place">Project in place</option>
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>Concurrency</label>
              <input
                type="number"
                min={1}
                max={6}
                className="lab-input"
                value={plan.base.concurrency ?? 2}
                onChange={(e) =>
                  void commitPlan({ base: { concurrency: Math.max(1, Math.min(6, Number(e.target.value) || 2)) } })
                }
              />
            </div>
          </div>
          <div>
            <label style={{ display: "block", fontSize: 11.5, color: "#55575c", marginBottom: 3 }}>
              Base Prompt (for blank tasks or shared follow-up)
            </label>
            <textarea
              className="lab-textarea"
              rows={3}
              placeholder="Write a task prompt to run from scratch, or leave empty when each condition has its own prompt / start point…"
              defaultValue={plan.base.prompt ?? ""}
              key={`${meta.id}-base-prompt-${plan.revision}`}
              onBlur={(e) => {
                if (e.target.value !== (plan.base.prompt ?? "")) {
                  void commitPlan({ base: { prompt: e.target.value } });
                }
              }}
            />
          </div>
        </div>

        {/* Add Condition Bar */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <button type="button" className="lab-btn" onClick={handleAddBlankCondition}>
            <i className="ph ph-plus" /> Add Condition
          </button>
          {allStartPoints.length > 0 ? (
            <select
              className="lab-select"
              style={{ width: "auto", maxWidth: 360 }}
              value=""
              onChange={(e) => {
                const [matId, spId] = e.target.value.split("::");
                if (matId && spId) handleAddFromStartPoint(matId, spId);
              }}
            >
              <option value="">+ Add from Material Start Point…</option>
              {allStartPoints.map(({ material, startPoint }) => (
                <option key={`${material.id}::${startPoint.id}`} value={`${material.id}::${startPoint.id}`}>
                  [{material.profile}] {material.title?.slice(0, 26) || material.sessionId} → {startPoint.label || startPoint.rowId}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        {/* Condition Cards */}
        {plan.items.length === 0 ? (
          <div className="lab-empty">
            No conditions yet. Add a blank condition or pick a start point from your curated materials.
          </div>
        ) : (
          plan.items.map((item) => (
            <div key={item.id} className="lab-card" style={{ opacity: item.enabled === false ? 0.6 : 1 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={item.enabled !== false}
                    onChange={(e) => handleUpdateItem(item.id, (it) => ({ ...it, enabled: e.target.checked }))}
                  />
                  <input
                    className="lab-input"
                    style={{ fontWeight: 500, maxWidth: 320 }}
                    defaultValue={item.label}
                    key={`${item.id}-label-${plan.revision}`}
                    onBlur={(e) => {
                      if (e.target.value.trim() && e.target.value !== item.label) {
                        handleUpdateItem(item.id, (it) => ({ ...it, label: e.target.value.trim() }));
                      }
                    }}
                  />
                  {item.derivedContext ? (
                    <span className="lab-badge">
                      {item.derivedContext.kind === "edited_context" ? "Edited context" : item.derivedContext.kind}
                    </span>
                  ) : item.materialId ? (
                    <span className="lab-badge">Fork</span>
                  ) : (
                    <span className="lab-badge">Blank</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="lab-btn sm" onClick={() => void openDerivedEditor(item)}>
                    Edit Context
                  </button>
                  <button
                    type="button"
                    className="lab-btn sm"
                    onClick={() => void handleRunAll([item.id])}
                    title="Run only this condition"
                  >
                    <i className="ph ph-play" />
                  </button>
                  <button
                    type="button"
                    className="lab-btn ghost sm"
                    onClick={() => handleDuplicateItem(item)}
                    title="Duplicate condition"
                  >
                    <i className="ph ph-copy" />
                  </button>
                  <button
                    type="button"
                    className="lab-btn ghost sm"
                    onClick={() => handleRemoveItem(item.id)}
                    title="Delete condition"
                  >
                    <i className="ph ph-trash" />
                  </button>
                </div>
              </div>

              {/* Overrides Row */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8, marginBottom: 8 }}>
                <select
                  className="lab-select"
                  value={modelKey(item.overrides?.model)}
                  onChange={(e) =>
                    handleUpdateItem(item.id, (it) => ({
                      ...it,
                      overrides: { ...it.overrides, model: parseModelKey(e.target.value) },
                    }))
                  }
                >
                  <option value="">Model: Inherit base</option>
                  {catalog.models.map((m) => (
                    <option key={m.label} value={m.label}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  className="lab-select"
                  value={item.overrides?.rolePresetSlug ?? ""}
                  onChange={(e) =>
                    handleUpdateItem(item.id, (it) => ({
                      ...it,
                      overrides: { ...it.overrides, rolePresetSlug: e.target.value || undefined },
                    }))
                  }
                >
                  <option value="">Role: Inherit base</option>
                  {catalog.roles.map((r) => (
                    <option key={r.slug} value={r.slug}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <select
                  className="lab-select"
                  value={item.overrides?.skill ?? ""}
                  onChange={(e) =>
                    handleUpdateItem(item.id, (it) => ({
                      ...it,
                      overrides: { ...it.overrides, skill: e.target.value || undefined },
                    }))
                  }
                >
                  <option value="">Skill: Inherit base</option>
                  {catalog.skills.map((s) => (
                    <option key={`${s.source}:${s.name}`} value={s.name}>
                      {s.name} ({s.source})
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                className="lab-textarea"
                rows={2}
                placeholder="Optional prompt override for this condition (inherits Base Prompt or start point when empty)…"
                defaultValue={item.prompt ?? ""}
                key={`${item.id}-prompt-${plan.revision}`}
                onBlur={(e) => {
                  if (e.target.value !== (item.prompt ?? "")) {
                    handleUpdateItem(item.id, (it) => ({ ...it, prompt: e.target.value }));
                  }
                }}
              />
            </div>
          ))
        )}
      </div>

      {/* Derived Context Editor Modal */}
      {editingDerivedItemId && derivedDraft ? (
        <div className="lab-modal-backdrop" onClick={() => setEditingDerivedItemId(null)}>
          <div className="lab-modal" style={{ width: "min(780px, 94vw)" }} onClick={(e) => e.stopPropagation()}>
            <div className="lab-modal-head">
              <span>Edit Derived Context</span>
              <button type="button" className="lab-btn ghost sm" onClick={() => setEditingDerivedItemId(null)}>
                <i className="ph ph-x" />
              </button>
            </div>
            <div className="lab-modal-body">
              {derivedDraft.inspirationNote ? (
                <div style={{ fontSize: 12, color: "#55575c", marginBottom: 10 }}>
                  {derivedDraft.inspirationNote}
                </div>
              ) : null}
              {loadingSourceForEdit ? (
                <div className="lab-empty">Loading source turns…</div>
              ) : (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                    <strong style={{ fontSize: 12.5 }}>Prior Turns ({derivedDraft.priorMessages?.length ?? 0})</strong>
                    <button
                      type="button"
                      className="lab-btn sm"
                      onClick={() =>
                        setDerivedDraft((d) =>
                          d
                            ? {
                                ...d,
                                priorMessages: [
                                  ...(d.priorMessages ?? []),
                                  { id: `dm-${Date.now()}`, role: "user", content: "", edited: true },
                                ],
                              }
                            : d,
                        )
                      }
                    >
                      + Add Turn
                    </button>
                  </div>
                  {(derivedDraft.priorMessages ?? []).map((msg, idx) => (
                    <div key={msg.id} className="lab-card" style={{ padding: 10 }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                        <select
                          className="lab-select"
                          style={{ width: 130 }}
                          value={msg.role}
                          onChange={(e) =>
                            setDerivedDraft((d) =>
                              d
                                ? {
                                    ...d,
                                    priorMessages: (d.priorMessages ?? []).map((m, i) =>
                                      i === idx ? { ...m, role: e.target.value as LabDerivedMessage["role"], edited: true } : m,
                                    ),
                                  }
                                : d,
                            )
                          }
                        >
                          <option value="user">User</option>
                          <option value="assistant">Assistant</option>
                        </select>
                        <button
                          type="button"
                          className="lab-btn ghost sm"
                          onClick={() =>
                            setDerivedDraft((d) =>
                              d ? { ...d, priorMessages: (d.priorMessages ?? []).filter((_, i) => i !== idx) } : d,
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                      <textarea
                        className="lab-textarea"
                        rows={3}
                        value={msg.content}
                        onChange={(e) =>
                          setDerivedDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  priorMessages: (d.priorMessages ?? []).map((m, i) =>
                                    i === idx ? { ...m, content: e.target.value, edited: true } : m,
                                  ),
                                }
                              : d,
                          )
                        }
                      />
                    </div>
                  ))}
                  <div style={{ marginTop: 12 }}>
                    <strong style={{ display: "block", fontSize: 12.5, marginBottom: 4 }}>Triggering User Prompt</strong>
                    <textarea
                      className="lab-textarea"
                      rows={4}
                      value={derivedDraft.prompt}
                      onChange={(e) => setDerivedDraft((d) => (d ? { ...d, prompt: e.target.value } : d))}
                    />
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
                    <button type="button" className="lab-btn ghost" onClick={() => setEditingDerivedItemId(null)}>
                      Cancel
                    </button>
                    <button type="button" className="lab-btn primary" onClick={saveDerivedDraft}>
                      Save Derived Context
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
