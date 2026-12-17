import { isImagePath, isHtmlPath } from "../shared/artifact-types.js";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "fs";
import { readdir, stat } from "fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "path";
import { compareTreeEntries, parseFileQuery, relativePathQueryScore } from "../shared/quick-find.js";
import { resolveSessionRoot, resolveSessionsRoot } from "../core/data-dir.js";
import { isAgentSensitivePath, isContainedInRoot, samePath } from "../core/path-verdict.js";
import type { Root } from "../core/root-policy.js";
import { readV4SessionHeader } from "./session-records.js";
import { folderPolicyFor, globalFolderAccessOf, readAppSettings } from "./app-settings.js";
import {
  FileConflictError,
  MAX_TEXT_VIEW_BYTES,
  readTextPreview,
  writeUserTextFile,
  type WriteTextFileOptions,
} from "./text-file-policy.js";
import {
  extractUploadedBinary,
  type ExtractResult,
} from "./workspace-extract.js";

export const SESSION_WORKSPACE_QUOTA_BYTES = 50 * 1024 * 1024;

const TEXT_NATIVE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".csv",
  ".tsv",
  ".json",
  ".html",
  ".htm",
]);
const BINARY_EXTENSIONS = new Set([".docx", ".xlsx", ".pdf"]);
const DOWNLOADABLE_EXTENSIONS = new Set([
  ...TEXT_NATIVE_EXTENSIONS,
  ".md",
  ".txt",
  ".csv",
]);

const MAX_FILE_BYTES: Record<string, number> = {
  ".txt": 2 * 1024 * 1024,
  ".md": 2 * 1024 * 1024,
  ".csv": 2 * 1024 * 1024,
  ".tsv": 2 * 1024 * 1024,
  ".json": 2 * 1024 * 1024,
  ".html": 2 * 1024 * 1024,
  ".htm": 2 * 1024 * 1024,
  ".docx": 10 * 1024 * 1024,
  ".xlsx": 10 * 1024 * 1024,
  ".pdf": 20 * 1024 * 1024,
};

const CONVERTED_SUFFIX = "_converted_from_binary";
export interface WorkspaceUsage {
  sessionBytes: number;
  sessionQuotaBytes: number;
}

export interface WorkspaceFileEntry {
  path: string;
  size: number;
  updatedAt: string | null;
  kind: "text" | "binary-original" | "converted";
  stageable: boolean;
  downloadable: boolean;
  extractStatus?: "failed";
  extractError?: string | null;
  convertedPath?: string | null;
}

export interface WorkspaceFilesResponse {
  directories: string[];
  files: WorkspaceFileEntry[];
  usage: WorkspaceUsage;
  workingFolders: WorkingFolderDescriptor[];
}

export interface WorkingFolderDescriptor {
  id: string;
  path: string;
  role: "primary" | "secondary" | "global";
  managed: boolean;
  available: boolean;
}

/** The browsing root for one working folder; listing and preview pass this
 *  single root to the shared path verdict. */
function workingFolderRoot(folder: WorkingFolderDescriptor): Root {
  return {
    path: folder.path,
    reason: folder.managed ? "session-write" : folder.role === "primary"
      ? "cwd"
      : folder.role === "global"
        ? "global-list"
        : "project-secondary",
  };
}

export interface WorkingTreeEntry {
  folderId: string;
  path: string;
  isDirectory: boolean;
  size: number | null;
  updatedAt: string | null;
  previewable: boolean;
  isSymbolicLink?: true;
}

export interface UploadWorkspaceFileResult {
  originalPath: string;
  convertedPath: string | null;
  extractStatus: "ok" | "failed" | "not-needed";
  extractError?: string;
  entry: WorkspaceFileEntry;
}

function workspaceRoot(dataDir: string, sessionId: string): string {
  const sessionRoot = resolveSessionRoot(dataDir, sessionId);
  if (!sessionRoot || !existsSync(sessionRoot)) {
    throw new Error(`Unknown session id: ${sessionId}`);
  }
  return join(sessionRoot, "workspace");
}

function resolveWorkspaceRelativePath(
  workspaceDir: string,
  requestedPath: string
): string {
  if (!requestedPath || isAbsolute(requestedPath)) {
    throw new Error("Invalid file path");
  }
  const target = resolve(workspaceDir, requestedPath);
  const rel = relative(workspaceDir, target).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("File path must stay inside workspace");
  }
  return rel;
}

/**
 * Staged attachments that are gone (M2: a restored draft drops them). An
 * absolute path is checked as-is (local form only — the route gates it); a
 * relative one inside the conversation's workspace, and counts as gone
 * without one or when it would leave it.
 */
export function missingAttachmentPaths(
  dataDir: string,
  sessionId: string | null,
  paths: string[]
): string[] {
  const workspaceDir = sessionId ? workspaceRoot(dataDir, sessionId) : null;
  return paths.filter((path) => {
    if (isAbsolute(path)) return !existsSync(path);
    if (!workspaceDir) return true;
    try {
      return !existsSync(join(workspaceDir, resolveWorkspaceRelativePath(workspaceDir, path)));
    } catch {
      return true;
    }
  });
}

function dirByteSize(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const visit = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) total += statSync(full).size;
    }
  };
  visit(dir);
  return total;
}

export function getSessionWorkspaceUsage(
  dataDir: string,
  sessionId: string
): number {
  return dirByteSize(workspaceRoot(dataDir, sessionId));
}

export function assertSessionWorkspaceQuota(
  dataDir: string,
  sessionId: string,
  incomingBytes: number
): void {
  const used = getSessionWorkspaceUsage(dataDir, sessionId);
  if (used + incomingBytes > SESSION_WORKSPACE_QUOTA_BYTES) {
    throw new Error("Session workspace storage quota exceeded");
  }
}

export function sanitizeUploadName(name: string): string {
  // Letters and digits of any script stay (a Chinese file name is a name).
  const base = basename(name).replace(/[^\p{L}\p{N}_.\- ()[\]]+/gu, "_");
  if (!base || base === "." || base === "..") {
    throw new Error("Invalid upload file name");
  }
  return base;
}

function maxBytesForExtension(ext: string): number {
  const limit = MAX_FILE_BYTES[ext.toLowerCase()];
  if (!limit) throw new Error(`Unsupported file type: ${ext}`);
  return limit;
}

function isConvertedPath(path: string): boolean {
  const base = basename(path, extname(path));
  return base.endsWith(CONVERTED_SUFFIX);
}

function extractErrorPath(uploadsPath: string): string {
  return `${uploadsPath}.extract-error.json`;
}

function writeExtractError(uploadsRelPath: string, workspaceDir: string, error: string) {
  const target = join(workspaceDir, extractErrorPath(uploadsRelPath));
  mkdirSync(resolve(target, ".."), { recursive: true });
  writeFileSync(
    target,
    JSON.stringify({ error, updatedAt: new Date().toISOString() }, null, 2),
    "utf-8"
  );
}

function readExtractError(uploadsRelPath: string, workspaceDir: string): string | null {
  const target = join(workspaceDir, extractErrorPath(uploadsRelPath));
  if (!existsSync(target)) return null;
  try {
    const parsed = JSON.parse(readFileSync(target, "utf-8")) as { error?: string };
    return parsed.error || "Conversion failed";
  } catch {
    return "Conversion failed";
  }
}

function clearExtractError(uploadsRelPath: string, workspaceDir: string) {
  const target = join(workspaceDir, extractErrorPath(uploadsRelPath));
  if (existsSync(target)) unlinkSync(target);
}

const convertedExtensions = [".md", ".txt", ".csv"] as const;

function convertedRelativePath(sourceName: string, outputExt: ExtractResult["outputExt"]): string {
  // Keep new files apart from legacy names: a legacy stem can itself end in .docx or .pdf.
  return `extracted/by-upload/${sourceName}${CONVERTED_SUFFIX}${outputExt}`;
}

function convertedPaths(workspaceDir: string, uploadsPath: string, deleting = false): string[] {
  const name = basename(uploadsPath);
  const stem = basename(name, extname(name));
  const current = convertedExtensions.map((ext) => convertedRelativePath(name, ext));
  const legacy = convertedExtensions.map((ext) => `extracted/${stem}${CONVERTED_SUFFIX}${ext}`)
    .filter((path) => existsSync(join(workspaceDir, path)));
  if (legacy.length === 0) return current;

  const uploadsDir = join(workspaceDir, "uploads");
  const names = readdirSync(uploadsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name);
  const owners = names.filter((candidate) => samePath(basename(candidate, extname(candidate)), stem));
  // Remove ambiguous derived data when deleting an original, so it cannot
  // be mistaken for the survivor's extraction after the deletion.
  return deleting || owners.length === 1 ? [...current, ...legacy] : current;
}

function writeConvertedFile(
  workspaceDir: string,
  relativePath: string,
  content: string
): void {
  const target = join(workspaceDir, relativePath);
  mkdirSync(resolve(target, ".."), { recursive: true });
  const temp = `${target}.${Date.now()}.tmp`;
  writeFileSync(temp, content, "utf-8");
  renameSync(temp, target);
}

function fileEntry(
  workspaceDir: string,
  relPath: string,
  kind: WorkspaceFileEntry["kind"],
  options: Partial<WorkspaceFileEntry> = {}
): WorkspaceFileEntry {
  const full = join(workspaceDir, relPath);
  const stats = statSync(full);
  const ext = extname(relPath).toLowerCase();
  const downloadable =
    kind !== "binary-original" && DOWNLOADABLE_EXTENSIONS.has(ext);
  return {
    path: relPath,
    size: stats.size,
    updatedAt: stats.mtime.toISOString(),
    kind,
    stageable: options.stageable ?? kind !== "binary-original",
    downloadable,
    ...options,
  };
}

export function listWorkspaceFiles(
  dataDir: string,
  sessionId: string,
): WorkspaceFilesResponse {
  const workspaceDir = workspaceRoot(dataDir, sessionId);
  const entries: WorkspaceFileEntry[] = [];
  const directories: string[] = [];
  let sessionBytes = 0;
  const visit = (dir: string, prefix: string) => {
    const children = readdirSync(dir, { withFileTypes: true });
    if (prefix && children.length === 0) directories.push(prefix);
    for (const entry of children) {
      const full = join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(full, rel);
        continue;
      }
      if (!entry.isFile() && !(entry.isSymbolicLink() && statSync(full, { throwIfNoEntry: false })?.isFile())) continue;
      const ext = extname(rel).toLowerCase();
      let file: WorkspaceFileEntry;
      if (rel.startsWith("uploads/") && BINARY_EXTENSIONS.has(ext)) {
        const convertedPath = convertedPaths(workspaceDir, rel)
          .find((candidate) => existsSync(join(workspaceDir, candidate))) ?? null;
        file = fileEntry(workspaceDir, rel, "binary-original", {
          stageable: false,
          downloadable: false,
          convertedPath,
          extractStatus: convertedPath ? undefined : "failed",
          extractError: convertedPath ? null : readExtractError(rel, workspaceDir),
        });
      } else if (rel.startsWith("extracted/") && isConvertedPath(rel)) {
        file = fileEntry(workspaceDir, rel, "converted");
      } else {
        file = fileEntry(workspaceDir, rel, "text", {
          stageable: TEXT_NATIVE_EXTENSIONS.has(ext) || isImagePath(rel),
        });
      }
      entries.push(file);
      if (entry.isFile()) sessionBytes += file.size;
    }
  };
  if (existsSync(workspaceDir)) visit(workspaceDir, "");

  entries.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files: entries,
    directories,
    workingFolders: describeWorkingFolders(dataDir, sessionId),
    usage: {
      sessionBytes,
      sessionQuotaBytes: SESSION_WORKSPACE_QUOTA_BYTES,
    },
  };
}

export type WorkingFileOwner = string | { primaryDir: string | null };

export function describeWorkingFolders(
  dataDir: string,
  owner: WorkingFileOwner,
): WorkingFolderDescriptor[] {
  const settings = readAppSettings(dataDir);
  const managedDir = typeof owner === "string" ? workspaceRoot(dataDir, owner) : null;
  const primaryDir = typeof owner === "string"
    ? readV4SessionHeader(join(resolveSessionRoot(dataDir, owner)!, "records"))?.workspace?.primaryDir ?? null
    : owner.primaryDir;
  const policy = folderPolicyFor(settings, primaryDir);
  const project = primaryDir
    ? [primaryDir, ...policy.projectSecondaryDirs]
    : managedDir ? [managedDir] : [];
  // Keep each global folder's stable 1-based position from the unfiltered
  // global list so toggling an earlier entry to `index-only` never renumbers
  // open `global-N` references for later folders.
  const visibleGlobals = (settings.workingFolders?.global ?? [])
    .map((entry, idx) => ({ path: entry.path, originalIndex: idx + 1 }))
    .filter((_, idx) => globalFolderAccessOf((settings.workingFolders?.global ?? [])[idx]) !== "index-only");
  const folders: WorkingFolderDescriptor[] = [
    ...project.map((path, index): WorkingFolderDescriptor => {
      const resolved = resolve(path);
      return {
        id: index === 0 ? "primary" : `secondary-${index}`,
        path: resolved,
        role: index === 0 ? "primary" : "secondary",
        managed: managedDir !== null && samePath(resolved, managedDir),
        available: statSync(resolved, { throwIfNoEntry: false })?.isDirectory() ?? false,
      };
    }),
    ...visibleGlobals.map(({ path, originalIndex }): WorkingFolderDescriptor => {
      const resolved = resolve(path);
      return {
        id: `global-${originalIndex}`,
        path: resolved,
        role: "global",
        managed: managedDir !== null && samePath(resolved, managedDir),
        available: statSync(resolved, { throwIfNoEntry: false })?.isDirectory() ?? false,
      };
    }),
  ];
  if (managedDir && !folders.some(folder => folder.managed)) folders.push({
    id: "managed", path: managedDir, role: "secondary", managed: true,
    available: statSync(managedDir, { throwIfNoEntry: false })?.isDirectory() ?? false,
  });
  return folders;
}

export function listWorkingFolderChildren(
  dataDir: string,
  owner: WorkingFileOwner,
  folderId: string,
  requestedPath = "",
  desktop = false,
): { folderId: string; path: string; entries: WorkingTreeEntry[] } {
  const folder = describeWorkingFolders(dataDir, owner).find(
    (item) => item.id === folderId,
  );
  if (!folder?.available) throw new Error("This folder is not available");
  const normalized = requestedPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const target = resolve(folder.path, normalized);
  const fromFolder = relative(folder.path, target);
  if (fromFolder === ".." || fromFolder.startsWith("../") || fromFolder.startsWith("..\\") || isAbsolute(fromFolder)) {
    throw new Error("File path must stay inside the selected folder");
  }
  const stats = statSync(target, { throwIfNoEntry: false });
  if (!stats?.isDirectory()) throw new Error("Folder not found");
  // Human browsing keeps folder containment without applying the agent's
  // sensitive-path block (owner 2026-12-15).
  if (!desktop && !isContainedInRoot(target, workingFolderRoot(folder))) {
    throw new Error("File path must stay inside the selected folder");
  }

  const entries = readdirSync(target, { withFileTypes: true })
    .flatMap((entry): WorkingTreeEntry[] => {
      const path = (normalized ? `${normalized}/${entry.name}` : entry.name).replace(/\\/g, "/");
      const symbolic = entry.isSymbolicLink();
      if (symbolic && !desktop) return [];
      const entryStats = entry.isFile() || symbolic ? statSync(join(target, entry.name), { throwIfNoEntry: false }) : null;
      if (entry.isDirectory() || entryStats?.isDirectory()) {
        return [{
          folderId,
          path,
          isDirectory: true,
          size: null,
          updatedAt: null,
          previewable: false,
          ...(symbolic ? { isSymbolicLink: true } : {}),
        }];
      }
      if (!entryStats?.isFile()) return [];
      return [{
        folderId,
        path,
        isDirectory: false,
        size: entryStats.size,
        updatedAt: entryStats.mtime.toISOString(),
        previewable: isImagePath(path) || isHtmlPath(path) || entryStats.size <= MAX_TEXT_VIEW_BYTES,
      }];
    })
    .sort((left, right) =>
      compareTreeEntries(
        { name: basename(left.path), isDirectory: left.isDirectory },
        { name: basename(right.path), isDirectory: right.isDirectory },
      ),
    );
  return { folderId, path: normalized, entries };
}

export interface SearchablePath {
  name: string;
  path: string;
  absolutePath: string;
  isDirectory: boolean;
}

/** High-volume generated/VCS directories and OS metadata files skipped during
 *  recursive search & recent scans (user-editable dot folders like `.claude` stay searchable). */
const SEARCH_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "__pycache__",
  ".rproj.user",
  ".pytest_cache",
  ".mypy_cache",
]);
const SEARCH_SKIP_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** Every path a folder search scores, walked asynchronously so a large
 *  folder never blocks the server (in the desktop app, its main process). */
export async function listSearchablePaths(
  root: string,
  signal?: AbortSignal,
  options: { includeSkippedDirs?: Set<string> } = {},
): Promise<SearchablePath[]> {
  const paths: SearchablePath[] = [];
  let sinceYield = 0;
  const visit = async (absoluteDir: string, relativeDir: string): Promise<void> => {
    for (const entry of await readdir(absoluteDir, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (!entry.isDirectory() && !entry.isFile()) continue;
      const lowerName = entry.name.toLowerCase();
      if (entry.isDirectory() && SEARCH_SKIP_DIRS.has(lowerName) && !options.includeSkippedDirs?.has(lowerName)) continue;
      if (entry.isFile() && SEARCH_SKIP_FILES.has(lowerName)) continue;
      const path = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      const absolutePath = join(absoluteDir, entry.name);
      paths.push({ name: entry.name, path, absolutePath, isDirectory: entry.isDirectory() });
      if (entry.isDirectory()) await visit(absolutePath, path);
      if (++sinceYield >= 500) {
        sinceYield = 0;
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
  };
  await visit(root, "");
  return paths;
}

// One path list per folder root, reused while the client's search token
// lasts (typing refines a query); a new search or a refresh brings a new
// token and a fresh walk. The walk is shared, so one keystroke's request
// giving up does not stop it for the next.
// ponytail: files created mid-search appear only on the next search; keeps the last token per root.
const searchablePathCache = new Map<string, { token: string; controller: AbortController; paths: Promise<SearchablePath[]> }>();

function cachedSearchablePaths(root: string, token: string): Promise<SearchablePath[]> {
  const cached = searchablePathCache.get(root);
  if (cached?.token === token) return cached.paths;
  cached?.controller.abort();
  const controller = new AbortController();
  const paths = listSearchablePaths(root, controller.signal);
  const entry = { token, controller, paths };
  searchablePathCache.set(root, entry);
  paths.catch(() => {
    if (searchablePathCache.get(root) === entry) searchablePathCache.delete(root);
  });
  return paths;
}

export async function searchWorkingFolder(
  dataDir: string,
  owner: WorkingFileOwner,
  folderId: string,
  rawQuery: string,
  limit = 200,
  options: { token?: string; signal?: AbortSignal } = {},
): Promise<{ folderId: string; path: string; entries: WorkingTreeEntry[]; truncated: boolean }> {
  const folder = describeWorkingFolders(dataDir, owner).find((item) => item.id === folderId);
  if (!folder?.available) throw new Error("This folder is not available");
  const query = parseFileQuery(rawQuery);
  if (!query.terms.length) return { folderId, path: "", entries: [], truncated: false };

  const root = realpathSync(folder.path);
  const explicitSkipped = new Set(
    [...SEARCH_SKIP_DIRS].filter((dir) => query.terms.some((term) => term === dir)),
  );
  const paths = explicitSkipped.size > 0
    ? await listSearchablePaths(root, options.signal, { includeSkippedDirs: explicitSkipped })
    : options.token
      ? await cachedSearchablePaths(root, options.token)
      : await listSearchablePaths(root, options.signal);
  options.signal?.throwIfAborted();
  const entries: WorkingTreeEntry[] = [];
  const matches = paths
    .map((item) => ({ ...item, score: relativePathQueryScore(query, item.name, item.path, item.absolutePath) }))
    .filter((item) => item.score > 0);
  matches.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  for (const match of matches.slice(0, limit)) {
    if (match.isDirectory) entries.push({
      folderId, path: match.path, isDirectory: true,
      size: null, updatedAt: null, previewable: false,
    });
    else {
      // A cached list may name a file deleted since the walk.
      const stats = statSync(match.absolutePath, { throwIfNoEntry: false });
      if (!stats) continue;
      entries.push({
        folderId, path: match.path, isDirectory: false,
        size: stats.size, updatedAt: stats.mtime.toISOString(),
        previewable: isImagePath(match.path) || isHtmlPath(match.path) || stats.size <= MAX_TEXT_VIEW_BYTES,
      });
    }
  }
  return { folderId, path: "", entries, truncated: matches.length > limit };
}

/** A folder's most recently modified files, newest first (Files' "Recently modified" order). */
export async function recentWorkingFiles(
  dataDir: string,
  owner: WorkingFileOwner,
  folderId: string,
  limit = 200,
  signal?: AbortSignal,
): Promise<{ folderId: string; path: string; entries: WorkingTreeEntry[]; truncated: boolean }> {
  const folder = describeWorkingFolders(dataDir, owner).find((item) => item.id === folderId);
  if (!folder?.available) throw new Error("This folder is not available");
  const paths = await listSearchablePaths(realpathSync(folder.path), signal);
  // Async stats: a large folder must not block the server while it is read.
  const files: Array<{ path: string; stats: Stats }> = [];
  for (const item of paths) {
    if (item.isDirectory) continue;
    signal?.throwIfAborted();
    const stats = await stat(item.absolutePath).catch(() => null);
    if (stats) files.push({ path: item.path, stats });
  }
  files.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs || a.path.localeCompare(b.path));
  return {
    folderId,
    path: "",
    entries: files.slice(0, limit).map(({ path, stats }) => ({
      folderId, path, isDirectory: false,
      size: stats.size, updatedAt: stats.mtime.toISOString(),
      previewable: isImagePath(path) || isHtmlPath(path) || stats.size <= MAX_TEXT_VIEW_BYTES,
    })),
    truncated: files.length > limit,
  };
}

export function resolveWorkingReadableFile(
  dataDir: string,
  owner: WorkingFileOwner,
  requestedPath: string
) {
  const [folderId, ...parts] = requestedPath.replace(/\\/g, "/").split("/");
  const relPath = parts.join("/");
  const folder = describeWorkingFolders(dataDir, owner).find(
    (item) => item.id === folderId
  );
  if (!folder || !relPath || isAbsolute(relPath)) throw new Error("Invalid folder path");
  const target = resolve(folder.path, relPath);
  if (relative(folder.path, target) === "") {
    throw new Error("File path must stay inside the selected folder");
  }
  // Human preview keeps folder containment without applying the agent's
  // sensitive-path block (owner 2026-12-15); agent tools still use `verdict`.
  if (!isContainedInRoot(target, workingFolderRoot(folder))) {
    throw new Error("File path must stay inside the selected folder");
  }
  const stats = statSync(target, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new Error("File not found in this folder");
  return { target, folder, stats };
}

export function readWorkingFolderTextFile(dataDir: string, owner: WorkingFileOwner, requestedPath: string) {
  const { target, folder, stats } = resolveWorkingReadableFile(dataDir, owner, requestedPath);
  const folderId = folder.id;
  return {
    root: "working" as const,
    path: `${folderId}/${relative(folder.path, target).replace(/\\/g, "/")}`,
    // Stable identity of the folder this address resolved to: saves carry it
    // back so a repointed folder refuses instead of silently writing the
    // draft into the new folder's same-named file.
    folderPath: folder.path,
    size: stats.size,
    updatedAt: stats.mtime.toISOString(),
    ...readTextPreview(target, stats),
    ...(isAgentSensitivePath(target) ? { agentHidden: true } : {}),
  };
}

/**
 * The user's own edit into a working folder — the write twin of
 * `readWorkingFolderTextFile` (owner ruling 2026-09-15). Local mode only
 * (the route gates that); it deliberately does NOT consult the Settings
 * "editable" tick, which is the agent's write grant, not the user's.
 */
export function writeWorkingFolderTextFile(
  dataDir: string,
  owner: WorkingFileOwner,
  requestedPath: string,
  content: string,
  options: WriteTextFileOptions = {}
): ReturnType<typeof readWorkingFolderTextFile> {
  const [folderId, ...parts] = requestedPath.replace(/\\/g, "/").split("/");
  const relPath = parts.join("/");
  const folder = describeWorkingFolders(dataDir, owner).find(
    (item) => item.id === folderId
  );
  if (!folder || !relPath || isAbsolute(relPath)) throw new Error("Invalid folder path");
  // The folder identity check: the address (primary / secondary-N) resolves
  // to whatever the settings say NOW, so a repoint since load refuses the
  // save (409 → the conflict bar) instead of writing the draft into the new
  // folder's same-named file. Like the staleness check, force and
  // conflictCopy are the conscious ways past it.
  if (
    !options.force &&
    !options.conflictCopy &&
    options.expectedFolderPath !== undefined &&
    folder.path !== options.expectedFolderPath
  ) {
    throw new FileConflictError(null);
  }
  const target = resolve(folder.path, relPath);
  if (relative(folder.path, target) === "") {
    throw new Error("File path must stay inside the selected folder");
  }
  // Human edits keep folder containment without applying the agent's
  // sensitive-path block (owner 2026-12-15).
  if (!isContainedInRoot(target, workingFolderRoot(folder))) {
    throw new Error("File path must stay inside the selected folder");
  }
  const stats = statSync(target, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new Error("File not found in this folder");
  const finalPath = writeUserTextFile(target, content, options);
  return readWorkingFolderTextFile(
    dataDir,
    owner,
    `${folderId}/${relative(folder.path, finalPath).replace(/\\/g, "/")}`
  );
}

/** A file name the user typed: one segment, no path. */
function checkFileName(name: unknown): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed || trimmed === "." || trimmed === ".." || /[\\/\x00-\x1f]/.test(trimmed) || trimmed.length > 200) {
    throw new Error("Invalid file name");
  }
  return trimmed;
}

/** A folder of this owner and a path inside it that the user may write. */
function writableInFolder(folder: WorkingFolderDescriptor, target: string): void {
  if (relative(folder.path, target) === "" || !folder.available || !isContainedInRoot(target, workingFolderRoot(folder))) {
    throw new Error("File path must stay inside the selected folder");
  }
}

/**
 * The user's new note (owner 2026-11-26): an empty file at the top of the
 * main folder, which is the conversation folder when there is no project.
 * No extension means Markdown; a taken name gets " 2", " 3"… before it.
 */
export function createWorkingFolderTextFile(dataDir: string, owner: WorkingFileOwner, name: unknown) {
  const folder = describeWorkingFolders(dataDir, owner).find((item) => item.id === "primary");
  if (!folder) throw new Error("This conversation has no folder");
  let wanted = checkFileName(name);
  if (!extname(wanted)) wanted += ".md";
  const ext = extname(wanted);
  const stem = wanted.slice(0, -ext.length);
  for (let n = 1; n < 1000; n++) {
    const fileName = n === 1 ? wanted : `${stem} ${n}${ext}`;
    const target = resolve(folder.path, fileName);
    writableInFolder(folder, target);
    try {
      writeFileSync(target, "", { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    return readWorkingFolderTextFile(dataDir, owner, `primary/${fileName}`);
  }
  throw new Error("Too many files with this name");
}

/**
 * The user's rename of one file in place (owner 2026-11-26). `working`
 * paths are "<folderId>/<path>"; `workspace` paths are in the conversation
 * folder, whose attachments keep their names (messages point at them).
 */
export function renameWorkingFolderFile(
  dataDir: string,
  owner: WorkingFileOwner,
  root: unknown,
  requestedPath: unknown,
  name: unknown,
): { root: "working" | "workspace"; path: string; absolutePath: string } {
  if ((root !== "working" && root !== "workspace") || typeof requestedPath !== "string") throw new Error("Invalid folder path");
  const normalized = requestedPath.replace(/\\/g, "/");
  const folders = describeWorkingFolders(dataDir, owner);
  let folder: WorkingFolderDescriptor | undefined;
  let relPath: string;
  if (root === "workspace") {
    if (/^(uploads|extracted)\//.test(normalized)) throw new Error("Attachments keep their names");
    folder = folders.find((item) => item.managed);
    relPath = normalized;
  } else {
    const [folderId, ...parts] = normalized.split("/");
    folder = folders.find((item) => item.id === folderId);
    relPath = parts.join("/");
  }
  if (!folder || !relPath || isAbsolute(relPath)) throw new Error("Invalid folder path");
  const from = resolve(folder.path, relPath);
  writableInFolder(folder, from);
  if (!statSync(from, { throwIfNoEntry: false })?.isFile()) throw new Error("File not found in this folder");
  const to = join(dirname(from), checkFileName(name));
  writableInFolder(folder, to);
  if (to === from) return { root, path: normalized, absolutePath: from };
  // Only a different spelling of the same name may land on an existing file.
  if (existsSync(to) && !samePath(to, from)) throw new Error("A file with this name already exists");
  renameSync(from, to);
  const rel = relative(folder.path, to).replace(/\\/g, "/");
  return { root, path: root === "working" ? `${folder.id}/${rel}` : rel, absolutePath: to };
}

/** Resolve the exact entry shown in the confirmation, inside a listed folder. */
export function resolveWorkingTrashTarget(dataDir: string, owner: WorkingFileOwner, root: string, path: string, expectedPath: string): string {
  if (root !== "working" && root !== "workspace") throw new Error("Invalid folder path");
  const folders = describeWorkingFolders(dataDir, owner);
  const [folderId, ...parts] = path.split("/");
  const folder = root === "workspace" ? folders.find((item) => item.managed) : folders.find((item) => item.id === folderId);
  const relativePath = root === "workspace" ? path : parts.join("/");
  if (!folder || !relativePath || isAbsolute(relativePath)) throw new Error("Invalid folder path");
  const target = resolve(folder.path, relativePath);
  if (!isAbsolute(expectedPath) || !samePath(target, resolve(expectedPath))) throw new Error("The file tree location changed. Refresh the tree and try again.");
  writableInFolder(folder, target);
  return target;
}

export function isWorkspaceDownloadAllowed(path: string): boolean {
  const ext = extname(path).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext) && path.startsWith("uploads/")) return false;
  return DOWNLOADABLE_EXTENSIONS.has(ext);
}

async function runExtraction(
  workspaceDir: string,
  uploadsRelPath: string
): Promise<{ convertedPath: string | null; extractStatus: "ok" | "failed"; extractError?: string }> {
  const source = join(workspaceDir, uploadsRelPath);
  clearExtractError(uploadsRelPath, workspaceDir);
  try {
    const extracted = await extractUploadedBinary(source);
    const convertedPath = convertedRelativePath(basename(uploadsRelPath), extracted.outputExt);
    writeConvertedFile(workspaceDir, convertedPath, extracted.content);
    return { convertedPath, extractStatus: "ok" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeExtractError(uploadsRelPath, workspaceDir, message);
    return { convertedPath: null, extractStatus: "failed", extractError: message };
  }
}

export async function uploadWorkspaceFile(
  dataDir: string,
  sessionId: string,
  originalName: string,
  buffer: Buffer
): Promise<UploadWorkspaceFileResult> {
  const safeName = sanitizeUploadName(originalName);
  const ext = extname(safeName).toLowerCase();
  if (!TEXT_NATIVE_EXTENSIONS.has(ext) && !BINARY_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file type: ${ext}`);
  }
  if (buffer.byteLength > maxBytesForExtension(ext)) {
    throw new Error(`File exceeds size limit for ${ext}`);
  }
  assertSessionWorkspaceQuota(dataDir, sessionId, buffer.byteLength);

  const workspaceDir = workspaceRoot(dataDir, sessionId);
  const uploadsDir = join(workspaceDir, "uploads");
  mkdirSync(uploadsDir, { recursive: true });
  const uploadsRelPath = `uploads/${safeName}`;
  const target = join(workspaceDir, uploadsRelPath);
  if (existsSync(target)) {
    throw new Error("A file with this name already exists in uploads");
  }
  const temp = `${target}.${Date.now()}.tmp`;
  writeFileSync(temp, buffer);
  renameSync(temp, target);

  if (TEXT_NATIVE_EXTENSIONS.has(ext)) {
    const entry = fileEntry(workspaceDir, uploadsRelPath, "text");
    return {
      originalPath: uploadsRelPath,
      convertedPath: null,
      extractStatus: "not-needed",
      entry,
    };
  }

  const extraction = await runExtraction(workspaceDir, uploadsRelPath);
  const entry = fileEntry(workspaceDir, uploadsRelPath, "binary-original", {
    stageable: false,
    downloadable: false,
    convertedPath: extraction.convertedPath,
    extractStatus: extraction.extractStatus === "failed" ? "failed" : undefined,
    extractError: extraction.extractError ?? null,
  });
  return {
    originalPath: uploadsRelPath,
    convertedPath: extraction.convertedPath,
    extractStatus: extraction.extractStatus,
    extractError: extraction.extractError,
    entry,
  };
}

export async function retryWorkspaceExtraction(
  dataDir: string,
  sessionId: string,
  uploadsRelPath: string
): Promise<UploadWorkspaceFileResult> {
  const workspaceDir = workspaceRoot(dataDir, sessionId);
  const normalized = resolveWorkspaceRelativePath(workspaceDir, uploadsRelPath);
  if (!normalized.startsWith("uploads/")) {
    throw new Error("Retry is only supported for uploads paths");
  }
  const ext = extname(normalized).toLowerCase();
  if (!BINARY_EXTENSIONS.has(ext)) {
    throw new Error("Retry is only supported for binary uploads");
  }
  const source = join(workspaceDir, normalized);
  if (!existsSync(source)) {
    throw new Error("Upload file not found");
  }
  for (const path of convertedPaths(workspaceDir, normalized)) {
    const candidate = join(workspaceDir, path);
    if (existsSync(candidate)) unlinkSync(candidate);
  }
  const extraction = await runExtraction(workspaceDir, normalized);
  const entry = fileEntry(workspaceDir, normalized, "binary-original", {
    stageable: false,
    downloadable: false,
    convertedPath: extraction.convertedPath,
    extractStatus: extraction.extractStatus === "failed" ? "failed" : undefined,
    extractError: extraction.extractError ?? null,
  });
  return {
    originalPath: normalized,
    convertedPath: extraction.convertedPath,
    extractStatus: extraction.extractStatus,
    extractError: extraction.extractError,
    entry,
  };
}

export function deleteWorkspaceFile(
  dataDir: string,
  sessionId: string,
  requestedPath: string
): { deleted: string[] } {
  const workspaceDir = workspaceRoot(dataDir, sessionId);
  const rel = resolveWorkspaceRelativePath(workspaceDir, requestedPath);
  const deleted: string[] = [];
  const removeIfExists = (path: string) => {
    const full = join(workspaceDir, path);
    if (!existsSync(full)) return;
    unlinkSync(full);
    deleted.push(path);
  };

  if (rel.startsWith("uploads/") && BINARY_EXTENSIONS.has(extname(rel).toLowerCase())) {
    const converted = convertedPaths(workspaceDir, rel, true);
    removeIfExists(rel);
    removeIfExists(extractErrorPath(rel));
    converted.forEach(removeIfExists);
    return { deleted };
  }

  removeIfExists(rel);
  return { deleted };
}
