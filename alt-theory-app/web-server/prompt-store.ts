/**
 * User-defined reusable prompts (`~/.alt-theory/data/prompts/*.md`).
 *
 * A prompt is a plain Markdown (or text) file whose basename is its display
 * and slash-palette name. Unlike skills, prompts have no procedure metadata or
 * turn semantics: when selected, their text is sent verbatim as the user's own
 * words. Future edits open the `.md` file in the standard right-pane editor.
 */
import { randomUUID } from "crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from "fs";
import { basename, extname, isAbsolute, join, resolve } from "path";
import { isPathInside, samePath } from "../core/path-verdict.js";
import { MAX_TEXT_EDIT_BYTES } from "./text-file-policy.js";

export type PromptSource = "user-prompts" | "extra-folder";

export interface DiscoveredPrompt {
  /** Stable identifier for Steer buttons and selection: `prompt:<name>`. */
  id: string;
  /** Basename without extension (also the `/name` trigger). */
  name: string;
  /** Short one-line summary for menus and tooltips. */
  description: string;
  /** Full prompt text (sent verbatim as the user's own words). */
  body: string;
  /** Absolute file path on disk (editable directly in the right pane). */
  path: string;
  source: PromptSource;
  sourceLabel: string;
  updatedAt: string;
}

export interface TrashedPrompt {
  trashId: string;
  name: string;
  originalPath: string;
  trashedAt: string;
  preview: string;
}

const PROMPT_EXTENSIONS = new Set([".md", ".txt"]);

export function userPromptsDir(dataDir: string): string {
  return join(dataDir, "prompts");
}

function promptsTrashDir(dataDir: string): string {
  return join(dataDir, "prompts-trash");
}

export function promptButtonId(name: string): string {
  return `prompt:${name}`;
}

export function isPromptButtonId(id: string): boolean {
  return id.startsWith("prompt:");
}

export function promptNameFromButtonId(id: string): string | null {
  return id.startsWith("prompt:") ? id.slice("prompt:".length) : null;
}

function sanitizePromptName(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/\.(md|txt)$/i, "")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (!stripped || stripped === "." || stripped === "..") {
    return "Untitled prompt";
  }
  return stripped;
}

function summarizePrompt(body: string): string {
  const firstLine = body
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  return firstLine.length > 90 ? `${firstLine.slice(0, 89)}…` : firstLine;
}

function readPromptFile(
  filePath: string,
  source: PromptSource,
  sourceLabel: string,
): DiscoveredPrompt | null {
  const stats = statSync(filePath, { throwIfNoEntry: false });
  if (!stats?.isFile() || stats.size > MAX_TEXT_EDIT_BYTES) return null;
  let body: string;
  try {
    body = readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
  const ext = extname(filePath);
  const name = basename(filePath, ext).trim();
  if (!name) return null;
  return {
    id: promptButtonId(name),
    name,
    description: summarizePrompt(body),
    body,
    path: resolve(filePath),
    source,
    sourceLabel,
    updatedAt: stats.mtime.toISOString(),
  };
}

function folderLabel(dir: string): string {
  const base = basename(dir);
  if (!base) return dir;
  return base;
}

export function discoverPrompts(
  dataDir: string,
  extraDirs: string[] = [],
): DiscoveredPrompt[] {
  const primaryDir = userPromptsDir(dataDir);
  const locations: Array<{ dir: string; source: PromptSource; label: string }> = [
    { dir: primaryDir, source: "user-prompts", label: "My prompts" },
    ...extraDirs
      .filter((d) => typeof d === "string" && d.trim())
      .map((d) => {
        const resolved = resolve(d.trim());
        return { dir: resolved, source: "extra-folder" as const, label: folderLabel(resolved) };
      }),
  ];

  const seenPaths = new Set<string>();
  const seenNames = new Set<string>();
  const prompts: DiscoveredPrompt[] = [];

  for (const loc of locations) {
    if (!existsSync(loc.dir)) continue;
    let entries: Dirent[];
    try {
      entries = readdirSync(loc.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      if (!PROMPT_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      const fullPath = resolve(join(loc.dir, entry.name));
      const pathKey = process.platform === "win32" ? fullPath.toLowerCase() : fullPath;
      if (seenPaths.has(pathKey)) continue;
      const item = readPromptFile(fullPath, loc.source, loc.label);
      if (!item) continue;
      const nameKey = item.name.toLowerCase();
      if (seenNames.has(nameKey)) continue;
      seenPaths.add(pathKey);
      seenNames.add(nameKey);
      prompts.push(item);
    }
  }

  prompts.sort((a, b) => a.name.localeCompare(b.name));
  return prompts;
}

function allocatePromptPath(dir: string, desiredName: string): string {
  mkdirSync(dir, { recursive: true });
  const base = sanitizePromptName(desiredName);
  for (let n = 1; n < 1000; n++) {
    const candidateName = n === 1 ? base : `${base} ${n}`;
    const candidate = resolve(join(dir, `${candidateName}.md`));
    if (!existsSync(candidate)) return candidate;
  }
  return resolve(join(dir, `${base} ${Date.now()}.md`));
}

export function createUserPrompt(
  dataDir: string,
  input: { name: string; content: string },
): DiscoveredPrompt {
  const content = typeof input.content === "string" ? input.content : "";
  if (Buffer.byteLength(content, "utf-8") > MAX_TEXT_EDIT_BYTES) {
    throw new Error(`Prompt exceeds ${MAX_TEXT_EDIT_BYTES} byte limit`);
  }
  const dir = userPromptsDir(dataDir);
  const target = allocatePromptPath(dir, input.name);
  writeFileSync(target, content, "utf-8");
  const created = readPromptFile(target, "user-prompts", "My prompts");
  if (!created) throw new Error("Could not read saved prompt");
  return created;
}

export function importPromptFile(
  dataDir: string,
  sourcePath: string,
): DiscoveredPrompt {
  if (!sourcePath || !isAbsolute(sourcePath)) {
    throw new Error("Expected an absolute file path.");
  }
  const ext = extname(sourcePath).toLowerCase();
  if (!PROMPT_EXTENSIONS.has(ext)) {
    throw new Error("Only .md and .txt files can be imported as prompts.");
  }
  const stats = statSync(sourcePath, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new Error("File not found.");
  if (stats.size > MAX_TEXT_EDIT_BYTES) {
    throw new Error(`Prompt exceeds ${MAX_TEXT_EDIT_BYTES} byte limit`);
  }
  const content = readFileSync(sourcePath, "utf-8").replace(/^\uFEFF/, "");
  const name = basename(sourcePath, ext);
  return createUserPrompt(dataDir, { name, content });
}

export function trashUserPrompt(
  dataDir: string,
  filePath: string,
): TrashedPrompt {
  if (!filePath || !isAbsolute(filePath)) {
    throw new Error("Expected an absolute prompt file path.");
  }
  const resolved = resolve(filePath);
  const primaryDir = resolve(userPromptsDir(dataDir));
  if (!isPathInside(primaryDir, resolved) || samePath(primaryDir, resolved)) {
    throw new Error("Only prompts in the Alt Theory prompts folder can be moved to Trash.");
  }
  const stats = statSync(resolved, { throwIfNoEntry: false });
  if (!stats?.isFile()) throw new Error("Prompt file not found.");
  const body = readFileSync(resolved, "utf-8");
  const name = basename(resolved, extname(resolved));
  const trashDir = promptsTrashDir(dataDir);
  mkdirSync(trashDir, { recursive: true });
  const trashId = randomUUID();
  const trashedFile = join(trashDir, `${trashId}.md`);
  const metaFile = join(trashDir, `${trashId}.meta.json`);
  const meta: TrashedPrompt = {
    trashId,
    name,
    originalPath: resolved,
    trashedAt: new Date().toISOString(),
    preview: summarizePrompt(body),
  };
  renameSync(resolved, trashedFile);
  writeFileSync(metaFile, JSON.stringify(meta, null, 2), "utf-8");
  return meta;
}

export function listTrashedPrompts(dataDir: string): TrashedPrompt[] {
  const trashDir = promptsTrashDir(dataDir);
  if (!existsSync(trashDir)) return [];
  const items: TrashedPrompt[] = [];
  for (const entry of readdirSync(trashDir)) {
    if (!entry.endsWith(".meta.json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(trashDir, entry), "utf-8")) as TrashedPrompt;
      if (parsed?.trashId && existsSync(join(trashDir, `${parsed.trashId}.md`))) {
        items.push(parsed);
      }
    } catch {
      /* skip corrupt meta */
    }
  }
  items.sort((a, b) => Date.parse(b.trashedAt) - Date.parse(a.trashedAt));
  return items;
}

function assertSafeTrashId(trashId: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(trashId)) {
    throw new Error("Invalid trash id.");
  }
}

export function restoreTrashedPrompt(
  dataDir: string,
  trashId: string,
): DiscoveredPrompt {
  assertSafeTrashId(trashId);
  const trashDir = promptsTrashDir(dataDir);
  const trashedFile = join(trashDir, `${trashId}.md`);
  const metaFile = join(trashDir, `${trashId}.meta.json`);
  if (!existsSync(trashedFile) || !existsSync(metaFile)) {
    throw new Error("Trashed prompt not found.");
  }
  const meta = JSON.parse(readFileSync(metaFile, "utf-8")) as TrashedPrompt;
  const target = allocatePromptPath(userPromptsDir(dataDir), meta.name);
  renameSync(trashedFile, target);
  try {
    unlinkSync(metaFile);
  } catch {
    /* already removed */
  }
  const restored = readPromptFile(target, "user-prompts", "My prompts");
  if (!restored) throw new Error("Could not read restored prompt.");
  return restored;
}

export function permanentlyDeleteTrashedPrompt(
  dataDir: string,
  trashId: string,
): void {
  assertSafeTrashId(trashId);
  const trashDir = promptsTrashDir(dataDir);
  const trashedFile = join(trashDir, `${trashId}.md`);
  const metaFile = join(trashDir, `${trashId}.meta.json`);
  if (existsSync(trashedFile)) unlinkSync(trashedFile);
  if (existsSync(metaFile)) unlinkSync(metaFile);
}
