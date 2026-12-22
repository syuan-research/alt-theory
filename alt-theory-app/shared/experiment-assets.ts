export const APP_CONTEXT_SNAPSHOT_NAME = "app-context.md";
export const APP_CONTEXT_META_NAME = "app-context.json";
export const SKILL_SELECTION_FILE = "skill-selection.json";
export const SKILL_SNAPSHOTS_DIR = "skill-snapshots";

export interface AppContextFileMeta {
  schemaVersion: 1;
  displayName: string;
  originPath: string | null;
  sha256: string;
  importedAt: string;
}

export interface SkillDirSnapshotRef {
  input: string;
  originPath: string;
  snapshot: string;
  generation: number;
}

export interface OnlySkillSource {
  input: string;
  kind: "dir" | "name";
  originPath?: string;
  snapshot?: string;
  generation?: number;
  name?: string;
}

export interface SessionSkillSelectionPlan {
  schemaVersion: 1;
  mode: "default" | "only" | "none";
  dirs: SkillDirSnapshotRef[];
  only: OnlySkillSource[];
  exclude: string[];
  updatedAt?: string;
}

export interface SessionSkillSelectionInput {
  skillDirs?: string[];
  excludeSkills?: string[];
  onlySkills?: string[];
  noSkills?: boolean;
}

export function hasSkillSelectionInput(input: SessionSkillSelectionInput | null | undefined): boolean {
  return Boolean(
    input && (
      input.noSkills === true ||
      (input.skillDirs?.length ?? 0) > 0 ||
      (input.onlySkills?.length ?? 0) > 0 ||
      (input.excludeSkills?.length ?? 0) > 0
    ),
  );
}
