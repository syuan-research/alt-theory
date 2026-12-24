import { useSyncExternalStore } from "react";
import type { ComposerSuggestionPreferences } from "@/api/suggestions";

const GLOBAL_PREFS_KEY = "alt-guidance-prefs-v1";
const SESSION_GUIDANCE_KEY = "alt-guidance-sessions-v1";

export interface GuidanceGlobalPreferences {
  /** Global on/off for composer suggestions (default: true). */
  suggestionsEnabled: boolean;
  /** Stackable global preference directions (default: all false, preserved when toggling off/on). */
  suggestionPrefs: ComposerSuggestionPreferences;
  /** Default proactive guidance state for newly created conversations (default: false). */
  proactiveGuidanceDefaultForNew: boolean;
}

export interface GuidanceState {
  global: GuidanceGlobalPreferences;
  /** Per-session proactive guidance state; missing entries default to false. */
  bySession: Record<string, boolean>;
  /** Explicit override on the new-conversation draft (null = follow proactiveGuidanceDefaultForNew). */
  draftProactiveGuidance: boolean | null;
}

const DEFAULT_GLOBAL: GuidanceGlobalPreferences = {
  suggestionsEnabled: true,
  suggestionPrefs: {
    critique: false,
    explore: false,
    features: false,
  },
  proactiveGuidanceDefaultForNew: false,
};

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readGlobalPrefs(): GuidanceGlobalPreferences {
  const storage = getStorage();
  if (!storage) return { ...DEFAULT_GLOBAL, suggestionPrefs: { ...DEFAULT_GLOBAL.suggestionPrefs } };
  try {
    const raw = storage.getItem(GLOBAL_PREFS_KEY);
    if (!raw) return { ...DEFAULT_GLOBAL, suggestionPrefs: { ...DEFAULT_GLOBAL.suggestionPrefs } };
    const parsed = JSON.parse(raw) as Partial<GuidanceGlobalPreferences> | null;
    const prefs = parsed?.suggestionPrefs;
    return {
      suggestionsEnabled:
        typeof parsed?.suggestionsEnabled === "boolean"
          ? parsed.suggestionsEnabled
          : DEFAULT_GLOBAL.suggestionsEnabled,
      suggestionPrefs: {
        critique: prefs?.critique === true,
        explore: prefs?.explore === true,
        features: prefs?.features === true,
      },
      proactiveGuidanceDefaultForNew: parsed?.proactiveGuidanceDefaultForNew === true,
    };
  } catch {
    return { ...DEFAULT_GLOBAL, suggestionPrefs: { ...DEFAULT_GLOBAL.suggestionPrefs } };
  }
}

function writeGlobalPrefs(next: GuidanceGlobalPreferences): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(GLOBAL_PREFS_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota errors */
  }
}

function readSessionMap(): Record<string, boolean> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(SESSION_GUIDANCE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "boolean") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeSessionMap(next: Record<string, boolean>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SESSION_GUIDANCE_KEY, JSON.stringify(next));
  } catch {
    /* ignore quota errors */
  }
}

let cachedState: GuidanceState = {
  global: readGlobalPrefs(),
  bySession: readSessionMap(),
  draftProactiveGuidance: null,
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(next: GuidanceState): void {
  cachedState = next;
  emit();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== GLOBAL_PREFS_KEY && event.key !== SESSION_GUIDANCE_KEY) return;
    setState({
      global: readGlobalPrefs(),
      bySession: readSessionMap(),
      draftProactiveGuidance: cachedState.draftProactiveGuidance,
    });
  });
}

export function getGuidanceState(): GuidanceState {
  return cachedState;
}

/** Reload from localStorage (primarily for tests). */
export function resetGuidanceStoreForTests(): void {
  setState({
    global: readGlobalPrefs(),
    bySession: readSessionMap(),
    draftProactiveGuidance: null,
  });
}

export function setSuggestionsEnabled(enabled: boolean): void {
  const nextGlobal: GuidanceGlobalPreferences = {
    ...cachedState.global,
    suggestionsEnabled: enabled,
  };
  writeGlobalPrefs(nextGlobal);
  setState({ ...cachedState, global: nextGlobal });
}

export function setSuggestionPreference(
  key: keyof ComposerSuggestionPreferences,
  enabled: boolean,
): void {
  const nextGlobal: GuidanceGlobalPreferences = {
    ...cachedState.global,
    suggestionPrefs: {
      ...cachedState.global.suggestionPrefs,
      [key]: enabled,
    },
  };
  writeGlobalPrefs(nextGlobal);
  setState({ ...cachedState, global: nextGlobal });
}

/**
 * Sets the default proactive guidance state for future new conversations.
 * Never backfills existing conversations or overrides an explicit draft choice.
 */
export function setProactiveGuidanceDefaultForNew(enabled: boolean): void {
  const nextGlobal: GuidanceGlobalPreferences = {
    ...cachedState.global,
    proactiveGuidanceDefaultForNew: enabled,
  };
  writeGlobalPrefs(nextGlobal);
  setState({ ...cachedState, global: nextGlobal });
}

/**
 * Resolves the effective proactive guidance boolean for the current conversation or draft.
 * - Existing sessions with no saved record default to false.
 * - New-conversation draft uses its explicit choice if set, otherwise proactiveGuidanceDefaultForNew.
 */
export function getProactiveGuidanceForConversation(sessionId: string | null): boolean {
  if (sessionId) {
    return cachedState.bySession[sessionId] === true;
  }
  return cachedState.draftProactiveGuidance ?? cachedState.global.proactiveGuidanceDefaultForNew;
}

/** Sets proactive guidance for a specific session or for the new-conversation draft. */
export function setProactiveGuidanceForConversation(sessionId: string | null, enabled: boolean): void {
  if (!sessionId) {
    setState({ ...cachedState, draftProactiveGuidance: enabled });
    return;
  }
  const nextBySession = { ...cachedState.bySession, [sessionId]: enabled };
  writeSessionMap(nextBySession);
  setState({ ...cachedState, bySession: nextBySession });
}

/**
 * Called when the new-conversation draft materializes its first formal sessionId:
 * carries the draft's effective choice into that session and resets the draft override.
 */
export function commitDraftProactiveGuidance(sessionId: string): boolean {
  const effective = getProactiveGuidanceForConversation(null);
  const nextBySession = { ...cachedState.bySession, [sessionId]: effective };
  writeSessionMap(nextBySession);
  setState({
    ...cachedState,
    bySession: nextBySession,
    draftProactiveGuidance: null,
  });
  return effective;
}

/** Resets any per-draft override when explicitly starting a fresh new conversation. */
export function resetDraftProactiveGuidance(): void {
  if (cachedState.draftProactiveGuidance === null) return;
  setState({ ...cachedState, draftProactiveGuidance: null });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGuidancePreferences(sessionId: string | null) {
  const state = useSyncExternalStore(subscribe, getGuidanceState, getGuidanceState);
  const proactiveGuidance = sessionId
    ? state.bySession[sessionId] === true
    : (state.draftProactiveGuidance ?? state.global.proactiveGuidanceDefaultForNew);

  return {
    suggestionsEnabled: state.global.suggestionsEnabled,
    suggestionPrefs: state.global.suggestionPrefs,
    proactiveGuidance,
    proactiveGuidanceDefaultForNew: state.global.proactiveGuidanceDefaultForNew,
    setSuggestionsEnabled,
    setSuggestionPreference,
    setProactiveGuidance: (enabled: boolean) => setProactiveGuidanceForConversation(sessionId, enabled),
    setProactiveGuidanceDefaultForNew,
  };
}
