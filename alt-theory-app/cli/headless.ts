import { execFile, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { optionalClient, readInstance } from "./client.js";
import { receipt } from "./collaboration.js";
import { value, type Flags } from "./args.js";

const launchWindows = promisify(execFile);

export async function headless(action: string, flags: Flags, dataDir: string) {
  if (value(flags, "data-dir") === undefined) throw new Error("headless requires --data-dir.");
  const option = value(flags, "pi-dir");
  const piDir = resolve(option ?? process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".alt-theory", "pi-agent"));
  const current = optionalClient(dataDir);
  const describe = (instance?: { piDir?: string; pid: number; port: number; mode: string }) => ({
    dataDir, piDir: instance?.piDir ?? (instance ? null : piDir),
    ...(instance ? { pid: instance.pid, port: instance.port, mode: instance.mode } : {}),
  });
  if (action === "status") {
    if (current) await current.describe();
    return receipt(current ? "running" : "stopped", 0, describe(current?.instance));
  }
  if (action === "stop") {
    if (!current) return receipt("stopped", 0, describe());
    const { instance } = current;
    if (instance.mode !== "headless") throw new Error("Close the desktop app from its window.");
    await current.request("/shutdown", "POST");
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      // The server withdraws its discovery record as it releases the lock.
      if (readInstance(dataDir)?.token !== instance.token) return receipt("stopped", 0, describe(instance));
      await delay(100);
    }
    return receipt("timeout", 3, { ...describe(instance), error: "The instance has not finished shutting down." });
  }
  if (action !== "start") throw new Error("Choose headless start, stop, or status.");
  if (current) throw new Error("Alt Theory already serves " + dataDir + " (" + current.instance.mode + ").");
  mkdirSync(piDir, { recursive: true });
  const log = join(tmpdir(), "alt-theory-headless-" + randomUUID() + ".log");
  const packaged = Boolean(process.versions.electron);
  const args = packaged
    ? [fileURLToPath(new URL("../web-server/headless.js", import.meta.url))]
    : ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
      fileURLToPath(new URL("../web-server/headless.ts", import.meta.url))];
  const env = { ...process.env, ...(packaged ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    ALT_THEORY_MODE: "local", ALT_THEORY_DATA_DIR: dataDir, PI_CODING_AGENT_DIR: piDir, ALT_THEORY_PORT: "0" };
  let pid: number | undefined;
  let error: string | undefined;
  let exited = false;
  const fd = openSync(log, "wx", 0o600);
  if (packaged && process.platform === "win32") {
    closeSync(fd);
    // ShellExecute starts an independent process without inheriting the
    // calling terminal's pipes. A detached libuv spawn still held them open.
    const script = [
      "$launch = New-Object System.Diagnostics.ProcessStartInfo",
      "$launch.FileName = $env:ALT_THEORY_HEADLESS_EXE",
      "$launch.Arguments = [char]34 + $env:ALT_THEORY_HEADLESS_SCRIPT + [char]34",
      "$launch.UseShellExecute = $true",
      "$launch.WindowStyle = 'Hidden'",
      "[System.Diagnostics.Process]::Start($launch).Id",
    ].join("\n");
    const { stdout } = await launchWindows(join(process.env.SystemRoot ?? "C:\\Windows",
      "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true, timeout: 10_000,
      env: { ...env, ALT_THEORY_HEADLESS_EXE: process.execPath, ALT_THEORY_HEADLESS_SCRIPT: args[0], ALT_THEORY_HEADLESS_LOG: log },
    });
    pid = Number(stdout.trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("The headless process did not return its PID.");
  } else {
    try {
      const child = spawn(process.execPath, args, {
        detached: true, windowsHide: true, stdio: ["ignore", fd, fd],
        env,
      });
      pid = child.pid;
      child.once("error", (reason) => { error = reason.message; });
      child.once("exit", () => { exited = true; });
      child.unref();
    } finally {
      closeSync(fd);
    }
  }
  const isProcessAlive = (targetPid: number): boolean => {
    try {
      process.kill(targetPid, 0);
      return true;
    } catch (reason) {
      return (reason as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  const deadline = Date.now() + 30_000;
  while (!error && !exited && Date.now() < deadline) {
    const running = optionalClient(dataDir);
    if (running && running.instance.pid === pid) {
      return receipt("started", 0, {
        ...describe(running.instance), piScope: option === undefined ? "reused" : "explicit", log,
      });
    }
    if (pid !== undefined && !isProcessAlive(pid)) {
      exited = true;
      break;
    }
    await delay(100);
  }
  const details = readFileSync(log, "utf8").trim();
  return receipt("error", 1, { ...describe(), pid, log,
    error: error ?? (details || "The server did not publish a ready endpoint."),
  });
}
