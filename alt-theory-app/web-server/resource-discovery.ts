/**
 * One-way resource discovery (spec §6.1): list skills from the standard Pi
 * and cross-harness locations so the settings surface can offer them for
 * per-mode enablement. Metadata reads only — nothing here loads extension
 * code or mutates external directories.
 *
 * Project-level locations (.pi/skills, .agents/skills under working
 * directories) join when Work/Native sessions use working directories.
 */
import { existsSync, readdirSync, realpathSync, type Dirent } from "fs";
import { homedir } from "os";
import { basename, dirname, join, relative, resolve } from "path";
import { loadSkills, loadSkillsFromDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { isPathInside, samePath } from "../core/path-verdict.js";

export type SkillSource = "alt-theory" | "pi-user" | "agents-global";

export interface SkillCompanionFile {
  relativePath: string;
  path: string;
}

export interface DiscoveredSkill {
  name: string;
  displayName: string;
  description: string;
  path: string;
  /** Parent folder of SKILL.md (for opening in file manager or trashing user skills). */
  folderPath?: string;
  /** Files inside the skill directory (SKILL.md first, plus references/scripts/etc.). */
  files?: SkillCompanionFile[];
  source: SkillSource;
  /** Human-readable folder/origin label (e.g. "Alt Theory", ".agents/skills", ".claude/skills"). */
  sourceLabel?: string;
}

const SKIP_SKILL_SUBDIRS = new Set(["node_modules", ".git", "__pycache__", ".venv"]);

function realOrResolve(target: string): string {
  const resolved = resolve(target);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

const MAX_SKILL_COMPANION_FILES = 60;

export function listSkillDirectoryFiles(skillFilePath: string): SkillCompanionFile[] {
  const resolvedFile = resolve(skillFilePath);
  if (basename(resolvedFile).toLowerCase() !== "skill.md") {
    return existsSync(resolvedFile)
      ? [{ relativePath: basename(resolvedFile), path: resolvedFile }]
      : [];
  }
  const dir = resolve(dirname(resolvedFile));
  if (!existsSync(dir)) return [];
  const files: SkillCompanionFile[] = [];
  let truncated = false;
  const walk = (current: string, depth: number) => {
    if (files.length >= MAX_SKILL_COMPANION_FILES) {
      truncated = true;
      return;
    }
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    // Sort files before directories so SKILL.md and top-level docs are always kept first.
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (files.length >= MAX_SKILL_COMPANION_FILES) {
        truncated = true;
        break;
      }
      if (entry.name.startsWith(".")) continue;
      const full = resolve(join(current, entry.name));
      if (entry.isDirectory()) {
        if (depth < 3 && !SKIP_SKILL_SUBDIRS.has(entry.name)) walk(full, depth + 1);
      } else if (entry.isFile()) {
        files.push({
          relativePath: relative(dir, full).replace(/\\/g, "/"),
          path: full,
        });
      }
    }
  };
  walk(dir, 0);
  if (truncated && !files.some((f) => f.relativePath.toLowerCase() === "skill.md")) {
    files.unshift({ relativePath: basename(resolvedFile), path: resolvedFile });
  }
  files.sort((a, b) => {
    if (a.relativePath.toLowerCase() === "skill.md") return -1;
    if (b.relativePath.toLowerCase() === "skill.md") return 1;
    return a.relativePath.localeCompare(b.relativePath);
  });
  return files;
}

/**
 * Resolve a non-bundled skill's target (its folder for `SKILL.md` skills, or
 * only the file itself for flat single-file skills) for moving to OS Trash.
 * Refuses bundled Alt Theory skills and any path outside known user skill roots.
 */
export function resolveTrashableSkillDir(
  skillFilePath: string,
  options: { altSkillsDir?: string | null; agentDir: string },
): string {
  const resolvedFile = resolve(skillFilePath);
  const isFolderSkill = basename(resolvedFile).toLowerCase() === "skill.md";
  const target = isFolderSkill ? resolve(dirname(resolvedFile)) : resolvedFile;
  const realTarget = realOrResolve(target);
  if (options.altSkillsDir) {
    const realBundled = realOrResolve(options.altSkillsDir);
    if (isPathInside(resolve(options.altSkillsDir), target) || isPathInside(realBundled, realTarget)) {
      throw new Error("Built-in Alt Theory skills cannot be deleted.");
    }
  }
  const allowedRoots = [
    join(options.agentDir, "skills"),
    join(homedir(), ".agents", "skills"),
    ...SettingsManager.create(process.cwd(), options.agentDir).getSkillPaths(),
  ].map((p) => resolve(p));
  const insideUserRoot = allowedRoots.some((root) => {
    const realRoot = realOrResolve(root);
    return (
      (isPathInside(root, target) && !samePath(root, target)) ||
      (isPathInside(realRoot, realTarget) && !samePath(realRoot, realTarget))
    );
  });
  if (!insideUserRoot) {
    throw new Error("Only personal skills inside configured skill folders can be moved to Trash.");
  }
  if (!existsSync(target)) throw new Error("Skill folder not found.");
  return target;
}

function folderLabelForSkillDir(dir: string): string {
  const resolved = resolve(dir);
  const base = basename(resolved);
  if (base.toLowerCase() === "skills") {
    const parent = basename(dirname(resolved));
    return parent ? `${parent}/${base}` : base;
  }
  return base || resolved;
}

export interface ResourceDiscoveryResult {
  skills: DiscoveredSkill[];
  diagnostics: Array<{ message: string; path?: string }>;
}

export function discoverSkillResources(options: {
  altSkillsDir?: string | null;
  agentDir: string;
}): ResourceDiscoveryResult {
  const locations: Array<{ dir: string | null | undefined; source: SkillSource; sourceLabel: string }> = [
    { dir: options.altSkillsDir, source: "alt-theory", sourceLabel: "Alt Theory" },
    { dir: join(options.agentDir, "skills"), source: "pi-user", sourceLabel: "Alt Theory (personal)" },
    { dir: join(homedir(), ".agents", "skills"), source: "agents-global", sourceLabel: ".agents/skills" },
  ];

  const skills: DiscoveredSkill[] = [];
  const diagnostics: ResourceDiscoveryResult["diagnostics"] = [];
  const seenPaths = new Set<string>();
  for (const { dir, source, sourceLabel } of locations) {
    if (!dir || !existsSync(dir)) continue;
    const result = loadSkillsFromDir({ dir, source });
    for (const skill of result.skills) {
      if (seenPaths.has(skill.filePath)) continue;
      seenPaths.add(skill.filePath);
      const isFolderSkill = basename(skill.filePath).toLowerCase() === "skill.md";
      skills.push({
        name: skill.name,
        displayName: source === "alt-theory" ? `${skill.name.replace(/^at-/, "")} (Alt Theory)` : skill.name,
        description: skill.description,
        path: skill.filePath,
        ...(isFolderSkill ? { folderPath: resolve(dirname(skill.filePath)) } : {}),
        files: listSkillDirectoryFiles(skill.filePath),
        source,
        sourceLabel,
      });
    }
    for (const diagnostic of result.diagnostics) {
      diagnostics.push({ message: diagnostic.message, path: diagnostic.path });
    }
  }
  const configuredSkillPaths = SettingsManager.create(process.cwd(), options.agentDir).getSkillPaths();
  const extra = loadSkills({
    cwd: process.cwd(), agentDir: options.agentDir, includeDefaults: false,
    skillPaths: configuredSkillPaths,
  });
  for (const skill of extra.skills) {
    if (seenPaths.has(skill.filePath)) continue;
    seenPaths.add(skill.filePath);
    const matchingRoot = configuredSkillPaths.find((root) => isPathInside(resolve(root), resolve(skill.filePath)));
    const sourceLabel = matchingRoot ? folderLabelForSkillDir(matchingRoot) : folderLabelForSkillDir(dirname(skill.filePath));
    const isFolderSkill = basename(skill.filePath).toLowerCase() === "skill.md";
    skills.push({
      name: skill.name,
      displayName: skill.name,
      description: skill.description,
      path: skill.filePath,
      ...(isFolderSkill ? { folderPath: resolve(dirname(skill.filePath)) } : {}),
      files: listSkillDirectoryFiles(skill.filePath),
      source: "pi-user",
      sourceLabel,
    });
  }
  diagnostics.push(...extra.diagnostics.map(({ message, path }) => ({ message, path })));
  skills.sort(
    (a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name)
  );
  return { skills, diagnostics };
}

export interface ScannedSkillFolderCandidate {
  path: string;
  label: string;
  skillCount: number;
  sampleNames: string[];
}

/**
 * Manual on-demand scan for common external harness skill directories.
 * Read-only — never mutates settings; returns only existing directories that
 * hold at least one loadable skill and are not already scanned.
 */
export function scanCommonSkillFolders(agentDir: string): ScannedSkillFolderCandidate[] {
  const home = homedir();
  const configured = new Set(
    [
      join(agentDir, "skills"),
      join(home, ".agents", "skills"),
      ...SettingsManager.create(process.cwd(), agentDir).getSkillPaths(),
    ].map((p) => {
      const r = resolve(p);
      return process.platform === "win32" ? r.toLowerCase() : r;
    }),
  );

  const candidates = [
    join(home, ".claude", "skills"),
    join(home, ".codex", "skills"),
    join(home, ".gemini", "antigravity", "skills"),
    join(home, ".gemini", "skills"),
    join(home, ".cursor", "skills"),
    join(home, ".opencode", "skills"),
    join(home, ".pi", "agent", "skills"),
  ];

  const found: ScannedSkillFolderCandidate[] = [];
  for (const dir of candidates) {
    const resolved = resolve(dir);
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (configured.has(key) || !existsSync(resolved)) continue;
    try {
      const loaded = loadSkillsFromDir({ dir: resolved, source: "pi-user" });
      if (loaded.skills.length === 0) continue;
      found.push({
        path: resolved,
        label: folderLabelForSkillDir(resolved),
        skillCount: loaded.skills.length,
        sampleNames: loaded.skills.slice(0, 4).map((s) => s.name),
      });
    } catch {
      /* ignore unreadable dirs */
    }
  }
  return found;
}
