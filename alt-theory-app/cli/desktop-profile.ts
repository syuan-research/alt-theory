import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";

/**
 * CLI-side mirror of electron/profile.cjs (packaged Electron CJS cannot be
 * imported into the bundled CLI). Keep the rules identical; cli.test.ts checks
 * the parity on sample paths.
 */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function defaultDailyDataDir(home: string = homedir()) {
  return resolve(home, ".alt-theory", "data");
}

export function profileProtocol(dataDir: string, home: string = homedir(), platform: string = process.platform) {
  const daily = defaultDailyDataDir(home);
  const absolute = resolve(dataDir);
  const isDefault = platform === "win32" || platform === "darwin"
    ? absolute.toLowerCase() === daily.toLowerCase()
    : absolute === daily;
  if (isDefault) return "alttheory";
  const name = basename(dirname(absolute)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return "alttheory-" + (name || "profile");
}

export function isSessionId(value: string) {
  return value.length <= 200 && SESSION_ID.test(value);
}

export function cleanRow(value: string | undefined) {
  if (value === undefined) return undefined;
  const row = value.trim();
  if (!row || row.length > 200 || /[\s\u0000-\u001f]/.test(row)) return undefined;
  return row;
}

export function sessionUrl(dataDir: string, sessionId: string, row?: string, home: string = homedir()) {
  if (!isSessionId(sessionId)) throw new Error("Invalid session ID.");
  const protocol = profileProtocol(dataDir, home);
  const base = protocol + "://session/" + encodeURIComponent(sessionId);
  const clean = cleanRow(row);
  return clean ? base + "?row=" + encodeURIComponent(clean) : base;
}
