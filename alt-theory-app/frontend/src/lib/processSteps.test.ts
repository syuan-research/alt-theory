import assert from "node:assert/strict";
import { test } from "node:test";
import {
  groupProcessTokens,
  isEligibleProcessGroup,
  processStats,
  transcriptTokens,
  type ProcessMessageLike,
  type ProcessStep,
} from "./processSteps.ts";

test("thinking joins the process run even when the row also has reply text", () => {
  const messages: ProcessMessageLike[] = [
    { role: "user", text: "Hi" },
    { role: "assistant", text: "Done", thinking: "plan" },
    { role: "assistant", text: "", thinking: "only" },
    { role: "tool", text: "", toolName: "read" },
    { role: "assistant", text: "Plain answer" },
  ];
  const tokens = transcriptTokens(messages, [0, 1, 2, 3, 4]);
  assert.deepEqual(tokens, [
    { kind: "row", index: 0, part: "full" },
    { kind: "process", index: 1, part: "thinking" },
    { kind: "row", index: 1, part: "reply" },
    { kind: "process", index: 2, part: "thinking" },
    { kind: "process", index: 3, part: "tool" },
    { kind: "row", index: 4, part: "full" },
  ]);
});

test("an empty thought-only cut keeps its reply row for the stop line", () => {
  const tokens = transcriptTokens(
    [{ role: "assistant", text: "", thinking: "plan", stopReason: "length" } as ProcessMessageLike],
    [0],
  );
  assert.deepEqual(tokens, [
    { kind: "process", index: 0, part: "thinking" },
    { kind: "row", index: 0, part: "reply" },
  ]);
});

test("consecutive process tokens group together and a reply breaks the run", () => {
  const messages: ProcessMessageLike[] = [
    { role: "user", text: "Hi" },
    { role: "tool", text: "", toolName: "read" },
    { role: "assistant", text: "", thinking: "one" },
    { role: "assistant", text: "Done" },
    { role: "tool", text: "", toolName: "edit" },
    { role: "assistant", text: "Final", thinking: "two" },
  ];
  const pieces = groupProcessTokens(transcriptTokens(messages, [0, 1, 2, 3, 4, 5]));
  assert.deepEqual(pieces, [
    { kind: "row", index: 0, part: "full" },
    { kind: "process", tokens: [
      { index: 1, part: "tool" },
      { index: 2, part: "thinking" },
    ] },
    { kind: "row", index: 3, part: "full" },
    { kind: "process", tokens: [
      { index: 4, part: "tool" },
      { index: 5, part: "thinking" },
    ] },
    { kind: "row", index: 5, part: "reply" },
  ]);
});

test("process stats count thinking, reads, edits, commands and subagents", () => {
  const steps: ProcessStep[] = [
    { part: "thinking", message: { role: "assistant", text: "", thinking: "one" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "read" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "grep" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "edit" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "write" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "multi_edit" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "str_replace" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "imagegen" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "todo_write" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "bash" } },
    { part: "tool", message: { role: "tool", text: "", toolName: "send_to_agent", subagentAction: { sessionId: "s", kind: "spawn" } } },
    { part: "thinking", message: { role: "assistant", text: "", thinking: "two" } },
  ];
  const stats = processStats(steps);
  assert.deepEqual(stats, { thinking: 2, read: 2, edit: 5, commands: 1, subagents: 1, other: 1 });
});

test("short or unfinished runs do not get a summary", () => {
  assert.equal(isEligibleProcessGroup(3, true), true);
  assert.equal(isEligibleProcessGroup(2, true), false);
  assert.equal(isEligibleProcessGroup(4, false), false);
});
