import assert from "node:assert/strict";
import test from "node:test";
import { positionMenu, scrollAffectsAnchor } from "./ContextMenu";

test("unrelated pane output scrolling does not close a contextual menu", () => {
  const anchor = {} as Node;
  assert.equal(
    scrollAffectsAnchor(anchor, { contains: () => false } as unknown as EventTarget),
    false,
  );
  assert.equal(
    scrollAffectsAnchor(anchor, { contains: () => true } as unknown as EventTarget),
    true,
  );
  assert.equal(scrollAffectsAnchor(anchor, null), true);
});

test("positionMenu aligns right-anchored menus to trigger and flips above when overflowing bottom", () => {
  const below = positionMenu({
    x: 400,
    y: 120,
    anchorRect: { left: 370, right: 400, top: 90, bottom: 116 },
    align: "right",
    menuWidth: 220,
    menuHeight: 160,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.deepEqual(below, { left: 180, top: 120 });

  const flipped = positionMenu({
    x: 400,
    y: 740,
    anchorRect: { left: 370, right: 400, top: 710, bottom: 736 },
    align: "right",
    menuWidth: 220,
    menuHeight: 160,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.deepEqual(flipped, { left: 180, top: 546 });
});
