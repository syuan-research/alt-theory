import assert from "node:assert/strict";
import test from "node:test";
import { buildTranscriptFromEntries, projectTurnResult } from "./session-store.js";

test("a process update before a tool cannot supply the final answer after a thinking cut", () => {
  const entries = [
    { id: "start", type: "message", message: { role: "assistant", stopReason: "toolUse", content: [
      { type: "text", text: "I'll check." }, { type: "toolCall", id: "lookup", name: "read", arguments: {} },
    ] } },
    { id: "end", type: "message", message: { role: "assistant", stopReason: "length",
      content: [{ type: "thinking", thinking: "Unfinished" }] } },
  ] as Parameters<typeof projectTurnResult>[0];
  const cut = projectTurnResult(entries);
  assert.equal(cut.text, "");
  assert.deepEqual(cut.turnOutcome, {
    stopReason: "length", truncated: true, hasFinalText: false,
    finalAssistantEntryId: "end", finalAssistantRowId: "end:0",
  });
  assert.equal(buildTranscriptFromEntries([...entries]).at(-1)?.stopReason, "length");
});

// Pi filters an aborted/error assistant from the model's context as a whole
// message (verified against the installed transform in
// pi-stop-filter-contract.test.ts). The projection therefore marks every
// visible row of that message with its stop reason — rows share the entryId,
// the UI groups them into one range. A length cut is not a drop: one line on
// the attempt's last assistant row.
test("aborted/error mark every row of the attempt; length marks its last text; empty attempts leave nothing", () => {
  const entry = (id: string, stopReason: string | undefined, content: unknown[]) => ({
    type: "message",
    id,
    timestamp: "2026-09-03T00:00:00.000Z",
    message: { role: "assistant", content, stopReason },
  });
  const text = (value: string) => ({ type: "text", text: value });
  const toolCall = (name: string) => ({
    type: "toolCall",
    name,
    id: `call-${name}`,
    arguments: {},
  });
  const user = (id: string, value: string) => ({
    type: "message",
    id,
    message: { role: "user", content: value },
  });
  const transcript = buildTranscriptFromEntries([
    user("u1", "go"),
    entry("a1", "aborted", [text("partial a1")]),
    user("u2", "again"),
    // one failed message split into three visible rows: all of it is filtered
    entry("a2", "error", [text("partial a2"), toolCall("read"), text("after read")]),
    entry("a3", "error", [text("")]), // nothing visible: no rows at all
    entry("a4", "error", [{ type: "thinking", thinking: "only thought" }]), // thinking-only row is still claimed
    entry("a5", "length", [text("long a5")]), // kept, just cut off
    entry("a6", "stop", [text("done a6")]),
    user("u3", "once more"),
    entry("a7", "error", [text("partial a7")]),
  ]);
  assert.deepEqual(
    transcript.map(({ role, text, stopReason, entryId }) => ({ role, text, stopReason, entryId })),
    [
      { role: "user", text: "go", stopReason: undefined, entryId: "u1" },
      { role: "assistant", text: "partial a1", stopReason: "aborted", entryId: "a1" },
      { role: "user", text: "again", stopReason: undefined, entryId: "u2" },
      { role: "assistant", text: "partial a2", stopReason: "error", entryId: "a2" },
      { role: "tool", text: "read", stopReason: "error", entryId: "a2" },
      { role: "assistant", text: "after read", stopReason: "error", entryId: "a2" },
      { role: "assistant", text: "", stopReason: "error", entryId: "a4" },
      { role: "assistant", text: "long a5", stopReason: "length", entryId: "a5" },
      { role: "assistant", text: "done a6", stopReason: undefined, entryId: "a6" },
      { role: "user", text: "once more", stopReason: undefined, entryId: "u3" },
      { role: "assistant", text: "partial a7", stopReason: "error", entryId: "a7" },
    ],
  );
});

// Pi never runs the tool calls of an aborted or failed assistant message, so
// such a call has no result: the row must not read as a success (screen and
// export both derive from `success` through toolOutcome).
test("a tool call without a result carries no success; one with a result carries it", () => {
  const call = (id: string, stopReason: string) => ({
    type: "message",
    id,
    message: {
      role: "assistant",
      stopReason,
      content: [{ type: "toolCall", id: `${id}-c`, name: "write", arguments: { path: "notes.md" } }],
    },
  });
  const transcript = buildTranscriptFromEntries([
    call("a1", "toolUse"),
    { type: "message", id: "r1", message: { role: "toolResult", toolCallId: "a1-c", content: [{ type: "text", text: "ok" }] } },
    call("a2", "aborted"),
  ]);
  const rows = transcript.filter((row) => row.role === "tool").map(({ toolCallId, success }) => ({ toolCallId, success }));
  assert.deepEqual(rows, [
    { toolCallId: "a1-c", success: true },
    { toolCallId: "a2-c", success: undefined },
  ]);
});
