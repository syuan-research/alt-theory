import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseArgs } from "./args.js";
import { openDesktop } from "./desktop.js";
import { cleanRow, profileProtocol, sessionUrl } from "./desktop-profile.js";

const require = createRequire(import.meta.url);
const desktopProfile = require("../../electron/profile.cjs");

test("CLI profile rules mirror the desktop profile module", () => {
  const home = join("C:", "Users", "Sample");
  const daily = join(home, ".alt-theory", "data");
  const lab = join(home, ".alt-theory", "lab", "data");
  assert.equal(profileProtocol(daily, home, "win32"), "alttheory");
  assert.equal(profileProtocol(lab, home, "win32"), "alttheory-lab");
  for (const dataDir of [daily, lab, join(home, "elsewhere", "exp", "data")]) {
    const electronProfile = desktopProfile.resolveProfile({ argv: ["--data-dir", dataDir], env: {}, home, platform: "win32" });
    assert.equal(profileProtocol(dataDir, home, "win32"), electronProfile.protocol, dataDir);
  }
  const resolved = desktopProfile.resolveProfile({ argv: ["--data-dir", lab], env: {}, home, platform: "win32" });
  assert.equal(resolved.isDefault, false);
  assert.equal(resolved.piDir, join(home, ".alt-theory", "lab", "pi-agent"));
  assert.equal(resolved.userDataDir, join(lab, ".electron-userdata"));
  assert.equal(resolved.defaultPort, 43118);
  const dailyProfile = desktopProfile.resolveProfile({ argv: [], env: {}, home, platform: "win32" });
  assert.equal(dailyProfile.isDefault, true);
  assert.equal(dailyProfile.userDataDir, undefined);
  assert.equal(dailyProfile.protocol, "alttheory");
});

test("links and CLI open targets round-trip a session and row", () => {
  const home = join("C:", "Users", "Sample");
  const lab = join(home, ".alt-theory", "lab", "data");
  const url = sessionUrl(lab, "20261221-101010__none__none", "a:1#thinking", home);
  assert.equal(url, "alttheory-lab://session/20261221-101010__none__none?row=a%3A1%23thinking");
  assert.equal(url, desktopProfile.sessionLink("alttheory-lab", "20261221-101010__none__none", "a:1#thinking"));
  assert.deepEqual(desktopProfile.parseArgvTarget([url]), { sessionId: "20261221-101010__none__none", row: "a:1#thinking" });
  assert.deepEqual(desktopProfile.parseArgvTarget(["--data-dir", lab, "--open-session", "s-1", "--row", "u:0"]),
    { sessionId: "s-1", row: "u:0" });
  assert.equal(desktopProfile.parseArgvTarget(["--data-dir", lab]), null);
  assert.equal(desktopProfile.parseSessionUrl("alttheory-lab://session/../bad"), null);
  assert.equal(cleanRow("bad row"), undefined);
  assert.equal(cleanRow("a:1"), "a:1");
  const parsed = parseArgs(["open", "s-1", "--row", "u:0", "--timeout-ms", "5000"]);
  assert.equal(parsed.command, "open");
  assert.equal(parsed.positional[0], "s-1");
  assert.equal(parsed.flags.row, "u:0");
});

test("CLI open refuses unknown conversations and invalid rows before launching the app", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-open-"));
  try {
    const dataDir = join(root, "data");
    mkdirSync(dataDir, { recursive: true });
    await assert.rejects(openDesktop(dataDir, { sessionId: "missing-session" }), /Unknown conversation missing-session/);
    await assert.rejects(openDesktop(dataDir, { sessionId: "bad id" }), /Invalid session ID/);
    await assert.rejects(openDesktop(dataDir, { row: "u:0" }), /Use --row together with a session ID/);
    await assert.rejects(openDesktop(dataDir, { sessionId: "missing-session", row: "bad row" }), /Invalid row ID/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
