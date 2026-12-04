import assert from "node:assert/strict";
import { test } from "node:test";
import { paneMemory } from "./paneMemory.ts";
import { evictSessions } from "./sessionEviction.ts";

test("pane memory keeps a value for the app's lifetime under its key", () => {
  assert.equal(paneMemory.get("s1:scroll"), undefined);
  paneMemory.set("s1:scroll", 120);
  assert.equal(paneMemory.get("s1:scroll"), 120);
});

test("pane memory notifies only subscribers of the changed key", () => {
  let aHits = 0;
  let bHits = 0;
  const unsubA = paneMemory.subscribe("s1:changes:groups", () => { aHits += 1; });
  const unsubB = paneMemory.subscribe("s2:changes:groups", () => { bHits += 1; });
  paneMemory.set("s1:changes:groups", ["g1"]);
  paneMemory.set("s1:changes:groups", paneMemory.get("s1:changes:groups")); // no-op
  assert.equal(aHits, 1);
  assert.equal(bHits, 0);
  paneMemory.delete("s1:changes:groups");
  assert.equal(aHits, 2);
  unsubA();
  unsubB();
});

test("deleting a session evicts both prefixed and embedded session keys via evictSessions", () => {
  paneMemory.set("gone:changes:groups", [1]);
  paneMemory.set("gone:files:query", "x");
  paneMemory.set("chats:conversation:gone:scroll", 88);
  paneMemory.set("records:record:gone:records:run.json:scroll", 42);
  paneMemory.set("gone2:scroll", 5);
  paneMemory.set("kept:changes:groups", [2]);
  evictSessions(["gone"]);
  assert.equal(paneMemory.get("gone:changes:groups"), undefined);
  assert.equal(paneMemory.get("gone:files:query"), undefined);
  assert.equal(paneMemory.get("chats:conversation:gone:scroll"), undefined);
  assert.equal(paneMemory.get("records:record:gone:records:run.json:scroll"), undefined);
  assert.equal(paneMemory.get("gone2:scroll"), 5);
  assert.deepEqual(paneMemory.get("kept:changes:groups"), [2]);
});
