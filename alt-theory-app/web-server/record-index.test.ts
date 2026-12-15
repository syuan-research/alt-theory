import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { writeAppSettings } from "./app-settings.js";
import { getProcessRecords, saveRecordIndexConfig, scanProcessRecords } from "./record-index.js";

test("record-index: scans projects, global, session workspaces, .plans/.docs, .txt, extraScanDirs, regex, exclude, and folder ignore", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-record-index-"));
  try {
    const dataDir = join(root, "data");
    const projectA = join(root, "project-a");
    const globalDir = join(root, "global-notes");
    const extraDir = join(root, "extra-vault");
    const sessionFilesDir = join(dataDir, "sessions", "sess-1", "workspace");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(projectA, "notes"), { recursive: true });
    mkdirSync(join(projectA, ".plans"), { recursive: true });
    mkdirSync(join(projectA, "spatial"), { recursive: true });
    mkdirSync(join(projectA, "node_modules", "pkg"), { recursive: true });
    mkdirSync(globalDir, { recursive: true });
    mkdirSync(extraDir, { recursive: true });
    mkdirSync(sessionFilesDir, { recursive: true });

    // Matched files across scopes
    writeFileSync(join(projectA, "notes", "20261215-v2-roadmap.md"), "# Roadmap\n");
    writeFileSync(join(projectA, "notes", "20261215-reconstruction-log.md"), "# Reconstruction\n");
    writeFileSync(join(projectA, ".plans", "hidden-plan.md"), "# Hidden plan dir\n");
    writeFileSync(join(projectA, "notes", "quick-plan.txt"), "txt plan\n");
    writeFileSync(join(projectA, "spatial", "urban-plan-notes.md"), "# Spatial plan\n");
    writeFileSync(join(projectA, "notes", "random-memo.md"), "# Memo\n");
    writeFileSync(join(projectA, "node_modules", "pkg", "plan.md"), "# Ignored\n");
    writeFileSync(join(globalDir, "跨專案規劃.md"), "# HK/TW plan\n");
    writeFileSync(join(sessionFilesDir, "session-plan.md"), "# Session plan\n");
    writeFileSync(join(extraDir, "custom-sprint-42.md"), "# Extra regex match\n");

    writeAppSettings(dataDir, {
      schemaVersion: 1,
      skills: { work: { enabledPaths: null } },
      workingFolders: {
        global: [{ path: globalDir, writable: false }],
        projects: [{ id: "proj-a", name: "Project A", primaryDir: projectA, secondaryDirs: [] }],
      },
    });

    const initial = await scanProcessRecords(dataDir);
    const names = initial.records.map((r) => r.name);
    assert.ok(names.includes("20261215-v2-roadmap.md"));
    assert.ok(names.includes("20261215-reconstruction-log.md"));
    assert.ok(names.includes("hidden-plan.md"));
    assert.ok(names.includes("quick-plan.txt"));
    assert.ok(names.includes("urban-plan-notes.md"));
    assert.ok(names.includes("跨專案規劃.md"));
    assert.ok(names.includes("session-plan.md"));
    assert.ok(!names.includes("random-memo.md"));
    assert.ok(!names.includes("plan.md"));

    // Cached read returns immediately with fromCache: true
    const cached = await getProcessRecords(dataDir);
    assert.equal(cached.fromCache, true);
    assert.equal(cached.records.length, initial.records.length);

    // Extra scan dir + custom regex + file exclude + folder ignore
    saveRecordIndexConfig(dataDir, {
      extraScanDirs: [extraDir],
      regexes: ["^custom-sprint-\\d+$"],
      excludedDirs: [join(projectA, "spatial")],
      excludedPaths: [join(projectA, "notes", "quick-plan.txt")],
    });
    const updated = await scanProcessRecords(dataDir);
    const updatedNames = updated.records.map((r) => r.name);
    assert.ok(updatedNames.includes("custom-sprint-42.md"));
    assert.ok(!updatedNames.includes("urban-plan-notes.md"));
    assert.ok(!updatedNames.includes("quick-plan.txt"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
