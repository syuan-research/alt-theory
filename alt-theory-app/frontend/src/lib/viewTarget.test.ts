import assert from "node:assert/strict";
import { test } from "node:test";
import { INITIAL_PANE, navigate, railOf, targetTitle, type PaneAction, type ViewTarget } from "./viewTarget.ts";

const play = (actions: PaneAction[]) => actions.reduce(navigate, INITIAL_PANE);
const file: ViewTarget = { kind: "file", sessionId: "a", root: "workspace", path: "notes.md", absolutePath: "/p/notes.md" };
const child: ViewTarget = { kind: "conversation", sessionId: "c1" };
const record: ViewTarget = { kind: "file", sessionId: "c1", root: "records", path: "run.json" };
const page: ViewTarget = { kind: "page", sessionId: "a", url: "http://localhost:8080" };
const FILE_KEY = "path:/p/notes.md";

test("a local page reuses the file rail and Back restores the open files", () => {
  const over = play([{ type: "open", target: file }, { type: "open", target: page }]);
  assert.equal(over.rail, "workspace");
  assert.equal(over.target, page);
  const back = navigate(over, { type: "back" });
  assert.deepEqual([back.rail, back.target, back.activeFile], ["open", null, FILE_KEY]);
  const draftPage: ViewTarget = { ...page, sessionId: null };
  assert.deepEqual(play([{ type: "open", target: draftPage }, { type: "forget", sessionIds: ["a"] }]).target, draftPage);
});

test("a target opens on its own rail and names its conversation", () => {
  assert.equal(railOf(child), "chats");
  const opened = play([{ type: "open", target: record }]);
  assert.equal(opened.rail, "open");
  assert.deepEqual(opened.openFiles[0].file, record);
  assert.equal(targetTitle({ kind: "file", sessionId: "a", root: "working", path: "primary/docs/y.md" }), "docs/y.md");
  assert.equal(targetTitle(child), undefined);
  const state = play([{ type: "open", target: child }]);
  assert.deepEqual([state.rail, state.target], ["chats", child]);
});

test("a side conversation taking over from the open files goes back to them", () => {
  const opened = play([{ type: "open", target: file }]);
  const over = navigate(opened, { type: "open", target: child });
  assert.equal(over.rail, "chats");
  assert.deepEqual(over.returnTo, { rail: "open", target: null });
  const back = navigate(over, { type: "back" });
  assert.deepEqual([back.rail, back.target, back.activeFile], ["open", null, FILE_KEY]);
  assert.equal(back.returnTo, null);
  // Back again: the entry the file on show was opened from.
  const list = navigate(back, { type: "back" });
  assert.deepEqual([list.rail, list.target], ["workspace", null]);
});

test("a collapse forgets nothing: the rail reopens on what it showed last", () => {
  const collapsed = play([{ type: "open", target: child }, { type: "collapse" }]);
  assert.deepEqual([collapsed.rail, collapsed.target], [null, null]);
  const reopened = navigate(collapsed, { type: "toggle", rail: "chats" });
  assert.deepEqual([reopened.rail, reopened.target], ["chats", child]);
  // A rail switch keeps each rail's own last target.
  const other = play([{ type: "open", target: page }, { type: "toggle", rail: "chats" }]);
  assert.equal(other.target, null);
  assert.deepEqual(navigate(other, { type: "toggle", rail: "workspace" }).target, page);
});

test("a rail button forgets the way back; reveal keeps it", () => {
  const over = play([{ type: "open", target: file }, { type: "open", target: child }]);
  assert.equal(navigate(over, { type: "toggle", rail: "changes" }).returnTo, null);
  const revealed = navigate(over, { type: "show", rail: "workspace" });
  assert.deepEqual([revealed.rail, revealed.target], ["workspace", null]);
  assert.deepEqual(revealed.returnTo, over.returnTo);
});

test("a rail's list remembers the way back; the same rail keeps it; opening what is shown changes nothing", () => {
  const listed = play([{ type: "open", target: child }, { type: "rail", rail: "changes" }]);
  assert.deepEqual([listed.rail, listed.target], ["changes", null]);
  assert.deepEqual(listed.returnTo, { rail: "chats", target: child });
  assert.deepEqual(navigate(listed, { type: "rail", rail: "changes" }).returnTo, listed.returnTo);
  const onChats = navigate(listed, { type: "rail", rail: "chats" });
  const shown = navigate(onChats, { type: "open", target: child });
  assert.deepEqual([shown.rail, shown.target], ["chats", child]);
  assert.deepEqual(shown.returnTo, onChats.returnTo, "the same rail keeps the way back");
  assert.equal(navigate(shown, { type: "open", target: { ...child } }), shown);
});

test("a deleted conversation's targets and open files leave the view, the rail memory and the way back", () => {
  const state = play([{ type: "open", target: file }, { type: "open", target: child }, { type: "toggle", rail: "chats" }]);
  const forgot = navigate(state, { type: "forget", sessionIds: ["c1", "a"] });
  assert.equal(forgot.target, null, "the side conversation on show goes to the rail's list");
  assert.equal(forgot.lastByRail.workspace ?? null, null, "and does not come back on its rail");
  // The way back keeps its rail, without the gone file.
  const back = navigate({ ...forgot, returnTo: { rail: "workspace", target: file } }, { type: "forget", sessionIds: ["a"] });
  assert.deepEqual(back.returnTo, { rail: "workspace", target: null });
});

test("reopening the collapsed pane opens the rail open last, with its target", () => {
  const collapsed = play([{ type: "open", target: child }, { type: "collapse" }]);
  const reopened = navigate(collapsed, { type: "reopen" });
  assert.deepEqual([reopened.rail, reopened.target], ["chats", child]);
  assert.equal(navigate(reopened, { type: "reopen" }), reopened, "an open pane stays as it is");
  assert.equal(INITIAL_PANE.lastRail, "workspace");
});

test("a new note opens in Edit; a rename moves the open file in place", () => {
  const opened = play([{ type: "open", target: file, view: "edit" }]);
  assert.equal(opened.openFiles[0].view, "edit");
  const to = { ...file, path: "todo.txt", absolutePath: "/p/todo.txt" } as Extract<ViewTarget, { kind: "file" }>;
  const renamed = navigate(opened, { type: "renameFile", from: file as typeof to, to });
  assert.deepEqual([renamed.openFiles[0].key, renamed.activeFile, renamed.openFiles[0].file?.path, renamed.openFiles[0].view],
    ["path:/p/todo.txt", "path:/p/todo.txt", "todo.txt", "edit"]);
});

test("opening a file returns to the prior right-pane state on Back (conversation, rail list, or collapsed)", () => {
  const file2: ViewTarget = { kind: "file", sessionId: "a", root: "workspace", path: "other.md", absolutePath: "/p/other.md" };

  // From a right-pane conversation -> Back returns to that conversation, even after opening a second file or switching tabs.
  const fromChat = play([
    { type: "open", target: child },
    { type: "open", target: file },
    { type: "open", target: file2 },
    { type: "activateFile", key: FILE_KEY },
  ]);
  assert.deepEqual(fromChat.returnTo, { rail: "chats", target: child });
  const backToChat = navigate(fromChat, { type: "back" });
  assert.deepEqual([backToChat.rail, backToChat.target, backToChat.returnTo], ["chats", child, null]);

  // From Marks rail -> Back returns to Marks.
  const fromMarks = play([{ type: "toggle", rail: "marks" }, { type: "open", target: file }]);
  const backToMarks = navigate(fromMarks, { type: "back" });
  assert.deepEqual([backToMarks.rail, backToMarks.target], ["marks", null]);

  // From a collapsed right pane (e.g. link in center conversation) -> Back collapses the right pane again.
  const fromCollapsed = play([{ type: "open", target: file }]);
  assert.deepEqual(fromCollapsed.returnTo, { rail: null, target: null });
  const backToCollapsed = navigate(fromCollapsed, { type: "back" });
  assert.deepEqual([backToCollapsed.rail, backToCollapsed.target, backToCollapsed.openFiles.length], [null, null, 1]);
});

test("opening a change defaults to rendered view so renderable files open rendered first", () => {
  const change: ViewTarget = { kind: "change", sessionId: "a", path: "/p/notes.md", title: "notes.md" };
  const opened = play([{ type: "open", target: change }]);
  assert.equal(opened.openFiles[0].view, "rendered");
});

test("clicking an active rail button returns to its initial list before collapsing", () => {
  // chats: conversation -> chats list -> collapsed
  const inChat = play([{ type: "open", target: child }]);
  const chatList = navigate(inChat, { type: "toggle", rail: "chats" });
  assert.deepEqual([chatList.rail, chatList.target], ["chats", null]);
  const chatCollapsed = navigate(chatList, { type: "toggle", rail: "chats" });
  assert.equal(chatCollapsed.rail, null);

  // workspace: local page -> workspace tree -> collapsed
  const inPage = play([{ type: "open", target: page }]);
  const tree = navigate(inPage, { type: "toggle", rail: "workspace" });
  assert.deepEqual([tree.rail, tree.target], ["workspace", null]);
  const treeCollapsed = navigate(tree, { type: "toggle", rail: "workspace" });
  assert.equal(treeCollapsed.rail, null);

  // open: active file -> open-files list -> collapsed; activating from list goes back to list on Back
  const inFile = play([{ type: "open", target: file }]);
  const openList = navigate(inFile, { type: "toggle", rail: "open" });
  assert.deepEqual([openList.rail, openList.activeFile, openList.openFiles.length], ["open", null, 1]);
  const reopened = navigate(openList, { type: "activateFile", key: FILE_KEY });
  assert.deepEqual([reopened.rail, reopened.activeFile], ["open", FILE_KEY]);
  const backToList = navigate(reopened, { type: "back" });
  assert.deepEqual([backToList.rail, backToList.activeFile], ["open", null]);
  const openCollapsed = navigate(backToList, { type: "toggle", rail: "open" });
  assert.equal(openCollapsed.rail, null);

  // Opening a new file while on the open-files list returns to the list on Back; forgetting another session stays on list.
  const file2: ViewTarget = { kind: "file", sessionId: "a", root: "workspace", path: "b.md", absolutePath: "/p/b.md" };
  const stayedOnList = navigate(openList, { type: "forget", sessionIds: ["other"] });
  assert.equal(stayedOnList.activeFile, null);
  const openedFromList = navigate(stayedOnList, { type: "open", target: file2 });
  const backFromNewFile = navigate(openedFromList, { type: "back" });
  assert.deepEqual([backFromNewFile.rail, backFromNewFile.activeFile], ["open", null]);
});
