/**
 * One-way resource discovery (spec §6.1): list skills from the standard Pi
 * and cross-harness locations so the settings surface can offer them for
 * per-mode enablement. Metadata reads only — nothing here loads extension
 * code or mutates external directories.
 *
 * Project-level locations (.pi/skills, .agents/skills under working
 * directories) join when Work/Native sessions use working directories.
 */
import { existsSync } from "fs";
import { homedir } from "os";
import { basename, dirname, join, resolve } from "path";
import { loadSkills, loadSkillsFromDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { isPathInside } from "../core/path-verdict.js";

export type SkillSource = "alt-theory" | "pi-user" | "agents-global";

export interface DiscoveredSkill {
  name: string;
  displayName: string;
  description: string;
  path: string;
  source: SkillSource;
  /** Human-readable folder/origin label (e.g. "Alt Theory", ".agents/skills", ".claude/skills"). */
  sourceLabel?: string;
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
      skills.push({
        name: skill.name,
        displayName: source === "alt-theory" ? `${skill.name.replace(/^at-/, "")} (Alt Theory)` : skill.name,
        description: skill.description,
        path: skill.filePath,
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
    skills.push({
      name: skill.name,
      displayName: skill.name,
      description: skill.description,
      path: skill.filePath,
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
