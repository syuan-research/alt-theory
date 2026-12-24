import assert from "node:assert/strict";
import test from "node:test";
import { createTestService, setupFixture } from "./session-service.fixture.js";
import { SessionService, type SessionServiceEvent } from "./session-service.js";

function holdPrompt(managed: any): () => void {
  let release: () => void = () => {};
  managed.session.prompt = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  return () => release();
}

async function createSession(service: SessionService) {
  return service.createSession({
    rolePresetSlug: "role-conceptual-theory-companion",
    kbDomain: "ep-core",
    soulSlug: "soul-latest",
  });
}

test("the lead registers ask_questions and guidance applies only when a prompt carries or consumes it", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const created = await createSession(service);
  const managed = (service as any).sessions.get(created.sessionId);
  const internal = service as any;
  const release = holdPrompt(managed);
  managed.session.steer = async () => {};
  managed.session.followUp = async () => {};
  try {
    assert.ok(service.getActiveToolNames(created.sessionId).includes("ask_questions"));
    const run = service.runPrompt(
      created.sessionId, "long turn", undefined, undefined, false, true,
    );
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), true);

    // Queued choices wait for consumption: they do not change the underway call.
    await service.queuePrompt(created.sessionId, "steer later", undefined, "steer", false);
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), true);
    internal.handleAgentEvent(managed, {
      type: "message_start",
      message: { role: "user", content: "steer later" },
    });
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), false);

    await service.queuePrompt(created.sessionId, "follow later", undefined, "followUp", true);
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), false);
    internal.handleAgentEvent(managed, {
      type: "message_start",
      message: { role: "user", content: "follow later" },
    });
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), true);

    release();
    await run.completion.catch(() => {});
    managed.session.prompt = async () => {};
    const plain = service.runPrompt(created.sessionId, "plain");
    assert.equal(
      internal.proactiveGuidanceBySession.get(created.sessionId),
      true,
      "a prompt without the field keeps the current switch",
    );
    await plain.completion.catch(() => {});
    const off = service.runPrompt(
      created.sessionId, "off", undefined, undefined, false, false,
    );
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), false);
    await off.completion.catch(() => {});
  } finally {
    await service.disposeAll();
  }
});

test("ask_questions emits a card, takes multi-answer edits, and clears the pending question", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const created = await createSession(service);
  const events: SessionServiceEvent[] = [];
  const detach = service.attach(created.sessionId, (event) => events.push(event));
  try {
    const pending = service.askQuestions(created.sessionId, {
      title: "Two things",
      questions: [
        {
          question: "Which angle?",
          multiple: true,
          options: [{ label: "Theory" }, { label: "Data" }],
        },
        { question: "Any constraint?", options: [{ label: "Short" }, { label: "Long" }] },
      ],
    });
    const requested = events.find((event) => event.type === "question_requested");
    assert.ok(requested && requested.type === "question_requested");
    assert.equal(requested.payload.title, "Two things");
    assert.deepEqual(requested.payload.questions.map((q) => q.id), ["q1", "q2"]);
    assert.equal(service.listPendingQuestions(created.sessionId).length, 1);
    assert.equal(
      events.some((event) => event.type === "run_phase" && event.payload.phase === "awaiting-user"),
      true,
    );
    const questionId = requested.payload.questionId;
    assert.equal(service.respondQuestion(created.sessionId, {
      questionId,
      answers: [{ id: "q1", selected: ["Theory"] }],
    }), "ok");
    const outcome = await pending;
    assert.equal(outcome.status, "answered");
    assert.deepEqual(outcome.status === "answered" ? outcome.answers : [], [
      { id: "q1", selected: ["Theory"] },
    ]);
    const resolved = events.find((event) => event.type === "question_resolved");
    assert.ok(resolved && resolved.type === "question_resolved");
    assert.equal(resolved.payload.resolution, "answered");
    assert.equal(service.listPendingQuestions(created.sessionId).length, 0);
    assert.equal(service.respondQuestion(created.sessionId, {
      questionId, answers: [{ id: "q1", selected: ["Theory"] }],
    }), "missing");
  } finally {
    detach();
    await service.disposeAll();
  }
});

test("chat replies answer the pending card, and stopping the run leaves nothing pending", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const created = await createSession(service);
  const managed = (service as any).sessions.get(created.sessionId);
  const events: SessionServiceEvent[] = [];
  const detach = service.attach(created.sessionId, (event) => events.push(event));
  const release = holdPrompt(managed);
  managed.session.abort = async () => release();
  try {
    const run = service.runPrompt(created.sessionId, "working");
    const byChat = service.askQuestions(created.sessionId, {
      questions: [{ question: "Proceed which way?" }],
    });
    const chatId = service.listPendingQuestions(created.sessionId)[0].questionId;
    assert.equal(service.answerPendingQuestionByChat(created.sessionId, "use option A"), true);
    assert.deepEqual(await byChat, {
      questionId: chatId,
      status: "chat",
      text: "use option A",
    });
    assert.equal(service.listPendingQuestions(created.sessionId).length, 0);

    const stopped = service.askQuestions(created.sessionId, {
      questions: [{ question: "Still waiting?" }],
    });
    const stop = service.abort(created.sessionId, "user_stop", "user_abort");
    assert.equal((await stopped).status, "cancelled");
    await stop;
    await run.completion.catch(() => {});
    assert.equal(service.listPendingQuestions(created.sessionId).length, 0);
    const resolutions = events
      .filter((event): event is Extract<SessionServiceEvent, { type: "question_resolved" }> =>
        event.type === "question_resolved")
      .map((event) => event.payload.resolution);
    assert.deepEqual(resolutions, ["chat", "cancelled"]);
  } finally {
    detach();
    await service.disposeAll();
  }
});
