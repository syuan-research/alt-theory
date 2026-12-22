/**
 * ProfileBridge: unified cross-profile access for Alt Theory Lab.
 *
 * Reads conversation history, marks/bookmarks, and file changes directly from
 * disk (offline-first, without waking target runtimes). Discovers live local
 * instances via each profile's instance.json to forward writes, batch runs,
 * and live session control.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readConversationRows, markedItems, titleOf, type MarkedItem } from "./history-reading.js";
import {
  listSessionSummaries,
  readSessionChanges,
  readSessionSummary,
  readVisibleTranscript,
} from "./session-store.js";
import type { LabProfileId, LabProfileInfo, LabProfileSessionItem } from "./lab-types.js";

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

export class ProfileBridge {
  readonly paths: ProfilePaths;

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
  ): Promise<T> {
    const live = readLiveInstance(this.dataDirFor(profile));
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
}
