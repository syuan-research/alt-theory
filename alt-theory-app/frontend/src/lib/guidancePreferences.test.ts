import assert from "node:assert/strict";
import test from "node:test";
import type { ClientMessageBody } from "../api/types.ts";

const store = new Map<string, string>();
(globalThis as { localStorage?: Storage }).localStorage = {
  get length() {
    return store.size;
  },
  key: (index: number) => [...store.keys()][index] ?? null,
  getItem: (name: string) => store.get(name) ?? null,
  setItem: (name: string, value: string) => void store.set(name, value),
  removeItem: (name: string) => void store.delete(name),
  clear: () => store.clear(),
} as Storage;

const {
  commitDraftProactiveGuidance,
  getGuidanceState,
  getProactiveGuidanceForConversation,
  resetDraftProactiveGuidance,
  resetGuidanceStoreForTests,
  setProactiveGuidanceDefaultForNew,
  setProactiveGuidanceForConversation,
  setSuggestionPreference,
  setSuggestionsEnabled,
} = await import("./guidancePreferences.ts");

test("composer suggestion defaults are global ON with stackable prefs OFF and preserved across toggle", () => {
  store.clear();
  resetGuidanceStoreForTests();

  const initial = getGuidanceState();
  assert.equal(initial.global.suggestionsEnabled, true);
  assert.deepEqual(initial.global.suggestionPrefs, {
    critique: false,
    explore: false,
    features: false,
  });

  setSuggestionPreference("critique", true);
  setSuggestionPreference("features", true);
  setSuggestionsEnabled(false);
  assert.equal(getGuidanceState().global.suggestionsEnabled, false);
  assert.deepEqual(getGuidanceState().global.suggestionPrefs, {
    critique: true,
    explore: false,
    features: true,
  });

  setSuggestionsEnabled(true);
  assert.deepEqual(getGuidanceState().global.suggestionPrefs, {
    critique: true,
    explore: false,
    features: true,
  });
});

test("proactiveGuidance defaults OFF, new-chat default never backfills old sessions, and draft carries over on create", () => {
  store.clear();
  resetGuidanceStoreForTests();

  // Existing session with no saved record defaults to false.
  assert.equal(getProactiveGuidanceForConversation("old-session-1"), false);
  // New conversation draft defaults to false.
  assert.equal(getProactiveGuidanceForConversation(null), false);

  // Turning on "default for new chats" affects future drafts, never existing sessions.
  setProactiveGuidanceDefaultForNew(true);
  assert.equal(getProactiveGuidanceForConversation("old-session-1"), false);
  assert.equal(getProactiveGuidanceForConversation(null), true);

  // New conversation draft can independently turn it off before sending first message.
  setProactiveGuidanceForConversation(null, false);
  assert.equal(getProactiveGuidanceForConversation(null), false);
  assert.equal(getGuidanceState().global.proactiveGuidanceDefaultForNew, true);

  // When draft creates its first formal session, that choice sticks to the session
  // and the next new draft falls back to proactiveGuidanceDefaultForNew (true).
  const committed = commitDraftProactiveGuidance("new-session-1");
  assert.equal(committed, false);
  assert.equal(getProactiveGuidanceForConversation("new-session-1"), false);
  assert.equal(getProactiveGuidanceForConversation(null), true);

  // Toggling current session persists per session without changing default or other sessions.
  setProactiveGuidanceForConversation("old-session-1", true);
  assert.equal(getProactiveGuidanceForConversation("old-session-1"), true);
  assert.equal(getProactiveGuidanceForConversation("new-session-1"), false);

  // Starting a fresh draft clears any uncommitted draft override.
  setProactiveGuidanceForConversation(null, false);
  resetDraftProactiveGuidance();
  assert.equal(getProactiveGuidanceForConversation(null), true);
});

test("WS prompt payload carries explicit top-level proactiveGuidance boolean on create and queued sends", () => {
  const createPrompt: ClientMessageBody = {
    type: "prompt",
    payload: "开始第一轮",
    create: { kbDomain: "off" },
    proactiveGuidance: false,
  };
  const queuedPrompt: ClientMessageBody = {
    type: "prompt",
    payload: "补充一句",
    attachments: ["notes.md"],
    deliverAs: "steer",
    proactiveGuidance: true,
  };

  assert.equal(createPrompt.proactiveGuidance, false);
  assert.equal(queuedPrompt.proactiveGuidance, true);
  assert.equal(queuedPrompt.deliverAs, "steer");
  assert.deepEqual(queuedPrompt.attachments, ["notes.md"]);
});
