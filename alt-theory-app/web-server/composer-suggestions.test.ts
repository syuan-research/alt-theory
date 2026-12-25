import assert from "node:assert/strict";
import test from "node:test";
import type { Api, Context, Model, Tool } from "@earendil-works/pi-ai";
import {
  sampleComposerSuggestion,
  sanitizeSuggestionText,
  type EphemeralSamplingSnapshot,
} from "./composer-suggestions.js";

const FAKE_MODEL = {
  id: "claude-sonnet-4-6",
  name: "Claude Sonnet 4.6",
  api: "anthropic-messages",
  provider: "anthropic",
  baseUrl: "https://api.example.invalid",
  reasoning: false,
  input: ["text"],
  cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  contextWindow: 200_000,
  maxTokens: 8192,
} as unknown as Model<Api>;

const FAKE_TOOLS: Tool[] = [
  {
    name: "read",
    description: "Read a file",
    parameters: { type: "object", properties: { path: { type: "string" } } } as Tool["parameters"],
  },
];

function makeSnapshot(
  overrides: Partial<EphemeralSamplingSnapshot> = {},
): EphemeralSamplingSnapshot {
  return {
    sessionId: "sess-1",
    promptCacheFamilyId: "root-family-123",
    model: FAKE_MODEL,
    modelRuntime: {
      completeSimple: async () => ({
        content: [{ type: "text", text: "把第二节的对比表格也补上吧" }],
        stopReason: "stop",
        usage: {
          input: 120,
          output: 18,
          cacheRead: 14_800,
          cacheWrite: 0,
          totalTokens: 14_938,
          cost: { input: 0.00036, output: 0.00027, cacheRead: 0.00444, cacheWrite: 0, total: 0.00507 },
        },
      }),
    },
    systemPrompt: "Main system prompt",
    messages: [
      { role: "user", content: "帮我整理第一部分的要点", timestamp: 1 },
      {
        role: "assistant",
        content: [{ type: "text", text: "好的，第一部分核心要点如下…" }],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        usage: {
          input: 100,
          output: 50,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 150,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: 2,
      },
    ],
    tools: FAKE_TOOLS,
    isRunning: false,
    hasPendingApproval: false,
    lastAssistantRowId: "row-2",
    lastAssistantStopReason: "stop",
    ...overrides,
  };
}

test("sampleComposerSuggestion reuses main prefix/tools, disables tool execution, preserves cache family, and reports cacheRead vs input", async () => {
  let capturedContext: Context | null = null;
  let capturedOptions: Record<string, unknown> | null = null;
  const snapshot = makeSnapshot({
    modelRuntime: {
      completeSimple: async (_model, context, options) => {
        capturedContext = context;
        capturedOptions = options ?? {};
        return {
          content: [{ type: "text", text: "把第二节的对比表格也补上吧" }],
          stopReason: "stop",
          usage: {
            input: 95,
            output: 16,
            cacheRead: 32_400,
            cacheWrite: 0,
            totalTokens: 32_511,
            cost: { input: 0.000285, output: 0.00024, cacheRead: 0.00972, cacheWrite: 0, total: 0.010245 },
          },
        };
      },
    },
  });
  const originalMessageCount = snapshot.messages.length;

  const result = await sampleComposerSuggestion(snapshot, {
    sourceReplyId: "row-2",
    preferences: { critique: true, explore: true, features: true },
    avoid: ["继续写下一段"],
    lang: "zh-Hans",
  });

  assert.equal(result.suggestion, "把第二节的对比表格也补上吧");
  assert.equal(result.sourceReplyId, "row-2");
  assert.equal(snapshot.messages.length, originalMessageCount, "must not mutate session messages");

  assert.ok(capturedContext);
  assert.equal(capturedContext.systemPrompt, "Main system prompt");
  assert.deepEqual(capturedContext.tools, FAKE_TOOLS, "tool declarations stay aligned for prompt cache prefix");
  assert.equal(capturedContext.messages.length, 3);
  const lastMsg = capturedContext.messages[2];
  assert.equal(lastMsg.role, "user");
  const promptText = typeof lastMsg.content === "string" ? lastMsg.content : "";
  assert.match(promptText, /Critique & verify/);
  assert.match(promptText, /Explore further/);
  assert.match(promptText, /Suggest helpful workflows/);
  assert.match(promptText, /继续写下一段/);

  assert.ok(capturedOptions);
  assert.equal(capturedOptions.toolChoice, "none");
  assert.equal(capturedOptions.disableContinuation, true);
  assert.equal(capturedOptions.sessionId, "root-family-123");
  const onPayload = capturedOptions.onPayload as (payload: unknown) => unknown;
  assert.deepEqual(
    onPayload({ model: "gpt-5", prompt_cache_key: "other-id" }),
    { model: "gpt-5", prompt_cache_key: "root-family-123" },
  );

  assert.deepEqual(result.usage, {
    input: 95,
    output: 16,
    cacheRead: 32_400,
    cacheWrite: 0,
    totalTokens: 32_511,
    costTotal: 0.010245,
    model: "claude-sonnet-4-6",
    provider: "anthropic",
  });
});

test("sampleComposerSuggestion skips quietly when running, pending approval, aborted, or stale reply", async () => {
  let calls = 0;
  const runtime = {
    completeSimple: async () => {
      calls += 1;
      return { content: [{ type: "text", text: "should not run" }], stopReason: "stop" };
    },
  };

  assert.equal(
    (await sampleComposerSuggestion(makeSnapshot({ isRunning: true, modelRuntime: runtime }))).skippedReason,
    "running",
  );
  assert.equal(
    (await sampleComposerSuggestion(makeSnapshot({ hasPendingApproval: true, modelRuntime: runtime }))).skippedReason,
    "pending_approval",
  );
  assert.equal(
    (await sampleComposerSuggestion(makeSnapshot({ hasPendingQuestion: true, modelRuntime: runtime }))).skippedReason,
    "pending_question",
  );
  assert.equal(
    (await sampleComposerSuggestion(makeSnapshot({ lastAssistantStopReason: "aborted", modelRuntime: runtime }))).skippedReason,
    "incomplete_reply",
  );
  assert.equal(
    (await sampleComposerSuggestion(makeSnapshot({ modelRuntime: runtime }), { sourceReplyId: "row-old" })).skippedReason,
    "stale_reply",
  );
  assert.equal(calls, 0);
});

test("sampleComposerSuggestion applies proactiveGuidance to first user message identically to main context hook without mutating snapshot", async () => {
  let capturedContext: Context | null = null;
  const snapshot = makeSnapshot({
    proactiveGuidanceEnabled: true,
    modelRuntime: {
      completeSimple: async (_model, context) => {
        capturedContext = context;
        return {
          content: [{ type: "text", text: "顺便检查一下样本偏差" }],
          stopReason: "stop",
        };
      },
    },
  });
  const originalFirstUser = snapshot.messages[0];

  const result = await sampleComposerSuggestion(snapshot, { sourceReplyId: "row-2" });
  assert.equal(result.suggestion, "顺便检查一下样本偏差");
  assert.ok(capturedContext);
  const firstUser = capturedContext.messages.find((m) => m.role === "user");
  assert.ok(firstUser);
  const firstUserText = typeof firstUser.content === "string"
    ? firstUser.content
    : firstUser.content.map((p) => (p.type === "text" ? p.text : "")).join("");
  assert.match(firstUserText, /<proactive_guidance>/);
  assert.equal(
    typeof (originalFirstUser as { content: unknown }).content === "string" &&
      ((originalFirstUser as { content: string }).content).includes("<proactive_guidance>"),
    false,
    "original snapshot message must remain unmutated",
  );
});

test("sanitizeSuggestionText handles NONE, quotes, and avoid deduplication", () => {
  assert.equal(sanitizeSuggestionText("NONE"), null);
  assert.equal(sanitizeSuggestionText("无。"), null);
  assert.equal(sanitizeSuggestionText("「帮我检查这个假设有没有漏洞」"), "帮我检查这个假设有没有漏洞");
  assert.equal(sanitizeSuggestionText("继续展开第二点", ["继续展开第二点"]), null);
});
