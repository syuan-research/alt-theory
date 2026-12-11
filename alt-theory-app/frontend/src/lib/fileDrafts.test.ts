import assert from "node:assert/strict";
import test from "node:test";
import {
  isEditable,
  MAX_TEXT_EDIT_BYTES,
  previewModes,
  type FileContent,
} from "./fileContent.ts";
import {
  acceptFileLoad,
  clearDraft,
  draftKey,
  flushDraft,
  getDraft,
  getFileBase,
  getFileView,
  hasFileConflict,
  setFileConflict,
  flushFileDraftsOnPagehide,
  refreshFile,
  registerPagehideFlush,
  shouldRefreshFile,
  subscribeFileDraft,
  remapFileDraft,
  setDraft,
  setFileBase,
} from "./fileDrafts.ts";
import { evictSessions } from "./sessionEviction.ts";

test("every root is editable; the view-only note is size-driven", () => {
  assert.equal(isEditable({ root: "working", path: "a.md" }), true);
  assert.equal(isEditable({ root: "workspace", path: "a.md" }), true);
  assert.equal(isEditable({ root: "records", path: "a.md" }), true);
  assert.equal(isEditable(null), false);
  // previewModes keeps its shape: edit only when the file may be written.
  assert.deepEqual(previewModes("a.md", { editable: true }), [
    "rendered",
    "source",
    "edit",
  ]);
  assert.deepEqual(previewModes("a.md", { editable: false }), [
    "rendered",
    "source",
  ]);
  // The mirror of the server cap (1 MiB edit / 5 MB view, owner ruling).
  assert.equal(MAX_TEXT_EDIT_BYTES, 1024 * 1024);
});

test("draft cache keeps text per file until cleared", () => {
  const key = draftKey("s1", "working", "primary/plan.md");
  setDraft(key, "half-typed");
  assert.equal(getDraft(key), "half-typed");
  assert.equal(getDraft(draftKey("s2", "working", "primary/plan.md")), null);
  clearDraft(key);
  assert.equal(getDraft(key), null);
});

test("flushDraft writes in order, keeps newer typing, and keeps text when a write fails", async () => {
  const key = draftKey("s1", "workspace", "notes.md");
  const written: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));

  setDraft(key, "one");
  const first = flushDraft(key, async (text) => {
    await gate; // a slow first write
    written.push(text);
  });
  await new Promise((resolve) => setTimeout(resolve, 0)); // the first write has started
  setDraft(key, "one two"); // typing goes on during the write
  const second = flushDraft(key, async (text) => {
    written.push(text);
  });
  release();
  assert.deepEqual((await first)?.text, "one");
  assert.equal((await second)?.text, "one two");
  assert.deepEqual(written, ["one", "one two"], "the later write waits for the earlier one");
  assert.equal(getDraft(key), null, "the draft clears once its latest text landed");

  assert.equal(await flushDraft(key, async () => assert.fail("nothing to write")), null);

  setDraft(key, "kept");
  await assert.rejects(flushDraft(key, async () => {
    throw new Error("disk full");
  }));
  assert.equal(getDraft(key), "kept", "a failed write keeps the text for a retry");
  assert.equal((await flushDraft(key, async () => undefined))?.text, "kept", "a failure does not block the next write");
  clearDraft(key);
});

test("remapFileDraft moves draft text and disk base version on rename; evictSessions clears deleted sessions", () => {
  const from = draftKey("s-del", "working", "primary/old.md");
  const to = draftKey("s-del", "working", "primary/new.md");
  const kept = draftKey("s-keep", "working", "primary/keep.md");

  setDraft(from, "unsaved edit");
  setFileBase(from, snapshot("original", "v1"));
  setDraft(kept, "stay");
  setFileBase(kept, snapshot("other", "v2"));

  remapFileDraft(from, to);
  assert.equal(getDraft(from), null);
  assert.equal(getFileBase(from), undefined);
  assert.equal(getDraft(to), "unsaved edit");
  assert.deepEqual(getFileBase(to), snapshot("original", "v1"));

  evictSessions(["s-del"]);
  assert.equal(getDraft(to), null);
  assert.equal(getFileBase(to), undefined);
  assert.equal(getDraft(kept), "stay");
  assert.equal(getFileBase(kept)?.content, "other");
  evictSessions(["s-keep"]);
});

function snapshot(content: string, updatedAt: string | null = null): FileContent {
  return { content, updatedAt, folderPath: "/p", path: "primary/notes.md", size: content.length, editable: true };
}

test("two readers share saved content, its version, and typing across sequential edits", async () => {
  const key = draftKey("two-readers", "working", "primary/notes.md");
  const center: string[] = [];
  const right: string[] = [];
  const read = () => getDraft(key) ?? getFileBase(key)?.content ?? "";
  const closeCenter = subscribeFileDraft(key, () => center.push(read()));
  const closeRight = subscribeFileDraft(key, () => right.push(read()));
  setFileBase(key, snapshot("first\nsecond", "v1"));
  const edited = "first edited\nsecond";
  setDraft(key, edited);
  setFileConflict(key);
  await flushDraft(key, async (text) => {
    assert.equal(hasFileConflict(key), true);
    assert.equal(getFileBase(key)?.updatedAt, "v1");
    setFileBase(key, snapshot(text, "v2"));
  });
  assert.equal(read(), edited);
  assert.equal(hasFileConflict(key), false);
  const rightEdit = read().replace("second", "second edited");
  setDraft(key, rightEdit);
  await flushDraft(key, async (text) => {
    assert.equal(getFileBase(key)?.updatedAt, "v2");
    setFileBase(key, snapshot(text, "v3"));
  });
  assert.equal(getFileBase(key)?.content, "first edited\nsecond edited");
  assert.deepEqual(center, right);
  closeCenter();
  closeRight();
});

test("closing one of two editors keeps the remaining pagehide save registered", () => {
  const key = "pagehide";
  let first = 0;
  let second = 0;
  const closeSecond = registerPagehideFlush(key, () => { second += 1; });
  const closeFirst = registerPagehideFlush(key, () => { first += 1; });
  setDraft(key, "pending");
  closeFirst();
  flushFileDraftsOnPagehide();
  assert.deepEqual([first, second], [0, 1]);
  closeSecond();
  clearDraft(key);
});

test("only visible file readers refresh and unchanged text keeps its snapshot without a timestamp", async () => {
  assert.equal(shouldRefreshFile(false, true, false), false);
  assert.equal(shouldRefreshFile(true, false, true), true);
  assert.equal(shouldRefreshFile(true, true, false), true);
  assert.equal(shouldRefreshFile(true, false, false), false);
  const key = draftKey("refresh", "working", "primary/notes.md");
  const before = snapshot("before");
  setFileBase(key, before);
  await refreshFile(key, async () => snapshot("before"), () => true);
  assert.equal(getFileBase(key), before);
  const saved = snapshot("same\ntext", "v1");
  setFileBase(key, saved);
  await refreshFile(key, async () => snapshot("same\r\ntext", "v1"), () => true);
  assert.equal(getFileBase(key), saved);
  setFileBase(key, before);
  await refreshFile(key, async () => snapshot("edited"), () => true);
  assert.equal(getFileBase(key)?.content, "edited");
  await refreshFile(key, async () => {
    setDraft(key, "typed while reading");
    return snapshot("external");
  }, () => true);
  assert.equal(getDraft(key), "typed while reading");
  assert.equal(getFileBase(key)?.content, "edited");
  await refreshFile(key, async () => assert.fail("draft must skip reload"), () => true);
  evictSessions(["refresh"]);
});

test("an encoding change shows the readonly preview and retains the parked draft and its base", () => {
  const key = draftKey("readonly", "working", "primary/notes.md");
  const before = snapshot("original", "v1");
  const readonly: FileContent = { ...snapshot("decoded", "v2"), editable: false, readOnlyReason: "encoding" };
  setFileBase(key, before);
  setDraft(key, "pending edit");
  acceptFileLoad(key, readonly, before);
  assert.equal(getFileView(key), readonly);
  assert.equal(getFileBase(key), before);
  assert.equal(getDraft(key), "pending edit");
  evictSessions(["readonly"]);
});
