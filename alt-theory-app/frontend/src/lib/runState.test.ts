import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServerMessage, SessionSnapshot } from "@/api/types";
import { initialConversationState, queuedTexts, reduce, type ConversationInput } from "./conversation.ts";
import { requestLabel, runPhaseLabels, runStateView } from "./runState.ts";

const snapshot = (patch: Partial<SessionSnapshot> = {}): SessionSnapshot => ({
  sessionId: "s1",
  status: "idle",
  currentDomain: "ep-core",
  rolePresetSlug: null,
  soulSlug: null,
  messageCount: 0,
  ...patch,
});
const server = (message: ServerMessage): ConversationInput => ({ type: "server", message });
const opened = (patch: Partial<SessionSnapshot> = {}) =>
  [
    { type: "socket", status: "open" },
    server({ type: "session_opened", payload: snapshot(patch) }),
  ] as ConversationInput[];
const run = (inputs: ConversationInput[]) => inputs.reduce(reduce, initialConversationState());

test("the band detail carries request states but not thinking; idle shows Ready; a deferred switch is carried, not an error", () => {
  const running = runStateView(
    run([
      ...opened({ status: "running", pending: { mode: "work" } }),
      server({ type: "run_phase", payload: { phase: "thinking" } }),
    ]),
  );
  assert.equal(running.phase, "running");
  // Thinking is the body's business (think block); the band line stays empty
  // so the rotating tip can surface there instead (owner 2026-10-29).
  assert.equal(running.label, "Running");
  assert.equal(running.detail, "");
  assert.deepEqual(running.pending, { mode: "work" });

  const idle = runStateView(run(opened()));
  assert.equal(idle.phase, "idle");
  assert.equal(idle.label, "Ready");
  assert.equal(idle.detail, "");
});

test("a request in flight reads as running with its label; the socket state wins over both", () => {
  const opening = runStateView(
    run([
      ...opened(),
      { type: "request", request: { id: "r1", from: "s1", message: { type: "open_session", payload: { sessionId: "s2" } } } },
    ]),
  );
  assert.equal(opening.phase, "running");
  assert.equal(opening.label, "Opening conversation…");
  const closed = run([...opened({ status: "running" }), { type: "socket", status: "closed" }]);
  assert.equal(runStateView(closed).phase, "disconnected");
  assert.equal(runStateView(initialConversationState()).phase, "connecting");
});

test("Stop reads as stopping over its running turn", () => {
  const stopping = runStateView(
    run([
      ...opened({ status: "running" }),
      server({ type: "run_phase", payload: { phase: "thinking" } }),
      { type: "request", request: { id: "r1", from: "s1", message: { type: "abort" } } },
    ]),
  );
  assert.equal(stopping.label, runPhaseLabels().stopping);
  assert.equal(stopping.stopping, true);
  const elsewhere = runStateView(run(opened({ status: "stopping" })));
  assert.equal(elsewhere.label, stopping.label);
  assert.equal(elsewhere.stopping, true);
  assert.equal(runPhaseLabels().queued, "Queued — the agent sees it at its next step");
});

test("queue jump is visible before the receipt and on a second window until the handoff clears it", () => {
  const text = "Send this first";
  const request = {
    id: "jump", from: "s1", status: "sent",
    message: { type: "send_queued_now", payload: { text } },
  } as const;
  const firstWindow = runStateView(run([...opened({ status: "queued" }), { type: "request", request }]));
  assert.equal(requestLabel(request), "Jumping the queue…");
  assert.equal(firstWindow.label, "Jumping the queue…");
  assert.equal(firstWindow.jumping, text);

  const secondWindow = run(opened({ status: "stopping", queue: { steering: [], followUp: [], jumping: text } }));
  assert.equal(runStateView(secondWindow).label, firstWindow.label);
  assert.deepEqual(queuedTexts(secondWindow), [text]);

  const handedOff = reduce(secondWindow, server({
    type: "session_updated", payload: snapshot({ status: "running", queue: { steering: [], followUp: [], jumping: text } }),
  }));
  const cleared = reduce(handedOff, server({
    type: "queue_updated", payload: { steering: [], followUp: ["later"], jumping: null },
  }));
  assert.deepEqual(queuedTexts(cleared), ["later"]);
  assert.equal(runStateView(cleared).jumping, null);
  assert.equal(runStateView(cleared).stopping, false);
});
