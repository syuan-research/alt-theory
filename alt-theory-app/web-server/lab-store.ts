/**
 * ExperimentService: shared file-backed store for Alt Theory Lab.
 *
 * Layout under ~/.alt-theory/experiments/<expId>/ (or ALT_THEORY_EXPERIMENTS_DIR):
 *   - experiment.json : title, description, curated materials & candidate start points
 *   - plan.json       : co-edited run arrangement with monotonic `revision` CAS lock
 *   - runs.jsonl      : append-only attempt lifecycle & boundary event log
 *
 * Isolated attempt workspaces live in a separate neutral directory
 * (~/.alt-theory/workspaces/work-<id>/) so tested agents never see
 * "experiments", "runs", or "attempt" in their working path.
 */

import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type {
  LabAttempt,
  LabBoundaryEvent,
  LabExperimentDetail,
  LabExperimentMeta,
  LabMaterialRef,
  LabPlan,
  LabPlanItem,
  LabRunBaseConfig,
  LabRunEvent,
  LabStartPoint,
} from "./lab-types.js";

export class PlanRevisionConflictError extends Error {
  readonly code = "PLAN_REVISION_CONFLICT";
  constructor(
    readonly expectedRevision: number,
    readonly current: LabPlan,
  ) {
    super(`Plan revision mismatch: expected ${expectedRevision}, current is ${current.revision}.`);
  }
}

export function defaultExperimentsDir(home: string = homedir()): string {
  return resolve(process.env.ALT_THEORY_EXPERIMENTS_DIR || join(home, ".alt-theory", "experiments"));
}

function shortId(prefix: string): string {
  return `${prefix}-${randomBytes(4).toString("hex")}`;
}

function makeExperimentId(title: string): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  const rand = randomBytes(2).toString("hex");
  return slug ? `${stamp}-${slug}-${rand}` : `${stamp}-exp-${rand}`;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf-8");
  renameSync(tmp, filePath);
}

function defaultPlan(): LabPlan {
  return {
    schemaVersion: 1,
    revision: 1,
    updatedAt: new Date().toISOString(),
    base: {
      profile: "isolated",
      permissionMode: "scoped-auto",
      workspaceMode: "isolated",
      concurrency: 2,
    },
    items: [],
  };
}

const VALID_EXP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export class ExperimentService {
  readonly rootDir: string;
  private writeChains = new Map<string, Promise<unknown>>();

  constructor(rootDir?: string) {
    this.rootDir = resolve(rootDir ?? defaultExperimentsDir());
    mkdirSync(this.rootDir, { recursive: true });
  }

  private assertExpId(expId: string): string {
    if (!VALID_EXP_ID.test(expId)) throw new Error(`Invalid experiment ID: ${expId}`);
    return expId;
  }

  expDir(expId: string): string {
    return join(this.rootDir, this.assertExpId(expId));
  }

  /**
   * Neutral per-run working directory outside ~/.alt-theory/experiments/ so
   * the tested agent never encounters "experiments", "runs", or "attempt" in
   * its cwd or file paths.
   */
  attemptWorkspaceDir(_expId: string, attemptId: string): string {
    if (!VALID_EXP_ID.test(attemptId)) throw new Error(`Invalid attempt ID: ${attemptId}`);
    const suffix = attemptId.replace(/^att-/, "");
    const neutralRoot = resolve(
      process.env.ALT_THEORY_WORKSPACES_DIR || join(dirname(this.rootDir), "workspaces"),
    );
    return join(neutralRoot, `work-${suffix}`);
  }

  /** Serialize mutations per experiment to avoid intra-process races. */
  private serialize<T>(expId: string, fn: () => T | Promise<T>): Promise<T> {
    const prev = this.writeChains.get(expId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    const tail = settled.finally(() => {
      if (this.writeChains.get(expId) === tail) this.writeChains.delete(expId);
    });
    this.writeChains.set(expId, tail);
    return next;
  }

  listExperiments(): Array<LabExperimentMeta & { itemCount: number; attemptCount: number }> {
    if (!existsSync(this.rootDir)) return [];
    const results: Array<LabExperimentMeta & { itemCount: number; attemptCount: number }> = [];
    for (const entry of readdirSync(this.rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !VALID_EXP_ID.test(entry.name)) continue;
      const metaPath = join(this.rootDir, entry.name, "experiment.json");
      if (!existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf-8")) as LabExperimentMeta;
        const plan = this.readPlan(entry.name);
        const attempts = this.readAttempts(entry.name);
        results.push({
          ...meta,
          itemCount: plan.items.length,
          attemptCount: attempts.length,
        });
      } catch {
        // skip corrupted directory
      }
    }
    results.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    return results;
  }

  /** Find an experiment by exact ID or case-insensitive title match. */
  findExperiment(idOrQuery: string): LabExperimentMeta | null {
    const trimmed = idOrQuery.trim();
    if (!trimmed) return null;
    if (VALID_EXP_ID.test(trimmed)) {
      const direct = this.readMeta(trimmed);
      if (direct) return direct;
    }
    const lower = trimmed.toLowerCase();
    const all = this.listExperiments();
    return (
      all.find((e) => e.title.toLowerCase() === lower) ??
      all.find((e) => e.title.toLowerCase().includes(lower) || e.id.toLowerCase().includes(lower)) ??
      null
    );
  }

  readMeta(expId: string): LabExperimentMeta | null {
    const file = join(this.expDir(expId), "experiment.json");
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf-8")) as LabExperimentMeta;
  }

  readPlan(expId: string): LabPlan {
    const file = join(this.expDir(expId), "plan.json");
    if (!existsSync(file)) return defaultPlan();
    return JSON.parse(readFileSync(file, "utf-8")) as LabPlan;
  }

  readAttempts(expId: string): LabAttempt[] {
    const file = join(this.expDir(expId), "runs.jsonl");
    if (!existsSync(file)) return [];
    const byId = new Map<string, LabAttempt>();
    const order: string[] = [];
    const lines = readFileSync(file, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      let ev: LabRunEvent;
      try {
        ev = JSON.parse(line) as LabRunEvent;
      } catch {
        continue;
      }
      if (ev.type === "attempt_started") {
        if (!byId.has(ev.attempt.attemptId)) order.push(ev.attempt.attemptId);
        byId.set(ev.attempt.attemptId, {
          ...ev.attempt,
          artifacts: ev.attempt.artifacts ?? [],
          boundaryEvents: ev.attempt.boundaryEvents ?? [],
        });
      } else if (ev.type === "attempt_updated") {
        const cur = byId.get(ev.attemptId);
        if (cur) {
          byId.set(ev.attemptId, {
            ...cur,
            ...ev.patch,
            artifacts: ev.patch.artifacts ?? cur.artifacts,
          });
        }
      } else if (ev.type === "attempt_boundary_event") {
        const cur = byId.get(ev.attemptId);
        if (cur) {
          cur.boundaryEvents = [...cur.boundaryEvents, ev.event];
        }
      }
    }
    return order.map((id) => byId.get(id)!).filter(Boolean);
  }

  getExperiment(expId: string): LabExperimentDetail | null {
    const meta = this.readMeta(expId);
    if (!meta) return null;
    return {
      meta,
      plan: this.readPlan(expId),
      attempts: this.readAttempts(expId),
    };
  }

  createExperiment(input: {
    title?: string;
    description?: string;
    materials?: Array<Omit<LabMaterialRef, "id" | "addedAt" | "startPoints"> & { startPoints?: LabStartPoint[] }>;
  } = {}): LabExperimentDetail {
    const now = new Date().toISOString();
    const title = (input.title || "").trim() || `Untitled Lab ${now.slice(5, 16).replace("T", " ")}`;
    const id = makeExperimentId(title);
    const dir = this.expDir(id);
    mkdirSync(dir, { recursive: true });

    const materials: LabMaterialRef[] = (input.materials ?? []).map((m) => ({
      id: shortId("mat"),
      profile: m.profile,
      sessionId: m.sessionId,
      title: m.title,
      projectName: m.projectName,
      note: m.note,
      addedAt: now,
      startPoints: m.startPoints ?? [],
    }));

    const meta: LabExperimentMeta = {
      schemaVersion: 1,
      id,
      title,
      description: input.description ?? "",
      createdAt: now,
      updatedAt: now,
      materials,
    };
    const plan = defaultPlan();
    writeJsonAtomic(join(dir, "experiment.json"), meta);
    writeJsonAtomic(join(dir, "plan.json"), plan);
    return { meta, plan, attempts: [] };
  }

  updateMeta(
    expId: string,
    patch: { title?: string; description?: string },
  ): Promise<LabExperimentMeta> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const updated: LabExperimentMeta = {
        ...meta,
        ...(patch.title !== undefined ? { title: patch.title.trim() || meta.title } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        updatedAt: new Date().toISOString(),
      };
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), updated);
      return updated;
    });
  }

  deleteExperiment(expId: string): Promise<boolean> {
    return this.serialize(expId, () => {
      const dir = this.expDir(expId);
      if (!existsSync(dir)) return false;
      rmSync(dir, { recursive: true, force: true });
      return true;
    });
  }

  addMaterials(
    expId: string,
    inputs: Array<{
      profile: LabMaterialRef["profile"];
      sessionId: string;
      title?: string;
      projectName?: string;
      note?: string;
      initialStartPoint?: Omit<LabStartPoint, "id" | "createdAt" | "updatedAt">;
    }>,
  ): Promise<{ meta: LabExperimentMeta; added: LabMaterialRef[] }> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const now = new Date().toISOString();
      const added: LabMaterialRef[] = [];
      for (const item of inputs) {
        const existing = meta.materials.find(
          (m) => m.profile === item.profile && m.sessionId === item.sessionId,
        );
        if (existing) {
          if (item.initialStartPoint) {
            existing.startPoints.push({
              ...item.initialStartPoint,
              id: shortId("sp"),
              createdAt: now,
              updatedAt: now,
            });
          }
          if (item.note && !existing.note) existing.note = item.note;
          added.push(existing);
          continue;
        }
        const created: LabMaterialRef = {
          id: shortId("mat"),
          profile: item.profile,
          sessionId: item.sessionId,
          title: item.title,
          projectName: item.projectName,
          note: item.note,
          addedAt: now,
          startPoints: item.initialStartPoint
            ? [{ ...item.initialStartPoint, id: shortId("sp"), createdAt: now, updatedAt: now }]
            : [],
        };
        meta.materials.push(created);
        added.push(created);
      }
      meta.updatedAt = now;
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return { meta, added };
    });
  }

  removeMaterial(expId: string, materialId: string): Promise<LabExperimentMeta> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      meta.materials = meta.materials.filter((m) => m.id !== materialId);
      meta.updatedAt = new Date().toISOString();
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return meta;
    });
  }

  addStartPoint(
    expId: string,
    materialId: string,
    input: Omit<LabStartPoint, "id" | "createdAt" | "updatedAt">,
  ): Promise<{ meta: LabExperimentMeta; startPoint: LabStartPoint }> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const material = meta.materials.find((m) => m.id === materialId);
      if (!material) throw new Error(`Unknown material: ${materialId}`);
      const now = new Date().toISOString();
      const sp: LabStartPoint = {
        ...input,
        id: shortId("sp"),
        createdAt: now,
        updatedAt: now,
      };
      material.startPoints.push(sp);
      meta.updatedAt = now;
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return { meta, startPoint: sp };
    });
  }

  updateStartPoint(
    expId: string,
    materialId: string,
    startPointId: string,
    patch: Partial<Omit<LabStartPoint, "id" | "createdAt">>,
  ): Promise<{ meta: LabExperimentMeta; startPoint: LabStartPoint }> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const material = meta.materials.find((m) => m.id === materialId);
      if (!material) throw new Error(`Unknown material: ${materialId}`);
      const sp = material.startPoints.find((s) => s.id === startPointId);
      if (!sp) throw new Error(`Unknown start point: ${startPointId}`);
      const now = new Date().toISOString();
      Object.assign(sp, patch, { updatedAt: now });
      meta.updatedAt = now;
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return { meta, startPoint: sp };
    });
  }

  removeStartPoint(expId: string, materialId: string, startPointId: string): Promise<LabExperimentMeta> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const material = meta.materials.find((m) => m.id === materialId);
      if (!material) throw new Error(`Unknown material: ${materialId}`);
      material.startPoints = material.startPoints.filter((s) => s.id !== startPointId);
      meta.updatedAt = new Date().toISOString();
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return meta;
    });
  }

  /**
   * Update plan.json with optimistic concurrency control (CAS on `expectedRevision`).
   * If `expectedRevision` is provided and does not match the current revision,
   * throws PlanRevisionConflictError carrying the latest plan so callers never
   * silently restore items deleted by the user.
   */
  updatePlan(
    expId: string,
    input: {
      expectedRevision?: number;
      base?: Partial<LabRunBaseConfig>;
      items?: LabPlanItem[];
    },
  ): Promise<LabPlan> {
    return this.serialize(expId, () => {
      const meta = this.readMeta(expId);
      if (!meta) throw new Error(`Unknown experiment: ${expId}`);
      const current = this.readPlan(expId);
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
        throw new PlanRevisionConflictError(input.expectedRevision, current);
      }
      const now = new Date().toISOString();
      const next: LabPlan = {
        schemaVersion: 1,
        revision: current.revision + 1,
        updatedAt: now,
        base: input.base ? { ...current.base, ...input.base } : current.base,
        items: input.items !== undefined
          ? input.items.map((item) => ({
              ...item,
              id: item.id || shortId("item"),
              createdAt: item.createdAt || now,
              updatedAt: now,
            }))
          : current.items,
      };
      writeJsonAtomic(join(this.expDir(expId), "plan.json"), next);
      meta.updatedAt = now;
      writeJsonAtomic(join(this.expDir(expId), "experiment.json"), meta);
      return next;
    });
  }

  appendRunEvent(expId: string, event: LabRunEvent): Promise<void> {
    return this.serialize(expId, () => {
      const dir = this.expDir(expId);
      if (!existsSync(dir)) throw new Error(`Unknown experiment: ${expId}`);
      appendFileSync(join(dir, "runs.jsonl"), JSON.stringify(event) + "\n", "utf-8");
    });
  }

  recordAttemptStarted(expId: string, attempt: LabAttempt): Promise<void> {
    return this.appendRunEvent(expId, {
      type: "attempt_started",
      timestamp: new Date().toISOString(),
      attempt,
    });
  }

  recordAttemptUpdated(
    expId: string,
    attemptId: string,
    patch: Extract<LabRunEvent, { type: "attempt_updated" }>["patch"],
  ): Promise<void> {
    return this.appendRunEvent(expId, {
      type: "attempt_updated",
      timestamp: new Date().toISOString(),
      attemptId,
      patch,
    });
  }

  recordBoundaryEvent(expId: string, attemptId: string, event: LabBoundaryEvent): Promise<void> {
    return this.appendRunEvent(expId, {
      type: "attempt_boundary_event",
      timestamp: new Date().toISOString(),
      attemptId,
      event,
    });
  }
}
