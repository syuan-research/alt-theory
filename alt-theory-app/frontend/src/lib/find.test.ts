import assert from "node:assert/strict";
import test from "node:test";
import { FIND_LIMIT, findRanges, findSpans, isFindTarget, registerFindTarget, textPatch, watchFindTarget } from "./find.ts";

test("textPatch is the one minimal edit between two strings", () => {
  const apply = (prev: string, next: string) => {
    const [start, removed, inserted] = textPatch(prev, next);
    return prev.slice(0, start) + inserted + prev.slice(start + removed);
  };
  const cases: [string, string][] = [
    ["hello world", "hello brave world"],
    ["hello world", "hello"],
    ["aaa", "aaaa"],
    ["", "x"],
    ["x", ""],
    ["same", "same"],
    ["中文 hello", "中文 hi hello"],
  ];
  for (const [prev, next] of cases) assert.equal(apply(prev, next), next);
  // Typing one char in the middle touches only that char.
  assert.deepEqual(textPatch("abcdef", "abcXdef"), [3, 0, "X"]);
});

test("find matches case-insensitively across formatting splits, never across blocks", () => {
  // "Alt" + <em>"Theo"</em> + "ry" in one paragraph, then a block break.
  const segments = ["\n", "Alt ", "Theo", "ry says", "\n", "theory"];
  assert.deepEqual(findSpans(segments, "theory"), [
    [2, 0, 3, 2],
    [5, 0, 5, 6],
  ]);
  assert.deepEqual(findSpans(segments, "saystheory"), []);
  assert.deepEqual(findSpans(segments, ""), []);
});

test("find counts non-overlapping occurrences and keeps offsets when case folding changes length", () => {
  assert.equal(findSpans(["aaaa"], "aa").length, 2);
  // "İ".toLowerCase() is two code units; offsets after it must not drift.
  assert.deepEqual(findSpans(["İx 中文"], "中文"), [[0, 3, 0, 5]]);
});

test("find stops at the limit, in document order", () => {
  const text = "e".repeat(200_000);
  const spans = findSpans([text], "e", FIND_LIMIT + 1);
  assert.equal(spans.length, FIND_LIMIT + 1);
  assert.deepEqual(spans[0], [0, 0, 0, 1]);
  assert.deepEqual(spans[FIND_LIMIT], [0, FIND_LIMIT, 0, FIND_LIMIT + 1]);
});

test("empty query returns without reading the DOM", () => {
  assert.deepEqual(findRanges({} as HTMLElement, ""), { ranges: [], more: false });
});

test("find checks ancestor visibility without observing sibling content and closes on unregistration", (t) => {
  const observed = new Map<Node, MutationObserverInit>();
  let recheck!: () => void;
  let disconnected = false;
  let visible = true;
  const body = {} as HTMLElement;
  const pane = { parentElement: body } as HTMLElement;
  const host = { parentElement: pane, isConnected: true, checkVisibility: () => visible } as unknown as HTMLElement;
  class Observer {
    constructor(callback: () => void) { recheck = callback; }
    observe(node: Node, options: MutationObserverInit) { observed.set(node, options); }
    disconnect() { disconnected = true; }
  }
  Object.defineProperties(globalThis, {
    document: { value: { body }, configurable: true },
    MutationObserver: { value: Observer, configurable: true },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "MutationObserver");
  });
  const states: boolean[] = [];
  const unregister = registerFindTarget({ current: host }, { current: {} });
  const stop = watchFindTarget(host, () => states.push(isFindTarget(host)));
  assert.deepEqual([...observed.keys()], [host, pane, body]);
  for (const options of observed.values()) {
    assert.equal(Boolean(options.subtree), false);
    assert.equal(options.attributes, true);
    assert.equal(options.attributeFilter, undefined);
  }
  assert.equal(isFindTarget(host), true);
  visible = false;
  recheck();
  visible = true;
  unregister();
  assert.deepEqual(states, [false, false]);
  stop();
  assert.equal(disconnected, true);
});
