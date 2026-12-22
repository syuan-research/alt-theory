import { existsSync, readFileSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { formatSize, type BashOperations } from "@earendil-works/pi-coding-agent";
import { writeJsonAtomic } from "./data-dir.js";

/** Per-command disk cap before switching to an in-memory rolling tail (32 MiB). */
export const DEFAULT_COMMAND_OUTPUT_MAX_BYTES = 32 * 1024 * 1024;
/** Rolling tail kept in memory once a command exceeds the per-command cap (64 KiB). */
export const DEFAULT_COMMAND_OUTPUT_TAIL_BYTES = 64 * 1024;
/** Retention window for completed command output files (24 hours). */
export const DEFAULT_RETENTION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Total disk budget across tracked Alt Theory command output files (256 MiB). */
export const DEFAULT_RETENTION_MAX_TOTAL_BYTES = 256 * 1024 * 1024;
/** Maximum number of tracked Alt Theory command output files kept at once. */
export const DEFAULT_RETENTION_MAX_FILES = 500;
/** Periodic cleanup cadence while the server stays running (30 minutes). */
export const DEFAULT_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
/** Delay before the first startup sweep so boot stays responsive (10 seconds). */
export const DEFAULT_SWEEP_INITIAL_DELAY_MS = 10_000;

const REGISTRY_FILE_NAME = "command-output-files.json";
const OWNED_OUTPUT_FILE_RE = /^pi-(?:bash|powershell)-[0-9a-f]+\.log$/i;
const FULL_OUTPUT_PATH_RE = /\[Showing [^\r\n]*Full output:\s*([^\r\n\]]+)\]/g;

export interface BoundedShellOperationsOptions {
  maxBytes?: number;
  tailBytes?: number;
}

export interface TrackedCommandOutput {
  path: string;
  createdAt: number;
}

export interface CommandOutputSweepResult {
  scanned: number;
  removed: number;
  freedBytes: number;
  kept: number;
}

export interface CommandOutputRegistryOptions {
  dataDir?: string;
  tempDir?: string;
  maxAgeMs?: number;
  maxTotalBytes?: number;
  maxFiles?: number;
}

export interface CommandOutputLifecycle {
  markActive(filePath: string): void;
  markFinished(filePath: string): void;
  sweep(now?: number): CommandOutputSweepResult;
  trackedCount(): number;
}

function pathKey(filePath: string): string {
  const resolved = resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function canonicalDirVariants(dir: string): Set<string> {
  const variants = new Set<string>();
  const resolved = resolve(dir);
  variants.add(process.platform === "win32" ? resolved.toLowerCase() : resolved);
  try {
    const real = realpathSync(resolved);
    variants.add(process.platform === "win32" ? real.toLowerCase() : real);
  } catch {
    // Directory may not exist yet in tests.
  }
  return variants;
}

/**
 * Defense-in-depth ownership check: only accept files directly inside the
 * expected temp directory matching Pi's shell output filename pattern.
 */
export function isOwnedCommandOutputPath(filePath: string, tempDir = tmpdir()): boolean {
  if (!filePath || !isAbsolute(filePath)) return false;
  const resolved = resolve(filePath);
  if (!OWNED_OUTPUT_FILE_RE.test(basename(resolved))) return false;
  const allowedDirs = canonicalDirVariants(tempDir);
  const parentDirs = canonicalDirVariants(dirname(resolved));
  for (const dir of parentDirs) {
    if (allowedDirs.has(dir)) return true;
  }
  return false;
}

/** Extract `fullOutputPath` from Pi tool details or a formatted error message. */
export function extractCommandOutputPath(
  details: unknown,
  fallbackText?: string,
): string | null {
  if (details && typeof details === "object" && "fullOutputPath" in details) {
    const candidate = (details as { fullOutputPath?: unknown }).fullOutputPath;
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  if (typeof fallbackText === "string" && fallbackText.includes("Full output:")) {
    let last: string | null = null;
    for (const match of fallbackText.matchAll(FULL_OUTPUT_PATH_RE)) {
      const candidate = match[1]?.trim();
      if (candidate) last = candidate;
    }
    return last;
  }
  return null;
}

function stripLeadingUtf8Continuation(buf: Buffer): Buffer {
  let start = 0;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  return start === 0 ? buf : buf.subarray(start);
}

function stripTrailingIncompleteUtf8(buf: Buffer): Buffer {
  if (buf.length === 0) return buf;
  // Scan back up to 3 bytes to locate the start of the final UTF-8 code point.
  let i = buf.length - 1;
  const minIdx = Math.max(0, buf.length - 4);
  while (i > minIdx && (buf[i] & 0xc0) === 0x80) i--;
  const lead = buf[i];
  let expectedLen = 1;
  if ((lead & 0x80) === 0x00) expectedLen = 1;
  else if ((lead & 0xe0) === 0xc0) expectedLen = 2;
  else if ((lead & 0xf0) === 0xe0) expectedLen = 3;
  else if ((lead & 0xf8) === 0xf0) expectedLen = 4;
  else return buf; // Stray continuation or invalid byte; leave unchanged.
  const actualLen = buf.length - i;
  return actualLen < expectedLen ? buf.subarray(0, i) : buf;
}

/**
 * Wraps Pi's local shell operations to bound how much output a single runaway
 * or long-running command can stream into Pi's temp log file, while keeping an
 * in-memory rolling tail so the final errors or summary are still delivered.
 */
export function createBoundedShellOperations(
  base: BashOperations,
  options: BoundedShellOperationsOptions = {},
): BashOperations {
  const maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_COMMAND_OUTPUT_MAX_BYTES);
  const tailBytes = Math.max(0, options.tailBytes ?? DEFAULT_COMMAND_OUTPUT_TAIL_BYTES);

  return {
    async exec(command, cwd, execOptions) {
      let bytesForwarded = 0;
      let overflowBytes = 0;
      let tailChunks: Buffer[] = [];
      let tailBufferedBytes = 0;

      const compactTail = () => {
        if (tailBytes === 0) {
          tailChunks = [];
          tailBufferedBytes = 0;
          return;
        }
        const combined = tailChunks.length === 1 ? tailChunks[0] : Buffer.concat(tailChunks);
        const sliced = combined.length > tailBytes ? combined.subarray(combined.length - tailBytes) : combined;
        tailChunks = sliced.length > 0 ? [Buffer.from(sliced)] : [];
        tailBufferedBytes = sliced.length;
      };

      const pushTail = (chunk: Buffer) => {
        if (tailBytes === 0 || chunk.length === 0) return;
        if (chunk.length >= tailBytes) {
          tailChunks = [Buffer.from(chunk.subarray(chunk.length - tailBytes))];
          tailBufferedBytes = tailBytes;
          return;
        }
        tailChunks.push(chunk);
        tailBufferedBytes += chunk.length;
        if (tailBufferedBytes > tailBytes * 2) compactTail();
      };

      const boundedOnData = (data: Buffer) => {
        if (data.length === 0) return;
        if (bytesForwarded < maxBytes) {
          const remaining = maxBytes - bytesForwarded;
          if (data.length <= remaining) {
            bytesForwarded += data.length;
            execOptions.onData(data);
            return;
          }
          const safeHead = stripTrailingIncompleteUtf8(data.subarray(0, remaining));
          const overflow = Buffer.from(data.subarray(safeHead.length));
          bytesForwarded = maxBytes;
          if (safeHead.length > 0) execOptions.onData(safeHead);
          overflowBytes += overflow.length;
          pushTail(overflow);
          return;
        }
        overflowBytes += data.length;
        pushTail(data);
      };

      let execFailed = false;
      try {
        return await base.exec(command, cwd, {
          ...execOptions,
          onData: boundedOnData,
        });
      } catch (error) {
        execFailed = true;
        throw error;
      } finally {
        if (overflowBytes > 0) {
          compactTail();
          const tail = tailChunks.length > 0 ? stripLeadingUtf8Continuation(tailChunks[0]) : Buffer.alloc(0);
          const omittedBytes = Math.max(0, overflowBytes - tail.length);
          const payload = omittedBytes === 0
            ? tail
            : (() => {
                const notice = Buffer.from(
                  `\n\n[Alt Theory: command output exceeded ${formatSize(maxBytes)}; ${formatSize(omittedBytes)} omitted to limit disk usage.${tail.length > 0 ? " Showing final output below." : ""}]\n\n`,
                  "utf-8",
                );
                return tail.length > 0 ? Buffer.concat([notice, tail]) : notice;
              })();
          if (payload.length > 0) {
            try {
              execOptions.onData(payload);
            } catch (flushError) {
              if (!execFailed) throw flushError;
            }
          }
        }
      }
    },
  };
}

interface PersistedRegistry {
  version: 1;
  files: TrackedCommandOutput[];
}

function readRegistryFile(filePath: string): TrackedCommandOutput[] {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as Partial<PersistedRegistry>;
    if (!Array.isArray(parsed?.files)) return [];
    return parsed.files.filter(
      (item): item is TrackedCommandOutput =>
        Boolean(item) &&
        typeof item.path === "string" &&
        typeof item.createdAt === "number" &&
        Number.isFinite(item.createdAt),
    );
  } catch {
    return [];
  }
}

/**
 * Tracks ONLY temp output files created by Alt Theory's own shell tool calls
 * and enforces age, count, and total-size bounds without touching unrelated
 * files in the OS temp directory.
 */
export function createCommandOutputRegistry(
  options: CommandOutputRegistryOptions = {},
): CommandOutputLifecycle {
  const tempDir = options.tempDir ?? tmpdir();
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_RETENTION_MAX_AGE_MS;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_RETENTION_MAX_TOTAL_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_RETENTION_MAX_FILES;
  const registryPath = options.dataDir ? join(resolve(options.dataDir), REGISTRY_FILE_NAME) : null;

  const activeKeys = new Set<string>();
  const entries = new Map<string, TrackedCommandOutput>();
  let loadedFromDisk = false;

  const syncFromDisk = () => {
    if (!registryPath) return;
    for (const item of readRegistryFile(registryPath)) {
      if (!isOwnedCommandOutputPath(item.path, tempDir)) continue;
      const key = pathKey(item.path);
      const existing = entries.get(key);
      if (!existing || item.createdAt > existing.createdAt) {
        entries.set(key, { path: resolve(item.path), createdAt: item.createdAt });
      }
    }
    loadedFromDisk = true;
  };

  const ensureLoaded = () => {
    if (!loadedFromDisk) syncFromDisk();
  };

  const persist = () => {
    if (!registryPath) return;
    try {
      const payload: PersistedRegistry = {
        version: 1,
        files: [...entries.values()],
      };
      writeJsonAtomic(registryPath, payload);
    } catch {
      // Best-effort persistence: never break command execution on metadata I/O errors.
    }
  };

  const recordPath = (filePath: string, now = Date.now()): boolean => {
    if (!isOwnedCommandOutputPath(filePath, tempDir)) return false;
    syncFromDisk();
    const resolved = resolve(filePath);
    const key = pathKey(resolved);
    if (entries.has(key)) return false;
    entries.set(key, { path: resolved, createdAt: now });
    persist();
    return true;
  };

  const tryDelete = (filePath: string): "deleted" | "missing" | "busy" => {
    try {
      unlinkSync(filePath);
      return "deleted";
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT") return "missing";
      return "busy";
    }
  };

  const sweepInternal = (now = Date.now(), protectKey?: string): CommandOutputSweepResult => {
    syncFromDisk();
    let dirty = false;
    let scanned = 0;
    let removed = 0;
    let freedBytes = 0;

    interface LiveCandidate {
      key: string;
      entry: TrackedCommandOutput;
      size: number;
      lastTouchedAt: number;
    }

    const candidates: LiveCandidate[] = [];
    let totalBytes = 0;
    let totalFiles = 0;

    for (const [key, entry] of [...entries.entries()]) {
      scanned++;
      if (!isOwnedCommandOutputPath(entry.path, tempDir)) {
        entries.delete(key);
        dirty = true;
        continue;
      }
      if (activeKeys.has(key) || (protectKey !== undefined && key === protectKey)) {
        const stats = statSync(entry.path, { throwIfNoEntry: false });
        if (stats?.isFile()) {
          totalBytes += stats.size;
          totalFiles++;
        }
        continue;
      }
      const stats = statSync(entry.path, { throwIfNoEntry: false });
      if (!stats?.isFile()) {
        entries.delete(key);
        dirty = true;
        continue;
      }
      const lastTouchedAt = Math.max(entry.createdAt, stats.mtimeMs);
      if (now - lastTouchedAt > maxAgeMs) {
        const outcome = tryDelete(entry.path);
        if (outcome === "deleted" || outcome === "missing") {
          entries.delete(key);
          dirty = true;
          if (outcome === "deleted") {
            removed++;
            freedBytes += stats.size;
          }
          continue;
        }
      }
      totalBytes += stats.size;
      totalFiles++;
      candidates.push({ key, entry, size: stats.size, lastTouchedAt });
    }

    if (totalBytes > maxTotalBytes || totalFiles > maxFiles) {
      candidates.sort((a, b) => a.lastTouchedAt - b.lastTouchedAt);
      for (const candidate of candidates) {
        if (totalBytes <= maxTotalBytes && totalFiles <= maxFiles) break;
        const outcome = tryDelete(candidate.entry.path);
        if (outcome === "deleted" || outcome === "missing") {
          entries.delete(candidate.key);
          dirty = true;
          totalBytes = Math.max(0, totalBytes - candidate.size);
          totalFiles = Math.max(0, totalFiles - 1);
          if (outcome === "deleted") {
            removed++;
            freedBytes += candidate.size;
          }
        }
      }
    }

    if (dirty) persist();
    return { scanned, removed, freedBytes, kept: entries.size };
  };

  const sweep = (now = Date.now()): CommandOutputSweepResult => sweepInternal(now);

  return {
    markActive(filePath: string) {
      if (!isOwnedCommandOutputPath(filePath, tempDir)) return;
      activeKeys.add(pathKey(filePath));
      recordPath(filePath);
    },
    markFinished(filePath: string) {
      if (!isOwnedCommandOutputPath(filePath, tempDir)) return;
      const key = pathKey(filePath);
      activeKeys.delete(key);
      recordPath(filePath);
      if (entries.size > maxFiles) {
        sweepInternal(Date.now(), key);
        return;
      }
      // Opportunistically enforce total byte budget on heavy bursts (only runs
      // when a command actually produced a >50 KiB temp output file).
      let estimatedBytes = 0;
      for (const entry of entries.values()) {
        const stats = statSync(entry.path, { throwIfNoEntry: false });
        if (stats?.isFile()) estimatedBytes += stats.size;
      }
      if (estimatedBytes > maxTotalBytes) sweepInternal(Date.now(), key);
    },
    sweep,
    trackedCount() {
      ensureLoaded();
      return entries.size;
    },
  };
}

/**
 * Schedules a low-overhead startup and periodic sweep of Alt Theory's tracked
 * command output files, matching the unref'd timer pattern used by trash and
 * idle-runtime sweeps.
 */
export function startCommandOutputSweep(
  lifecycle: CommandOutputLifecycle,
  options: { initialDelayMs?: number; intervalMs?: number } = {},
): () => void {
  const initialDelayMs = options.initialDelayMs ?? DEFAULT_SWEEP_INITIAL_DELAY_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
  const run = () => {
    try {
      lifecycle.sweep();
    } catch (error) {
      console.error("Command output cleanup sweep failed:", error);
    }
  };
  let interval: ReturnType<typeof setInterval> | null = null;
  const startInterval = () => {
    run();
    interval = setInterval(run, intervalMs);
    interval.unref?.();
  };
  if (initialDelayMs <= 0) {
    startInterval();
    return () => {
      if (interval) clearInterval(interval);
    };
  }
  const initialTimer = setTimeout(startInterval, initialDelayMs);
  initialTimer.unref?.();
  return () => {
    clearTimeout(initialTimer);
    if (interval) clearInterval(interval);
  };
}
