import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { optionalClient, readInstance } from "./client.js";
import { receipt } from "./collaboration.js";
import { value, type Flags } from "./args.js";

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
  const fd = openSync(log, "wx", 0o600);
  const require = createRequire(import.meta.url);
  const source = fileURLToPath(new URL("../web-server/headless.ts", import.meta.url));
  const loader = pathToFileURL(require.resolve("tsx")).href;
  const child = (() => {
    try {
      return spawn(process.execPath, ["--import", loader, source], {
        detached: true, windowsHide: true, stdio: ["ignore", fd, fd],
        env: { ...process.env, ALT_THEORY_MODE: "local", ALT_THEORY_DATA_DIR: dataDir, PI_CODING_AGENT_DIR: piDir, ALT_THEORY_PORT: "0" },
      });
    } finally {
      closeSync(fd);
    }
  })();
  let error: string | undefined;
  child.once("error", (reason) => { error = reason.message; });
  child.unref();
  const deadline = Date.now() + 30_000;
  while (!error && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
    const running = optionalClient(dataDir);
    if (running?.instance.pid === child.pid) {
      return receipt("started", 0, {
        ...describe(running.instance), piScope: option === undefined ? "reused" : "explicit", log,
      });
    }
    await delay(100);
  }
  const details = readFileSync(log, "utf8").trim();
  return receipt("error", 1, { ...describe(), pid: child.pid, log,
    error: error ?? (details || "The server did not publish a ready endpoint."),
  });
}
