import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
  acceptSuggestionRecord,
  applySessionActivityToSuggestions,
  dismissSuggestionRecord,
  evaluateAutoSuggestionEligibility,
  getInFlightSuggestion,
  getSuggestionRecord,
  isReplyManuallyVisible,
  markSessionTurnCompleted,
  resetComposerSuggestionStoreForTests,
  startSuggestionRequest,
  type SuggestionFetcher,
} from "./composerSuggestionStore";
import { initialConversationState, reduce } from "./conversation";

const DEFAULT_PREFS = { critique: false, explore: false, features: false };

function installMemoryStorage(): Map<string, string> {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
  (globalThis as unknown as { window?: { localStorage: typeof storage } }).window = {
    localStorage: storage,
  };
  return map;
}

describe("composer suggestion multi-chat lifecycle & manual generation", () => {
  beforeEach(() => {
    installMemoryStorage();
    resetComposerSuggestionStoreForTests(true);
  });

  it("does not auto-fetch when opening or switching between historical conversations", () => {
    for (let i = 0; i < 3; i++) {
      assert.equal(
        evaluateAutoSuggestionEligibility({
          sessionId: "hist-a",
          latestReplyId: "reply-a1",
          enabled: true,
          composerIdle: true,
          isRunning: false,
          hasPendingApproval: false,
          hasPendingQuestion: false,
        }),
        false,
      );
      assert.equal(
        evaluateAutoSuggestionEligibility({
          sessionId: "hist-b",
          latestReplyId: "reply-b1",
          enabled: true,
          composerIdle: true,
          isRunning: false,
          hasPendingApproval: false,
          hasPendingQuestion: false,
        }),
        false,
      );
    }
  });

  it("auto-triggers when a background conversation finishes while the user is in another chat and switches back", async () => {
    // Session A finishes in background while user is viewing Session B.
    applySessionActivityToSuggestions("sess-a", "running", "idle");

    // While still on Session B (historical), Session B does not auto-fetch.
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-b",
        latestReplyId: "reply-b1",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      false,
    );

    // User switches back to Session A -> eligible for auto-suggestion once.
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-a",
        latestReplyId: "reply-a2",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      true,
    );

    let fetchCount = 0;
    const fetcher: SuggestionFetcher = async () => {
      fetchCount += 1;
      return {
        suggestion: "把后台跑完的结果总结成三点",
        sourceReplyId: "reply-a2",
        usage: null,
      };
    };
    await startSuggestionRequest({
      sessionId: "sess-a",
      replyId: "reply-a2",
      preferences: DEFAULT_PREFS,
      avoid: [],
      lang: "zh-Hans",
      manual: false,
      fetcher,
    });

    assert.equal(fetchCount, 1);
    assert.equal(getSuggestionRecord("sess-a", "reply-a2")?.suggestion, "把后台跑完的结果总结成三点");

    // Switching away and back reuses cached suggestion with 0 extra fetches.
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-a",
        latestReplyId: "reply-a2",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      false,
    );
  });

  it("keeps an in-flight suggestion alive when switching conversations and caches it under its own session", async () => {
    let resolveA!: (value: { suggestion: string; sourceReplyId: string; usage: null }) => void;
    let abortedA = false;
    const fetcherA: SuggestionFetcher = (_sessionId, _body, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => {
          abortedA = true;
        });
        resolveA = resolve;
      });

    markSessionTurnCompleted("sess-a");
    const pendingPromise = startSuggestionRequest({
      sessionId: "sess-a",
      replyId: "reply-a1",
      preferences: DEFAULT_PREFS,
      avoid: [],
      lang: "zh-Hans",
      manual: false,
      fetcher: fetcherA,
    });

    assert.ok(getInFlightSuggestion("sess-a", "reply-a1"));

    // User switches to Session B and even starts a run in Session B — Session A must NOT be aborted.
    applySessionActivityToSuggestions("sess-b", "idle", "running");
    assert.equal(abortedA, false);
    assert.ok(getInFlightSuggestion("sess-a", "reply-a1"));

    // Session A's request finishes in background.
    resolveA({ suggestion: "继续核对第二部分的引用", sourceReplyId: "reply-a1", usage: null });
    await pendingPromise;

    assert.equal(getInFlightSuggestion("sess-a", "reply-a1"), null);
    assert.equal(getSuggestionRecord("sess-a", "reply-a1")?.suggestion, "继续核对第二部分的引用");
    // Session B is untouched.
    assert.equal(getSuggestionRecord("sess-b", "reply-a1"), null);
  });

  it("persists ready, dismissed, and accepted states across reloads to avoid repeat auto-generation", async () => {
    markSessionTurnCompleted("sess-p");
    await startSuggestionRequest({
      sessionId: "sess-p",
      replyId: "reply-p1",
      preferences: DEFAULT_PREFS,
      avoid: [],
      lang: "zh-Hans",
      manual: false,
      fetcher: async () => ({ suggestion: "补齐对照组数据", sourceReplyId: "reply-p1", usage: null }),
    });

    // Simulate reload (clear in-memory maps while keeping localStorage).
    resetComposerSuggestionStoreForTests(false);
    assert.equal(getSuggestionRecord("sess-p", "reply-p1")?.suggestion, "补齐对照组数据");

    // Dismiss persists across reload and suppresses future auto-trigger for the same reply.
    dismissSuggestionRecord("sess-p", "reply-p1");
    resetComposerSuggestionStoreForTests(false);
    markSessionTurnCompleted("sess-p");
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-p",
        latestReplyId: "reply-p1",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      false,
    );
    assert.equal(getSuggestionRecord("sess-p", "reply-p1")?.status, "dismissed");

    // Accept also persists across reload.
    acceptSuggestionRecord("sess-p", "reply-p2");
    resetComposerSuggestionStoreForTests(false);
    assert.equal(getSuggestionRecord("sess-p", "reply-p2")?.status, "accepted");
  });

  it("allows manual generation on historical chats, after dismiss, and when auto-suggestion is OFF", async () => {
    // Historical conversation + dismissed + auto-suggestion OFF.
    dismissSuggestionRecord("hist-old", "reply-old");
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "hist-old",
        latestReplyId: "reply-old",
        enabled: false,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      false,
    );

    // Manual trigger works independently and marks the reply visible without flipping auto-enable.
    await startSuggestionRequest({
      sessionId: "hist-old",
      replyId: "reply-old",
      preferences: DEFAULT_PREFS,
      avoid: [],
      lang: "zh-Hans",
      manual: true,
      fetcher: async () => ({ suggestion: "基于这份历史讨论列出行动项", sourceReplyId: "reply-old", usage: null }),
    });

    assert.equal(isReplyManuallyVisible("hist-old", "reply-old"), true);
    assert.equal(getSuggestionRecord("hist-old", "reply-old")?.status, "ready");
    assert.equal(getSuggestionRecord("hist-old", "reply-old")?.suggestion, "基于这份历史讨论列出行动项");
  });

  it("waits when composer is busy, approval is pending, or a structured question is open", () => {
    markSessionTurnCompleted("sess-wait");
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-wait",
        latestReplyId: "reply-w1",
        enabled: true,
        composerIdle: false,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      false,
    );
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-wait",
        latestReplyId: "reply-w1",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: true,
      }),
      false,
    );
    // Once idle and question cleared, pending mark is still intact and fires once.
    assert.equal(
      evaluateAutoSuggestionEligibility({
        sessionId: "sess-wait",
        latestReplyId: "reply-w1",
        enabled: true,
        composerIdle: true,
        isRunning: false,
        hasPendingApproval: false,
        hasPendingQuestion: false,
      }),
      true,
    );
  });

  it("conversation reducer increments completedRuns only on live run_completed", () => {
    let state = initialConversationState();
    assert.equal(state.completedRuns, 0);

    state = reduce(state, {
      type: "server",
      message: {
        type: "session_transcript",
        payload: {
          sessionId: "hist-1",
          messages: [],
          userRows: [],
          snapshot: { sessionId: "hist-1", status: "idle" } as never,
        } as never,
      },
    });
    assert.equal(state.completedRuns, 0);

    state = reduce(state, {
      type: "server",
      message: {
        type: "run_completed",
        payload: {
          sessionId: "hist-1",
          rows: [],
          snapshot: { sessionId: "hist-1", status: "idle" } as never,
        } as never,
      },
    });
    assert.equal(state.completedRuns, 1);

    state = reduce(state, {
      type: "server",
      message: {
        type: "run_failed",
        payload: {
          sessionId: "hist-1",
          error: "boom",
          snapshot: { sessionId: "hist-1", status: "failed" } as never,
        } as never,
      },
    });
    assert.equal(state.completedRuns, 1);
  });
});
