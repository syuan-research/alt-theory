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

test("ask_questions is unavailable when the current run has no answer channel", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const created = await createSession(service);
  const managed = (service as any).sessions.get(created.sessionId);
  const events: SessionServiceEvent[] = [];
  const detach = service.attach(created.sessionId, (event) => events.push(event));
  const release = holdPrompt(managed);
  try {
    const run = service.runPrompt(
      created.sessionId, "headless", undefined, undefined, false, undefined, false,
    );
    const outcome = await service.askQuestions(created.sessionId, {
      questions: [{ question: "Should this be asked?" }],
    });
    assert.deepEqual(outcome, { questionId: "", status: "unavailable" });
    assert.equal(service.listPendingQuestions(created.sessionId).length, 0);
    assert.equal(events.some((event) => event.type === "question_requested"), false);
    release();
    await run.completion.catch(() => {});

    // The desktop WebSocket path keeps the default channel: a card is shown.
    const releaseDesktop = holdPrompt(managed);
    const desktop = service.runPrompt(created.sessionId, "desktop");
    const asked = service.askQuestions(created.sessionId, {
      questions: [{ question: "Desktop question?" }],
    });
    const card = service.listPendingQuestions(created.sessionId)[0];
    assert.ok(card);
    assert.equal(service.respondQuestion(created.sessionId, {
      questionId: card.questionId, skipped: true,
    }), "ok");
    assert.equal((await asked).status, "skipped");
    releaseDesktop();
    await desktop.completion.catch(() => {});
  } finally {
    detach();
    await service.disposeAll();
  }
});

test("a queued user steer defers a question, while a follow-up does not", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const created = await createSession(service);
  const managed = (service as any).sessions.get(created.sessionId);
  const events: SessionServiceEvent[] = [];
  const detach = service.attach(created.sessionId, (event) => events.push(event));
  const release = holdPrompt(managed);
  try {
    const run = service.runPrompt(created.sessionId, "working");
    await service.queuePrompt(created.sessionId, "use method two", undefined, "steer");
    const deferred = await service.askQuestions(created.sessionId, {
      questions: [{ question: "Which method?" }],
    });
    assert.deepEqual(deferred, { questionId: "", status: "deferred" });
    assert.equal(service.listPendingQuestions(created.sessionId).length, 0);
    assert.equal(events.some((event) => event.type === "question_requested"), false);
    assert.deepEqual([...managed.session.getSteeringMessages()], ["use method two"]);

    // A follow-up waits for the end of the turn; it neither preempts nor answers
    // the card, and ordinary chat during the pending card still works.
    await service.retractQueued(created.sessionId, "use method two");
    await service.queuePrompt(created.sessionId, "after this turn", undefined, "followUp");
    const pending = service.askQuestions(created.sessionId, {
      questions: [{ question: "Proceed?" }],
    });
    const card = service.listPendingQuestions(created.sessionId)[0];
    assert.ok(card);
    assert.equal(service.answerPendingQuestionByChat(created.sessionId, "use A"), true);
    assert.deepEqual(await pending, {
      questionId: card.questionId, status: "chat", text: "use A",
    });
    release();
    await run.completion.catch(() => {});
  } finally {
    detach();
    await service.disposeAll();
  }
});

test("conversations opened side by side keep question waiting states separate", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture);
  const first = await createSession(service);
  const second = await createSession(service);
  const firstEvents: SessionServiceEvent[] = [];
  const secondEvents: SessionServiceEvent[] = [];
  const detachFirst = service.attach(first.sessionId, (event) => firstEvents.push(event));
  const detachSecond = service.attach(second.sessionId, (event) => secondEvents.push(event));
  try {
    assert.ok(service.getActiveToolNames(first.sessionId).includes("ask_questions"));
    assert.ok(service.getActiveToolNames(second.sessionId).includes("ask_questions"));
    const firstAsk = service.askQuestions(first.sessionId, {
      questions: [{ question: "Left pane question?" }],
    });
    const secondAsk = service.askQuestions(second.sessionId, {
      questions: [{ question: "Right pane question?" }],
    });
    const firstCard = service.listPendingQuestions(first.sessionId)[0];
    const secondCard = service.listPendingQuestions(second.sessionId)[0];
    assert.ok(firstCard && secondCard);
    assert.notEqual(firstCard.sessionId, secondCard.sessionId);
    assert.equal(service.respondQuestion(first.sessionId, {
      questionId: firstCard.questionId, skipped: true,
    }), "ok");
    assert.equal((await firstAsk).status, "skipped");
    // Answering the left pane leaves the right one waiting.
    assert.equal(service.listPendingQuestions(first.sessionId).length, 0);
    assert.equal(service.listPendingQuestions(second.sessionId).length, 1);
    assert.equal(secondEvents.some((event) => event.type === "question_resolved"), false);
    assert.equal(firstEvents.some((event) =>
      event.type === "question_resolved" && event.payload.resolution === "skipped"), true);
    assert.equal(service.answerPendingQuestionByChat(second.sessionId, "right pane chat"), true);
    assert.deepEqual(await secondAsk, {
      questionId: secondCard.questionId, status: "chat", text: "right pane chat",
    });
  } finally {
    detachFirst();
    detachSecond();
    await service.disposeAll();
  }
});

test("interrupt-and-send keeps expanded skill text, guidance and remaining queue metadata", async () => {
  const fixture = setupFixture();
  const service = createTestService(fixture, "internal");
  const created = await createSession(service);
  const managed = (service as any).sessions.get(created.sessionId);
  const internal = service as any;
  const promptTexts: string[] = [];
  let release: () => void = () => {};
  managed.session.prompt = (text: string) => {
    promptTexts.push(text);
    return new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  managed.session.abort = async () => release();
  try {
    const first = service.runPrompt(
      created.sessionId, "long turn", undefined, undefined, false, false,
    );
    await service.queuePrompt(
      created.sessionId, "/skill:at-conversation-summary keep", undefined, "steer", true,
    );
    await service.queuePrompt(created.sessionId, "plain next", undefined, "steer", false);
    await service.queuePrompt(
      created.sessionId, "/skill:at-conversation-summary tail", undefined, "followUp", true,
    );
    const steering = [...managed.session.getSteeringMessages()];
    const follow = [...managed.session.getFollowUpMessages()];
    assert.equal(steering.length, 2);
    assert.ok(steering[0].includes("keep") && steering[0].includes("Summarize."));
    assert.equal(steering[0].startsWith("/skill:"), false);
    assert.ok(follow[0].includes("tail") && follow[0].includes("Summarize."));

    await service.interruptAndSend(created.sessionId, steering[0]);
    assert.deepEqual(promptTexts, ["long turn", steering[0]]);
    assert.equal(internal.proactiveGuidanceBySession.get(created.sessionId), true);
    const queuedFollow = managed.queuedEntries.followUp;
    assert.equal(queuedFollow.length, 2);
    assert.deepEqual(queuedFollow.map((entry: any) => entry.guidance), [false, true]);
    assert.deepEqual([...managed.session.getFollowUpMessages()], [steering[1], follow[0]]);
    release();
    await first.completion.catch(() => {});
    await managed.runSettlement;
  } finally {
    await service.disposeAll();
  }
});
