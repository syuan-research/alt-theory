export interface ComposerSuggestionPreferences {
  critique: boolean;
  explore: boolean;
  features: boolean;
}

export interface ComposerSuggestionUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  costTotal: number;
  model: string;
  provider: string;
}

export interface ComposerSuggestionResponse {
  suggestion: string | null;
  sourceReplyId: string | null;
  usage: ComposerSuggestionUsage | null;
  skippedReason?: string;
}

export async function fetchComposerSuggestion(
  sessionId: string,
  params: {
    sourceReplyId?: string | null;
    preferences: ComposerSuggestionPreferences;
    avoid?: string[];
    lang?: string;
  },
  signal?: AbortSignal,
): Promise<ComposerSuggestionResponse> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/composer-suggestion`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Composer suggestion failed (${res.status})`);
  }
  return (await res.json()) as ComposerSuggestionResponse;
}
