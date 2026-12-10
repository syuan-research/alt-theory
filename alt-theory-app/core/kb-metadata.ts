import { existsSync, readdirSync, readFileSync } from "fs";
import { basename, extname, join, relative, resolve } from "path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

/**
 * A knowledge base is a folder holding `at-kb.md`: its frontmatter `name` and
 * `description` are what a conversation carries (like a skill's description);
 * the body and the agent-written `at-kb-index.tsv` are read when it is used.
 */
export const KB_CARD_FILE = "at-kb.md";
export const KB_INDEX_FILE = "at-kb-index.tsv";
export const KB_ENTRY_FIELD = "at-kb-entry";
export const KB_ENTRY_SUMMARY = "summary";
/** The selection that reads no knowledge base. */
export const KB_DISABLED_DOMAIN = "none";

export interface KbLibrary {
  slug: string;
  name: string;
  description?: string;
  dir: string;
  /** Present when the library comes from a user-added location. */
  source?: "added";
}

export interface KbCard {
  name?: string;
  description?: string;
  /** Optional relative subfolder (e.g. "summaries") that holds all summaries. */
  summariesDir?: string;
}

function normalizeRelPath(value: string): string {
  return value.trim().split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "");
}

export function readKbCard(dir: string): KbCard {
  const path = join(dir, KB_CARD_FILE);
  if (!existsSync(path)) return {};
  try {
    const { frontmatter } = parseFrontmatter<Record<string, unknown>>(readFileSync(path, "utf-8"));
    const text = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : undefined;
    const rawSummariesDir = text(frontmatter.summaries_dir) ?? text(frontmatter.summariesDir);
    return {
      name: text(frontmatter.name),
      description: text(frontmatter.description),
      summariesDir: rawSummariesDir ? normalizeRelPath(rawSummariesDir) : undefined,
    };
  } catch {
    return {};
  }
}

function hasSummaryMarker(filePath: string): boolean {
  try {
    const raw = readFileSync(filePath, "utf-8").replace(/^\uFEFF/, "");
    if (!raw.startsWith("---")) return false;
    const { frontmatter } = parseFrontmatter<Record<string, unknown>>(raw);
    const val = frontmatter[KB_ENTRY_FIELD];
    return typeof val === "string" && val.trim().toLowerCase() === KB_ENTRY_SUMMARY;
  } catch {
    return false;
  }
}

/** Summary entry files of a library: only Markdown explicitly marked with
 *  `at-kb-entry: summary`, or inside `summaries_dir` when declared on `at-kb.md`.
 *  Converted originals, drafts, and notes beside summaries are ignored. */
function summaryFiles(dir: string, summariesDir?: string, root = dir): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return existsSync(join(path, KB_CARD_FILE)) ? [] : summaryFiles(path, summariesDir, root);
    }
    if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".md") return [];
    if (dir === root && entry.name === KB_CARD_FILE) return [];
    const rel = normalizeRelPath(relative(root, path));
    if (summariesDir) {
      return rel.startsWith(`${summariesDir}/`) ? [rel] : [];
    }
    return hasSummaryMarker(path) ? [rel] : [];
  });
}

export interface KbIndexInspection {
  unlisted: number;
  missing: number;
  unlistedFiles: string[];
  missingFiles: string[];
}

/**
 * Item-level check: compare `at-kb-index.tsv`'s first column against disk
 * existence (dead links) and recognized summary files (unlisted summaries).
 */
export function inspectKbIndex(dir: string): KbIndexInspection | "missing-dir" | "no-index" {
  if (!existsSync(dir)) return "missing-dir";
  const indexPath = join(dir, KB_INDEX_FILE);
  if (!existsSync(indexPath)) return "no-index";
  const listed = new Set(
    readFileSync(indexPath, "utf-8")
      .split(/\r?\n/)
      .slice(1)
      .map((line) => normalizeRelPath(line.split("\t")[0] ?? ""))
      .filter(Boolean),
  );
  const missingFiles = [...listed].filter((rel) => !existsSync(join(dir, rel))).sort();
  const card = readKbCard(dir);
  const summaries = summaryFiles(dir, card.summariesDir);
  const unlistedFiles = summaries.filter((rel) => !listed.has(rel)).sort();
  return {
    unlisted: unlistedFiles.length,
    missing: missingFiles.length,
    unlistedFiles,
    missingFiles,
  };
}

export function checkKbIndex(dir: string): { unlisted: number; missing: number } | "missing-dir" | "no-index" {
  const result = inspectKbIndex(dir);
  if (typeof result === "string") return result;
  return { unlisted: result.unlisted, missing: result.missing };
}

function indexNote(library: KbLibrary): string | null {
  const check = checkKbIndex(library.dir);
  if (check === "missing-dir") {
    return `Note: ${library.name}'s folder (${library.dir}) was not found on disk. Mention briefly to the user if relevant; do not audit unless asked.`;
  }
  if (check === "no-index") {
    return `Note: ${library.name} has no ${KB_INDEX_FILE} yet. Mention briefly to the user if relevant; do not audit unless asked.`;
  }
  if (!check.unlisted && !check.missing) return null;
  const parts: string[] = [];
  if (check.unlisted) parts.push(`${check.unlisted} unlisted`);
  if (check.missing) parts.push(`${check.missing} missing`);
  return `Note: ${library.name}'s ${KB_INDEX_FILE} differs from its summaries (${parts.join(", ")}). Mention briefly to the user if helpful; do not audit or fix unless asked.`;
}

export function formatKbPrompt(libraries: KbLibrary[], settingsPath: string | null): string {
  const registration = settingsPath
    ? `Knowledge-base locations are the \`extraKbDirs\` list in ${settingsPath}.`
    : null;
  if (!libraries.length) {
    return [
      "Knowledge-base folder retrieval is disabled for this session. You may still read user workspace files when requested.",
      registration,
    ].filter(Boolean).join("\n");
  }
  return [
    libraries.length === 1 ? "Selected knowledge base:" : "Selected knowledge bases:",
    ...libraries.map((library) =>
      [`- ${library.name} — ${library.dir}`, library.description ? `  ${library.description}` : null]
        .filter(Boolean)
        .join("\n"),
    ),
    `Each knowledge base's ${KB_CARD_FILE} describes it, and its ${KB_INDEX_FILE} lists its summaries. When you use one, locate summaries through its index; when the index cannot place a fine-grained question, read the Summary sections of candidate summaries. After a Summary section, read on as far as the user's question needs, down to the original material a summary links.`,
    ...libraries.map(indexNote).filter((note): note is string => Boolean(note)),
    registration,
  ].filter(Boolean).join("\n");
}

export function libraryName(dir: string): string {
  return readKbCard(dir).name ?? basename(resolve(dir));
}
