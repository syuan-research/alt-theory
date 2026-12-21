import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { getSessionDirs } from "../core/data-dir.js";
import { optionalClient, type Client } from "./client.js";
import { cleanRow, isSessionId, sessionUrl } from "./desktop-profile.js";

export interface OpenResult {
  status: "opened" | "focused";
  launch: "existing" | "launched";
  dataDir: string;
  sessionId?: string;
  row?: string;
  url?: string;
}

/** The desktop executable this CLI can wake: the bundled app itself, or an
 *  explicit ALT_THEORY_DESKTOP_EXE (dev source runs have no app binary). */
export function desktopExecutable(): string | undefined {
  const override = process.env.ALT_THEORY_DESKTOP_EXE;
  if (override && existsSync(override)) return override;
  const exec = process.execPath;
  if (/^AltTheory(\.exe)?$/i.test(basename(exec)) && existsSync(exec)) return exec;
  return undefined;
}

function spawnDesktop(dataDir: string, extraArgs: string[], detached: boolean) {
  const exe = desktopExecutable();
  if (!exe) {
    throw new Error("Alt Theory is offline for " + dataDir +
      ". Open its window, or set ALT_THEORY_DESKTOP_EXE so the CLI can launch it.");
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  const child = spawn(exe, ["--data-dir", dataDir, ...extraArgs], { env, detached, stdio: "ignore" });
  if (detached) child.unref();
  return child;
}

export async function waitForClient(dataDir: string, timeoutMs = 45_000): Promise<Client> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const client = optionalClient(dataDir);
    if (client) {
      try {
        await client.describe("include=minimal");
        return client;
      } catch {
        // instance.json is published at listen; a just-started backend may take a moment.
      }
    }
    await delay(250);
  }
  throw new Error("Alt Theory did not open for " + dataDir + " within " +
    Math.max(1, Math.round(timeoutMs / 1000)) + "s.");
}

/** A live connection for this profile, opening its desktop window if offline. */
export async function ensureClient(dataDir: string, timeoutMs = 45_000): Promise<Client> {
  const online = optionalClient(dataDir);
  if (online) return online;
  spawnDesktop(dataDir, [], true);
  return waitForClient(dataDir, timeoutMs);
}

function waitForExit(child: ReturnType<typeof spawnDesktop>, ms: number) {
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    timer.unref?.();
    child.once("exit", finish);
    child.once("error", finish);
  });
}

function checkedTarget(dataDir: string, options: { sessionId?: string; row?: string }) {
  const row = cleanRow(options.row);
  if (options.row !== undefined && !row) throw new Error("Invalid row ID.");
  if (row && !options.sessionId) throw new Error("Use --row together with a session ID.");
  const sessionId = options.sessionId;
  if (sessionId !== undefined) {
    if (!isSessionId(sessionId)) throw new Error("Invalid session ID " + sessionId + ".");
    const dirs = getSessionDirs(dataDir, sessionId);
    if (!dirs || !existsSync(join(dirs.recordsDir, "session.json"))) {
      throw new Error("Unknown conversation " + sessionId + " in " + dataDir + ".");
    }
  }
  return { sessionId, row };
}

/** The stable profile link for an existing conversation (and optional row). */
export function conversationLink(
  dataDir: string,
  options: { sessionId: string; row?: string },
): { sessionId: string; row?: string; url: string } {
  if (!isSessionId(options.sessionId)) throw new Error("Invalid session ID " + options.sessionId + ".");
  const { sessionId, row } = checkedTarget(dataDir, options);
  const url = sessionUrl(dataDir, sessionId!, row);
  return { sessionId: sessionId!, ...(row ? { row } : {}), url };
}

/** Focus the profile's window, optionally opening a conversation (and row). */
export async function openDesktop(
  dataDir: string,
  options: { sessionId?: string; row?: string; timeoutMs?: number } = {},
): Promise<OpenResult> {
  const { sessionId, row } = checkedTarget(dataDir, options);
  const status = sessionId ? "opened" as const : "focused" as const;
  const url = sessionId ? sessionUrl(dataDir, sessionId, row) : undefined;
  // Hand the running window the same protocol URL a link click uses; the
  // Electron second-instance argv does not carry our custom flags reliably.
  const extra = url ? [url] : [];
  const base = {
    status, dataDir,
    ...(sessionId ? { sessionId } : {}),
    ...(row ? { row } : {}),
    ...(url ? { url } : {}),
  };
  if (optionalClient(dataDir)) {
    // A second launch hands the target to the running window and exits.
    const child = spawnDesktop(dataDir, extra, false);
    await waitForExit(child, 15_000);
    return { ...base, launch: "existing" };
  }
  spawnDesktop(dataDir, extra, true);
  await waitForClient(dataDir, options.timeoutMs ?? 45_000);
  return { ...base, launch: "launched" };
}
