import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeDesk,
  chooseSlot,
  INITIAL_DESKS,
  opensNewDeskForDraft,
  reduceDesks,
  type DeskAction,
  type DeskState,
  type Place,
  type Slot,
} from "./workspaces.ts";
import type { FileTarget, ViewTarget } from "./viewTarget.ts";

const places: Record<string, Place> = {
  a1: { project: "/paper", family: "a1" },
  a1br: { project: "/paper", family: "a1" },
  a2: { project: "/paper", family: "a2" },
  b1: { project: "/interviews", family: "b1" },
  b2: { project: "/interviews", family: "b2" },
  s1: { project: "", family: "s1" },
};
const placeOf = (id: string) => places[id] ?? null;
const one: Slot[] = [{ id: 1, sessionId: null }];
const two: Slot[] = [{ id: 1, sessionId: null }, { id: 2, sessionId: "b1" }];

const play = (actions: DeskAction[], start: DeskState = INITIAL_DESKS) =>
  actions.reduce(reduceDesks, start);

const fileA: FileTarget = {
  kind: "file",
  sessionId: "a1",
  root: "workspace",
  path: "notes.md",
  absolutePath: "/paper/notes.md",
};
const fileARenamed: FileTarget = {
  ...fileA,
  path: "draft.md",
  absolutePath: "/paper/draft.md",
};
const childA: ViewTarget = { kind: "conversation", sessionId: "a1br" };

test("project mode: same project stays here, another project opens or reuses its workspace", () => {
  assert.deepEqual(chooseSlot(one, 1, "a1", "a2", placeOf, "project", false), { kind: "here" });
  assert.deepEqual(chooseSlot(one, 1, "a1", "b1", placeOf, "project", false), { kind: "new" });
  assert.deepEqual(chooseSlot(two, 1, "a1", "b2", placeOf, "project", false), { kind: "switch", id: 2 });
  assert.deepEqual(chooseSlot(two, 1, "b2", "b1", placeOf, "project", false), { kind: "switch", id: 2 });
  // Standalone conversations are one place of their own.
  assert.deepEqual(chooseSlot(one, 1, "a1", "s1", placeOf, "project", false), { kind: "new" });
});

test("starting a new conversation keeps the occupied desk when the setting calls for a new one", () => {
  assert.equal(opensNewDeskForDraft("project", "/paper", "/paper"), false);
  assert.equal(opensNewDeskForDraft("project", "/paper", "/interviews"), true);
  assert.equal(opensNewDeskForDraft("family", "/paper", "/paper"), true);
  assert.equal(opensNewDeskForDraft("always", "/paper", "/paper"), true);
  assert.equal(opensNewDeskForDraft("never", "/paper", "/interviews"), false);
});

test("family, always and never; a draft and Cmd+click", () => {
  assert.deepEqual(chooseSlot(one, 1, "a1", "a1br", placeOf, "family", false), { kind: "here" });
  assert.deepEqual(chooseSlot(one, 1, "a1", "a2", placeOf, "family", false), { kind: "new" });
  assert.deepEqual(chooseSlot(two, 1, "a1", "b1", placeOf, "always", false), { kind: "switch", id: 2 });
  assert.deepEqual(chooseSlot(two, 1, "a1", "a2", placeOf, "always", false), { kind: "new" });
  assert.deepEqual(chooseSlot(two, 1, "a1", "b2", placeOf, "never", false), { kind: "here" });
  assert.deepEqual(chooseSlot(one, 1, null, "b1", placeOf, "project", false), { kind: "here" });
  assert.deepEqual(chooseSlot(one, 1, "a1", "a2", placeOf, "never", true), { kind: "new" });
  assert.deepEqual(chooseSlot(two, 1, "a1", "b1", placeOf, "never", true), { kind: "switch", id: 2 });
});

test("desks keep independent right panes and center overrides without snapshotting", () => {
  const s1 = play([
    { type: "openSession", target: "a1", choice: { kind: "here" } },
    { type: "pane", action: { type: "open", target: fileA } },
  ]);
  const openFile = activeDesk(s1).pane.openFiles[0];
  const s2 = play([
    { type: "toCenter", target: { kind: "file", file: openFile } },
    { type: "openSession", target: "b1", choice: { kind: "new" } },
  ], s1);

  assert.equal(s2.desks.length, 2);
  assert.equal(activeDesk(s2).sessionId, "b1");
  assert.equal(activeDesk(s2).center.file, null);
  assert.equal(activeDesk(s2).pane.rail, "open", "new desk inherits current rail visibility");
  assert.equal(activeDesk(s2).pane.openFiles.length, 0);

  const backToA = reduceDesks(s2, { type: "switchDesk", id: 1 });
  assert.equal(activeDesk(backToA).sessionId, "a1");
  assert.equal(activeDesk(backToA).center.file?.key, openFile.key);
  assert.equal(activeDesk(backToA).pane.openFiles.length, 1);
});

test("forgetting deleted sessions scrubs active AND inactive desks' panes, centers, and row jumps", () => {
  const s1 = play([
    { type: "openSession", target: "a1", choice: { kind: "here" } },
    { type: "pane", action: { type: "open", target: fileA } },
    { type: "pane", action: { type: "open", target: childA } },
  ]);
  const openFile = activeDesk(s1).pane.openFiles[0];
  const s2 = play([
    { type: "toCenter", target: { kind: "file", file: openFile } },
    { type: "openSession", target: "b1", choice: { kind: "new" } },
    { type: "pane", action: { type: "open", target: childA } },
    { type: "requestRowJump", sessionId: "a1br", row: "r42" },
  ], s1);

  // Delete childA (a1br) while desk 2 (b1) is active: desk 1's pane + desk 2's pane + rowJump all scrub.
  const afterChildDelete = reduceDesks(s2, { type: "pane", action: { type: "forget", sessionIds: ["a1br"] } });
  assert.equal(afterChildDelete.pendingRowJump, null);
  assert.equal(afterChildDelete.desks[0].pane.target, null, "inactive desk's deleted side conversation cleared");
  assert.equal(afterChildDelete.desks[1].pane.target, null, "active desk's deleted side conversation cleared");
  assert.equal(afterChildDelete.desks[0].center.file?.key, openFile.key, "unrelated file in inactive desk kept");

  // Delete a1 while desk 2 (b1) is active: inactive desk 1 is removed completely.
  const afterADelete = reduceDesks(afterChildDelete, { type: "pane", action: { type: "forget", sessionIds: ["a1"] } });
  assert.equal(afterADelete.desks.length, 1);
  assert.equal(afterADelete.desks[0].sessionId, "b1");

  // Delete active desk's own session (b1): desk stays as empty draft with cleared center.
  const afterBDelete = reduceDesks(afterADelete, { type: "pane", action: { type: "forget", sessionIds: ["b1"] } });
  assert.equal(afterBDelete.desks.length, 1);
  assert.equal(activeDesk(afterBDelete).sessionId, null);
  assert.equal(activeDesk(afterBDelete).center.file, null);
});

test("renaming or closing a file syncs openFiles and centerFile across active and inactive desks", () => {
  const s1 = play([
    { type: "openSession", target: "a1", choice: { kind: "here" } },
    { type: "pane", action: { type: "open", target: fileA, view: "edit" } },
  ]);
  const openFile = activeDesk(s1).pane.openFiles[0];
  const s2 = play([
    { type: "toCenter", target: { kind: "file", file: openFile } },
    { type: "openSession", target: "b1", choice: { kind: "new" } },
  ], s1);

  // Rename fileA while desk 2 is active: inactive desk 1's openFiles AND center.file both update.
  const renamed = reduceDesks(s2, { type: "pane", action: { type: "renameFile", from: fileA, to: fileARenamed } });
  assert.equal(renamed.desks[0].pane.openFiles[0].key, "path:/paper/draft.md");
  assert.equal(renamed.desks[0].center.file?.key, "path:/paper/draft.md");
  assert.equal(renamed.desks[0].center.file?.file?.path, "draft.md");

  // Switch back to desk 1, change view mode, then close the file: centerFile follows view and clears on close.
  const switched = reduceDesks(renamed, { type: "switchDesk", id: 1 });
  const previewed = reduceDesks(switched, { type: "pane", action: { type: "fileView", key: "path:/paper/draft.md", view: "rendered" } });
  assert.equal(activeDesk(previewed).center.file?.view, "rendered");
  const closed = reduceDesks(previewed, { type: "pane", action: { type: "closeFile", key: "path:/paper/draft.md" } });
  assert.equal(activeDesk(closed).center.file, null);
});

test("same-session row jump clears centerFile overlay so transcript mounts and jumps", () => {
  const s1 = play([
    { type: "openSession", target: "a1", choice: { kind: "here" } },
    { type: "pane", action: { type: "open", target: fileA } },
  ]);
  const openFile = activeDesk(s1).pane.openFiles[0];
  const covered = reduceDesks(s1, { type: "toCenter", target: { kind: "file", file: openFile } });
  assert.ok(activeDesk(covered).center.file);

  const jumped = reduceDesks(covered, { type: "openSession", target: "a1", choice: { kind: "here" }, row: "r9" });
  assert.equal(activeDesk(jumped).center.file, null);
  assert.deepEqual(jumped.pendingRowJump, { sessionId: "a1", row: "r9" });

  const cleared = reduceDesks(jumped, { type: "clearRowJump" });
  assert.equal(cleared.pendingRowJump, null);
});

test("toCenter conversation and backFromCenter restore previous conversation or existing desk", () => {
  const s1 = play([
    { type: "openSession", target: "a1", choice: { kind: "here" } },
    { type: "pane", action: { type: "open", target: childA } },
    { type: "toCenter", target: { kind: "conversation", sessionId: "a1br" } },
  ]);
  assert.equal(activeDesk(s1).sessionId, "a1br");
  assert.deepEqual(activeDesk(s1).center.back, { from: "a1", to: "a1br" });
  assert.equal(activeDesk(s1).pane.target, null);

  const back = reduceDesks(s1, { type: "backFromCenter" });
  assert.equal(activeDesk(back).sessionId, "a1");
  assert.equal(activeDesk(back).center.back, null);
});
