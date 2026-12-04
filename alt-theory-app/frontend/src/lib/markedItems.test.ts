import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarkedItem } from "@/api/sessions";
import { arrangeMarked, formatMarkedText, tagCountsOf } from "./markedItems.ts";

const item = (
  sessionId: string,
  order: number,
  timestamp: string,
  text: string,
  note?: string,
  extra?: Pick<MarkedItem, "tags" | "flagged">,
): MarkedItem =>
  ({ sessionId, row: `${sessionId}:${order}`, order, timestamp, role: "assistant", kind: "bookmark", text, note, ...extra });

const items = [
  item("b", 3, "2026-11-02", "coding scheme", undefined, { tags: ["method", "coding"], flagged: true }),
  item("a", 5, "2026-11-03", "second round", undefined, { tags: ["method"] }),
  item("a", -1, "2026-11-01", "an old branch"),
  item("a", 1, "2026-11-01T01", "themes", "start here", { tags: ["theory"], flagged: true }),
];
const activity = (id: string) => ({ a: "2026-11-03", b: "2026-11-20" })[id] ?? "";

test("by time: one stream in message time, conversation order within one; off-branch last", () => {
  const [stream] = arrangeMarked(items, "time", "a", "", activity);
  assert.equal(stream.sessionId, null);
  assert.deepEqual(stream.items.map((i) => i.text), ["themes", "coding scheme", "second round", "an old branch"]);
});

test("by source: this conversation first, then the most recently active; a query filters text and notes", () => {
  const groups = arrangeMarked(items, "source", "a", "", activity);
  assert.deepEqual(groups.map((g) => [g.sessionId, g.items.map((i) => i.text)]), [
    ["a", ["themes", "second round", "an old branch"]],
    ["b", ["coding scheme"]],
  ]);
  assert.deepEqual(arrangeMarked(items, "source", "a", "START", activity).map((g) => g.items.map((i) => i.text)), [["themes"]]);
  assert.deepEqual(arrangeMarked(items, "source", "a", "#coding", activity).map((g) => g.items.map((i) => i.text)), [["coding scheme"]]);
  assert.deepEqual(arrangeMarked(items, "time", "a", "nothing", activity), []);
});

test("by tag + filters: groups by tag count desc with untagged last, filters by flagged and multi-tag AND", () => {
  const byTag = arrangeMarked(items, "tag", "a", "", activity);
  assert.deepEqual(byTag.map((g) => [g.tag, g.items.length]), [
    ["method", 2],
    ["coding", 1],
    ["theory", 1],
    [null, 1],
  ]);

  const flaggedOnly = arrangeMarked(items, "time", "a", "", activity, { onlyFlagged: true });
  assert.deepEqual(flaggedOnly[0]?.items.map((i) => i.text), ["themes", "coding scheme"]);

  const multiTag = arrangeMarked(items, "time", "a", "", activity, { tags: new Set(["method", "coding"]) });
  assert.deepEqual(multiTag[0]?.items.map((i) => i.text), ["coding scheme"]);
});

test("tagCountsOf floats selected tags first and sorts remaining by count desc", () => {
  assert.deepEqual(tagCountsOf(items), [["method", 2], ["coding", 1], ["theory", 1]]);
  assert.deepEqual(tagCountsOf(items, new Set(["theory"])), [["theory", 1], ["method", 2], ["coding", 1]]);
});

test("formatMarkedText collapses consecutive blank lines without removing single line breaks", () => {
  assert.equal(
    formatMarkedText("测试结果汇总：\n\n   \n\n产出：item 1\n\r\n\r\n第二行\n"),
    "测试结果汇总：\n产出：item 1\n第二行",
  );
});
