import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultWordWrap, readWordWrap, writeWordWrap } from "./readerPrefs.ts";

test("reader word wrap defaults off for data files and on for ordinary text files", () => {
  assert.equal(defaultWordWrap("data"), false);
  assert.equal(defaultWordWrap("text"), true);
});

test("reader word wrap persists data and text preferences independently", () => {
  const store = new Map<string, string>();
  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
      },
    },
  });
  try {
    assert.equal(readWordWrap("data"), false);
    assert.equal(readWordWrap("text"), true);
    writeWordWrap("data", true);
    assert.equal(readWordWrap("data"), true);
    assert.equal(readWordWrap("text"), true);
    writeWordWrap("text", false);
    assert.equal(readWordWrap("data"), true);
    assert.equal(readWordWrap("text"), false);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
  }
});
