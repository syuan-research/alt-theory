import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readAppSettings, writeAppSettings } from "./app-settings.js";
import {
  createUserPrompt,
  discoverPrompts,
  importPromptFile,
  listTrashedPrompts,
  permanentlyDeleteTrashedPrompt,
  restoreTrashedPrompt,
  trashUserPrompt,
} from "./prompt-store.js";

test("prompt-store: create, collision suffix, extra-folder discovery, import, trash, restore, permanent delete", (t) => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-prompts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, "data");
  const extraDir = join(root, "extra-prompts");
  mkdirSync(extraDir, { recursive: true });
  writeFileSync(join(extraDir, "Review Tone.md"), "Be polite and firm.\n", "utf-8");
  writeFileSync(join(extraDir, "Shared.md"), "From extra folder\n", "utf-8");

  const p1 = createUserPrompt(dataDir, { name: "Shared", content: "From primary folder\n" });
  assert.equal(p1.name, "Shared");
  assert.equal(p1.id, "prompt:Shared");
  assert.equal(p1.source, "user-prompts");

  // Collision suffix never overwrites existing prompt.
  const p2 = createUserPrompt(dataDir, { name: "Shared", content: "Second version\n" });
  assert.equal(p2.name, "Shared 2");
  assert.equal(readFileSync(p1.path, "utf-8"), "From primary folder\n");

  // Primary wins over extra folder on duplicate name; unique extra prompts join.
  const found = discoverPrompts(dataDir, [extraDir]);
  assert.deepEqual(
    found.map((p) => `${p.name}:${p.source}`),
    ["Review Tone:extra-folder", "Shared:user-prompts", "Shared 2:user-prompts"],
  );

  // Import copies an arbitrary .txt file into user prompts dir.
  const externalTxt = join(root, "quick-note.txt");
  writeFileSync(externalTxt, "Use concise paragraphs.\n", "utf-8");
  const imported = importPromptFile(dataDir, externalTxt);
  assert.equal(imported.name, "quick-note");
  assert.equal(imported.body, "Use concise paragraphs.\n");
  assert.equal(existsSync(externalTxt), true, "import copies rather than moving");

  // Trash, list, restore, and permanently delete.
  const trashed = trashUserPrompt(dataDir, imported.path);
  assert.equal(existsSync(imported.path), false);
  assert.equal(listTrashedPrompts(dataDir).length, 1);
  assert.equal(listTrashedPrompts(dataDir)[0].trashId, trashed.trashId);

  const restored = restoreTrashedPrompt(dataDir, trashed.trashId);
  assert.equal(restored.name, "quick-note");
  assert.equal(listTrashedPrompts(dataDir).length, 0);

  const trashedAgain = trashUserPrompt(dataDir, restored.path);
  permanentlyDeleteTrashedPrompt(dataDir, trashedAgain.trashId);
  assert.equal(listTrashedPrompts(dataDir).length, 0);
});

test("app-settings persists steer buttons, layout, and extraPromptDirs", (t) => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-steer-settings-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, "data");
  const current = readAppSettings(dataDir);
  writeAppSettings(dataDir, {
    ...current,
    extraPromptDirs: [join(root, "my-prompts")],
    steer: {
      buttons: ["at-adaptive-aligning", "prompt:繁体学术", "at-adaptive-aligning"],
      layout: "two-row",
    },
  });
  const reloaded = readAppSettings(dataDir);
  assert.deepEqual(reloaded.extraPromptDirs, [join(root, "my-prompts")]);
  assert.deepEqual(reloaded.steer, {
    buttons: ["at-adaptive-aligning", "prompt:繁体学术"],
    layout: "two-row",
  });
});
