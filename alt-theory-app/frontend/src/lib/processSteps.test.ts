import assert from "node:assert/strict";
import { test } from "node:test";
import { groupProcessIndexes, isEligibleProcessGroup, isProcessMessage, processStats } from "./processSteps.ts";

test("tool rows and thinking-only rows are process rows; a reply is not", () => {
  assert.equal(isProcessMessage({ role: "tool", text: "", toolName: "read" }), true);
  assert.equal(isProcessMessage({ role: "assistant", text: " ", thinking: "plan" }), true);
  assert.equal(isProcessMessage({ role: "assistant", text: "Done", thinking: "plan" }), false);
  assert.equal(isProcessMessage({ role: "user", text: "Hi" }), false);
});

test("process stats count thinking, reads, edits, commands and subagents", () => {
  const stats = processStats([
    { role: "assistant", text: "", thinking: "one" },
    { role: "tool", text: "", toolName: "read" },
    { role: "tool", text: "", toolName: "grep" },
    { role: "tool", text: "", toolName: "edit" },
    { role: "tool", text: "", toolName: "write" },
    { role: "tool", text: "", toolName: "multi_edit" },
    { role: "tool", text: "", toolName: "str_replace" },
    { role: "tool", text: "", toolName: "todo_write" },
    { role: "tool", text: "", toolName: "bash" },
    { role: "tool", text: "", toolName: "send_to_agent", subagentAction: { sessionId: "s", kind: "spawn" } },
    { role: "assistant", text: "", thinking: "two" },
  ]);
  assert.deepEqual(stats, { thinking: 2, read: 2, edit: 4, commands: 1, subagents: 1, other: 1 });
});

test("short or unfinished runs do not get a summary", () => {
  assert.equal(isEligibleProcessGroup(3, true), true);
  assert.equal(isEligibleProcessGroup(2, true), false);
  assert.equal(isEligibleProcessGroup(4, false), false);
});

test("consecutive process rows group together and a reply breaks the run", () => {
  const process = new Set([1, 2, 4, 5]);
  const pieces = groupProcessIndexes([0, 1, 2, 3, 4, 5, 6], (index) => process.has(index));
  assert.deepEqual(pieces, [
    { kind: "row", index: 0 },
    { kind: "process", indexes: [1, 2] },
    { kind: "row", index: 3 },
    { kind: "process", indexes: [4, 5] },
    { kind: "row", index: 6 },
  ]);
});
