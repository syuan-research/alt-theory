import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { writeAppSettings } from "./app-settings.js";
import { describeWorkingFolders } from "./workspace-files.js";
import { getProcessRecords, saveRecordIndexConfig, scanProcessRecords } from "./record-index.js";

test("record-index: scans projects, 3-tier global folders, session workspaces, .plans/.docs, .txt, regex, exclude, and folder ignore", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-record-index-"));
  try {
    const dataDir = join(root, "data");
    const projectA = join(root, "project-a");
    const indexOnlyDir = join(root, "obsidian-vault");
    const readGlobalDir = join(root, "global-notes");
    const sessionFilesDir = join(dataDir, "sessions", "sess-1", "workspace");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(join(projectA, "notes"), { recursive: true });
    mkdirSync(join(projectA, ".plans"), { recursive: true });
    mkdirSync(join(projectA, "spatial"), { recursive: true });
    mkdirSync(join(projectA, "node_modules", "pkg"), { recursive: true });
    mkdirSync(indexOnlyDir, { recursive: true });
    mkdirSync(readGlobalDir, { recursive: true });
    mkdirSync(sessionFilesDir, { recursive: true });

    // Matched files across scopes
    writeFileSync(join(projectA, "notes", "20261215-v2-roadmap.md"), "# Roadmap\n");
    writeFileSync(join(projectA, "notes", "20261215-reconstruction-log.md"), "# Reconstruction\n");
    writeFileSync(join(projectA, ".plans", "hidden-plan.md"), "# Hidden plan dir\n");
    writeFileSync(join(projectA, "notes", "quick-plan.txt"), "txt plan\n");
    writeFileSync(join(projectA, "spatial", "urban-plan-notes.md"), "# Spatial plan\n");
    writeFileSync(join(projectA, "notes", "random-memo.md"), "# Memo\n");
    writeFileSync(join(projectA, "node_modules", "pkg", "plan.md"), "# Ignored\n");
    writeFileSync(join(indexOnlyDir, "custom-sprint-42.md"), "# Index-only vault regex match\n");
    writeFileSync(join(readGlobalDir, "跨專案規劃.md"), "# HK/TW plan\n");
    writeFileSync(join(sessionFilesDir, "session-plan.md"), "# Session plan\n");

    writeAppSettings(dataDir, {
      schemaVersion: 1,
      skills: { work: { enabledPaths: null } },
      workingFolders: {
        global: [
          { path: indexOnlyDir, writable: false, access: "index-only" },
          { path: readGlobalDir, writable: false, access: "read" },
        ],
        projects: [{ id: "proj-a", name: "Project A", primaryDir: projectA, secondaryDirs: [] }],
      },
    });

    // Conversation working folders skip index-only while preserving stable 1-based global IDs.
    const visibleFolders = describeWorkingFolders(dataDir, { primaryDir: projectA });
    const visibleGlobals = visibleFolders.filter((f) => f.role === "global");
    assert.equal(visibleGlobals.length, 1);
    assert.equal(visibleGlobals[0].id, "global-2");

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
    // Each global folder is grouped by its own folder name.
    const globalRec = initial.records.find((r) => r.name === "跨專案規劃.md");
    assert.equal(globalRec?.projectName, "global-notes");

    // Cached read returns immediately with fromCache: true
    const cached = await getProcessRecords(dataDir);
    assert.equal(cached.fromCache, true);
    assert.equal(cached.records.length, initial.records.length);

    // Custom regex matches index-only global folder + file exclude + folder ignore
    saveRecordIndexConfig(dataDir, {
      regexes: ["^custom-sprint-\\d+$"],
      excludedDirs: [join(projectA, "spatial")],
      excludedPaths: [join(projectA, "notes", "quick-plan.txt")],
    });
    const updated = await scanProcessRecords(dataDir);
    const updatedNames = updated.records.map((r) => r.name);
    assert.ok(updatedNames.includes("custom-sprint-42.md"));
    assert.equal(
      updated.records.find((r) => r.name === "custom-sprint-42.md")?.projectName,
      "obsidian-vault",
    );
    assert.ok(!updatedNames.includes("urban-plan-notes.md"));
    assert.ok(!updatedNames.includes("quick-plan.txt"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
