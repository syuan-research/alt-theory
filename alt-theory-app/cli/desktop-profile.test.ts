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

const configSync = require("../../electron/profile-config-sync.cjs");

test("Lab startup seeding refreshes model config only; manual sync adds optional scopes without replacing Lab settings", () => {
  const home = mkdtempSync(join(tmpdir(), "at-profile-sync-"));
  try {
    const root = join(home, ".alt-theory");
    const dailyData = join(root, "data");
    const dailyPi = join(root, "pi-agent");
    mkdirSync(dailyPi, { recursive: true });
    mkdirSync(join(dailyData, "role-presets"), { recursive: true });
    writeFileSync(join(dailyPi, "models.json"), JSON.stringify({ version: 2 }));
    writeFileSync(join(dailyPi, "auth.json"), JSON.stringify({ updated: true }));
    writeFileSync(join(dailyPi, "settings.json"), JSON.stringify({ defaultModel: "new" }));
    const dailySubagents = JSON.stringify({ schemaVersion: 1, defaultAgent: "general-high", agents: [] });
    writeFileSync(join(dailyData, "subagents.json"), dailySubagents);
    writeFileSync(join(dailyData, "role-presets", "role-a.md"), "Daily role A v2", "utf-8");
    const dailySettings = {
      schemaVersion: 1,
      extraKbDirs: ["/daily-kb"],
      extraRolePresetDirs: ["/daily-roles"],
      helperModel: { model: "vendor/helper", fallbackModels: [] },
      approvalReviewer: { model: "vendor/reviewer", fallbackModels: [] },
      commandAllowlist: ["git status"],
      pinnedSessions: ["daily-pin"],
      updateCheck: { lastSeenVersion: "2.4.0" },
      workingFolders: {
        global: [{ path: "/daily-global", writable: true }],
        projects: [
          { id: "daily-p1", name: "Daily Project", primaryDir: "/daily-proj", secondaryDirs: [] },
          { id: "shared-p", name: "Daily Shared", primaryDir: "/lab-proj", secondaryDirs: [] },
        ],
      },
    };
    writeFileSync(join(dailyData, "app-settings.json"), JSON.stringify(dailySettings));
    const labRoot = join(root, "lab");
    const labData = join(labRoot, "data");
    const labPi = join(labRoot, "pi-agent");
    mkdirSync(join(labData, "role-presets"), { recursive: true });
    mkdirSync(labPi, { recursive: true });
    for (const file of ["models.json", "auth.json", "settings.json"]) {
      writeFileSync(join(labPi, file), JSON.stringify({ stale: true }));
    }
    writeFileSync(join(labData, "subagents.json"), JSON.stringify({ lab: true }));
    writeFileSync(join(labData, "role-presets", "role-a.md"), "Lab role A old", "utf-8");
    writeFileSync(join(labData, "role-presets", "lab-only.md"), "Lab only role", "utf-8");
    writeFileSync(join(labData, "app-settings.json"), JSON.stringify({
      schemaVersion: 1,
      extraKbDirs: ["/lab-kb"],
      pinnedSessions: ["lab-pin"],
      steer: { buttons: ["a"] },
      workingFolders: {
        global: [{ path: "/lab-global", writable: false }],
        projects: [
          { id: "lab-p1", name: "Lab Own Project", primaryDir: "/lab-proj", secondaryDirs: ["/lab-extra"] },
        ],
      },
    }));
    const profile = desktopProfile.resolveProfile({ argv: ["--data-dir", labData], env: {}, home, platform: "win32" });
    const seeded = desktopProfile.seedProfileConfig({ profile, home });
    assert.deepEqual([...seeded].sort(), ["pi-agent/auth.json", "pi-agent/models.json", "pi-agent/settings.json"]);
    assert.equal(readFileSync(join(labPi, "models.json"), "utf8"), JSON.stringify({ version: 2 }));
    assert.equal(readFileSync(join(labPi, "auth.json"), "utf8"), JSON.stringify({ updated: true }));
    assert.equal(readFileSync(join(labPi, "settings.json"), "utf8"), JSON.stringify({ defaultModel: "new" }));
    // Default scope leaves optional scopes and Lab settings alone.
    assert.equal(readFileSync(join(labData, "subagents.json"), "utf8"), JSON.stringify({ lab: true }));
    assert.equal(readFileSync(join(labData, "role-presets", "role-a.md"), "utf8"), "Lab role A old");
    let labSettings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(labSettings.extraKbDirs, ["/lab-kb"]);
    assert.deepEqual(labSettings.pinnedSessions, ["lab-pin"]);
    assert.equal(labSettings.helperModel, undefined);

    const optional = configSync.syncProfileConfig({ profile, home, categories: ["subagents", "kb"], platform: "win32" });
    assert.ok(optional.updated.includes("data/subagents.json"));
    assert.ok(optional.updated.includes("app-settings.json:extraKbDirs"));
    assert.equal(readFileSync(join(labData, "subagents.json"), "utf8"), dailySubagents);
    labSettings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(labSettings.extraKbDirs, ["/daily-kb"]);
    assert.deepEqual(labSettings.steer, { buttons: ["a"] });
    assert.deepEqual(labSettings.pinnedSessions, ["lab-pin"]);
    assert.deepEqual(labSettings.workingFolders.projects.map((project: { id: string }) => project.id), ["lab-p1"]);
    assert.equal(labSettings.extraRolePresetDirs, undefined);
    assert.equal(labSettings.helperModel, undefined);

    configSync.syncProfileConfig({ profile, home, categories: ["roles"], platform: "win32" });
    assert.equal(readFileSync(join(labData, "role-presets", "role-a.md"), "utf8"), "Daily role A v2");
    assert.equal(readFileSync(join(labData, "role-presets", "lab-only.md"), "utf8"), "Lab only role");
    labSettings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(labSettings.extraRolePresetDirs, ["/daily-roles"]);
    assert.deepEqual(labSettings.extraKbDirs, ["/daily-kb"]);

    const settingsSync = configSync.syncProfileConfig({ profile, home, categories: ["settings"], platform: "win32" });
    assert.ok(settingsSync.updated.includes("app-settings.json:helperModel"));
    assert.ok(settingsSync.updated.includes("app-settings.json:approvalReviewer"));
    assert.ok(settingsSync.updated.includes("app-settings.json:commandAllowlist"));
    labSettings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(labSettings.helperModel, dailySettings.helperModel);
    assert.deepEqual(labSettings.approvalReviewer, dailySettings.approvalReviewer);
    assert.deepEqual(labSettings.commandAllowlist, dailySettings.commandAllowlist);
    assert.deepEqual(labSettings.steer, { buttons: ["a"] });
    assert.deepEqual(labSettings.pinnedSessions, ["lab-pin"]);

    const projects = configSync.syncProfileConfig({ profile, home, categories: ["projects"], platform: "win32" });
    assert.ok(projects.updated.includes("app-settings.json:projects"));
    labSettings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(
      labSettings.workingFolders.projects.map((project: { primaryDir: string }) => project.primaryDir),
      ["/lab-proj", "/daily-proj"],
    );
    assert.equal(labSettings.workingFolders.projects[0].id, "lab-p1");
    assert.deepEqual(labSettings.workingFolders.projects[0].secondaryDirs, ["/lab-extra"]);
    assert.deepEqual(labSettings.workingFolders.global, [{ path: "/lab-global", writable: false }]);
    assert.deepEqual(labSettings.pinnedSessions, ["lab-pin"]);

    const again = configSync.syncProfileConfig({ profile, home, categories: ["all"], platform: "win32" });
    assert.equal(again.updated.length, 0, JSON.stringify(again));
    assert.equal(again.warnings.length, 0, JSON.stringify(again.warnings));
    assert.ok(again.unchanged.includes("pi-agent/models.json"));
    assert.ok(again.unchanged.includes("data/subagents.json"));
    assert.ok(again.unchanged.includes("data/role-presets/role-a.md"));
    assert.ok(again.unchanged.includes("app-settings.json:projects"));
    assert.throws(
      () => configSync.syncProfileConfig({ profile, home, categories: ["nope"] }),
      /Unknown sync category/,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("CLI sync-config maps category names and refuses the daily profile as a target", async () => {
  const root = mkdtempSync(join(tmpdir(), "at-cli-sync-"));
  const home = join(root, "home");
  const previousUserProfile = process.env.USERPROFILE;
  const previousHome = process.env.HOME;
  try {
    const dailyRoot = join(home, ".alt-theory");
    const dailyData = join(dailyRoot, "data");
    const dailyPi = join(dailyRoot, "pi-agent");
    mkdirSync(dailyPi, { recursive: true });
    mkdirSync(dailyData, { recursive: true });
    writeFileSync(join(dailyPi, "models.json"), "{}");
    writeFileSync(join(dailyPi, "auth.json"), "{}");
    writeFileSync(join(dailyPi, "settings.json"), "{}");
    writeFileSync(join(dailyData, "subagents.json"), "{\"schemaVersion\":1}");
    writeFileSync(join(dailyData, "app-settings.json"), JSON.stringify({ schemaVersion: 1, extraKbDirs: ["/daily-kb"] }));
    const labData = join(dailyRoot, "lab", "data");
    mkdirSync(labData, { recursive: true });
    writeFileSync(join(labData, "app-settings.json"), JSON.stringify({ schemaVersion: 1, extraKbDirs: ["/lab-kb"] }));
    process.env.USERPROFILE = home;
    process.env.HOME = home;
    const result = await runCli(["--data-dir", labData, "sync-config", "subagents,kb"]);
    assert.equal(result.exitCode, 0);
    assert.ok(result.lines?.some((line) => line.includes("Updated:") && line.includes("data/subagents.json")));
    assert.equal(JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8")).extraKbDirs[0], "/daily-kb");
    assert.equal(readFileSync(join(labData, "subagents.json"), "utf8"), "{\"schemaVersion\":1}");
    const unknown = await runCli(["--data-dir", labData, "sync-config", "bogus"]);
    assert.equal(unknown.exitCode, 1);
    assert.match((unknown as { error?: string }).error ?? "", /Unknown sync category bogus/);
    const daily = await runCli(["sync-config"]);
    assert.equal(daily.exitCode, 1);
    assert.match((daily as { error?: string }).error ?? "", /daily profile does not sync from itself/);
  } finally {
    if (previousUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousUserProfile;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
  }
});


test("sync-config leaves Lab directory lists alone when daily settings do not define them", () => {
  const home = mkdtempSync(join(tmpdir(), "at-profile-sync-absent-"));
  try {
    const root = join(home, ".alt-theory");
    const dailyData = join(root, "data");
    mkdirSync(dailyData, { recursive: true });
    writeFileSync(join(dailyData, "app-settings.json"), JSON.stringify({ schemaVersion: 1 }));
    const labData = join(root, "lab", "data");
    mkdirSync(labData, { recursive: true });
    writeFileSync(join(labData, "app-settings.json"), JSON.stringify({
      schemaVersion: 1,
      extraKbDirs: ["/lab-kb"],
      extraRolePresetDirs: ["/lab-roles"],
    }));
    const profile = desktopProfile.resolveProfile({ argv: ["--data-dir", labData], env: {}, home, platform: "win32" });
    const report = configSync.syncProfileConfig({ profile, home, categories: ["kb", "roles"], platform: "win32" });
    assert.equal(report.updated.length, 0, JSON.stringify(report));
    assert.ok(report.warnings.some((warning: string) => warning.includes("extraKbDirs")));
    assert.ok(report.warnings.some((warning: string) => warning.includes("extraRolePresetDirs")));
    const settings = JSON.parse(readFileSync(join(labData, "app-settings.json"), "utf8"));
    assert.deepEqual(settings.extraKbDirs, ["/lab-kb"]);
    assert.deepEqual(settings.extraRolePresetDirs, ["/lab-roles"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
