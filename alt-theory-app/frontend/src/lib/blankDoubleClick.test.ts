import assert from "node:assert/strict";
import test from "node:test";
import { isBlankDoubleClickTarget, type BlankDoubleClickElementLike } from "./blankDoubleClick";

class FakeEl implements BlankDoubleClickElementLike {
  readonly selectors: Set<string>;
  parent: FakeEl | null = null;
  constructor(selectors: string[] = [], parent: FakeEl | null = null) {
    this.selectors = new Set(selectors);
    this.parent = parent;
  }
  closest(selector: string): FakeEl | null {
    const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
    let cur: FakeEl | null = this;
    while (cur) {
      for (const part of parts) {
        if (cur.selectors.has(part)) return cur;
      }
      cur = cur.parent;
    }
    return null;
  }
}

test("isBlankDoubleClickTarget allows empty pane wrappers and blocks controls, items, and nested scopes", () => {
  const pane = new FakeEl(["[data-blank-fold-scope]", ".right"]);
  const openFilesWrap = new FakeEl([".open-files"], pane);
  const marksWrap = new FakeEl([".marks-panel"], pane);
  const button = new FakeEl(["button"], openFilesWrap);
  const buttonIcon = new FakeEl(["i"], button);
  const msg = new FakeEl([".msg"], pane);
  const msgText = new FakeEl(["p"], msg);
  const nestedComposer = new FakeEl(["[data-blank-fold-scope]", ".composer"], pane);
  const nestedRow = new FakeEl([".row"], nestedComposer);
  const extraBlocked = new FakeEl([".custom-block"], pane);

  // Wrapper divs that used to fall out of allowlists are now treated as blank space.
  assert.equal(isBlankDoubleClickTarget(pane, pane), true);
  assert.equal(isBlankDoubleClickTarget(openFilesWrap, pane), true);
  assert.equal(isBlankDoubleClickTarget(marksWrap, pane), true);

  // Interactive controls and their descendants never fold.
  assert.equal(isBlankDoubleClickTarget(button, pane), false);
  assert.equal(isBlankDoubleClickTarget(buttonIcon, pane), false);

  // Readable message text never folds.
  assert.equal(isBlankDoubleClickTarget(msgText, pane), false);

  // Nested fold scope (e.g. ChildConversation's Composer) owns its own double-clicks.
  assert.equal(isBlankDoubleClickTarget(nestedRow, nestedComposer), true);
  assert.equal(isBlankDoubleClickTarget(nestedRow, pane), false);

  // Optional custom blockSelector is respected.
  assert.equal(isBlankDoubleClickTarget(extraBlocked, pane, ".custom-block"), false);
});
