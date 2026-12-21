import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseArgs } from "./args.js";
import { conversationLink, openDesktop } from "./desktop.js";
import { cleanRow, profileProtocol, sessionUrl } from "./desktop-profile.js";
import { runCli } from "./main.js";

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

test("CLI link returns the stable profile link for an existing conversation and row", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-link-"));
  try {
    const dataDir = join(root, "lab", "data");
    const records = join(dataDir, "sessions", "s-1", "records");
    mkdirSync(records, { recursive: true });
    writeFileSync(join(records, "session.json"), "{}");
    const url = sessionUrl(dataDir, "s-1", "u:0");
    const linked = conversationLink(dataDir, { sessionId: "s-1", row: "u:0" });
    assert.equal(linked.url, url);
    assert.equal(linked.row, "u:0");
    assert.equal(parseArgs(["link", "s-1", "--row", "u:0"]).flags.row, "u:0");
    const output = await runCli(["--data-dir", dataDir, "link", "s-1", "--row", "u:0"]);
    assert.equal(output.exitCode, 0);
    assert.deepEqual(output.lines, [url]);
    assert.throws(() => conversationLink(dataDir, { sessionId: "missing" }), /Unknown conversation/);
    assert.throws(() => conversationLink(dataDir, { sessionId: "s-1", row: "bad row" }), /Invalid row ID/);
    assert.equal(await runCli(["link"]).then((item) => item.exitCode), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

test("Lab seeding copies shared data config and fills missing app-settings keys", () => {
  const home = mkdtempSync(join(tmpdir(), "at-profile-seed-"));
  try {
    const root = join(home, ".alt-theory");
    const dailyData = join(root, "data");
    const dailyPi = join(root, "pi-agent");
    mkdirSync(dailyPi, { recursive: true });
    mkdirSync(dailyData, { recursive: true });
    writeFileSync(join(dailyPi, "models.json"), "{}");
    writeFileSync(join(dailyPi, "auth.json"), "{}");
    writeFileSync(join(dailyPi, "settings.json"), "{}");
    const subagents = JSON.stringify({ schemaVersion: 1, defaultAgent: "general-medium", agents: [] });
    writeFileSync(join(dailyData, "subagents.json"), subagents);
    const dailySettings = {
      schemaVersion: 1,
      workingFolders: { projects: [{ id: "p1", primaryDir: "/kb", secondaryDirs: [] }] },
      extraKbDirs: ["/kb"],
      approvalReviewer: { model: "vendor/model", fallbackModels: [] },
      helperModel: { model: "vendor/helper", fallbackModels: [] },
      pinnedSessions: ["daily-session"],
      updateCheck: { lastSeenVersion: "2.4.0" },
    };
    writeFileSync(join(dailyData, "app-settings.json"), JSON.stringify(dailySettings));
    const labData = join(root, "lab", "data");
    mkdirSync(labData, { recursive: true });
    writeFileSync(join(labData, "app-settings.json"), JSON.stringify({
      schemaVersion: 1, extraKbDirs: ["/lab-kb"], steer: { buttons: ["a"] },
    }));
    const profile = desktopProfile.resolveProfile({ argv: ["--data-dir", labData], env: {}, home, platform: "win32" });
    desktopProfile.seedProfileConfig({ profile, home });
    for (const file of ["models.json", "auth.json", "settings.json"]) {
      assert.ok(existsSync(join(profile.piDir, file)), file);
    }
    assert.equal(readFileSync(join(labData, "subagents.json"), "utf8"), subagents);
    const settings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(settings.extraKbDirs, ["/lab-kb"]);
    assert.deepEqual(settings.steer, { buttons: ["a"] });
    assert.deepEqual(settings.workingFolders, dailySettings.workingFolders);
    assert.deepEqual(settings.approvalReviewer, dailySettings.approvalReviewer);
    assert.deepEqual(settings.helperModel, dailySettings.helperModel);
    assert.equal(settings.pinnedSessions, undefined);
    assert.equal(settings.updateCheck, undefined);
    // A fresh Lab gets the same shared config, without daily-only pins or update state.
    const freshData = join(root, "lab2", "data");
    const fresh = desktopProfile.resolveProfile({ argv: ["--data-dir", freshData], env: {}, home, platform: "win32" });
    desktopProfile.seedProfileConfig({ profile: fresh, home });
    const freshSettings = JSON.parse(readFileSync(join(freshData, "app-settings.json"), "utf8"));
    assert.deepEqual(freshSettings.workingFolders, dailySettings.workingFolders);
    assert.equal(freshSettings.pinnedSessions, undefined);
    assert.equal(freshSettings.updateCheck, undefined);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

