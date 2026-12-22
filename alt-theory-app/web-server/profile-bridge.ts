/**
 * ProfileBridge: unified cross-profile access for Alt Theory Lab.
 *
 * Reads conversation history, marks/bookmarks, and file changes directly from
 * disk (offline-first, without waking target runtimes). Discovers live local
 * instances via each profile's instance.json, and automatically cold-starts an
 * offline target profile in headless mode only when execution requires it.
 */

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readConversationRows, markedItems, titleOf, type MarkedItem } from "./history-reading.js";
import {
  listSessionSummaries,
  readSessionChanges,
  readSessionSummary,
  readVisibleTranscript,
} from "./session-store.js";
import type { LabProfileId, LabProfileInfo, LabProfileSessionItem } from "./lab-types.js";

const launchWindows = promisify(execFile);

export interface ProfilePaths {
  daily: string;
  isolated: string;
}

export interface LiveInstanceInfo {
  pid: number;
  host: string;
  port: number;
  mode: "desktop" | "headless";
  token: string;
  startedAt?: string;
}

export function defaultProfilePaths(home: string = homedir()): ProfilePaths {
  return {
    daily: resolve(process.env.ALT_THEORY_DAILY_DATA_DIR || join(home, ".alt-theory", "data")),
    // Keep existing ~/.alt-theory/lab/data directory for seamless compatibility with prior isolated runs.
    isolated: resolve(process.env.ALT_THEORY_ISOLATED_DATA_DIR || join(home, ".alt-theory", "lab", "data")),
  };
}

export function parseProfileLink(raw: string): { profile: LabProfileId; sessionId: string; rowId?: string } | null {
  const trimmed = raw.trim();
  const match = /^(alttheory(?:-[a-z0-9-]+)?):\/\/session\/([^?#]+)(?:\?([^#]*))?$/i.exec(trimmed);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  let sessionId: string;
  try {
    sessionId = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sessionId)) return null;
  const rowId = match[3] ? new URLSearchParams(match[3]).get("row") || undefined : undefined;
  const profile: LabProfileId = scheme === "alttheory" ? "daily" : "isolated";
  return { profile, sessionId, ...(rowId ? { rowId } : {}) };
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

export function readLiveInstance(dataDir: string): LiveInstanceInfo | null {
  const file = join(dataDir, "instance.json");
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<LiveInstanceInfo>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.port !== "number" ||
      typeof parsed.token !== "string" ||
      !isPidAlive(parsed.pid)
    ) {
      return null;
    }
    return {
      pid: parsed.pid,
      host: parsed.host || "127.0.0.1",
      port: parsed.port,
      mode: parsed.mode === "headless" ? "headless" : "desktop",
      token: parsed.token,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function compareConfigFiles(dailyDir: string, isolatedDir: string): string[] {
  const diffs: string[] = [];
  const dailySub = join(dailyDir, "subagents.json");
  const isoSub = join(isolatedDir, "subagents.json");
  if (existsSync(dailySub) && !existsSync(isoSub)) {
    diffs.push("Subagent configuration (subagents.json) exists in Daily but is missing in Isolated.");
  } else if (existsSync(dailySub) && existsSync(isoSub)) {
    try {
      if (readFileSync(dailySub, "utf-8").trim() !== readFileSync(isoSub, "utf-8").trim()) {
        diffs.push("Subagent configuration (subagents.json) differs from Daily.");
      }
    } catch {
      // ignore read errors
    }
  }
  return diffs;
}

async function pingLiveInstance(live: LiveInstanceInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://${live.host}:${live.port}/api/external/v1/describe?include=minimal`, {
      headers: { Authorization: `Bearer ${live.token}` },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Cold-start a headless Alt Theory backend for `dataDir` using the exact same
 * mechanism as `cli/headless.ts`, waiting until `instance.json` is published
 * and `/describe` responds.
 */
async function startHeadlessProfile(dataDir: string, timeoutMs = 45_000): Promise<LiveInstanceInfo> {
  const piDir = resolve(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".alt-theory", "pi-agent"));
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(piDir, { recursive: true });

  const log = join(tmpdir(), `alt-theory-profile-${randomUUID()}.log`);
  const packaged = Boolean(process.versions.electron);
  const args = packaged
    ? [fileURLToPath(new URL("./headless.js", import.meta.url))]
    : [
        "--import",
        pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
        fileURLToPath(new URL("./headless.ts", import.meta.url)),
      ];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(packaged ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    ALT_THEORY_MODE: "local",
    ALT_THEORY_DATA_DIR: dataDir,
    PI_CODING_AGENT_DIR: piDir,
    ALT_THEORY_PORT: "0",
  };

  let pid: number | undefined;
  let spawnError: string | undefined;
  let exited = false;
  const fd = openSync(log, "wx", 0o600);

  if (packaged && process.platform === "win32") {
    closeSync(fd);
    const script = [
      "$launch = New-Object System.Diagnostics.ProcessStartInfo",
      "$launch.FileName = $env:ALT_THEORY_HEADLESS_EXE",
      "$launch.Arguments = [char]34 + $env:ALT_THEORY_HEADLESS_SCRIPT + [char]34",
      "$launch.UseShellExecute = $true",
      "$launch.WindowStyle = 'Hidden'",
      "[System.Diagnostics.Process]::Start($launch).Id",
    ].join("\n");
    const { stdout } = await launchWindows(
      join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        windowsHide: true,
        timeout: 10_000,
        env: {
          ...env,
          ALT_THEORY_HEADLESS_EXE: process.execPath,
          ALT_THEORY_HEADLESS_SCRIPT: args[0],
          ALT_THEORY_HEADLESS_LOG: log,
        },
      },
    );
    pid = Number(stdout.trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      throw new Error("The headless profile server did not return a valid PID.");
    }
  } else {
    try {
      const child = spawn(process.execPath, args, {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", fd, fd],
        env,
      });
      pid = child.pid;
      child.once("error", (reason) => {
        spawnError = reason.message;
      });
      child.once("exit", () => {
        exited = true;
      });
      child.unref();
    } finally {
      closeSync(fd);
    }
  }

  const deadline = Date.now() + timeoutMs;
  while (!spawnError && !exited && Date.now() < deadline) {
    const live = readLiveInstance(dataDir);
    if (live && (pid === undefined || live.pid === pid || (await pingLiveInstance(live)))) {
      if (await pingLiveInstance(live)) return live;
    }
    if (pid !== undefined && !isPidAlive(pid)) {
      exited = true;
      break;
    }
    await delay(200);
  }
  const details = existsSync(log) ? readFileSync(log, "utf8").trim() : "";
  throw new Error(spawnError ?? (details || `Profile backend for ${dataDir} did not start in time.`));
}

export class ProfileBridge {
  readonly paths: ProfilePaths;
  private startingProfiles = new Map<LabProfileId, Promise<LiveInstanceInfo>>();

  constructor(paths?: Partial<ProfilePaths>) {
    const defaults = defaultProfilePaths();
    this.paths = {
      daily: resolve(paths?.daily ?? defaults.daily),
      isolated: resolve(paths?.isolated ?? defaults.isolated),
    };
  }

  dataDirFor(profile: LabProfileId): string {
    return profile === "isolated" ? this.paths.isolated : this.paths.daily;
  }

  protocolFor(profile: LabProfileId): string {
    return profile === "isolated" ? "alttheory-lab" : "alttheory";
  }

  sessionLink(profile: LabProfileId, sessionId: string, rowId?: string): string {
    const base = `${this.protocolFor(profile)}://session/${encodeURIComponent(sessionId)}`;
    return rowId ? `${base}?row=${encodeURIComponent(rowId)}` : base;
  }

  /**
   * Ensure the target profile's local server is running; if offline, cold-start
   * it in headless mode automatically (deduplicated across concurrent calls).
   */
  async ensureProfileOnline(profile: LabProfileId, timeoutMs = 45_000): Promise<LiveInstanceInfo> {
    const dataDir = this.dataDirFor(profile);
    const existing = readLiveInstance(dataDir);
    if (existing && (await pingLiveInstance(existing))) {
      return existing;
    }
    const inflight = this.startingProfiles.get(profile);
    if (inflight) return inflight;
    const promise = startHeadlessProfile(dataDir, timeoutMs).finally(() => {
      this.startingProfiles.delete(profile);
    });
    this.startingProfiles.set(profile, promise);
    return promise;
  }

  listProfiles(): LabProfileInfo[] {
    const dailyLive = readLiveInstance(this.paths.daily);
    const isoLive = readLiveInstance(this.paths.isolated);
    const isoDiffs = existsSync(this.paths.isolated)
      ? compareConfigFiles(this.paths.daily, this.paths.isolated)
      : [];
    return [
      {
        id: "daily",
        label: "Daily",
        dataDir: this.paths.daily,
        protocol: "alttheory",
        exists: existsSync(this.paths.daily),
        online: Boolean(dailyLive),
        port: dailyLive?.port,
        mode: dailyLive?.mode,
      },
      {
        id: "isolated",
        label: "Isolated",
        dataDir: this.paths.isolated,
        protocol: "alttheory-lab",
        exists: existsSync(this.paths.isolated),
        online: Boolean(isoLive),
        port: isoLive?.port,
        mode: isoLive?.mode,
        configDiffs: isoDiffs,
      },
    ];
  }

  listSessions(options: {
    profile?: LabProfileId | "all";
    q?: string;
    ref?: string;
    limit?: number;
  } = {}): LabProfileSessionItem[] {
    const targetProfiles: LabProfileId[] =
      !options.profile || options.profile === "all" ? ["daily", "isolated"] : [options.profile];
    const query = (options.q || "").trim().toLowerCase();
    const refFilter = (options.ref || "").trim().toLowerCase();
    const limit = Math.min(Math.max(options.limit ?? 80, 1), 300);

    const items: LabProfileSessionItem[] = [];
    for (const profile of targetProfiles) {
      const dataDir = this.dataDirFor(profile);
      if (!existsSync(join(dataDir, "sessions"))) continue;
      const { sessions } = listSessionSummaries(dataDir);
      for (const summary of sessions) {
        if (summary.deletedAt) continue;
        const title = titleOf(summary);
        const externalRef = summary.externalOrigin?.externalRef ?? null;
        if (refFilter && (!externalRef || !externalRef.toLowerCase().includes(refFilter))) continue;
        if (query) {
          const hay = [
            title,
            summary.sessionId,
            summary.workspacePrimaryDir ?? "",
            externalRef ?? "",
            summary.model ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(query)) continue;
        }
        let markCount = 0;
        try {
          markCount = markedItems(dataDir, [summary.sessionId]).length;
        } catch {
          markCount = 0;
        }
        items.push({
          profile,
          sessionId: summary.sessionId,
          title,
          updatedAt: summary.updatedAt ?? undefined,
          createdAt: summary.createdAt ?? undefined,
          messageCount: summary.messageCount ?? undefined,
          workspacePrimaryDir: summary.workspacePrimaryDir ?? null,
          externalRef,
          model: summary.provider && summary.model ? `${summary.provider}/${summary.model}` : summary.model ?? null,
          markCount,
          lineageMarker: summary.lineageMarker ?? null,
          forkedFrom: summary.forkedFrom
            ? { sessionId: summary.forkedFrom.sessionId, purpose: summary.forkedFrom.purpose }
            : null,
        });
      }
    }

    items.sort((a, b) => (b.updatedAt || b.createdAt || "").localeCompare(a.updatedAt || a.createdAt || ""));
    return items.slice(0, limit);
  }

  readSession(
    profile: LabProfileId,
    sessionId: string,
    options: { full?: boolean; count?: number; row?: string; part?: "start" | "end" } = {},
  ): {
    profile: LabProfileId;
    sessionId: string;
    title: string;
    link: string;
    summary: ReturnType<typeof readSessionSummary>;
    marks: MarkedItem[];
    changes: ReturnType<typeof readSessionChanges>;
    totalRows: number;
    rows: ReturnType<typeof readConversationRows>["rows"];
  } | null {
    const dataDir = this.dataDirFor(profile);
    const summary = readSessionSummary(dataDir, sessionId, false);
    if (!summary) return null;
    const allRows = readVisibleTranscript(dataDir, sessionId);
    const view = readConversationRows(dataDir, sessionId, {
      part: options.part ?? "start",
      count: options.count ?? Math.max(allRows.length, 1),
      ...(options.row ? { row: options.row } : {}),
      ...(options.full ? { full: true } : {}),
    }, allRows);
    const marks = markedItems(dataDir, [sessionId]);
    const changes = readSessionChanges(dataDir, sessionId);
    return {
      profile,
      sessionId,
      title: titleOf(summary),
      link: this.sessionLink(profile, sessionId, options.row),
      summary,
      marks,
      changes,
      totalRows: view.total,
      rows: view.rows,
    };
  }

  /** Send an authenticated HTTP request to a running profile's local server. */
  async requestProfile<T = unknown>(
    profile: LabProfileId,
    path: string,
    method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
    body?: unknown,
    options: { autoStart?: boolean } = {},
  ): Promise<T> {
    const live = options.autoStart
      ? await this.ensureProfileOnline(profile)
      : readLiveInstance(this.dataDirFor(profile));
    if (!live) {
      throw new Error(`Profile "${profile}" is currently offline.`);
    }
    const url = `http://${live.host}:${live.port}${path}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${live.token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }
    if (!response.ok) {
      const msg =
        parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error?: unknown }).error === "string"
          ? (parsed as { error: string }).error
          : `Request failed (${response.status})`;
      throw new Error(msg);
    }
    return parsed as T;
  }

  /** Upload a binary/file attachment to a target profile's staging endpoint. */
  async uploadAttachmentToProfile(
    profile: LabProfileId,
    fileName: string,
    buffer: Buffer,
    mimeType = "application/octet-stream",
  ): Promise<string> {
    const live = await this.ensureProfileOnline(profile);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), fileName);
    const response = await fetch(`http://${live.host}:${live.port}/api/external/v1/attachments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${live.token}` },
      body: form,
    });
    const data = (await response.json().catch(() => ({}))) as { attachment?: string; error?: string };
    if (!response.ok || !data.attachment) {
      throw new Error(data.error || `Failed to upload attachment (${response.status})`);
    }
    return data.attachment;
  }
}
