/**
 * Process & Plan Records index (`~/.alt-theory/data/record-index.json` +
 * `~/.alt-theory/data/record-index-cache.json`).
 *
 * Deterministically scans configured project folders, global working folders,
 * conversation workspaces, and optional read-only extra scan folders for `.md`
 * and `.txt` working records (plans, roadmaps, reconstructions, reflections,
 * handoffs, status docs) using user-editable keywords and optional regular
 * expressions, plus explicit pin, file-exclude, and folder-ignore overrides.
 *
 * Performance:
 * - Asynchronous (`fs/promises`) so large scans never block active chats.
 * - Filters by extension and filename BEFORE calling `stat`.
 * - Per-root and total file visit caps prevent one huge data directory from
 *   starving other projects.
 * - Memory + on-disk cache with stale-while-revalidate and single-flight
 *   deduplication keeps Assets Center opening instant.
 */
import { existsSync, readFileSync, type Dirent } from "fs";
import { readdir, stat } from "fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "path";
import { writeJsonAtomic } from "../core/data-dir.js";
import { isPathInside, samePath } from "../core/path-verdict.js";
import { readAppSettings } from "./app-settings.js";

export const DEFAULT_RECORD_KEYWORDS: string[] = [
  "plan",
  "plan-record",
  "work-plan",
  "swe-plan",
  "wayfinder",
  "roadmap",
  "milestone",
  "reconstruction",
  "reflection",
  "debrief",
  "retrospective",
  "compound",
  "handoff",
  "status",
  "计划",
  "計畫",
  "規劃",
  "路线图",
  "路線圖",
  "进度",
  "進度",
  "里程碑",
  "复盘",
  "復盤",
  "重构",
  "重構",
  "记录",
  "記錄",
  "交接",
];

export interface RecordIndexConfig {
  schemaVersion: 1;
  keywords: string[];
  regexes: string[];
  extraScanDirs: string[];
  pinnedPaths: string[];
  excludedPaths: string[];
  excludedDirs: string[];
}

export interface ProcessRecordEntry {
  path: string;
  name: string;
  relativePath: string;
  folderPath: string;
  projectId: string | null;
  projectName: string;
  updatedAt: string;
  pinned: boolean;
  matchedBy: string;
}

export interface ProjectRecordGroup {
  projectId: string | null;
  projectName: string;
  records: ProcessRecordEntry[];
}

export interface RecordIndexScanResult {
  config: RecordIndexConfig;
  records: ProcessRecordEntry[];
  groups: ProjectRecordGroup[];
  scannedAt: string;
  fromCache?: boolean;
}

const SUPPORTED_EXTS = new Set([".md", ".txt"]);

/**
 * Heavy build/cache/editor directories skipped before descending.
 * Deliberately does NOT blanket-skip all dot-directories so `.docs/`,
 * `.plans/`, `.planning/`, `.specs/`, etc. are scanned naturally.
 */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-bundle",
  "build",
  "target",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".turbo",
  ".cache",
  ".nuxt",
  ".svelte-kit",
  ".parcel-cache",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".obsidian",
  ".trash",
  ".vscode",
  ".idea",
  ".yarn",
  ".pnpm-store",
  ".npm",
  "public-v6",
]);

const MAX_SCAN_DEPTH = 6;
const MAX_FILES_PER_ROOT = 5000;
const MAX_TOTAL_FILES = 25000;
const CACHE_STALE_MS = 30_000;

interface CachedEntry {
  result: RecordIndexScanResult;
  scannedAtMs: number;
  configFingerprint: string;
}

const memoryCache = new Map<string, CachedEntry>();
const inflightScans = new Map<string, Promise<RecordIndexScanResult>>();

function configPath(dataDir: string): string {
  return join(dataDir, "record-index.json");
}

function cachePath(dataDir: string): string {
  return join(dataDir, "record-index-cache.json");
}

function normKey(p: string): string {
  const r = resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

function uniqueStrings(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function readRecordIndexConfig(dataDir: string): RecordIndexConfig {
  const file = configPath(dataDir);
  if (!existsSync(file)) {
    return {
      schemaVersion: 1,
      keywords: [...DEFAULT_RECORD_KEYWORDS],
      regexes: [],
      extraScanDirs: [],
      pinnedPaths: [],
      excludedPaths: [],
      excludedDirs: [],
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<RecordIndexConfig>;
    return {
      schemaVersion: 1,
      keywords: Array.isArray(parsed.keywords)
        ? uniqueStrings(parsed.keywords)
        : [...DEFAULT_RECORD_KEYWORDS],
      regexes: uniqueStrings(parsed.regexes),
      extraScanDirs: uniqueStrings(parsed.extraScanDirs).map((p) => resolve(p)),
      pinnedPaths: uniqueStrings(parsed.pinnedPaths).map((p) => resolve(p)),
      excludedPaths: uniqueStrings(parsed.excludedPaths).map((p) => resolve(p)),
      excludedDirs: uniqueStrings(parsed.excludedDirs).map((p) => resolve(p)),
    };
  } catch {
    return {
      schemaVersion: 1,
      keywords: [...DEFAULT_RECORD_KEYWORDS],
      regexes: [],
      extraScanDirs: [],
      pinnedPaths: [],
      excludedPaths: [],
      excludedDirs: [],
    };
  }
}

export function saveRecordIndexConfig(
  dataDir: string,
  next: Partial<RecordIndexConfig>,
): RecordIndexConfig {
  const current = readRecordIndexConfig(dataDir);
  const merged: RecordIndexConfig = {
    schemaVersion: 1,
    keywords: next.keywords !== undefined ? uniqueStrings(next.keywords) : current.keywords,
    regexes: next.regexes !== undefined ? uniqueStrings(next.regexes) : current.regexes,
    extraScanDirs:
      next.extraScanDirs !== undefined
        ? uniqueStrings(next.extraScanDirs).map((p) => resolve(p))
        : current.extraScanDirs,
    pinnedPaths:
      next.pinnedPaths !== undefined
        ? uniqueStrings(next.pinnedPaths).map((p) => resolve(p))
        : current.pinnedPaths,
    excludedPaths:
      next.excludedPaths !== undefined
        ? uniqueStrings(next.excludedPaths).map((p) => resolve(p))
        : current.excludedPaths,
    excludedDirs:
      next.excludedDirs !== undefined
        ? uniqueStrings(next.excludedDirs).map((p) => resolve(p))
        : current.excludedDirs,
  };
  writeJsonAtomic(configPath(dataDir), merged);
  memoryCache.delete(normKey(dataDir));
  return merged;
}

function compileMatchers(config: RecordIndexConfig): {
  keywords: string[];
  regexes: Array<{ raw: string; re: RegExp }>;
} {
  const keywords = config.keywords.map((k) => k.toLowerCase()).filter(Boolean);
  const regexes: Array<{ raw: string; re: RegExp }> = [];
  for (const raw of config.regexes) {
    try {
      regexes.push({ raw, re: new RegExp(raw, "i") });
    } catch {
      /* ignore invalid user regex without breaking the scan */
    }
  }
  return { keywords, regexes };
}

function matchFilename(
  fileName: string,
  matchers: ReturnType<typeof compileMatchers>,
): string | null {
  const stem = basename(fileName, extname(fileName));
  const lower = stem.toLowerCase();
  for (const kw of matchers.keywords) {
    if (lower.includes(kw)) return kw;
  }
  for (const { raw, re } of matchers.regexes) {
    if (re.test(stem) || re.test(fileName)) return `/${raw}/`;
  }
  return null;
}

function fingerprintFor(dataDir: string, config: RecordIndexConfig): string {
  const settings = readAppSettings(dataDir);
  return JSON.stringify({
    config,
    projects: settings.workingFolders?.projects ?? [],
    global: settings.workingFolders?.global ?? [],
  });
}

function loadDiskCache(dataDir: string, expectedFingerprint: string): CachedEntry | null {
  const file = cachePath(dataDir);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
      configFingerprint?: string;
      scannedAtMs?: number;
      result?: RecordIndexScanResult;
    };
    if (
      parsed.configFingerprint === expectedFingerprint &&
      typeof parsed.scannedAtMs === "number" &&
      parsed.result &&
      Array.isArray(parsed.result.records) &&
      Array.isArray(parsed.result.groups)
    ) {
      return {
        configFingerprint: parsed.configFingerprint,
        scannedAtMs: parsed.scannedAtMs,
        result: parsed.result,
      };
    }
  } catch {
    /* ignore corrupt cache */
  }
  return null;
}

function persistDiskCache(dataDir: string, entry: CachedEntry): void {
  try {
    writeJsonAtomic(cachePath(dataDir), entry);
  } catch {
    /* non-fatal */
  }
}

export async function scanProcessRecords(dataDir: string): Promise<RecordIndexScanResult> {
  const cacheKey = normKey(dataDir);
  const config = readRecordIndexConfig(dataDir);
  const fp = fingerprintFor(dataDir, config);
  const inflightKey = `${cacheKey}::${fp}`;
  const existingInflight = inflightScans.get(inflightKey);
  if (existingInflight) return existingInflight;

  const task = (async (): Promise<RecordIndexScanResult> => {
    const settings = readAppSettings(dataDir);
    const projects = settings.workingFolders?.projects ?? [];
    const globalDirs = settings.workingFolders?.global ?? [];
    const matchers = compileMatchers(config);

    const excludedFileKeys = new Set(config.excludedPaths.map(normKey));
    const pinnedFileKeys = new Set(config.pinnedPaths.map(normKey));
    const excludedDirs = config.excludedDirs.map((d) => resolve(d));
    const isExcludedDir = (dir: string) =>
      excludedDirs.some((ex) => samePath(ex, dir) || isPathInside(ex, dir));

    const seenPaths = new Set<string>();
    const records: ProcessRecordEntry[] = [];
    let totalVisitedFiles = 0;

    const walkRoot = async (
      rootDir: string,
      projectId: string | null,
      projectName: string,
      maxDepth = MAX_SCAN_DEPTH,
    ) => {
      const resolvedRoot = resolve(rootDir);
      if (!existsSync(resolvedRoot) || isExcludedDir(resolvedRoot)) return;
      const queue: Array<{ dir: string; depth: number }> = [{ dir: resolvedRoot, depth: 0 }];
      let rootVisitedFiles = 0;
      while (
        queue.length > 0 &&
        rootVisitedFiles < MAX_FILES_PER_ROOT &&
        totalVisitedFiles < MAX_TOTAL_FILES
      ) {
        const current = queue.shift()!;
        if (isExcludedDir(current.dir)) continue;
        let entries: Dirent[];
        try {
          entries = await readdir(current.dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (rootVisitedFiles >= MAX_FILES_PER_ROOT || totalVisitedFiles >= MAX_TOTAL_FILES) break;
          const full = resolve(join(current.dir, entry.name));
          if (entry.isDirectory()) {
            if (current.depth < maxDepth && !SKIP_DIRS.has(entry.name) && !isExcludedDir(full)) {
              queue.push({ dir: full, depth: current.depth + 1 });
            }
            continue;
          }
          if (!entry.isFile()) continue;
          rootVisitedFiles += 1;
          totalVisitedFiles += 1;
          if (!SUPPORTED_EXTS.has(extname(entry.name).toLowerCase())) continue;
          const key = normKey(full);
          if (seenPaths.has(key) || excludedFileKeys.has(key)) continue;
          const pinned = pinnedFileKeys.has(key);
          const matched = pinned ? "pinned" : matchFilename(entry.name, matchers);
          if (!matched) continue;
          try {
            const stats = await stat(full);
            if (!stats.isFile()) continue;
            seenPaths.add(key);
            records.push({
              path: full,
              name: entry.name,
              relativePath: relative(resolvedRoot, full).replace(/\\/g, "/"),
              folderPath: dirname(full),
              projectId,
              projectName,
              updatedAt: stats.mtime.toISOString(),
              pinned,
              matchedBy: matched,
            });
          } catch {
            /* vanished or unreadable file */
          }
        }
      }
    };

    // 1. Configured projects (primary + companion folders)
    for (const project of projects) {
      const projectName = project.name?.trim() || basename(project.primaryDir);
      await walkRoot(project.primaryDir, project.id, projectName);
      for (const sec of project.secondaryDirs ?? []) {
        await walkRoot(sec, project.id, projectName);
      }
    }

    // 2. Global working folders
    for (const globalEntry of globalDirs) {
      if (!globalEntry?.path) continue;
      await walkRoot(globalEntry.path, "__global__", "Global folders");
    }

    // 3. Conversation workspaces (`<dataDir>/sessions/<id>/workspace/`)
    const sessionsRoot = join(dataDir, "sessions");
    if (existsSync(sessionsRoot)) {
      let sessionDirs: Dirent[] = [];
      try {
        sessionDirs = await readdir(sessionsRoot, { withFileTypes: true });
      } catch {
        sessionDirs = [];
      }
      for (const entry of sessionDirs) {
        if (!entry.isDirectory()) continue;
        const workspaceDir = join(sessionsRoot, entry.name, "workspace");
        if (existsSync(workspaceDir)) {
          await walkRoot(workspaceDir, "__sessions__", "Conversation workspaces", 4);
        }
      }
    }

    // 4. Read-only extra scan folders (Assets Center only; does not alter agent permissions)
    for (const extraDir of config.extraScanDirs) {
      await walkRoot(extraDir, `extra:${normKey(extraDir)}`, basename(extraDir) || extraDir);
    }

    // 5. Explicitly pinned files (even outside configured roots, unless excluded)
    for (const pinnedPath of config.pinnedPaths) {
      if (!isAbsolute(pinnedPath)) continue;
      const key = normKey(pinnedPath);
      if (seenPaths.has(key) || excludedFileKeys.has(key)) continue;
      try {
        const stats = await stat(pinnedPath);
        if (!stats.isFile()) continue;
        seenPaths.add(key);
        records.push({
          path: resolve(pinnedPath),
          name: basename(pinnedPath),
          relativePath: basename(pinnedPath),
          folderPath: dirname(resolve(pinnedPath)),
          projectId: null,
          projectName: "Pinned files",
          updatedAt: stats.mtime.toISOString(),
          pinned: true,
          matchedBy: "pinned",
        });
      } catch {
        /* ignore missing pinned path */
      }
    }

    // Sort records newest-first overall
    records.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    // Group by project (default display), ordering projects by their newest record
    const groupMap = new Map<string, ProjectRecordGroup>();
    for (const rec of records) {
      const gKey = rec.projectId ?? "__pinned__";
      let group = groupMap.get(gKey);
      if (!group) {
        group = { projectId: rec.projectId, projectName: rec.projectName, records: [] };
        groupMap.set(gKey, group);
      }
      group.records.push(rec);
    }
    const groups = [...groupMap.values()].sort((a, b) => {
      const aTop = a.records[0]?.updatedAt ?? "";
      const bTop = b.records[0]?.updatedAt ?? "";
      return bTop.localeCompare(aTop);
    });

    const scannedAtMs = Date.now();
    const result: RecordIndexScanResult = {
      config,
      records,
      groups,
      scannedAt: new Date(scannedAtMs).toISOString(),
      fromCache: false,
    };
    const entry: CachedEntry = {
      result,
      scannedAtMs,
      configFingerprint: fp,
    };
    // Only commit to cache if config has not changed while scanning.
    if (fingerprintFor(dataDir, readRecordIndexConfig(dataDir)) === fp) {
      memoryCache.set(cacheKey, entry);
      persistDiskCache(dataDir, entry);
    }
    return result;
  })();

  inflightScans.set(inflightKey, task);
  try {
    return await task;
  } finally {
    inflightScans.delete(inflightKey);
  }
}

/**
 * Stale-while-revalidate reader for the Assets Center UI:
 * - If `force` is true, always runs a fresh async scan.
 * - Otherwise returns cached results immediately if the config fingerprint
 *   matches, kicking off a background refresh when older than CACHE_STALE_MS.
 */
export async function getProcessRecords(
  dataDir: string,
  options: { force?: boolean } = {},
): Promise<RecordIndexScanResult> {
  if (options.force) return scanProcessRecords(dataDir);
  const cacheKey = normKey(dataDir);
  const config = readRecordIndexConfig(dataDir);
  const fp = fingerprintFor(dataDir, config);

  let cached = memoryCache.get(cacheKey) ?? null;
  if (!cached || cached.configFingerprint !== fp) {
    cached = loadDiskCache(dataDir, fp);
    if (cached) memoryCache.set(cacheKey, cached);
  }
  if (cached && cached.configFingerprint === fp) {
    const age = Date.now() - cached.scannedAtMs;
    if (age > CACHE_STALE_MS) {
      void scanProcessRecords(dataDir).catch(() => {});
    }
    return { ...cached.result, fromCache: true };
  }
  return scanProcessRecords(dataDir);
}
