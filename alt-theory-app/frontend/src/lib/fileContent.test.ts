import assert from "node:assert/strict";
import { test } from "node:test";
import { fileReadOnlyMessage, loadFileContent, isEditable, isTabularDataPath, previewModes } from "./fileContent.ts";

test("the viewer control opens renderable changes with rendered first and keeps diff for other changes", () => {
  assert.deepEqual(previewModes("notes/lit.md", { hasDiff: true, editable: true }), ["rendered", "diff", "source", "edit"]);
  assert.deepEqual(previewModes("report/figures.html", { hasDiff: true }), ["rendered", "diff", "source"]);
  assert.deepEqual(previewModes("src/coding_scheme.ts", { hasDiff: true }), ["diff", "source"]);
  assert.deepEqual(previewModes("data/items.csv"), ["rendered", "source"]);
  assert.deepEqual(previewModes("data/items.tsv", { hasDiff: true, editable: true }), ["rendered", "diff", "source", "edit"]);
  assert.equal(isTabularDataPath("data/items.csv"), true);
  assert.equal(isTabularDataPath("data/items.tsv"), true);
  assert.equal(isTabularDataPath("data/items.psv"), true);
  assert.equal(isTabularDataPath("notes/lit.md"), false);
  // Outside every root there is no current file to show: the diff stands alone.
  assert.deepEqual(previewModes("/tmp/x/run.log", { hasDiff: true, hasFile: false }), ["diff"]);
  assert.deepEqual(previewModes("records/notes.md", { editable: true }), ["rendered", "source", "edit"]);
});

test("every root is editable through the write route (owner ruling 2026-09-15)", () => {
  assert.equal(isEditable({ root: "records", path: "a.md" }), true);
  assert.equal(isEditable({ root: "workspace", path: "a.md" }), true);
  assert.equal(isEditable({ root: "working", path: "primary/a.md" }), true);
  assert.equal(isEditable(null), false);
});

test("non-UTF-8 previews keep the encoding reason even beyond the edit cap", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    content: "preview", size: 2_000_000, updatedAt: null, editable: false, readOnlyReason: "encoding",
  }));
  const ref = { root: "working", path: "primary/notes.md" } as const;
  const file = await loadFileContent("session", ref);
  assert.equal(file.editable, false);
  assert.equal(fileReadOnlyMessage(file, ref), "This file is view-only because it is not UTF-8.");
  assert.equal(fileReadOnlyMessage({ ...file, readOnlyReason: "too_large" }, ref), "Files over 1 MiB are view-only.");
});
