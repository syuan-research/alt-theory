import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateSuggestionTrigger,
  recordCachedSuggestion,
  resetComposerSuggestionCacheForTests,
} from "../hooks/useComposerSuggestion.ts";
import { initialConversationState, reduce } from "./conversation.ts";

test("opening and switching between historical conversations never triggers automatic suggestion fetch", () => {
  resetComposerSuggestionCacheForTests();

  const openA = evaluateSuggestionTrigger({
    sessionId: "hist-a",
    latestReplyId: "row-a-2",
    completedRunCount: 0,
    prevCompletedRunCount: 0,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(openA.shouldAutoFetch, false);
  assert.equal(openA.cached, null);

  const openB = evaluateSuggestionTrigger({
    sessionId: "hist-b",
    latestReplyId: "row-b-4",
    completedRunCount: 0,
    prevCompletedRunCount: 0,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(openB.shouldAutoFetch, false);

  const backToA = evaluateSuggestionTrigger({
    sessionId: "hist-a",
    latestReplyId: "row-a-2",
    completedRunCount: 0,
    prevCompletedRunCount: 0,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(backToA.shouldAutoFetch, false);
});

test("live run_completed triggers auto-fetch once when idle, waits while typing/pending question, and caches across switches", () => {
  resetComposerSuggestionCacheForTests();

  const whileTyping = evaluateSuggestionTrigger({
    sessionId: "live-a",
    latestReplyId: "row-10",
    completedRunCount: 1,
    prevCompletedRunCount: 0,
    enabled: true,
    composerIdle: false,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(whileTyping.shouldAutoFetch, false);

  const whileQuestion = evaluateSuggestionTrigger({
    sessionId: "live-a",
    latestReplyId: "row-10",
    completedRunCount: 1,
    prevCompletedRunCount: 1,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: true,
  });
  assert.equal(whileQuestion.shouldAutoFetch, false);

  const ready = evaluateSuggestionTrigger({
    sessionId: "live-a",
    latestReplyId: "row-10",
    completedRunCount: 1,
    prevCompletedRunCount: 1,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(ready.shouldAutoFetch, true);

  recordCachedSuggestion("live-a", "row-10", "把这一步也做成表格");
  const backToLiveA = evaluateSuggestionTrigger({
    sessionId: "live-a",
    latestReplyId: "row-10",
    completedRunCount: 1,
    prevCompletedRunCount: 1,
    enabled: true,
    composerIdle: true,
    isRunning: false,
    hasPendingApproval: false,
    hasPendingQuestion: false,
  });
  assert.equal(backToLiveA.shouldAutoFetch, false, "must not re-fetch on switch back");
  assert.equal(backToLiveA.cached, "把这一步也做成表格");
});

test("conversation reducer increments completedRuns only on run_completed, never on session_transcript", () => {
  let state = initialConversationState();
  state = reduce(state, {
    type: "server",
    message: {
      type: "session_transcript",
      payload: {
        messages: [
          { role: "user" as const, text: "Hi", timestamp: null, rowId: "r1" },
          { role: "assistant" as const, text: "Hello", timestamp: null, rowId: "r2" },
        ],
        hasMore: false,
        userRows: [],
      } as never,
    },
  });
  assert.equal(state.completedRuns, 0);

  state = reduce(state, {
    type: "server",
    message: {
      type: "run_completed",
      payload: {
        snapshot: {
          sessionId: "hist-1",
          status: "idle",
          mode: "work",
          fullAccess: false,
          smartApproval: false,
          kbDomain: "none",
          rolePresetSlug: null,
          soulSlug: null,
          customInstructionRef: null,
          modelOverride: null,
          currentModel: null,
          thinking: null,
          workspacePrimaryDir: null,
          queue: { steering: [], followUp: [] },
          pendingChanges: {},
          recovery: null,
          lastFailure: null,
        } as never,
        after: "r2",
        rows: [{ role: "assistant", text: "Done", timestamp: null, rowId: "r3" }],
      },
    },
  });
  assert.equal(state.completedRuns, 1);
});
