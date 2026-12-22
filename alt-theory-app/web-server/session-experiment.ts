import { cpSync, existsSync, readFileSync, statSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { basename, join, resolve, sep } from "path";
import type { AltTheorySkillSelection, AssemblyManifest } from "../core/alt-theory-core.js";
import { writeJsonAtomic } from "../core/data-dir.js";
import {
  APP_CONTEXT_META_NAME,
  APP_CONTEXT_SNAPSHOT_NAME,
  SKILL_SELECTION_FILE,
  SKILL_SNAPSHOTS_DIR,
  hasSkillSelectionInput,
  type AppContextFileMeta,
  type OnlySkillSource,
  type SessionSkillSelectionInput,
  type SessionSkillSelectionPlan,
  type SkillDirSnapshotRef,
} from "../shared/experiment-assets.js";

const EXCLUDED_SKILL_ENTRIES = new Set([
  "node_modules", ".git", "__pycache__", ".cache", ".pytest_cache",
  ".mypy_cache", ".DS_Store", "Thumbs.db",
]);

export interface AppContextSnapshot {
  path: string;
  displayName: string;
  originPath: string | null;
}

export function readAppContextSnapshot(recordsDir: string): AppContextSnapshot | null {
  const path = join(recordsDir, APP_CONTEXT_SNAPSHOT_NAME);
  if (!existsSync(path)) return null;
  const metaPath = join(recordsDir, APP_CONTEXT_META_NAME);
  let meta: Partial<AppContextFileMeta> | null = null;
  if (existsSync(metaPath)) {
    try {
      meta = JSON.parse(readFileSync(metaPath, "utf8")) as Partial<AppContextFileMeta>;
    } catch {
      meta = null;
    }
  }
  return {
    path,
    displayName: typeof meta?.displayName === "string" && meta.displayName ? meta.displayName : APP_CONTEXT_SNAPSHOT_NAME,
    originPath: typeof meta?.originPath === "string" ? meta.originPath : null,
  };
}

export function writeAppContextSnapshot(recordsDir: string, sourcePath: string): void {
  const resolved = resolve(sourcePath);
  const stats = statSync(resolved, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new Error(`ALTTHEORY.md not found: ${resolved}`);
  const content = readFileSync(resolved);
  if (!content.toString("utf8").trim()) throw new Error(`ALTTHEORY.md is empty: ${resolved}`);
  writeFileSync(join(recordsDir, APP_CONTEXT_SNAPSHOT_NAME), content);
  writeJsonAtomic(join(recordsDir, APP_CONTEXT_META_NAME), {
    schemaVersion: 1,
    displayName: basename(resolved),
    originPath: resolved,
    sha256: createHash("sha256").update(content).digest("hex"),
    importedAt: new Date().toISOString(),
  } satisfies AppContextFileMeta);
}

export function copyAppContextSnapshot(fromRecordsDir: string, toRecordsDir: string): void {
  for (const name of [APP_CONTEXT_SNAPSHOT_NAME, APP_CONTEXT_META_NAME]) {
    const source = join(fromRecordsDir, name);
    if (existsSync(source)) writeFileSync(join(toRecordsDir, name), readFileSync(source));
  }
}

export function readSkillSelectionPlan(recordsDir: string): SessionSkillSelectionPlan | null {
  const path = join(recordsDir, SKILL_SELECTION_FILE);
  if (!existsSync(path)) return null;
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Saved Skill selection is not valid JSON.");
  }
  const plan = value as Partial<SessionSkillSelectionPlan>;
  if (
    plan?.schemaVersion !== 1 ||
    (plan.mode !== "default" && plan.mode !== "only" && plan.mode !== "none") ||
    !Array.isArray(plan.dirs) || !Array.isArray(plan.only) || !Array.isArray(plan.exclude)
  ) {
    throw new Error("Saved Skill selection is invalid.");
  }
  return plan as SessionSkillSelectionPlan;
}

function isDirectory(path: string): boolean {
  return Boolean(statSync(path, { throwIfNoEntry: false })?.isDirectory());
}

function isPathLike(value: string): boolean {
  return /[\\/]/.test(value) || value.startsWith(".") || value.startsWith("~") || /^[A-Za-z]:/.test(value);
}

function snapshotSkillDir(
  recordsDir: string,
  input: string,
  originPath: string,
  prefix: "dir" | "only",
  index: number,
  generation: number,
): SkillDirSnapshotRef {
  const root = resolve(originPath);
  if (!isDirectory(root)) throw new Error(`Skill directory not found: ${input}`);
  const hash = createHash("sha256").update(root).digest("hex").slice(0, 6);
  let currentGeneration = Math.max(1, generation);
  let snapshot: string;
  for (;;) {
    snapshot = join(SKILL_SNAPSHOTS_DIR, `${prefix}-${index}-g${currentGeneration}-${hash}`);
    if (!existsSync(join(recordsDir, snapshot))) break;
    currentGeneration++;
  }
  cpSync(root, join(recordsDir, snapshot), {
    recursive: true,
    filter: (source) => source === root || !EXCLUDED_SKILL_ENTRIES.has(basename(source)),
  });
  return { input, originPath: root, snapshot, generation: currentGeneration };
}

export function prepareSkillSelectionPlan(
  recordsDir: string,
  input: SessionSkillSelectionInput,
): SessionSkillSelectionPlan {
  const skillDirs = (input.skillDirs ?? []).map((item) => item.trim()).filter(Boolean);
  const onlyInputs = (input.onlySkills ?? []).map((item) => item.trim()).filter(Boolean);
  const exclude = [...new Set((input.excludeSkills ?? []).map((item) => item.trim()).filter(Boolean))];
  if (input.noSkills && (skillDirs.length > 0 || onlyInputs.length > 0)) {
    throw new Error("Choose --no-skills or a Skill selection, not both.");
  }
  const dirs = skillDirs.map((raw, index) =>
    snapshotSkillDir(recordsDir, raw, raw, "dir", index, 1));
  const only: OnlySkillSource[] = onlyInputs.map((raw, index) => {
    if (isPathLike(raw) || isDirectory(resolve(raw))) {
      if (!isDirectory(resolve(raw))) throw new Error(`Skill directory not found: ${raw}`);
      const snapshot = snapshotSkillDir(recordsDir, raw, raw, "only", index, 1);
      return {
        input: raw,
        kind: "dir",
        originPath: snapshot.originPath,
        snapshot: snapshot.snapshot,
        generation: snapshot.generation,
      };
    }
    return { input: raw, kind: "name", name: raw };
  });
  return {
    schemaVersion: 1,
    mode: input.noSkills ? "none" : onlyInputs.length > 0 ? "only" : "default",
    dirs,
    only,
    exclude,
    updatedAt: new Date().toISOString(),
  };
}

export function refreshSkillSelectionSnapshots(
  recordsDir: string,
  plan: SessionSkillSelectionPlan,
): SessionSkillSelectionPlan {
  const dirs = plan.dirs.map((ref, index) =>
    snapshotSkillDir(recordsDir, ref.input, ref.originPath, "dir", index, ref.generation + 1));
  const only = plan.only.map((source, index) => {
    if (source.kind !== "dir") return source;
    const snapshot = snapshotSkillDir(
      recordsDir, source.input, source.originPath ?? source.input, "only", index, (source.generation ?? 1) + 1,
    );
    return {
      ...source,
      originPath: snapshot.originPath,
      snapshot: snapshot.snapshot,
      generation: snapshot.generation,
    };
  });
  return { ...plan, dirs, only, updatedAt: new Date().toISOString() };
}

export function readSkillSelectionForAssembly(recordsDir: string): AltTheorySkillSelection | null {
  const plan = readSkillSelectionPlan(recordsDir);
  if (!plan) return null;
  return {
    mode: plan.mode,
    dirs: plan.dirs.map((ref) => join(recordsDir, ref.snapshot)),
    only: plan.only.map((source) =>
      source.kind === "dir"
        ? { kind: "dir" as const, dir: join(recordsDir, source.snapshot ?? "") }
        : { kind: "name" as const, name: source.name ?? source.input }),
    exclude: plan.exclude,
    snapshotRoots: [join(recordsDir, SKILL_SNAPSHOTS_DIR)],
  };
}

function normalizePath(path: string): string {
  const value = resolve(path);
  return process.platform === "win32" ? value.toLowerCase() : value;
}

export function validateSkillSelectionAgainstManifest(
  recordsDir: string,
  plan: SessionSkillSelectionPlan | null,
  manifest: AssemblyManifest,
): string | null {
  if (!plan) return null;
  const skillPaths = (manifest.skills ?? []).map((skill) => normalizePath(skill.path));
  const skillNames = new Set((manifest.skills ?? []).map((skill) => skill.name));
  const hasSkillInSnapshot = (snapshot: string) => {
    const root = normalizePath(join(recordsDir, snapshot));
    return skillPaths.some((path) => path.startsWith(root + sep));
  };
  for (const ref of plan.dirs) {
    if (!hasSkillInSnapshot(ref.snapshot)) return `No Skill found in ${ref.input}`;
  }
  for (const source of plan.only) {
    if (source.kind === "dir") {
      if (!source.snapshot || !hasSkillInSnapshot(source.snapshot)) {
        return `No Skill found in ${source.input}`;
      }
    } else if (!skillNames.has(source.name ?? source.input)) {
      return `Skill not found: ${source.name ?? source.input}`;
    }
  }
  return null;
}

export function missingSkillSnapshotInputs(recordsDir: string, plan: SessionSkillSelectionPlan): string[] {
  const missing: string[] = [];
  for (const ref of plan.dirs) {
    if (!existsSync(join(recordsDir, ref.snapshot))) missing.push(ref.input);
  }
  for (const source of plan.only) {
    if (source.kind === "dir" && (!source.snapshot || !existsSync(join(recordsDir, source.snapshot)))) {
      missing.push(source.input);
    }
  }
  return missing;
}

/** Copy the session-owned experiment environment into a fresh child or fork. */
export function copyExperimentEnvironment(fromRecordsDir: string, toRecordsDir: string): void {
  copyAppContextSnapshot(fromRecordsDir, toRecordsDir);
  const plan = readSkillSelectionPlan(fromRecordsDir);
  if (!plan) return;
  const copySnapshot = (snapshot: string | undefined) => {
    if (!snapshot) return;
    const source = join(fromRecordsDir, snapshot);
    if (!existsSync(source)) throw new Error(`Saved Skill snapshot is missing: ${snapshot}`);
    cpSync(source, join(toRecordsDir, snapshot), { recursive: true });
  };
  for (const ref of plan.dirs) copySnapshot(ref.snapshot);
  for (const source of plan.only) if (source.kind === "dir") copySnapshot(source.snapshot);
  writeJsonAtomic(join(toRecordsDir, SKILL_SELECTION_FILE), plan);
}

export function prepareCreatedSkillSelection(
  recordsDir: string,
  input: SessionSkillSelectionInput | null | undefined,
  inheritFromRecordsDir?: string,
): void {
  if (hasSkillSelectionInput(input)) {
    writeJsonAtomic(join(recordsDir, SKILL_SELECTION_FILE), prepareSkillSelectionPlan(recordsDir, input!));
    return;
  }
  if (inheritFromRecordsDir) {
    const plan = readSkillSelectionPlan(inheritFromRecordsDir);
    if (plan) copyExperimentEnvironment(inheritFromRecordsDir, recordsDir);
  }
}
