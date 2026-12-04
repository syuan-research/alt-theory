import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  copyMarks,
  patchMarks,
  readBookmarks,
  readMarks,
  readSessionAnnotations,
  stableMarkId,
  writeBookmark,
  writeMarks,
} from "./session-marks.js";

test("marks round-trip with deterministic ids and drop malformed rows", () => {
  const root = mkdtempSync(join(tmpdir(), "marks-"));
  try {
    const a = join(root, "a");
    assert.deepEqual(readMarks(a), []);
    const good = { row: "e1:0", kind: "hl-2" as const, quote: "核心范畴", prefix: "找能串起", suffix: "。" };
    const expectedId = stableMarkId(good, 0);
    const saved = writeMarks(a, [good, { ...good, kind: "red" }, { ...good, quote: "" }, null]);
    assert.deepEqual(saved, [{ id: expectedId, ...good }]);
    assert.deepEqual(readMarks(a), [{ id: expectedId, ...good }]);
    // A note is kept; a blank one is dropped rather than stored.
    const withNotes = writeMarks(a, [{ ...good, note: "用进回复信" }, { ...good, note: "  " }]);
    assert.equal(withNotes.length, 2);
    assert.equal(withNotes[0].note, "用进回复信");
    assert.equal(withNotes[1].note, undefined);
    assert.notEqual(withNotes[0].id, withNotes[1].id);
    assert.throws(() => writeMarks(a, { marks: [] }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("copyMarks carries the file over and is a no-op without one", () => {
  const root = mkdtempSync(join(tmpdir(), "marks-"));
  try {
    const a = join(root, "a");
    const b = join(root, "b");
    writeMarks(b, []);
    copyMarks(a, b); // nothing to copy
    assert.deepEqual(readMarks(b), []);
    const mark = { row: "e1:0", kind: "under" as const, quote: "x", prefix: "", suffix: "" };
    const saved = writeMarks(a, [mark]);
    copyMarks(a, b);
    assert.deepEqual(readMarks(b), saved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("node bookmarks and reader marks coexist through edits, tags/flags, item patches, and forks", () => {
  const root = mkdtempSync(join(tmpdir(), "bookmarks-"));
  try {
    const a = join(root, "a");
    const b = join(root, "b");
    assert.deepEqual(readBookmarks(a), []);
    const mark = { id: "mk_custom1", row: "e1:0", kind: "under" as const, quote: "x", prefix: "", suffix: "", tags: ["method", " method ", ""], flagged: true };
    const savedMarks = writeMarks(a, [mark]);
    assert.deepEqual(savedMarks[0].tags, ["method"]);
    assert.equal(savedMarks[0].flagged, true);

    const first = writeBookmark(a, "e1:0", "", undefined, { tags: ["eval", "theory"], flagged: true })[0];
    assert.deepEqual(first.tags, ["eval", "theory"]);
    assert.equal(first.flagged, true);
    writeBookmark(a, "e2:0", "另一个节点");

    // Note-only edit preserves existing tags and flagged state.
    const edited = writeBookmark(a, "e1:0", "需要测试模型是否理解了目标").find((item) => item.row === "e1:0")!;
    assert.equal(edited.createdAt, first.createdAt);
    assert.equal(edited.note, "需要测试模型是否理解了目标");
    assert.deepEqual(edited.tags, ["eval", "theory"]);
    assert.equal(edited.flagged, true);

    // Item-level mark patch preserves sibling marks and bookmarks.
    const mark2 = { id: "mk_custom2", row: "e2:0", kind: "hl-4" as const, quote: "y", prefix: "", suffix: "" };
    const patched = patchMarks(a, { upsert: [mark2] });
    assert.deepEqual(patched.map((m) => m.id), ["mk_custom1", "mk_custom2"]);
    const afterRemove = patchMarks(a, { removeIds: ["mk_custom1"] });
    assert.deepEqual(afterRemove.map((m) => m.id), ["mk_custom2"]);
    const combined = readSessionAnnotations(a);
    assert.equal(combined.bookmarks.length, 2);
    assert.equal(combined.marks.length, 1);

    writeMarks(b, []);
    copyMarks(a, b);
    assert.deepEqual(readBookmarks(b), readBookmarks(a));
    writeBookmark(a, "e1:0", null);
    assert.deepEqual(readBookmarks(a).map((item) => item.row), ["e2:0"]);
    assert.equal(readBookmarks(b).length, 2);
    assert.throws(() => writeBookmark(a, "", "note"));
    assert.throws(() => writeBookmark(a, "e1:0", undefined));
    assert.throws(() => writeBookmark(a, "e1:0", "x".repeat(20001)));
    const file = join(a, "marks.json");
    writeFileSync(file, "broken json");
    assert.throws(() => writeBookmark(a, "e1:0", "note"));
    assert.throws(() => writeMarks(a, []));
    assert.equal(readFileSync(file, "utf8"), "broken json");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
