import assert from "node:assert/strict";
import test from "node:test";
import { SMART_DENIAL_PREFIX } from "../core/security-extension.js";
import { TOOL_RESULT_HEAD, TOOL_RESULT_TAIL } from "./limits.js";
import { buildTranscriptFromEntries } from "./session-store.js";

const call = (id: string, callId: string) => ({
  type: "message",
  id,
  message: { role: "assistant", content: [{ type: "toolCall", name: "bash", id: callId, arguments: { command: "ls" } }] },
});
const result = (id: string, callId: string, text: string, isError = false) => ({
  type: "message",
  id,
  message: { role: "toolResult", toolName: "bash", toolCallId: callId, isError, content: [{ type: "text", text }] },
});

test("a tool result row keeps a bounded head and tail and says it was cut", () => {
  const long = `START${"x".repeat(TOOL_RESULT_HEAD + TOOL_RESULT_TAIL)}END`;
  const [row] = buildTranscriptFromEntries([call("a1", "c1"), result("r1", "c1", long)]);
  assert.equal(row.truncated, true);
  assert.ok(row.text.startsWith("START") && row.text.endsWith("END"));
  assert.ok(row.text.length < TOOL_RESULT_HEAD + TOOL_RESULT_TAIL + 100);
  const [short] = buildTranscriptFromEntries([call("a1", "c1"), result("r1", "c1", "a.txt")]);
  assert.equal(short.text, "a.txt");
  assert.equal(short.truncated, undefined);
});

test("a smart-approval denial is read from the blocked result into the row's approval", () => {
  const allowed = { by: "smart", outcome: "allow", reason: "requested by user", model: "reviewer", reused: true };
  const successfulResult = { ...result("r0", "c0", "ok"), message: {
    ...result("r0", "c0", "ok").message, details: { altApproval: allowed },
  } };
  assert.deepEqual(buildTranscriptFromEntries([call("a0", "c0"), successfulResult])[0].approval, allowed);
  const [row] = buildTranscriptFromEntries([
    call("a1", "c1"),
    result("r1", "c1", `${SMART_DENIAL_PREFIX}deletes data outside the project`, true),
  ]);
  assert.deepEqual(row.approval, { by: "smart", outcome: "deny", reason: "deletes data outside the project", model: "" });
  const [plainError] = buildTranscriptFromEntries([call("a1", "c1"), result("r1", "c1", "command failed", true)]);
  assert.equal(plainError.approval, undefined);
});

const askCall = (args: unknown = {
  title: "Two choices",
  context: "Before drafting.",
  questions: [
    { question: "Which angles?", multiple: true, options: [{ label: "Theory" }, { label: "Data" }] },
    { question: "Anything else?" },
  ],
}) => ({
  type: "message",
  id: "a-q",
  message: { role: "assistant", content: [{ type: "toolCall", name: "ask_questions", id: "cq", arguments: args }] },
});
const askResult = (details: unknown, text = "The user answered your questions") => ({
  type: "message",
  id: "r-q",
  message: { role: "toolResult", toolName: "ask_questions", toolCallId: "cq", isError: false, content: [{ type: "text", text }], details },
});

test("ask_questions projects one readable card row for answered, skipped, chat and cancelled", () => {
  const request = {
    title: "Two choices",
    context: "Before drafting.",
    questions: [
      { id: "q1", question: "Which angles?", options: [{ label: "Theory" }, { label: "Data" }], multiple: true },
      { id: "q2", question: "Anything else?", options: [] },
    ],
  };
  const answered = buildTranscriptFromEntries([
    askCall(),
    askResult({
      questionId: "scoped-id",
      status: "answered",
      request,
      answers: [{ id: "q1", selected: ["Theory", "Data"], other: "cross-cultural" }],
      note: "keep it short",
    }),
  ] as any);
  assert.equal(answered.length, 1, "call and result stay one tool row");
  assert.equal(answered[0].role, "tool");
  assert.equal(answered[0].toolName, "ask_questions");
  assert.deepEqual(answered[0].question, {
    questionId: "scoped-id",
    status: "answered",
    request,
    answers: [{ id: "q1", selected: ["Theory", "Data"], other: "cross-cultural" }],
    note: "keep it short",
  });

  const skipped = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "s", status: "skipped", request }),
  ] as any);
  assert.equal(skipped[0].question?.status, "skipped");
  assert.deepEqual(skipped[0].question?.request.questions.map((q) => q.id), ["q1", "q2"]);
  assert.equal(skipped[0].question?.answers, undefined);

  const chat = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "c", status: "chat", request }),
  ] as any);
  assert.equal(chat[0].question?.status, "chat");
  assert.equal(chat[0].question?.request.title, "Two choices");
  assert.equal(chat[0].question?.note, undefined);

  const cancelled = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "x", status: "cancelled", request }),
  ] as any);
  assert.equal(cancelled[0].question?.status, "cancelled");

  // A card shown from args only still gets the request; hidden outcomes drop it.
  const noRequest = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "y", status: "skipped" }),
  ] as any);
  assert.deepEqual(noRequest[0].question?.request.questions.map((q) => q.id), ["q1", "q2"]);
  const unavailable = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "", status: "unavailable" }),
  ] as any);
  assert.equal(unavailable[0].question, undefined);
  const deferred = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "", status: "deferred" }),
  ] as any);
  assert.equal(deferred[0].question, undefined);
  const cancelledBeforeShow = buildTranscriptFromEntries([
    askCall(), askResult({ questionId: "", status: "cancelled", request }),
  ] as any);
  assert.equal(cancelledBeforeShow[0].question, undefined);

  // No result yet: a provisional card the UI hides while the run is live.
  const pending = buildTranscriptFromEntries([askCall()] as any);
  assert.equal(pending[0].question?.status, "pending");
  assert.equal(pending[0].question?.request.questions.length, 2);
});