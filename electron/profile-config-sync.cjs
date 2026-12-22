const { randomUUID } = require("node:crypto");
const {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} = require("node:fs");
const { dirname, join, resolve } = require("node:path");

/**
 * Shared profile configuration sync for isolated desktop profiles (the Lab).
 * Electron calls syncProfileConfig at startup for the default "models" scope;
 * the CLI exposes the same operation as `alt-theory sync-config`, so startup
 * seeding and a manual sync always mean the same thing.
 */
const SYNC_CATEGORIES = ["models", "settings", "subagents", "kb", "roles", "projects"];
const SHARED_SETTING_KEYS = [
  "helperModel",
  "approvalReviewer",
  "commandAllowlist",
  "compactionModel",
  "compactionFollowMain",
  "autoTitle",
  "defaultPermission",
  "skillPrecedence",
  "autoWorkspace",
];
const DEFAULT_SYNC_CATEGORIES = ["models"];
const MODEL_FILES = ["models.json", "auth.json", "settings.json"];

function samePath(left, right, platform = process.platform) {
  const a = resolve(left);
  const b = resolve(right);
  return platform === "win32" || platform === "darwin"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

function dailyDirs(home) {
  const root = resolve(home, ".alt-theory");
  return {
    root,
    dataDir: join(root, "data"),
    piDir: join(root, "pi-agent"),
  };
}

function pathKey(value, platform) {
  if (typeof value !== "string" || !value.trim()) return "";
  const resolved = resolve(value.trim());
  return platform === "win32" || platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

function resolveSyncTarget({ dataDir, home, env = process.env, platform = process.platform }) {
  const daily = dailyDirs(home);
  const targetDataDir = resolve(dataDir);
  const isDefault = samePath(targetDataDir, daily.dataDir, platform);
  const piDir = env.PI_CODING_AGENT_DIR
    ? resolve(env.PI_CODING_AGENT_DIR)
    : isDefault
      ? daily.piDir
      : join(dirname(targetDataDir), "pi-agent");
  return {
    dataDir: targetDataDir,
    piDir,
    isDefault,
    dailyDataDir: daily.dataDir,
    dailyPiDir: daily.piDir,
  };
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSourceSettings(path, report) {
  if (!existsSync(path)) {
    report.warnings.push("Daily app-settings.json not found; skipped.");
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (isRecord(parsed)) return parsed;
  } catch { /* reported below */ }
  report.warnings.push("Could not read daily app-settings.json; skipped.");
  return null;
}

function readTargetSettings(path, report) {
  if (!existsSync(path)) return { schemaVersion: 1 };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (isRecord(parsed)) return parsed;
  } catch { /* reported below */ }
  report.warnings.push("Could not read target app-settings.json; skipped updating it.");
  return null;
}

function writeFileAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + ".tmp-" + process.pid + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  try {
    writeFileSync(temp, data);
    renameSync(temp, path);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* temp may not exist */ }
    throw error;
  }
}

function writeSettings(path, settings) {
  writeFileAtomic(path, JSON.stringify(settings, null, 2) + "\n");
}

function copyIfChanged(from, to, label, report) {
  if (!existsSync(from)) {
    report.warnings.push("Not found in daily profile: " + label);
    return;
  }
  const source = readFileSync(from);
  if (existsSync(to) && readFileSync(to).equals(source)) {
    report.unchanged.push(label);
    return;
  }
  writeFileAtomic(to, source);
  report.updated.push(label);
}

function copyDirectoryFiles(fromDir, toDir, labelPrefix, report) {
  if (!existsSync(fromDir) || !statSync(fromDir).isDirectory()) {
    report.warnings.push("Not found in daily profile: " + labelPrefix);
    return;
  }
  const walk = (from, to, relative) => {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const fromPath = join(from, entry.name);
      const toPath = join(to, entry.name);
      const nextRelative = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        walk(fromPath, toPath, nextRelative);
      } else if (entry.isFile()) {
        copyIfChanged(fromPath, toPath, labelPrefix + "/" + nextRelative, report);
      }
    }
  };
  walk(fromDir, toDir, "");
}

function syncModels(source, target, report) {
  for (const file of MODEL_FILES) {
    copyIfChanged(
      join(source.piDir, file),
      join(target.piDir, file),
      "pi-agent/" + file,
      report,
    );
  }
}

function syncSharedSettings(source, target, report) {
  const sourceSettings = readSourceSettings(join(source.dataDir, "app-settings.json"), report);
  if (!sourceSettings) return;
  const targetPath = join(target.dataDir, "app-settings.json");
  const targetSettings = readTargetSettings(targetPath, report);
  if (!targetSettings) return;
  let changed = false;
  for (const key of SHARED_SETTING_KEYS) {
    if (!Object.hasOwn(sourceSettings, key)) continue;
    if (JSON.stringify(targetSettings[key] ?? null) === JSON.stringify(sourceSettings[key] ?? null)) {
      report.unchanged.push("app-settings.json:" + key);
      continue;
    }
    targetSettings[key] = sourceSettings[key];
    changed = true;
    report.updated.push("app-settings.json:" + key);
  }
  if (changed) writeSettings(targetPath, targetSettings);
}

function syncSubagents(source, target, report) {
  copyIfChanged(
    join(source.dataDir, "subagents.json"),
    join(target.dataDir, "subagents.json"),
    "data/subagents.json",
    report,
  );
}

function syncStringListSetting(sourceSettings, targetPath, key, label, report) {
  if (!Object.hasOwn(sourceSettings, key) || !Array.isArray(sourceSettings[key])) {
    report.warnings.push("Daily app-settings.json does not define " + key + "; left Lab value unchanged.");
    return;
  }
  const target = readTargetSettings(targetPath, report);
  if (!target) return;
  const value = sourceSettings[key].filter((entry) => typeof entry === "string");
  if (JSON.stringify(target[key] ?? null) === JSON.stringify(value)) {
    report.unchanged.push(label);
    return;
  }
  target[key] = value;
  writeSettings(targetPath, target);
  report.updated.push(label);
}

function syncKb(source, target, report) {
  const sourceSettings = readSourceSettings(join(source.dataDir, "app-settings.json"), report);
  if (!sourceSettings) return;
  syncStringListSetting(
    sourceSettings,
    join(target.dataDir, "app-settings.json"),
    "extraKbDirs",
    "app-settings.json:extraKbDirs",
    report,
  );
}

function syncRoles(source, target, report) {
  copyDirectoryFiles(
    join(source.dataDir, "role-presets"),
    join(target.dataDir, "role-presets"),
    "data/role-presets",
    report,
  );
  const sourceSettings = readSourceSettings(join(source.dataDir, "app-settings.json"), report);
  if (!sourceSettings) return;
  syncStringListSetting(
    sourceSettings,
    join(target.dataDir, "app-settings.json"),
    "extraRolePresetDirs",
    "app-settings.json:extraRolePresetDirs",
    report,
  );
}

function syncProjects(source, target, platform, report) {
  const sourceSettings = readSourceSettings(join(source.dataDir, "app-settings.json"), report);
  if (!sourceSettings) return;
  const targetPath = join(target.dataDir, "app-settings.json");
  const targetSettings = readTargetSettings(targetPath, report);
  if (!targetSettings) return;
  const sourceProjects = Array.isArray(sourceSettings.workingFolders?.projects)
    ? sourceSettings.workingFolders.projects
    : [];
  const folders = isRecord(targetSettings.workingFolders)
    ? { ...targetSettings.workingFolders }
    : { global: [], projects: [] };
  const projects = Array.isArray(folders.projects)
    ? folders.projects.filter(isRecord)
    : [];
  const seenPrimary = new Set(projects.map((project) => pathKey(project.primaryDir, platform)).filter(Boolean));
  const seenIds = new Set(projects.map((project) => typeof project.id === "string" ? project.id : "").filter(Boolean));
  let added = 0;
  for (const raw of sourceProjects) {
    if (!isRecord(raw) || typeof raw.primaryDir !== "string") continue;
    const key = pathKey(raw.primaryDir, platform);
    if (!key || seenPrimary.has(key)) continue;
    const project = {
      ...raw,
      primaryDir: raw.primaryDir,
      secondaryDirs: Array.isArray(raw.secondaryDirs)
        ? raw.secondaryDirs.filter((entry) => typeof entry === "string")
        : [],
    };
    if (typeof project.id !== "string" || !project.id || seenIds.has(project.id)) {
      project.id = randomUUID();
    }
    projects.push(project);
    seenPrimary.add(key);
    seenIds.add(project.id);
    added++;
  }
  if (added === 0) {
    report.unchanged.push("app-settings.json:projects");
    return;
  }
  folders.projects = projects;
  targetSettings.workingFolders = folders;
  writeSettings(targetPath, targetSettings);
  report.updated.push("app-settings.json:projects");
}

function syncProfileConfig({ profile, home, categories = DEFAULT_SYNC_CATEGORIES, platform = process.platform }) {
  const source = dailyDirs(home);
  const target = {
    dataDir: resolve(profile.dataDir),
    piDir: resolve(profile.piDir),
  };
  const requested = [];
  for (const category of categories) {
    if (category === "all") requested.push(...SYNC_CATEGORIES);
    else if (SYNC_CATEGORIES.includes(category)) requested.push(category);
    else throw new Error("Unknown sync category: " + category);
  }
  const selected = SYNC_CATEGORIES.filter((category) => requested.includes(category));
  const report = {
    source: { dataDir: source.dataDir, piDir: source.piDir },
    target,
    categories: selected,
    updated: [],
    unchanged: [],
    warnings: [],
  };
  if (profile.isDefault) {
    report.warnings.push("The daily profile does not sync from itself.");
    return report;
  }
  if (!existsSync(source.dataDir) && !existsSync(source.piDir)) {
    report.warnings.push("Daily Alt Theory config not found at " + source.root + ".");
    return report;
  }
  for (const category of selected) {
    if (category === "models") syncModels(source, target, report);
    else if (category === "settings") syncSharedSettings(source, target, report);
    else if (category === "subagents") syncSubagents(source, target, report);
    else if (category === "kb") syncKb(source, target, report);
    else if (category === "roles") syncRoles(source, target, report);
    else if (category === "projects") syncProjects(source, target, platform, report);
  }
  return report;
}

module.exports = {
  DEFAULT_SYNC_CATEGORIES,
  SYNC_CATEGORIES,
  resolveSyncTarget,
  syncProfileConfig,
};
