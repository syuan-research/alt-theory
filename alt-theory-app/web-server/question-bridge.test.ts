import assert from "node:assert/strict";
import test from "node:test";
import type { QuestionRequestInput } from "../frontend/src/api/types.js";
import {
  QuestionBridge,
  normalizeQuestionInput,
  type QuestionResolution,
} from "./question-bridge.js";
import { createQuestionTool, formatQuestionOutcome } from "./question-tool.js";

const input: QuestionRequestInput = {
  title: "Before I continue",
  context: "I need two choices.",
  questions: [
    {
      question: "Which angle?",
      why: "It changes the draft.",
      multiple: true,
      options: [
        { label: "Theory", description: "Focus on the framework" },
        { label: "Data", description: "Focus on the cases" },
      ],
    },
    { question: "Any constraint?", options: [{ label: "Short" }, { label: "Long" }] },
  ],
};

test("normalization trims, drops duplicate/empty options and rejects bad input", () => {
  assert.throws(() => normalizeQuestionInput({ questions: [] }), /at least one/);
  assert.throws(() => normalizeQuestionInput({ questions: [{ question: "  " }] }), /missing its text/);
  const normalized = normalizeQuestionInput({
    questions: [
      {
        question: "  Pick one ",
        options: [{ label: " A " }, { label: "A" }, { label: "" }, { label: "B" }],
        multiple: true,
      },
      { question: "Free text?" },
    ],
  });
  assert.deepEqual(normalized, {
    questions: [
      {
        question: "Pick one",
        options: [{ label: "A" }, { label: "B" }],
        multiple: true,
      },
      { question: "Free text?" },
    ],
  });
});

test("one card resolves with multi-question answers, own text and a note", async () => {
  const resolutions: Array<[string, QuestionResolution]> = [];
  const bridge = new QuestionBridge("s1", {
    onResolve: (id, resolution) => resolutions.push([id, resolution]),
  });
  const pending = bridge.ask(input);
  assert.equal(bridge.listPending().length, 1);
  const request = bridge.listPending()[0];
  assert.deepEqual(request.questions.map((q) => q.id), ["q1", "q2"]);
  assert.equal(bridge.respond({
    questionId: "wrong",
    answers: [{ id: "q1", selected: ["Theory"] }],
  }), "missing");
  assert.equal(bridge.respond({
    questionId: request.questionId,
    answers: [{ id: "q1", selected: ["Not offered", "Data", "Theory", "Data"] }],
        note: "  keep it brief  ",
  }), "ok");
  const outcome = await pending;
  assert.deepEqual(outcome, {
    questionId: request.questionId,
    status: "answered",
    answers: [{ id: "q1", selected: ["Data", "Theory"] }],
    note: "keep it brief",
  });
  assert.deepEqual(resolutions, [[request.questionId, "answered"]]);
  assert.equal(bridge.listPending().length, 0);
});

test("an empty response is invalid; skip, chat, abort and cancel close the card exactly once", async () => {
  const bridge = new QuestionBridge("s1");
  const first = bridge.ask(input);
  const id = bridge.listPending()[0].questionId;
  assert.equal(bridge.respond({ questionId: id, answers: [] }), "invalid");
  assert.equal(bridge.respond({ questionId: id, skipped: true }), "ok");
  assert.equal((await first).status, "skipped");

  const second = bridge.ask(input);
  const chatId = bridge.listPending()[0].questionId;
  assert.equal(bridge.answerByChat("  hi  "), true);
  assert.deepEqual(await second, { questionId: chatId, status: "chat", text: "hi" });
  assert.equal(bridge.answerByChat("late"), false);

  const third = bridge.ask(input);
  assert.equal((await (async () => {
    bridge.cancelAll();
    return third;
  })()).status, "cancelled");

  const controller = new AbortController();
  const fourth = bridge.ask(input, controller.signal);
  assert.equal(bridge.listPending().length, 1);
  controller.abort();
  assert.equal((await fourth).status, "cancelled");
  assert.equal(bridge.listPending().length, 0);
});

test("only one pending card per conversation; concurrent ask reports busy", async () => {
  const bridge = new QuestionBridge("s1");
  const first = bridge.ask(input);
  const second = await bridge.ask(input);
  assert.equal(second.status, "busy");
  bridge.cancelAll();
  await first;
});

test("the tool formats answers and reports invalid input without throwing", async () => {
  const formatted = formatQuestionOutcome(input, {
    questionId: "id",
    status: "answered",
    answers: [
      { id: "q1", selected: ["Theory", "Data"], other: "both sides" },
      { id: "q2", selected: ["Short"] },
    ],
    note: "thanks",
  });
  assert.match(formatted, /1\. Which angle\?/);
  assert.match(formatted, /Selected: Theory; Data/);
  assert.match(formatted, /Own answer: both sides/);
  assert.match(formatted, /Selected: Short/);
  assert.match(formatted, /Additional note: thanks/);
  assert.match(formatted, /Do not ask the same questions again/);

  const bridge = new QuestionBridge("s1");
  const tool = createQuestionTool({
    askQuestions: (_sessionId, value, signal) => bridge.ask(value, signal),
  }, "s1");
  const pending = tool.execute("call", input as any, undefined as any);
  const id = bridge.listPending()[0].questionId;
  bridge.respond({
    questionId: id,
    answers: [{ id: "q1", selected: ["Theory"] }, { id: "q2", selected: [] }],
  });
  const result: any = await pending;
  assert.equal(result.details.status, "answered");
  assert.equal(result.details.questionId, id);
  assert.equal(result.details.request.title, input.title);
  assert.deepEqual(result.details.request.questions.map((q: any) => q.id), ["q1", "q2"]);
  assert.deepEqual(result.details.answers, [{ id: "q1", selected: ["Theory"] }]);
  assert.match(result.content[0].text, /Selected: Theory/);
  assert.match(result.content[0].text, /No answer given/);

  const chatTool = createQuestionTool({
    askQuestions: async () => ({ questionId: "qc", status: "chat", text: "private reply" }),
  }, "s1");
  const chatResult: any = await chatTool.execute("call", input as any, undefined as any);
  assert.equal(chatResult.details.status, "chat");
  assert.ok(chatResult.details.request);
  assert.equal(JSON.stringify(chatResult.details).includes("private reply"), false);
  const deferredTool = createQuestionTool({
    askQuestions: async () => ({ questionId: "", status: "deferred" }),
  }, "s1");
  const deferredResult: any = await deferredTool.execute("call", input as any, undefined as any);
  assert.equal(deferredResult.details.status, "deferred");
  assert.equal(deferredResult.details.request, undefined);
  assert.match(deferredResult.content[0].text, /already queued/);

  const bad: any = await tool.execute("call", { questions: [] } as any, undefined as any);
  assert.equal(bad.details.status, "invalid");
  assert.match(bad.content[0].text, /Could not show the question card/);
});
