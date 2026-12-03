import assert from "node:assert/strict";
import test from "node:test";
import { cleanTitle } from "./session-service.js";

test("cleanTitle normalizes a model reply into a short title", () => {
  // Strips surrounding quotes and trailing punctuation.
  assert.equal(cleanTitle('"Debugging the login flow."'), "Debugging the login flow");
  // Uses only the first line.
  assert.equal(cleanTitle("A title\nsecond line ignored"), "A title");
  assert.equal(cleanTitle("梳理访谈材料中的关键主题与证据"), "梳理访谈材料中的关键主题");
  // English names use both a word cap and a character cap.
  assert.equal(
    cleanTitle("one two three four five six seven eight nine ten"),
    "one two three four five six"
  );
  assert.equal(cleanTitle("Understanding comparative phenomenological approaches")?.length, 40);
  // Empty / whitespace → null (caller keeps the first-words snippet).
  assert.equal(cleanTitle(""), null);
  assert.equal(cleanTitle("   \n  "), null);
});
