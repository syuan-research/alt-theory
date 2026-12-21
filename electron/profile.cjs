const { copyFileSync, existsSync, mkdirSync } = require("node:fs");
const { basename, dirname, join, resolve } = require("node:path");

/**
 * Desktop profile rules shared by electron/desktop.cjs and the CLI-side mirror
 * alt-theory-app/cli/desktop-profile.ts. The daily app uses ~/.alt-theory/data
 * and ~/.alt-theory/pi-agent. A second profile (the experiment Lab) passes
 * --data-dir DIR: its data is DIR, its Pi config lives beside it in
 * <parent>/pi-agent, its Chromium user data lives in DIR/.electron-userdata,
 * and its protocol link scheme is alttheory-<parent folder name>.
 */

const DEFAULT_LOCAL_PORT = 43117;
const ISOLATED_LOCAL_PORT = 43118;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function argValue(argv, name) {
  for (let index = 0; index < argv.length; index++) {
    const token = String(argv[index]);
    if (token === name) {
      const next = argv[index + 1];
      return next !== undefined && !String(next).startsWith("--") ? String(next) : undefined;
    }
    if (token.startsWith(name + "=")) return token.slice(name.length + 1);
  }
  return undefined;
}

function defaultDailyDataDir(home) {
  return join(home, ".alt-theory", "data");
}

function samePath(left, right, platform = process.platform) {
  const a = resolve(left);
  const b = resolve(right);
  return platform === "win32" || platform === "darwin"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

function sanitizeProtocolPart(text) {
  const cleaned = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "profile";
}

function resolveProfile({ argv = [], env = process.env, home, platform = process.platform } = {}) {
  const flagDir = argValue(argv, "--data-dir");
  const configured = flagDir ?? env.ALT_THEORY_DATA_DIR;
  const defaultDataDir = defaultDailyDataDir(home);
  const dataDir = resolve(configured ?? defaultDataDir);
  const isDefault = samePath(dataDir, defaultDataDir, platform);
  const profileRoot = isDefault ? join(home, ".alt-theory") : dirname(dataDir);
  const piDir = env.PI_CODING_AGENT_DIR
    ? resolve(env.PI_CODING_AGENT_DIR)
    : isDefault ? join(home, ".alt-theory", "pi-agent") : join(profileRoot, "pi-agent");
  const userDataDir = isDefault ? undefined : join(dataDir, ".electron-userdata");
  const protocol = isDefault ? "alttheory" : "alttheory-" + sanitizeProtocolPart(basename(profileRoot));
  const defaultPort = isDefault ? DEFAULT_LOCAL_PORT : ISOLATED_LOCAL_PORT;
  return { dataDir, defaultDataDir, isDefault, profileRoot, piDir, userDataDir, protocol, defaultPort };
}

/** First start of an isolated profile gets the daily client's model config
 *  files it does not have yet, so existing models work without setup. */
function seedProfileConfig({ profile, home }) {
  if (profile.isDefault) return [];
  const source = join(home, ".alt-theory", "pi-agent");
  mkdirSync(profile.piDir, { recursive: true });
  const copied = [];
  for (const file of ["models.json", "auth.json", "settings.json"]) {
    const from = join(source, file);
    const to = join(profile.piDir, file);
    if (!existsSync(from) || existsSync(to)) continue;
    copyFileSync(from, to);
    copied.push(file);
  }
  return copied;
}

function isSessionId(value) {
  return typeof value === "string" && value.length <= 200 && SESSION_ID.test(value);
}

function cleanRow(value) {
  if (typeof value !== "string") return undefined;
  const row = value.trim();
  if (!row || row.length > 200 || /[\s\u0000-\u001f]/.test(row)) return undefined;
  return row;
}

function parseSessionUrl(raw) {
  if (typeof raw !== "string") return null;
  const match = /^alttheory(?:-[a-z0-9-]+)?:\/\/session\/([^?#]*)(?:\?([^#]*))?/i.exec(raw.trim());
  if (!match) return null;
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { return null; }
  if (!isSessionId(sessionId)) return null;
  const row = match[2] ? cleanRow(new URLSearchParams(match[2]).get("row") ?? undefined) : undefined;
  return row ? { sessionId, row } : { sessionId };
}

function parseArgvTarget(argv = []) {
  let sessionId;
  let row;
  for (let index = 0; index < argv.length; index++) {
    const token = String(argv[index]);
    const fromUrl = parseSessionUrl(token);
    if (fromUrl) return fromUrl;
    if (token === "--open-session") {
      const next = argv[index + 1];
      if (isSessionId(String(next))) { sessionId = String(next); index++; }
      continue;
    }
    if (token.startsWith("--open-session=")) {
      const value = token.slice("--open-session=".length);
      if (isSessionId(value)) sessionId = value;
      continue;
    }
    if (token === "--row") {
      const next = argv[index + 1];
      if (next !== undefined) { row = cleanRow(String(next)); index++; }
      continue;
    }
    if (token.startsWith("--row=")) row = cleanRow(token.slice("--row=".length));
  }
  if (!sessionId) return null;
  return row ? { sessionId, row } : { sessionId };
}

function sessionLink(protocol, sessionId, row) {
  if (!isSessionId(sessionId)) throw new Error("Invalid session ID.");
  const base = protocol + "://session/" + encodeURIComponent(sessionId);
  const clean = cleanRow(row);
  return clean ? base + "?row=" + encodeURIComponent(clean) : base;
}

module.exports = {
  argValue, cleanRow, isSessionId, parseArgvTarget, parseSessionUrl,
  resolveProfile, seedProfileConfig, sessionLink,
};
