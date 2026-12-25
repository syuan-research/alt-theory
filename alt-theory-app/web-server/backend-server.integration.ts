import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import test from "node:test";
import { mkdtempSync } from "fs";
import WebSocket from "ws";
import { ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import {
  createAltTheorySession,
  openAltTheorySession,
} from "../core/alt-theory-core.js";
import { createSessionDirs } from "../core/data-dir.js";
import {
  isKnownKbDomain,
  listKbDomains,
  listRolePresets,
  listSouls,
  resolveRolePresetSlug,
  resolveSoulSlug,
} from "./asset-registry.js";
import { createAltTheoryServer } from "./server.js";
import { readAppSettings, writeAppSettings } from "./app-settings.js";
import { SessionService } from "./session-service.js";
import {
  buildSessionMetrics,
  persistSessionMetrics,
} from "./session-metrics.js";
import { appendSessionEvent } from "./session-events.js";

import {
  buildTranscriptFromEntries,
  getSessionRootForRequest,
  listSessionTextFiles,
  listSessionSummaries,
  readSessionTextFile,
  readSessionDetail,
  writeSessionTextFile,
} from "./session-store.js";

test("compaction transcript keeps visible history and exposes its summary", () => {
  const transcript = buildTranscriptFromEntries([
    {
      type: "message",
      id: "user-1",
      timestamp: "2026-07-24T00:00:00.000Z",
      message: { role: "user", content: "before compact" },
    },
    {
      type: "message",
      id: "assistant-1",
      timestamp: "2026-07-24T00:00:01.000Z",
      message: { role: "assistant", content: "still visible" },
    },
    {
      type: "compaction",
      id: "compact-1",
      timestamp: "2026-07-24T00:00:02.000Z",
      summary: "real compact summary",
    },
  ]);

  assert.deepEqual(
    transcript.map(({ text, marker }) => ({ text, marker })),
    [
      { text: "before compact", marker: undefined },
      { text: "still visible", marker: undefined },
      { text: "real compact summary", marker: "compaction" },
    ],
  );
});

test("persisted tool results keep call order and failure state", () => {
  const transcript = buildTranscriptFromEntries([
    {
      type: "message",
      id: "assistant-tool",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "before tool" },
          {
            type: "toolCall",
            id: "call-1",
            name: "read",
            arguments: { path: "missing.md" },
          },
          { type: "text", text: "after tool" },
        ],
      },
    },
    {
      type: "message",
      id: "tool-result",
      message: {
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "read",
        content: [{ type: "text", text: "not found" }],
        isError: true,
      },
    },
  ]);

  assert.deepEqual(
    transcript.map(({ role, text, toolType, success }) => ({
      role,
      text,
      toolType,
      success,
    })),
    [
      {
        role: "assistant",
        text: "before tool",
        toolType: undefined,
        success: undefined,
      },
      { role: "tool", text: "not found", toolType: "call", success: false },
      {
        role: "assistant",
        text: "after tool",
        toolType: undefined,
        success: undefined,
      },
    ],
  );
  // The three rows share one entryId; each has its own stable row id, the
  // same on every projection (the display key, M1).
  assert.deepEqual(
    transcript.map((row) => [row.entryId, row.rowId]),
    [
      ["assistant-tool", "assistant-tool:0"],
      ["assistant-tool", "assistant-tool:1"],
      ["assistant-tool", "assistant-tool:2"],
    ],
  );
});

test("every projected row has a unique stable id, compaction rows included", () => {
  const entries = [
    { type: "message", id: "u1", message: { role: "user", content: "hi" } },
    {
      type: "message",
      id: "a1",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "one" },
          { type: "toolCall", id: "c1", name: "read", arguments: {} },
          { type: "text", text: "two" },
        ],
      },
    },
    { type: "compaction", id: "k1", summary: "compressed" },
  ];
  const first = buildTranscriptFromEntries(entries);
  const ids = first.map((row) => row.rowId);
  assert.deepEqual(ids, ["u1:0", "a1:0", "a1:1", "a1:2", "k1:0"]);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(buildTranscriptFromEntries(entries).map((row) => row.rowId), ids);
});
import { readV4SessionHeader, writeFoundationRecords } from "./session-records.js";
import {
  getConfigStatus,
  getVerifiedConfigStatus,
  getRuntimeModelConfig,
  fetchProviderModels,
  fetchProviderModelsFromDraftResult,
  thinkingLevelsForModel,
  listProviders,
  normalizeModelListPayload,
  setActive,
  upsertProvider,
} from "./config-store.js";
import { defaultThinkingLevel } from "./thinking-level.js";

/** Default thinking level when unset: GPT models default to medium, others to low. */
const initialThinkingLevelForModel = (agentDir: string, provider: string, modelId: string) =>
  defaultThinkingLevel(thinkingLevelsForModel(agentDir, provider, modelId) ?? [], modelId);

test("initial thinking effort defaults GPT to medium and others to low", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-thinking-levels-"));
  await upsertProvider(
    agentDir,
    {
      name: "effort-test",
      baseUrl: "https://example.invalid/v1",
      api: "openai-responses",
      apiKey: "test-key",
      models: [
        {
          id: "high-max",
          reasoning: true,
          thinkingLevels: ["off", "high", "max"],
        },
        {
          id: "four-levels",
          reasoning: true,
          thinkingLevels: ["off", "low", "medium", "high", "xhigh"],
        },
        {
          id: "gpt-5-test",
          reasoning: true,
          thinkingLevels: ["off", "low", "medium", "high", "xhigh"],
        },
        { id: "no-level-metadata" },
      ],
    },
    { keyStorage: "literal" },
  );

  assert.equal(
    initialThinkingLevelForModel(agentDir, "effort-test", "high-max"),
    "high",
  );
  assert.equal(
    initialThinkingLevelForModel(agentDir, "effort-test", "four-levels"),
    "low",
  );
  assert.equal(
    initialThinkingLevelForModel(agentDir, "effort-test", "gpt-5-test"),
    "medium",
  );
  assert.equal(
    initialThinkingLevelForModel(agentDir, "effort-test", "no-level-metadata"),
    "low",
  );
});

test("model-list normalization preserves available runtime metadata", () => {
  assert.deepEqual(
    normalizeModelListPayload({
      data: [
        {
          id: "reasoner-1",
          name: "Reasoner 1",
          context_window: 131072,
          max_output_tokens: 32768,
          input_modalities: ["text", "image"],
          reasoning_options: [
            { type: "effort", values: ["none", "high", "max"] },
          ],
          thinking_level_map: { high: "high", xhigh: "xhigh", max: null },
        },
      ],
    }),
    [
      {
        id: "reasoner-1",
        name: "Reasoner 1",
        reasoning: true,
        contextWindow: 131072,
        maxTokens: 32768,
        input: ["text", "image"],
        thinkingLevels: ["off", "high", "max"],
        thinkingLevelMap: { high: "high", xhigh: "xhigh", max: null },
      },
    ],
  );
});

test("provider Fetch keeps every model its own endpoint lists", async () => {
  // The provider entry's api/baseUrl already decide the SDK, so a model the
  // catalog has not indexed — or a catalog that never loaded because the
  // network was down — must not delete a model the provider itself returned.
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-sdk-family-"));
  writeFileSync(
    join(agentDir, "models-dev-cache.json"),
    JSON.stringify({
      "opencode-go": {
        api: "https://opencode.ai/zen/go/v1",
        npm: "@ai-sdk/openai-compatible",
        models: { "known-model": {} },
      },
    }),
    "utf-8",
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({
      data: [{ id: "known-model" }, { id: "released-last-week" }],
    }), { status: 200 });
  try {
    const fetched = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/zen/go/v1",
      api: "openai-completions",
      apiKey: "test-key",
    })).models;
    assert.deepEqual(fetched.map((model) => model.id), [
      "known-model",
      "released-last-week",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider Fetch retries a 5xx once before giving up", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-fetch-retry-"));
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response("upstream hiccup", { status: 503 })
      : new Response(JSON.stringify({ data: [{ id: "after-retry" }] }), {
          status: 200,
        });
  };
  try {
    const fetched = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/zen/go/v1",
      api: "openai-completions",
      apiKey: "test-key",
    })).models;
    assert.equal(calls, 2);
    assert.deepEqual(fetched.map((model) => model.id), ["after-retry"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenCode Go Fetch keeps only models for the selected SDK family", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-sdk-family-"));
  writeFileSync(
    join(agentDir, "models-dev-cache.json"),
    JSON.stringify({
      "opencode-go": {
        api: "https://opencode.ai/zen/go/v1",
        npm: "@ai-sdk/openai-compatible",
        models: {
          "openai-model": {
            name: "OpenAI Model",
            reasoning: true,
            reasoning_options: [
              { type: "effort", values: ["low", "high"] },
            ],
            modalities: { input: ["text", "image", "video"] },
            limit: { context: 1000000, output: 65536 },
          },
          "anthropic-model": { provider: { npm: "@ai-sdk/anthropic" } },
        },
      },
      "another-openai-provider": {
        npm: "@ai-sdk/openai-compatible",
        models: { "new-openai-model": {} },
      },
    }),
    "utf-8",
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: "openai-model" },
          { id: "anthropic-model" },
          { id: "new-openai-model" },
        ],
      }),
      { status: 200 },
    );
  try {
    const openai = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-openai",
      baseUrl: "https://opencode.ai/zen/go/v1",
      api: "openai-completions",
      apiKey: "test-key",
    })).models;
    const anthropic = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-anthropic",
      baseUrl: "https://opencode.ai/zen/go",
      api: "anthropic-messages",
      apiKey: "test-key",
    })).models;
    assert.deepEqual(openai, [
      {
        id: "openai-model",
        name: "OpenAI Model",
        reasoning: true,
        availableThinkingLevels: ["low", "high"],
        input: ["text", "image"],
        contextWindow: 1000000,
        maxTokens: 65536,
      },
      { id: "new-openai-model", name: "new-openai-model" },
    ]);
    assert.deepEqual(anthropic.map((model) => model.id), ["anthropic-model"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenCode Go Fetch uses current protocols without waiting for models.dev", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-sdk-family-"));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://opencode.ai/inference/go/v1/models");
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key");
    return new Response(
      JSON.stringify({
        data: [{ id: "minimax-m3" }, { id: "kimi-k3" }, { id: "qwen3.8-max" },
          { id: "gpt-6-luna" }, { id: "gemini-4-argon-contributor" }, { id: "future-model" }],
      }),
      { status: 200 },
    );
  };
  try {
    const anthropic = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-anthropic",
      baseUrl: "https://opencode.ai/inference/go/anthropic",
      api: "anthropic-messages",
      apiKey: "test-key",
    })).models;
    const openai = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-openai",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      api: "openai-completions",
      apiKey: "test-key",
    })).models;
    const responses = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-responses",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      api: "openai-responses",
      apiKey: "test-key",
    })).models;
    const google = (await fetchProviderModelsFromDraftResult(agentDir, {
      provider: "opencode-go-google",
      baseUrl: "https://opencode.ai/inference/go/google/v1beta",
      api: "google-generative-ai",
      apiKey: "test-key",
    })).models;
    assert.deepEqual(anthropic.map((model) => model.id), ["minimax-m3", "qwen3.8-max", "future-model"]);
    assert.deepEqual(openai.map((model) => model.id), ["kimi-k3", "future-model"]);
    assert.deepEqual(responses.map((model) => model.id), ["gpt-6-luna", "future-model"]);
    assert.deepEqual(google.map((model) => model.id), ["gemini-4-argon-contributor", "future-model"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("asset registry lists safe sorted slugs and resolves known assets", () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-assets-"));
  const rolePresets = join(root, "role-presets");
  const souls = join(root, "soul");
  const kb = join(root, "kb");
  mkdirSync(join(kb, "urban"), { recursive: true });
  mkdirSync(join(kb, ".hidden"), { recursive: true });
  writeFileSync(join(kb, "urban", "at-kb.md"), "---\nname: Urban\n---\n", "utf-8");
  writeFileSync(join(kb, ".hidden", "at-kb.md"), "---\nname: Hidden\n---\n", "utf-8");
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(souls, { recursive: true });
  writeFileSync(join(rolePresets, "zeta_role.md"), "z", "utf-8");
  writeFileSync(join(rolePresets, "alpha.md"), "a", "utf-8");
  writeFileSync(join(rolePresets, ".hidden.md"), "h", "utf-8");
  writeFileSync(join(rolePresets, "ignore.txt"), "x", "utf-8");
  writeFileSync(join(souls, "soul-latest.md"), "latest", "utf-8");
  writeFileSync(join(souls, ".hidden.md"), "h", "utf-8");
  writeFileSync(join(souls, "ignore.txt"), "x", "utf-8");

  assert.deepEqual(listRolePresets(rolePresets), [
    { slug: "alpha", displayName: "Alpha", path: join(rolePresets, "alpha.md") },
    { slug: "zeta_role", displayName: "Zeta Role", path: join(rolePresets, "zeta_role.md") },
  ]);
  assert.deepEqual(listKbDomains(kb), [
    { slug: "urban", displayName: "Urban" },
  ]);
  assert.deepEqual(listSouls(souls), [
    { slug: "soul-latest", displayName: "Soul Latest", path: join(souls, "soul-latest.md") },
  ]);
  assert.equal(
    resolveRolePresetSlug(rolePresets, "alpha"),
    join(rolePresets, "alpha.md"),
  );
  assert.equal(resolveRolePresetSlug(rolePresets, "../alpha"), null);
  assert.equal(
    resolveSoulSlug(souls, "soul-latest"),
    join(souls, "soul-latest.md"),
  );
  assert.equal(resolveSoulSlug(souls, "../soul"), null);
  assert.equal(isKnownKbDomain(kb, "urban"), true);
  assert.equal(isKnownKbDomain(kb, "all"), true);
  assert.equal(isKnownKbDomain(kb, "../urban"), false);
});

test("local config active model resolves and loads as a Pi custom model", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  await
  upsertProvider(
    agentDir,
    {
      name: "minimax",
      baseUrl: "https://api.minimaxi.com/anthropic/v1",
      api: "anthropic-messages",
      apiKey: "sk-test",
      models: [{ id: "minimax-m3" }],
    },
    { keyStorage: "literal" },
  );
  await setActive(agentDir, "minimax", "minimax-m3");

  const runtimeConfig = getRuntimeModelConfig(agentDir);
  assert.deepEqual(runtimeConfig, {
    modelProvider: "minimax",
    modelId: "minimax-m3",
    modelsPath: join(agentDir, "models.json"),
    authPath: join(agentDir, "auth.json"),
  });

  const runtime = await ModelRuntime.create({
    authPath: runtimeConfig.authPath,
    modelsPath: runtimeConfig.modelsPath,
  });
  assert.ok(runtime.getModel("minimax", "minimax-m3"));
});

test("local config runtime ignores literal-key marker when auth key is missing", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  await
  upsertProvider(
    agentDir,
    {
      name: "minimax",
      baseUrl: "https://api.minimaxi.com/anthropic/v1",
      api: "anthropic-messages",
      apiKey: "sk-test",
      models: [{ id: "minimax-m3" }],
    },
    { keyStorage: "literal" },
  );
  await setActive(agentDir, "minimax", "minimax-m3");
  await
  upsertProvider(
    agentDir,
    {
      name: "minimax",
      baseUrl: "https://api.minimaxi.com/anthropic/v1",
      api: "anthropic-messages",
      models: [{ id: "minimax-m3" }],
    },
    { clearKey: true },
  );

  assert.deepEqual(getRuntimeModelConfig(agentDir), {});
});

test("local config resolves a built-in model with OAuth and no custom provider block", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  writeFileSync(
    join(agentDir, "auth.json"),
    JSON.stringify({
      xai: { type: "oauth", access: "test", refresh: "test", expires: 0 },
    }),
    "utf-8",
  );
  await setActive(agentDir, "xai", "grok-4.5");

  assert.deepEqual(getRuntimeModelConfig(agentDir), {
    modelProvider: "xai",
    modelId: "grok-4.5",
    modelsPath: join(agentDir, "models.json"),
    authPath: join(agentDir, "auth.json"),
  });

  const failedRefresh = await getVerifiedConfigStatus(
    agentDir,
    async () => false,
  );
  assert.equal(failedRefresh.activeUsable, false);
  assert.match(failedRefresh.activeIssue ?? "", /could not be refreshed/);

  const unauthorizedRefresh = await getVerifiedConfigStatus(agentDir, async () => {
    throw new Error("OAuth refresh failed: HTTP 401");
  });
  assert.equal(unauthorizedRefresh.activeUsable, false);
  assert.match(unauthorizedRefresh.activeIssue ?? "", /401.*Reconnect/);

  const successfulRefresh = await getVerifiedConfigStatus(
    agentDir,
    async () => true,
  );
  assert.equal(successfulRefresh.activeUsable, true);

  const timedOutRefresh = await getVerifiedConfigStatus(
    agentDir,
    () => new Promise(() => {}),
    5,
  );
  assert.equal(timedOutRefresh.activeUsable, false);
  assert.match(timedOutRefresh.activeIssue ?? "", /verified in time/);
});

test("OAuth provider keeps the exact user-saved model list across normal reads", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  writeFileSync(
    join(agentDir, "auth.json"),
    JSON.stringify({
      xai: {
        type: "oauth",
        access: "test",
        refresh: "test",
        expires: Date.now() + 60 * 60_000, // Pi 0.84 refreshes under 5 min of validity; keep valid so stubs only serve model lists
      },
    }),
    "utf-8",
  );

  await upsertProvider(agentDir, {
    name: "xai",
    baseUrl: "https://api.x.ai/v1",
    api: "openai-responses",
    models: [{ id: "grok-4.6" }],
  });
  assert.deepEqual(
    listProviders(agentDir).find((provider) => provider.name === "xai")?.models.map(
      (model) => model.id,
    ),
    ["grok-4.6"],
  );

  await setActive(agentDir, "xai", "grok-4.6");
  const runtimeConfig = getRuntimeModelConfig(agentDir);
  assert.equal(runtimeConfig.modelId, "grok-4.6");
  const runtime = await ModelRuntime.create({
    authPath: runtimeConfig.authPath,
    modelsPath: runtimeConfig.modelsPath,
  });
  assert.ok(runtime.getModel("xai", "grok-4.6"));
  assert.deepEqual(
    JSON.parse(readFileSync(join(agentDir, "models.json"), "utf-8")).providers.xai.models.map(
      (model: { id: string }) => model.id,
    ),
    ["grok-4.6"],
  );
});

test("xAI OAuth Fetch keeps remote models absent from the bundled catalog", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  writeFileSync(
    join(agentDir, "auth.json"),
    JSON.stringify({
      xai: {
        type: "oauth",
        access: "test",
        refresh: "test",
        expires: Date.now() + 60 * 60_000, // Pi 0.84 refreshes under 5 min of validity; keep valid so stubs only serve model lists
      },
    }),
    "utf-8",
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [{ id: "grok-4.6" }] }), { status: 200 });
  try {
    assert.deepEqual(
      (await fetchProviderModels(agentDir, "xai")).map((model) => model.id),
      ["grok-4.6"],
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("local config refuses to activate a keyless provider", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  await
  upsertProvider(agentDir, {
    name: "opencode-go",
    models: [{ id: "mimo-v2.5-pro" }],
  });

  await assert.rejects(
    () => setActive(agentDir, "opencode-go", "mimo-v2.5-pro"),
    /needs a saved API key or env-var key/,
  );
  const status = getConfigStatus(agentDir);
  assert.equal(status.anyUsable, false);
  assert.equal(status.activeUsable, false);
});

test("local config preserves uncredentialed custom model lists", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  await
  upsertProvider(
    agentDir,
    {
      name: "mmx-test",
      baseUrl: "https://api.minimaxi.com/anthropic/v1",
      api: "anthropic-messages",
      apiKey: "sk-test",
      models: [{ id: "MiniMax-M3" }],
    },
    { keyStorage: "literal" },
  );
  const modelsPath = join(agentDir, "models.json");
  const modelsFile = JSON.parse(readFileSync(modelsPath, "utf-8")) as {
    providers: Record<string, unknown>;
  };
  modelsFile.providers.mmx = {
    baseUrl: "https://api.minimaxi.com/anthropic/v1",
    api: "anthropic-messages",
    models: [{ id: "MiniMax-M3" }],
  };
  writeFileSync(modelsPath, `${JSON.stringify(modelsFile, null, 2)}\n`, "utf-8",);
  await setActive(agentDir, "mmx-test", "MiniMax-M3");

  const runtimeConfig = getRuntimeModelConfig(agentDir);
  assert.deepEqual(runtimeConfig, {
    modelProvider: "mmx-test",
    modelId: "MiniMax-M3",
    modelsPath,
    authPath: join(agentDir, "auth.json"),
  });
  const repaired = JSON.parse(readFileSync(modelsPath, "utf-8")) as {
    providers: Record<string, unknown>;
  };
  assert.equal("mmx" in repaired.providers, true);

  const runtime = await ModelRuntime.create({
    authPath: runtimeConfig.authPath,
    modelsPath: runtimeConfig.modelsPath,
  });
  assert.ok(runtime.getModel("mmx-test", "MiniMax-M3"));
});

test("local config normalizes Anthropic-compatible runtime base URLs", async () => {
  const agentDir = mkdtempSync(join(tmpdir(), "alt-theory-pi-config-"));
  await
  upsertProvider(
    agentDir,
    {
      name: "mmx-test",
      baseUrl: "https://api.minimaxi.com/anthropic/v1",
      api: "anthropic-messages",
      apiKey: "sk-test",
      models: [{ id: "MiniMax-M3" }],
    },
    { keyStorage: "literal" },
  );
  await setActive(agentDir, "mmx-test", "MiniMax-M3");

  const modelsPath = join(agentDir, "models.json");
  assert.deepEqual(getRuntimeModelConfig(agentDir), {
    modelProvider: "mmx-test",
    modelId: "MiniMax-M3",
    modelsPath,
    authPath: join(agentDir, "auth.json"),
  });
  const modelsFile = JSON.parse(readFileSync(modelsPath, "utf-8")) as {
    providers: Record<string, { baseUrl?: string }>;
  };
  assert.equal(
    modelsFile.providers["mmx-test"].baseUrl,
    "https://api.minimaxi.com/anthropic",
  );
});

test("core records resource discovery mode in the assembly manifest", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-resources-"));
  const dirs = createSessionDirs(root);
  const appContextPath = join(root, "ALTTHEORY.md");
  const soulPath = join(root, "soul-latest.md");
  const rolePresets = join(root, "role-presets");
  const kb = join(root, "kb");
  const skillsDir = join(root, "skills");
  const instructionPath = join(root, "study.rules");
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(skillsDir, { recursive: true });
  writeFileSync(appContextPath, "Test app context", "utf-8");
  writeFileSync(soulPath, "Test soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);
  writeFileSync(
    join(skillsDir, "summary.md"),
    "---\nname: summary-test\ndescription: Test summary skill\n---\nSummarize.",
    "utf-8",
  );
  writeFileSync(instructionPath, "Do not overextend.", "utf-8");

  const result = await createAltTheorySession({
    ...dirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
    resourceDiscovery: "internal",
    skillsDir,
    customInstructionPath: instructionPath,
    customInstructionRef: "study.rules",
  });

  try {
    assert.deepEqual(result.manifest.resourceDiscovery, {
      mode: "internal",
      skillsDir: resolve(skillsDir),
    });
    assert.equal(result.manifest.customInstruction.ref, "study.rules");
    assert.match(result.manifest.customInstruction.sha256 ?? "", /^[a-f0-9]{64}$/,);
    assert.deepEqual(
      result.manifest.skills.map((skill) => skill.name),
      ["summary-test"],
    );
    assert.match(result.session.systemPrompt, /Do not overextend/);
    assert.match(result.session.systemPrompt, /summary-test/);
    const manifest = JSON.parse(
      readFileSync(join(dirs.recordsDir, "assembly-manifest.json"), "utf-8"),
    );
    assert.deepEqual(manifest.resourceDiscovery, {
      mode: "internal",
      skillsDir: resolve(skillsDir),
    });
  } finally {
    result.session.dispose();
  }
});

test("read-only keeps the Work prompt, adds its permission note, and drops the shell", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-prompt-mode-"));
  const dirs = createSessionDirs(root);
  const appContextPath = join(root, "ALTTHEORY.md");
  const soulPath = join(root, "soul-latest.md");
  const rolePresets = join(root, "role-presets");
  const kb = join(root, "kb");
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  writeFileSync(appContextPath, "Test app context", "utf-8");
  writeFileSync(soulPath, "Test soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);

  const result = await createAltTheorySession({
    ...dirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
    altMode: "read-only",
    resourceDiscovery: "clean",
  });

  try {
    const prompt = result.session.systemPrompt;
    assert.match(prompt, /Alt Theory Application Context/);
    assert.match(prompt, /Test app context/);
    assert.match(prompt, /Soul/);
    assert.match(prompt, /Role/);
    assert.match(prompt, /Alt Theory governs from here/);
    assert.match(prompt, /Permission: Read-only/);
    assert.deepEqual(
      result.session.getActiveToolNames().filter((name) => ["bash", "edit", "write"].includes(name)).sort(),
      ["edit", "write"],
    );
    assert.equal(result.manifest.altMode, "read-only");
    await result.setAltMode("work");
    assert.ok(result.session.getActiveToolNames().includes("bash"));
    assert.doesNotMatch(result.session.systemPrompt, /Permission: Read-only/);
  } finally {
    result.session.dispose();
  }
});

test("core allows no soul and no role prompt layers", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-no-soul-role-"));
  const dirs = createSessionDirs(root);
  const appContextPath = join(root, "ALTTHEORY.md");
  const kb = join(root, "kb");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  writeFileSync(appContextPath, "No optional layers app context", "utf-8");

  const result = await createAltTheorySession({
    ...dirs,
    appContextPath,
    soulPath: null,
    soulSlug: null,
    rolePresetPath: null,
    rolePresetSlug: null,
    kbDir: kb,
    kbDomain: "ep-core",
    resourceDiscovery: "clean",
  });

  try {
    const prompt = result.session.systemPrompt;
    assert.match(prompt, /Alt Theory Application Context/);
    assert.doesNotMatch(prompt, /## Soul/);
    assert.doesNotMatch(prompt, /## Role/);
    assert.equal(result.manifest.soul.slug, null);
    assert.equal(result.manifest.soul.path, null);
    assert.equal(result.manifest.rolePreset.slug, null);
    assert.equal(result.manifest.rolePreset.path, null);
  } finally {
    result.session.dispose();
  }
});

test("openAltTheorySession opens existing JSONL and reports runtime drift", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-open-existing-"));
  const dataDir = join(root, "data");
  const rolePresets = join(root, "role-presets");
  const kb = join(root, "kb");
  const appContextPath = join(root, "ALTTHEORY.md");
  const soulPath = join(root, "soul-latest.md");
  const modelsPath = join(root, "models.json");

  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  writeFileSync(appContextPath, "Open existing app context", "utf-8");
  writeFileSync(soulPath, "Open existing soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);
  writeFileSync(join(rolePresets, "alternate.md"), "Alternate role", "utf-8");
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        "test-provider": {
          baseUrl: "https://example.invalid/anthropic",
          api: "anthropic-messages",
          apiKey: "TEST_PROVIDER_API_KEY",
          models: [
            {
              id: "test-model",
              reasoning: false,
              input: ["text"],
              contextWindow: 4096,
              maxTokens: 1024,
              cost: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
              },
            },
          ],
        },
      },
    }),
    "utf-8",
  );

  const dirs = createSessionDirs(dataDir, "session-open-existing");
  const fresh = await createAltTheorySession({
    ...dirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
    modelsPath,
    modelProvider: "test-provider",
    modelId: "test-model",
    runtimeApiKey: "runtime-only-test-key",
  });

  const sessionFile = fresh.session.sessionFile;
  assert.ok(sessionFile);
  try {
    fresh.session.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "existing session context" }],
      api: "openai-completions",
      provider: "test-provider",
      model: "test-model",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
        },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    });
  } finally {
    fresh.session.dispose();
  }

  const manifestPath = join(dirs.recordsDir, "assembly-manifest.json");
  const originalManifestText = readFileSync(manifestPath, "utf-8");
  const originalManifest = JSON.parse(originalManifestText);
  const sessionRootEntriesBefore = readdirSync(join(dataDir, "sessions"));

  const opened = await openAltTheorySession({
    ...dirs,
    sessionFile,
    originalManifest,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "alternate.md"),
    rolePresetSlug: "alternate",
    kbDir: kb,
    kbDomain: "all",
    modelsPath,
    modelProvider: "test-provider",
    modelId: "test-model",
    runtimeApiKey: "runtime-only-test-key",
  });

  try {
    assert.equal(opened.session.sessionId, "session-open-existing");
    const context = opened.session.sessionManager.buildSessionContext();
    assert.equal(
      context.messages.at(-1)?.content?.[0]?.text,
      "existing session context",
    );
    assert.equal(opened.manifest.openedFrom, "existing");
    assert.equal(opened.manifest.rolePreset.slug, "alternate");
    assert.equal(opened.manifest.kb.domain, "all");
    assert.ok(
      opened.resumeWarnings.some((warning) =>
        warning.includes("role preset differs"),
      ),
    );
    assert.ok(
      opened.resumeWarnings.some((warning) =>
        warning.includes("KB domain differs"),
      ),
    );
    assert.equal(readFileSync(manifestPath, "utf-8"), originalManifestText);
    const resumeManifest = JSON.parse(
      readFileSync(join(dirs.recordsDir, "resume-manifest.json"), "utf-8"),
    );
    assert.equal(resumeManifest.openedFrom, "existing");
    assert.equal(resumeManifest.resumedFrom.rolePresetSlug, "role-conceptual-theory-companion-latest",);
    assert.deepEqual(
      readdirSync(join(dataDir, "sessions")),
      sessionRootEntriesBefore,
    );
  } finally {
    opened.session.dispose();
  }
});

test("buildSessionMetrics combines counters with Pi-native statistics", () => {
  const metrics = buildSessionMetrics(
    {
      getSessionStats: () => ({
        sessionFile: "session.jsonl",
        sessionId: "session-test",
        userMessages: 1,
        assistantMessages: 1,
        toolCalls: 2,
        toolResults: 2,
        totalMessages: 4,
        tokens: {
          input: 10,
          output: 5,
          cacheRead: 3,
          cacheWrite: 2,
          total: 20,
        },
        cost: 0.01,
        contextUsage: {
          tokens: 20,
          contextWindow: 100,
          percent: 20,
        },
      }),
    },
    { turnCount: 1, toolCallCount: 2, messageCount: 1 },
  );

  assert.equal(metrics.turnCount, 1);
  assert.equal(metrics.tokens.total, 20);
  assert.equal(metrics.contextUsage?.percent, 20);

  const root = mkdtempSync(join(tmpdir(), "alt-theory-metrics-"));
  const recordsDir = join(root, "records");
  const path = persistSessionMetrics(recordsDir, metrics);
  assert.equal(path, resolve(recordsDir, "session-metrics.json"));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf-8")), metrics);
});

test("session events are append-only structured records without message bodies", () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-events-"));
  appendSessionEvent(root, {
    sessionId: "session-test",
    type: "session_created",
    details: { rolePresetSlug: "role-conceptual-theory-companion-latest" },
  });
  appendSessionEvent(root, {
    sessionId: "session-test",
    type: "kb_selected",
    details: { kbDomain: "ep-core" },
  });

  const raw = readFileSync(join(root, "session-events.jsonl"), "utf-8");
  const events = raw
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.map((event) => event.type),
    ["session_created", "kb_selected"],
  );
  assert.equal(raw.includes("message"), false);
  assert.ok(events.every((event) => event.eventId && event.timestamp));
});

test("session catalog and detail expose complete and incomplete sessions", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-session-catalog-"));
  const dataDir = join(root, "data");
  const assetRoot = join(root, "assets");
  const rolePresets = join(assetRoot, "role-presets");
  const kb = join(assetRoot, "kb");
  const appContextPath = join(assetRoot, "ALTTHEORY.md");
  const soulPath = join(assetRoot, "soul-latest.md");
  const modelsPath = join(root, "models.json");

  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  writeFileSync(appContextPath, "Catalog test app context", "utf-8");
  writeFileSync(soulPath, "Catalog test soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        "test-provider": {
          baseUrl: "https://example.invalid/anthropic",
          api: "anthropic-messages",
          apiKey: "TEST_PROVIDER_API_KEY",
          models: [
            {
              id: "test-model",
              reasoning: false,
              input: ["text"],
              contextWindow: 4096,
              maxTokens: 1024,
              cost: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
              },
            },
          ],
        },
      },
    }),
    "utf-8",
  );

  const completeDirs = createSessionDirs(dataDir, "session-complete");
  const complete = await createAltTheorySession({
    ...completeDirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
    modelsPath,
    modelProvider: "test-provider",
    modelId: "test-model",
    runtimeApiKey: "runtime-only-test-key",
  });
  try {
    complete.session.sessionManager.appendMessage({
      role: "user",
      content: [{ type: "text", text: "catalog preview text" }],
      timestamp: Date.now(),
    });
    complete.session.sessionManager.appendMessage({
      role: "assistant",
      content: [{ type: "text", text: "catalog preview text" }],
      api: "openai-completions",
      provider: "test-provider",
      model: "test-model",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    });
    persistSessionMetrics(completeDirs.recordsDir, {
      turnCount: 1,
      toolCallCount: 0,
      messageCount: 1,
      tokens: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
      },
      cost: 0,
      contextUsage: null,
    });
    appendSessionEvent(completeDirs.recordsDir, {
      sessionId: "session-complete",
      type: "session_created",
      details: { kbDomain: "ep-core" },
    });
  } finally {
    complete.session.dispose();
  }

  mkdirSync(join(dataDir, "sessions", "session-incomplete"), {
    recursive: true,
  });
  const emptyV4Dirs = createSessionDirs(dataDir, "session-v4-empty");
  const emptyV4 = await createAltTheorySession({
    ...emptyV4Dirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
    modelsPath,
    modelProvider: "test-provider",
    modelId: "test-model",
    runtimeApiKey: "runtime-only-test-key",
  });
  try {
    writeFoundationRecords({
      sessionRoot: emptyV4Dirs.sessionRoot,
      recordsDir: emptyV4Dirs.recordsDir,
      manifest: emptyV4.manifest,
    });
  } finally {
    emptyV4.session.dispose();
  }
  writeFileSync(
    join(completeDirs.recordsDir, "discussion-summary.md"),
    "# Summary\n",
    "utf-8",
  );
  writeFileSync(
    join(completeDirs.writeDir, "workspace-note.txt"),
    "workspace note",
    "utf-8",
  );

  const summaries = listSessionSummaries(dataDir).sessions;
  const completeSummary = summaries.find(
    (session) => session.sessionId === "session-complete",
  );
  const incompleteSummary = summaries.find(
    (session) => session.sessionId === "session-incomplete",
  );
  const emptyV4Summary = summaries.find(
    (session) => session.sessionId === "session-v4-empty",
  );
  assert.equal(completeSummary?.status, "available");
  assert.equal(completeSummary?.rolePresetSlug, "role-conceptual-theory-companion-latest",);
  assert.equal(completeSummary?.kbDomain, "ep-core");
  assert.equal(completeSummary?.provider, "test-provider");
  assert.equal(completeSummary?.model, "test-model");
  assert.equal(completeSummary?.messageCount, 1);
  assert.equal(incompleteSummary?.status, "incomplete");
  assert.equal(incompleteSummary?.hasManifest, false);
  assert.equal(incompleteSummary?.hasSessionFile, false);
  assert.equal(emptyV4Summary, undefined);
  assert.equal(
    getSessionRootForRequest(dataDir, ".bad").status,
    "invalid"
  );

  const directDetail = readSessionDetail(dataDir, "session-complete");
  assert.equal((directDetail?.pi.entryCount ?? 0) > 0, true);
  assert.equal(directDetail?.pi.contextMessageCount, 2);
  assert.equal(
    directDetail?.transcriptPreview.at(-1)?.text,
    "catalog preview text",
  );
  assert.equal(directDetail?.events.count, 1);
  const directFiles = listSessionTextFiles(dataDir, "session-complete").files;
  assert.ok(
    directFiles.some(
      (file) => file.root === "records" && file.path === "discussion-summary.md",
    ),
  );
  assert.equal(
    readSessionTextFile(
      dataDir,
      "session-complete",
      "workspace",
      "workspace-note.txt",
    ).content,
    "workspace note",
  );
  assert.equal(
    writeSessionTextFile(
      dataDir,
      "session-complete",
      "records",
      "discussion-summary.md",
      "# Updated\n",
    ).content,
    "# Updated\n",
  );
  assert.throws(
    () =>
      writeSessionTextFile(
        dataDir,
        "session-complete",
        "records",
        "../escape.md",
        "bad",
      ),
    /inside the selected session root/,
  );

  const instance = createAltTheoryServer({
    dataDir,
    appContextPath,
    soulPath,
    rolePresetsDir: rolePresets,
    kbDir: kb,
  });
  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const listResponse = await fetch(`${baseUrl}/api/sessions`);
    const listJson = await listResponse.json();
    assert.equal(listJson.sessions.length >= 2, true);
    assert.ok(
      listJson.sessions.some(
        (session: any) => session.sessionId === "session-complete",
      ),
    );
    assert.equal(
      listJson.sessions.find((session: any) => session.sessionId === "session-complete")?.snippet,
      "catalog preview text",
    );
    const searchResponse = await fetch(`${baseUrl}/api/sessions/search-content?query=preview%20catalog`);
    assert.equal(searchResponse.status, 200);
    assert.ok((await searchResponse.json()).sessionIds.includes("session-complete"));

    const detailResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete`,
    );
    const detailJson = await detailResponse.json();
    assert.equal(detailJson.session.sessionId, "session-complete");
    assert.equal(detailJson.pi.contextMessageCount, 2);
    assert.equal(
      detailJson.transcriptPreview.at(-1).text,
      "catalog preview text",
    );

    const incompleteDetailResponse = await fetch(
      `${baseUrl}/api/sessions/session-incomplete`,
    );
    assert.equal(incompleteDetailResponse.status, 200);
    const incompleteDetailJson = await incompleteDetailResponse.json();
    assert.equal(incompleteDetailJson.session.status, "incomplete");
    assert.equal(incompleteDetailJson.effectiveConfig, null);

    const invalidResponse = await fetch(`${baseUrl}/api/sessions/.bad`);
    assert.equal(invalidResponse.status, 400);

    const missingResponse = await fetch(`${baseUrl}/api/sessions/missing`);
    assert.equal(missingResponse.status, 404);

    const filesResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete/files?root=records`,
    );
    const filesJson = await filesResponse.json();
    assert.ok(
      filesJson.files.some(
        (file: any) => file.path === "discussion-summary.md",
      ),
    );

    const contentResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete/files/content?root=records&path=discussion-summary.md`,
    );
    const contentJson = await contentResponse.json();
    assert.equal(contentJson.content, "# Updated\n");

    const missingContentResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete/files/content?root=records&path=ui-alias.json`,
    );
    assert.equal(missingContentResponse.status, 404);

    const saveResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete/files/content`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          root: "records",
          path: "discussion-summary.md",
          content: "# Saved over REST\n",
        }),
      },
    );
    assert.equal(saveResponse.status, 200);
    assert.equal(
      readFileSync(join(completeDirs.recordsDir, "discussion-summary.md"), "utf-8",),
      "# Saved over REST\n",
    );

    const escapeResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete/files/content`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          root: "records",
          path: "../escape.md",
          content: "bad",
        }),
      },
    );
    assert.equal(escapeResponse.status, 400);

    const deleteResponse = await fetch(
      `${baseUrl}/api/sessions/session-complete`,
      { method: "DELETE" },
    );
    assert.equal(deleteResponse.status, 200);
    const deleteJson = await deleteResponse.json();
    assert.equal(deleteJson.deleted.recordType, "deleted-session");
    assert.equal(existsSync(join(completeDirs.recordsDir, "deleted.json")), true,);

    const listAfterDelete = await fetch(`${baseUrl}/api/sessions`);
    const listAfterDeleteJson = await listAfterDelete.json();
    assert.equal(
      listAfterDeleteJson.sessions.some(
        (session: any) => session.sessionId === "session-complete",
      ),
      false,
    );
    const recoverableDetail = await fetch(
      `${baseUrl}/api/sessions/session-complete`,
    );
    assert.equal(recoverableDetail.status, 200);
    assert.ok((await recoverableDetail.json()).session.deletedAt);
  } finally {
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("a local server serves every conversation, whatever an old header or account file says", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-local-access-"));
  const dataDir = join(root, "data");
  const rolePresets = join(root, "role-presets");
  const souls = join(root, "soul");
  const kb = join(root, "kb");
  const appContextPath = join(root, "ALTTHEORY.md");
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(souls, { recursive: true });
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  writeFileSync(appContextPath, "Local access app context", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8");
  writeFileSync(join(souls, "soul-latest.md"), "Latest soul", "utf-8");
  // A data folder once used by the hosted study: an account store and a
  // header owned by someone else, marked private with a past expiry.
  mkdirSync(join(dataDir, "accounts"), { recursive: true });
  writeFileSync(join(dataDir, "accounts", "accounts.json"), JSON.stringify({ schemaVersion: 1, accounts: [] }));
  const service = new SessionService({
    dataDir,
    assetPaths: {
      rootDir: root,
      appContextPath,
      instructionsDir: join(root, "instructions"),
      skillsDir: join(root, "skills"),
      soulDir: souls,
      soulPath: join(souls, "soul-latest.md"),
      rolePresetsDir: rolePresets,
      kbDir: kb,
      piPromptTemplatesDir: resolve("agent-assets", "prompts", "pi"),
      modelsPath: null,
    },
    kbDir: kb,
    rolePresetsDir: rolePresets,
    soulDir: souls,
    legacySoulPath: join(souls, "soul-latest.md"),
    resourceDiscovery: "clean",
    instructionsDir: join(root, "instructions"),
    runLabel: null,
    testBatch: null,
  });
  const created = await service.createSession({
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDomain: "ep-core",
    soulSlug: "soul-latest",
  });
  const recordsDir = service.getManifest(created.sessionId).recordsDir;
  const workspacePath = service.getManifest(created.sessionId).sessionCwd;
  writeFileSync(join(workspacePath, "note.md"), "workspace note", "utf-8");
  persistSessionMetrics(recordsDir, {
    turnCount: 1,
    toolCallCount: 0,
    messageCount: 1,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    cost: 0,
    contextUsage: null,
  });
  await service.disposeAll();
  const headerPath = join(recordsDir, "session.json");
  writeFileSync(headerPath, JSON.stringify({
    ...JSON.parse(readFileSync(headerPath, "utf-8")),
    ownerAccountId: "p02",
    visibility: "private",
    retentionDueAt: "2026-01-01T00:00:00.000Z",
  }));

  const instance = createAltTheoryServer({ dataDir, appContextPath, soulDir: souls, rolePresetsDir: rolePresets, kbDir: kb });
  await new Promise<void>((resolveListen) => instance.httpServer.listen(0, "127.0.0.1", resolveListen));
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let ws: WebSocket | null = null;
  try {
    const list = await (await fetch(`${baseUrl}/api/sessions`)).json();
    assert.ok(list.sessions.some((session: { sessionId: string }) => session.sessionId === created.sessionId));
    assert.equal((await fetch(`${baseUrl}/api/sessions/${created.sessionId}`)).status, 200);
    const upload = new FormData();
    upload.append("file", new Blob(["local reference"], { type: "text/plain" }), "reference.txt");
    const uploaded = await fetch(`${baseUrl}/api/sessions/${created.sessionId}/files/upload`, { method: "POST", body: upload });
    assert.equal(uploaded.status, 200);
    // Nothing sweeps it: the old expiry means nothing any more.
    assert.ok(existsSync(headerPath));

    // Workspace file routes: download, traversal refused, delete.
    const download = await fetch(`${baseUrl}/api/sessions/${created.sessionId}/files/download?root=workspace&path=note.md`);
    assert.equal(download.status, 200);
    assert.equal(await download.text(), "workspace note");
    const nonUtf8 = Buffer.from([65, 0xe9, 66]);
    writeFileSync(join(workspacePath, "note.md"), nonUtf8);
    const legacyDownload = await fetch(`${baseUrl}/api/sessions/${created.sessionId}/files/download?root=workspace&path=note.md`);
    assert.equal(legacyDownload.status, 200);
    assert.equal(await legacyDownload.text(), "A\uFFFDB");
    const traversal = await fetch(`${baseUrl}/api/sessions/${created.sessionId}/files/download?root=workspace&path=../session.json`);
    assert.equal(traversal.status, 400);
    const removed = await fetch(`${baseUrl}/api/sessions/${created.sessionId}/files/content?root=workspace&path=note.md`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.equal(existsSync(join(workspacePath, "note.md")), false);

    // A conversation in Trash cannot be opened over the socket.
    assert.equal((await fetch(`${baseUrl}/api/sessions/${created.sessionId}`, { method: "DELETE" })).status, 200);
    ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
    const refused = new Promise<any>((resolveMessage) => {
      ws!.on("message", (data) => {
        const message = JSON.parse(data.toString());
        if (message.type === "error") resolveMessage(message);
      });
    });
    await new Promise((resolveOpen) => ws!.once("open", resolveOpen));
    ws.send(JSON.stringify({ type: "open_session", payload: { sessionId: created.sessionId } }));
    assert.match((await refused).payload.failure.message, /Conversation is in Trash/);
  } finally {
    ws?.close();
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("WebSocket open_session and side-chat placement preserve the intended center state", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-ws-open-session-"));
  const dataDir = join(root, "data");
  const rolePresets = join(root, "role-presets");
  const kb = join(root, "kb");
  const appContextPath = join(root, "ALTTHEORY.md");
  const soulPath = join(root, "soul-latest.md");

  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  writeFileSync(appContextPath, "WS open app context", "utf-8");
  writeFileSync(soulPath, "WS open soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);
  writeFileSync(join(rolePresets, "role-agent-designer.md"), "Agent Designer role", "utf-8");

  const existingDirs = createSessionDirs(dataDir, "session-ws-open");
  const existing = await createAltTheorySession({
    ...existingDirs,
    appContextPath,
    soulPath,
    rolePresetPath: join(rolePresets, "role-conceptual-theory-companion-latest.md",),
    rolePresetSlug: "role-conceptual-theory-companion-latest",
    kbDir: kb,
    kbDomain: "ep-core",
  });
  try {
    existing.session.sessionManager.appendMessage({
      role: "user",
      content: [
        {
          type: "text",
          text: "[Context: Search in /tmp/kb/ep-core/ unless user says otherwise.]\nhello before resume",
        },
      ],
      timestamp: Date.now(),
    });
    existing.session.sessionManager.appendMessage({
      role: "tool",
      content: [{ type: "text", text: "large tool output should not render" }],
      timestamp: Date.now(),
    } as any);
    existing.session.sessionManager.appendMessage({
      role: "assistant",
      content: [
        { type: "thinking", thinking: "resume hidden reasoning" },
        { type: "text", text: "websocket existing context" },
      ],
      api: "openai-completions",
      provider: "test",
      model: "test",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
        },
      },
      stopReason: "stop",
      timestamp: Date.now(),
    });
    persistSessionMetrics(existingDirs.recordsDir, {
      turnCount: 1,
      toolCallCount: 0,
      messageCount: 2,
      tokens: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
      },
      cost: 0,
      contextUsage: null,
    });
  } finally {
    existing.session.dispose();
  }

  const instance = createAltTheoryServer({
    dataDir,
    appContextPath,
    soulPath,
    rolePresetsDir: rolePresets,
    kbDir: kb,
  });
  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");

  function waitForType(ws: WebSocket, type: string): Promise<any> {
    return new Promise((resolveMessage, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${type}`)),
        10_000,
      );
      const listener = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString());
        if (message.type === type) {
          clearTimeout(timer);
          ws.off("message", listener);
          resolveMessage(message);
        }
      };
      ws.on("message", listener);
    });
  }

  const ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
  const initialDraftPromise = waitForType(ws, "session_draft");

  try {
    const initialDraft = await initialDraftPromise;
    assert.equal(initialDraft.payload.status, "draft");
    assert.equal(initialDraft.payload.rolePresetSlug, "role-conceptual-theory-companion-latest",);
    assert.equal(initialDraft.payload.currentDomain, "none");
    const sessionRootsAfterConnect = readdirSync(join(dataDir, "sessions"));
    assert.deepEqual(sessionRootsAfterConnect, ["session-ws-open"]);

    const missingErrorPromise = waitForType(ws, "error");
    ws.send(
      JSON.stringify({
        type: "open_session",
        payload: { sessionId: "missing-session" },
      }),
    );
    const missingError = await missingErrorPromise;
    assert.match(missingError.payload.failure.message, /Unknown session id/);

    const stillCurrentPromise = waitForType(ws, "session_draft");
    ws.send(JSON.stringify({ type: "get_session_metadata" }));
    const stillCurrent = await stillCurrentPromise;
    assert.equal(stillCurrent.payload.status, "draft");

    const openedPromise = waitForType(ws, "session_opened");
    const transcriptPromise = waitForType(ws, "session_transcript");
    const metadataPromise = waitForType(ws, "session_metadata");
    const metricsPromise = waitForType(ws, "session_metrics");
    ws.send(
      JSON.stringify({
        type: "open_session",
        payload: { sessionId: "session-ws-open" },
      }),
    );
    const opened = await openedPromise;
    const transcript = await transcriptPromise;
    const metadata = await metadataPromise;
    const metrics = await metricsPromise;

    assert.equal(opened.payload.sessionId, "session-ws-open");
    assert.equal(opened.payload.openedFrom, "existing");
    assert.equal(metadata.payload.sessionId, "session-ws-open");
    assert.equal(metadata.payload.openedFrom, "existing");
    assert.deepEqual(
      transcript.payload.messages.map((message: any) => ({
        role: message.role,
        text: message.text,
        toolType: message.toolType,
      })),
      [
        { role: "user", text: "hello before resume", toolType: undefined },
        {
          role: "tool",
          text: "large tool output should not render",
          toolType: "result",
        },
        {
          role: "assistant",
          text: "websocket existing context",
          toolType: undefined,
        },
      ],
    );
    assert.equal(
      transcript.payload.messages.find((message: any) => message.role === "tool",)
        ?.toolType,
      "result",
    );
    assert.equal(
      transcript.payload.messages.find((message: any) => message.role === "assistant",)
        ?.thinking,
      "resume hidden reasoning",
    );
    assert.equal(metrics.payload.messageCount, 2);
    assert.deepEqual(
      readdirSync(join(dataDir, "sessions")).sort(),
      sessionRootsAfterConnect.sort(),
    );

    const eventTypes = readFileSync(
      join(existingDirs.recordsDir, "session-events.jsonl"),
      "utf-8",
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).type);
    assert.ok(eventTypes.includes("session_opened_existing"));
    assert.ok(eventTypes.includes("session_resumed"));

    const childCreatedPromise = waitForType(ws, "related_session_created");
    ws.send(
      JSON.stringify({
        type: "create_related_session",
        payload: { purpose: "side" },
      }),
    );
    const childCreated = await childCreatedPromise;
    assert.equal(childCreated.payload.purpose, "side");
    const childHeader = JSON.parse(
      readFileSync(
        join(
          dataDir,
          "sessions",
          childCreated.payload.sessionId,
          "records",
          "session.json",
        ),
        "utf-8",
      ),
    );
    assert.deepEqual(childHeader.forkedFrom, {
      sessionId: "session-ws-open",
      purpose: "side",
    });

    const advisorCreatedPromise = waitForType(ws, "related_session_created");
    ws.send(JSON.stringify({ type: "create_related_session", payload: { purpose: "advisor" } }));
    const advisorCreated = await advisorCreatedPromise;
    assert.equal(advisorCreated.payload.purpose, "advisor");
    const advisorHeader = JSON.parse(readFileSync(
      join(dataDir, "sessions", advisorCreated.payload.sessionId, "records", "session.json"), "utf-8"));
    assert.deepEqual(advisorHeader.forkedFrom, { sessionId: "session-ws-open", purpose: "advisor" });

    // Creating the child does not move the socket away from its parent.
    const parentUpdated = waitForType(ws, "session_updated");
    ws.send(JSON.stringify({ type: "set_full_access", payload: { enabled: false } }));
    assert.equal((await parentUpdated).payload.sessionId, "session-ws-open");
  } finally {
    ws.close();
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("every socket on a conversation keeps its events after an idle instance swap", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-ws-two-sockets-"));
  const rolePresets = join(root, "role-presets");
  const kb = join(root, "kb");
  const appContextPath = join(root, "ALTTHEORY.md");
  const soulPath = join(root, "soul-latest.md");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  writeFileSync(appContextPath, "Two sockets app context", "utf-8");
  writeFileSync(soulPath, "Two sockets soul", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Role", "utf-8");
  writeFileSync(join(rolePresets, "alternate.md"), "Alternate role", "utf-8");
  // Hermetic: no model configured, nothing read from the machine's Pi agent dir.
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(root, "pi-agent");
  mkdirSync(join(root, "pi-agent"), { recursive: true });
  const instance = createAltTheoryServer({
    dataDir: join(root, "data"),
    appContextPath,
    soulPath,
    rolePresetsDir: rolePresets,
    kbDir: kb,
  });
  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");

  function waitFor(ws: WebSocket, match: (message: any) => boolean): Promise<any> {
    return new Promise((resolveMessage, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out")), 10_000);
      const listener = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString());
        if (match(message)) {
          clearTimeout(timer);
          ws.off("message", listener);
          resolveMessage(message);
        }
      };
      ws.on("message", listener);
    });
  }

  const ws1 = new WebSocket(`ws://127.0.0.1:${address.port}`);
  const ws2 = new WebSocket(`ws://127.0.0.1:${address.port}`);
  try {
    await Promise.all([
      waitFor(ws1, (m) => m.type === "session_draft"),
      waitFor(ws2, (m) => m.type === "session_draft"),
    ]);
    // Seed an ordinary conversation without invoking a model.
    const setup = new SessionService({
      ...instance.config,
      legacySoulPath: soulPath,
    });
    const seeded = await setup.createSession({
      rolePresetSlug: "role-conceptual-theory-companion-latest",
      kbDomain: "ep-core", soulSlug: "soul-latest",
    });
    const sessionId = seeded.sessionId;
    // Pi flushes a new session file after the first assistant entry.
    (setup as any).sessions.get(sessionId).session.sessionManager.appendMessage({
      role: "assistant", content: [{ type: "text", text: "fixture" }],
      api: "openai-completions", provider: "test", model: "test",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: "stop", timestamp: Date.now(),
    });
    await setup.disposeAll();
    const created = waitFor(ws1, (m) => m.type === "session_opened");
    ws1.send(JSON.stringify({ type: "open_session", payload: { sessionId } }));
    await created;
    const opened2 = waitFor(ws2, (m) => m.type === "session_opened");
    ws2.send(JSON.stringify({ type: "open_session", payload: { sessionId } }));
    await opened2;

    // The idle switch replaces the instance; the other socket hears it
    // without re-attaching (D6: it used to stay on the disposed instance).
    const switched2 = waitFor(
      ws2,
      (m) => m.type === "session_updated" && m.payload.rolePresetSlug === "alternate",
    );
    ws1.send(
      JSON.stringify({ type: "switch_role_preset", payload: { rolePresetSlug: "alternate" } }),
    );
    await switched2;
    // Later events of the replacement reach both sockets as well.
    const running1 = waitFor(ws1, (m) => m.type === "session_updated" && m.payload.status === "running");
    const running2 = waitFor(ws2, (m) => m.type === "session_updated" && m.payload.status === "running");
    const compacted = waitFor(ws2, (m) => m.type === "extension_notice");
    ws2.send(JSON.stringify({ type: "compact" }));
    await Promise.all([running1, running2, compacted]);

    // Request receipts: each id is answered exactly once, accepted or refused.
    const answers: any[] = [];
    ws1.on("message", (data) => {
      const message = JSON.parse(data.toString());
      const id = message.payload?.requestId;
      if (typeof id === "string" && id.startsWith("r-")) answers.push(message);
    });
    const sendRequest = (id: string, body: object) =>
      ws1.send(JSON.stringify({ ...body, requestId: id }));
    const openedAgain = waitFor(ws1, (m) => m.type === "request_done" && m.payload.requestId === "r-open");
    sendRequest("r-open", { type: "open_session", payload: { sessionId } });
    await openedAgain;
    sendRequest("r-missing", { type: "open_session", payload: { sessionId: "missing" } });
    const switched = waitFor(ws1, (m) => m.payload?.requestId === "r-role");
    sendRequest("r-role", { type: "switch_role_preset", payload: { rolePresetSlug: null } });
    const compactEnded = waitFor(ws1, (m) => m.type === "extension_notice");
    sendRequest("r-compact", { type: "compact" });
    await compactEnded;
    // Nothing to retry: refused before a run starts.
    sendRequest("r-retry", { type: "retry_latest" });
    await waitFor(ws1, (m) => m.payload?.requestId === "r-retry");
    await switched;
    const byId = new Map<string, string[]>();
    for (const answer of answers) {
      byId.set(answer.payload.requestId, [...(byId.get(answer.payload.requestId) ?? []), answer.type]);
    }
    assert.deepEqual(Object.fromEntries(byId), {
      "r-open": ["request_done"],
      "r-missing": ["error"],
      "r-role": ["request_done"],
      "r-compact": ["request_done"],
      "r-retry": ["error"],
    });
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    ws1.close();
    ws2.close();
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("REST discovery lists assets; a connection holds no draft and greets with the defaults", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-server-"));
  const rolePresets = join(root, "role-presets");
  const souls = join(root, "soul");
  const kb = join(root, "kb");
  const instructions = join(root, "instructions");
  const skills = join(root, "skills");
  const appContextPath = join(root, "ALTTHEORY.md");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  writeFileSync(join(kb, "ep-core", "at-kb.md"), "# card without frontmatter", "utf-8");
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(souls, { recursive: true });
  mkdirSync(instructions, { recursive: true });
  mkdirSync(skills, { recursive: true });
  writeFileSync(appContextPath, "Test app context", "utf-8");
  writeFileSync(join(souls, "soul-latest.md"), "Latest soul", "utf-8");
  writeFileSync(join(souls, "soul-test.md"), "Test soul", "utf-8");
  writeFileSync(
    join(rolePresets, "role-conceptual-theory-companion-latest.md"),
    "Conceptual theory role",
    "utf-8",
  );
  writeFileSync(
    join(rolePresets, "alternate.md"),
    "Alternate role",
    "utf-8"
  );
  writeFileSync(join(instructions, "default.md"), "Default instruction.", "utf-8",);
  writeFileSync(join(instructions, "study.rules"), "Stay bounded.", "utf-8");
  writeFileSync(
    join(skills, "summary.md"),
    "---\nname: at-conversation-summary\ndescription: Summary\n---\nSummarize.",
    "utf-8",
  );

  const instance = createAltTheoryServer({
    dataDir: join(root, "data"),
    appContextPath,
    soulDir: souls,
    rolePresetsDir: rolePresets,
    kbDir: kb,
    instructionsDir: instructions,
    skillsDir: skills,
    resourceDiscovery: "internal",
  });

  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  function waitForType(ws: WebSocket, type: string): Promise<any> {
    return new Promise((resolveMessage, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${type}`)),
        10_000,
      );
      const listener = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString());
        if (message.type === type) {
          clearTimeout(timer);
          ws.off("message", listener);
          resolveMessage(message);
        }
      };
      ws.on("message", listener);
    });
  }

  const ws1 = new WebSocket(`ws://127.0.0.1:${address.port}`);
  const ws2 = new WebSocket(`ws://127.0.0.1:${address.port}`);
  const draft1Promise = waitForType(ws1, "session_draft");
  const draft2Promise = waitForType(ws2, "session_draft");

  try {
    const rolePresetsResponse = await fetch(`${baseUrl}/api/role-presets`);
    assert.deepEqual(await rolePresetsResponse.json(), {
      rolePresets: [
        { slug: "alternate", displayName: "Alternate", path: join(rolePresets, "alternate.md") },
        { slug: "role-conceptual-theory-companion-latest", displayName: "Role Conceptual Theory Companion Latest",
          path: join(rolePresets, "role-conceptual-theory-companion-latest.md") },
      ],
    });
    const soulsResponse = await fetch(`${baseUrl}/api/souls`);
    assert.deepEqual(await soulsResponse.json(), {
      souls: [
        { slug: "soul-latest", displayName: "Soul Latest", path: join(souls, "soul-latest.md") },
        { slug: "soul-test", displayName: "Soul Test", path: join(souls, "soul-test.md") },
      ],
    });
    const domainsResponse = await fetch(`${baseUrl}/api/kb-domains`);
    assert.deepEqual(await domainsResponse.json(), {
      domains: [
        { slug: "none", displayName: "No knowledge base" },
        { slug: "all", displayName: "All" },
        { slug: "ep-core", displayName: "Ep Core" },
      ],
    });
    const instructionsResponse = await fetch(`${baseUrl}/api/instruction-assets`,);
    assert.deepEqual(await instructionsResponse.json(), {
      instructions: [
        {
          ref: "default.md",
          displayName: "default.md",
          size: Buffer.byteLength("Default instruction."),
        },
        {
          ref: "study.rules",
          displayName: "study.rules",
          size: Buffer.byteLength("Stay bounded."),
        },
      ],
    });
    const skillsResponse = await fetch(`${baseUrl}/api/skills`);
    const skillsJson = await skillsResponse.json();
    const bundledSkill = skillsJson.skills.find(
      (skill: { name: string; source: string }) =>
        skill.name === "at-conversation-summary" && skill.source === "alt-theory",
    );
    assert.equal(bundledSkill?.enabled, true);
    const [draft1, draft2] = await Promise.all([
      draft1Promise,
      draft2Promise
    ]);
    assert.equal(draft1.payload.status, "draft");
    assert.equal(draft2.payload.status, "draft");
    assert.equal(draft1.payload.rolePresetSlug, "role-conceptual-theory-companion-latest",);
    assert.equal(draft1.payload.soulSlug, "soul-latest");
    assert.equal(draft1.payload.customInstructionRef, "default.md");
    assert.equal(existsSync(join(root, "data", "sessions")), false);

    // M2: a connection holds no draft. A setting sent before a conversation
    // exists is refused (the client keeps its draft and sends it with the
    // first message), and neither connection's defaults move.
    const refusedPromise = waitForType(ws1, "error");
    ws1.send(
      JSON.stringify({
        type: "switch_role_preset",
        payload: { rolePresetSlug: "alternate" },
      }),
    );
    assert.match((await refusedPromise).payload.failure.message, /materialized session is required/);
    const reopened1Promise = waitForType(ws1, "session_draft");
    ws1.send(JSON.stringify({ type: "new_session" }));
    const reopened1 = await reopened1Promise;
    const ws2DraftPromise = waitForType(ws2, "session_draft");
    ws2.send(JSON.stringify({ type: "get_session_metadata" }));
    const ws2Draft = await ws2DraftPromise;
    for (const draft of [reopened1, ws2Draft]) {
      assert.equal(draft.payload.currentDomain, "none");
      assert.equal(draft.payload.rolePresetSlug, "role-conceptual-theory-companion-latest");
      assert.equal(draft.payload.soulSlug, "soul-latest");
      assert.equal(draft.payload.customInstructionRef, "default.md");
    }
    assert.equal(existsSync(join(root, "data", "sessions")), false);
  } finally {
    ws1.close();
    ws2.close();
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
  assert.equal(existsSync(join(root, "data", "sessions")), false);
});

test("local mode stays usable without a model and refuses only the prompt", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-local-config-"));
  const dataDir = join(root, "data");
  const agentDir = join(root, "pi-agent");
  const rolePresets = join(root, "role-presets");
  const souls = join(root, "soul");
  const kb = join(root, "kb");
  const appContextPath = join(root, "ALTTHEORY.md");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(join(agentDir, "skills", "local-test"), { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(souls, { recursive: true });
  writeFileSync(appContextPath, "Local app context", "utf-8");
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8",);
  writeFileSync(join(souls, "soul-latest.md"), "Latest soul", "utf-8");
  writeFileSync(
    join(agentDir, "skills", "local-test", "SKILL.md"),
    "---\nname: local-test\ndescription: Installed locally\n---\nUse this skill.",
    "utf-8",
  );

  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;

  const instance = createAltTheoryServer({
    dataDir,
    appContextPath,
    soulDir: souls,
    rolePresetsDir: rolePresets,
    kbDir: kb,
  });

  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");

  function waitForType(ws: WebSocket, type: string): Promise<any> {
    return new Promise((resolveMessage, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${type}`)),
        10_000,
      );
      const listener = (data: WebSocket.RawData) => {
        const message = JSON.parse(data.toString());
        if (message.type === type) {
          clearTimeout(timer);
          ws.off("message", listener);
          resolveMessage(message);
        }
      };
      ws.on("message", listener);
    });
  }

  const ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
  try {
    const draft = waitForType(ws, "session_draft");
    const skillsResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/skills`,
    );
    const skillsJson = await skillsResponse.json();
    const localSkill = skillsJson.skills.find(
      (skill: { name: string }) => skill.name === "local-test",
    );
    assert.equal(localSkill?.enabled, true);
    await draft;
    // Refused before a run starts: an error reply, not a run outcome.
    const refused = waitForType(ws, "error");
    ws.send(JSON.stringify({ type: "prompt", payload: "hello" }));
    const message = await refused;
    assert.match(message.payload.failure.message, /No model is selected/);
    assert.equal(existsSync(join(dataDir, "sessions")), true);
  } finally {
    ws.close();
    if (previousAgentDir === undefined) {
      delete process.env.PI_CODING_AGENT_DIR;
    } else {
      process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    }
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("dev-debug composes configured Alt Theory skills with Pi discovery", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-debug-skills-"));
  const dirs = createSessionDirs(root);
  const appContextPath = join(root, "ALTTHEORY.md");
  const kb = join(root, "kb");
  const skillsDir = join(root, "skills");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(skillsDir, { recursive: true });
  writeFileSync(appContextPath, "Debug skill context", "utf-8");
  writeFileSync(
    join(skillsDir, "summary.md"),
    "---\nname: alt-summary\ndescription: Alt summary\n---\nSummarize.",
    "utf-8",
  );

  const result = await createAltTheorySession({
    ...dirs,
    appContextPath,
    kbDir: kb,
    kbDomain: "ep-core",
    resourceDiscovery: "dev-debug",
    skillsDir,
  });
  try {
    assert.deepEqual(
      result.manifest.skills.map((skill) => skill.name),
      ["alt-summary"],
    );
    assert.match(result.session.systemPrompt, /alt-summary/);
  } finally {
    result.session.dispose();
  }
});

test("a new conversation is created from the draft settings its first request carries", async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-ws-draft-create-"));
  const dataDir = join(root, "data");
  const agentDir = join(root, "pi-agent");
  const rolePresets = join(root, "role-presets");
  const souls = join(root, "soul");
  const kb = join(root, "kb");
  const folder = join(root, "project");
  const appContextPath = join(root, "ALTTHEORY.md");
  mkdirSync(join(kb, "ep-core"), { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(rolePresets, { recursive: true });
  mkdirSync(souls, { recursive: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(appContextPath, "Draft create app context", "utf-8");
  writeFileSync(join(folder, "notes.md"), "# Before the first message");
  writeFileSync(join(folder, "report.html"), '<link rel="stylesheet" href="report.css">');
  writeFileSync(join(folder, "report.css"), "body { color: navy; }");
  writeAppSettings(dataDir, {
    ...readAppSettings(dataDir),
    workingFolders: { projects: [{ id: "project", primaryDir: folder, secondaryDirs: [] }], global: [] },
  });
  writeFileSync(join(rolePresets, "role-conceptual-theory-companion-latest.md"), "Conceptual theory role", "utf-8");
  writeFileSync(join(rolePresets, "tutor.md"), "Tutor role", "utf-8");
  writeFileSync(join(souls, "soul-latest.md"), "Latest soul", "utf-8");

  // Local mode with no model: the first prompt creates the conversation,
  // then its run is refused — enough to read what it was created with.
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const instance = createAltTheoryServer({
    dataDir,
    appContextPath,
    soulDir: souls,
    rolePresetsDir: rolePresets,
    kbDir: kb,
  });
  await new Promise<void>((resolveListen) => {
    instance.httpServer.listen(0, "127.0.0.1", resolveListen);
  });
  const address = instance.httpServer.address();
  assert.ok(address && typeof address === "object");

  const ws = new WebSocket(`ws://127.0.0.1:${(address as any).port}`);
  const inbox: any[] = [];
  const waiters: Array<{ match: (message: any) => boolean; resolve: (message: any) => void }> = [];
  ws.on("message", (data) => {
    const message = JSON.parse(data.toString());
    inbox.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  const next = (match: (message: any) => boolean) =>
    new Promise<any>((resolveMessage, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out")), 10_000);
      waiters.push({ match, resolve: (message) => { clearTimeout(timer); resolveMessage(message); } });
    });
  const answer = (requestId: string) =>
    next((message) => message.payload?.requestId === requestId);
  const sessionDirs = () =>
    existsSync(join(dataDir, "sessions")) ? readdirSync(join(dataDir, "sessions")).length : 0;

  try {
    // The greeting is the defaults only; nothing about a draft is held here.
    const greeting = await next((message) => message.type === "session_draft");
    // Default permission (Ask): work without Full Access.
    assert.equal(greeting.payload.mode, "work");
    assert.equal(greeting.payload.fullAccess, false);

    const origin = `http://127.0.0.1:${address.port}`;
    const draftFiles = `${origin}/api/draft/files`;
    const project = new URLSearchParams({ primaryDir: folder });
    const directory = await fetch(`${draftFiles}?${project}&folderId=primary`);
    assert.equal(directory.status, 200);
    assert.ok((await directory.json()).entries.some((entry: { path: string }) => entry.path === "notes.md"));
    const contentUrl = `${draftFiles}/content?${project}&path=primary/notes.md`;
    const loaded = await fetch(contentUrl);
    assert.equal(loaded.status, 200);
    assert.equal((await loaded.json()).content, "# Before the first message");
    const saved = await fetch(`${draftFiles}/content?${project}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root: "working", path: "primary/notes.md", content: "# Edited in the draft" }),
    });
    assert.equal(saved.status, 200);
    const preview = await fetch(`${draftFiles}/preview-url?${project}&path=primary/report.html`);
    assert.equal(preview.status, 200);
    const { url } = await preview.json();
    assert.match(await (await fetch(url)).text(), /report.css/);
    assert.equal(await (await fetch(new URL("report.css", url))).text(), "body { color: navy; }");
    assert.equal(sessionDirs(), 0);

    // describe_draft answers the thinking level for the draft's model.
    const described = next((message) => message.type === "session_draft");
    ws.send(JSON.stringify({
      type: "describe_draft",
      requestId: "describe",
      payload: { modelOverride: { provider: "test", modelId: "test-model", thinkingLevel: "high" } },
    }));
    assert.deepEqual((await described).payload.modelOverride, {
      provider: "test", modelId: "test-model", thinkingLevel: "high",
    });

    // Each invalid setting is refused and leaves no conversation behind.
    for (const [requestId, create, pattern] of [
      ["bad-role", { rolePresetSlug: "no-such-role" }, /Unknown role preset/],
      ["bad-kb", { kbDomain: "no-such-kb" }, /Unknown KB domain/],
      ["bad-folder", { workspacePrimaryDir: join(root, "missing") }, /Main folder does not exist/],
    ] as const) {
      const refused = answer(requestId);
      ws.send(JSON.stringify({ type: "prompt", requestId, payload: "hello", create }));
      const reply = await refused;
      assert.equal(reply.type, "error", requestId);
      assert.match(reply.payload.failure.message, pattern);
      assert.equal(sessionDirs(), 0, `${requestId} left nothing behind`);
    }
    assert.equal(inbox.some((message) => message.type === "session_opened"), false);

    // A valid draft: the conversation starts with every setting it carries.
    const opened = next((message) => message.type === "session_opened");
    const refusedRun = answer("create");
    ws.send(JSON.stringify({
      type: "prompt",
      requestId: "create",
      payload: "hello",
      create: {
        // A draft saved before Understand was retired: reads as work.
        mode: "understand",
        fullAccess: true,
        rolePresetSlug: "tutor",
        kbDomain: "none",
        workspacePrimaryDir: folder,
      },
    }));
    const snapshot = (await opened).payload;
    assert.equal(snapshot.mode, "work");
    assert.equal(snapshot.fullAccess, true);
    assert.equal(snapshot.rolePresetSlug, "tutor");
    assert.equal(snapshot.currentDomain, "none");
    assert.equal(snapshot.workspacePrimaryDir, folder);
    assert.match((await refusedRun).payload.failure.message, /No model is selected/);
    const liveFile = await fetch(`${origin}/api/sessions/${snapshot.sessionId}/files/content?root=working&path=primary/notes.md`);
    assert.equal((await liveFile.json()).content, "# Edited in the draft");

    // The next draft starts from the defaults again: nothing carried over.
    const fresh = answer("new");
    const defaults = next((message) => message.type === "session_draft");
    ws.send(JSON.stringify({ type: "new_session", requestId: "new" }));
    assert.equal((await defaults).payload.mode, "work");
    assert.equal((await fresh).type, "request_done");
  } finally {
    ws.close();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await new Promise<void>((resolveClose) => {
      instance.wss.close(() => {
        instance.httpServer.close(() => resolveClose());
      });
    });
  }
});

test("a local Agent client starts, approves, and reopens the same Alt Theory conversation", { timeout: 25_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-local-agent-"));
  const dataDir = join(root, "data");
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  const secondary = join(root, "secondary");
  mkdirSync(project);
  mkdirSync(secondary);
  writeAppSettings(dataDir, {
    ...readAppSettings(dataDir),
    workingFolders: { global: [], projects: [{ id: "research", name: "Research notes", primaryDir: project, secondaryDirs: [secondary] }] },
  });

  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const { messages, model, tools } = JSON.parse(body);
    const latest = messages.findLast((message: { role: string; content: unknown }) =>
      message.role === "tool" || (message.role === "user" && /write the evidence|short budget|question channel check/.test(JSON.stringify(message.content))));
    const input = JSON.stringify(latest?.content);
    const cut = latest?.role === "user" && input.includes("short budget");
    const questionCall = latest?.role === "user" && input.includes("question channel check") &&
      tools?.some((tool: { function?: { name: string } }) => tool.function?.name === "ask_questions");
    const questionToolResult = latest?.role === "tool" && input.includes("Questions cannot be shown");
    const operation = !cut && !questionCall && !questionToolResult && latest?.role === "user" && tools?.some((tool: { function?: { name: string } }) =>
      tool.function?.name === "write");
    const name = input?.includes("unattended") ? "unattended.md" : "evidence.md";
    const delta = cut ? { role: "assistant", reasoning_content: "Still considering the evidence" } : questionCall ? {
      role: "assistant",
      tool_calls: [{
        index: 0, id: "fixture-question", type: "function",
        function: { name: "ask_questions", arguments: JSON.stringify({ questions: [{ question: "Which route?" }] }) },
      }],
    } : operation ? {
      role: "assistant",
      tool_calls: [{
        index: 0, id: "fixture-write", type: "function",
        function: { name: "write", arguments: JSON.stringify({ path: join(project, name), content: "Evidence." }) },
      }],
    } : { role: "assistant", content: questionToolResult ? "Answered without a card." : input?.includes("summarize instead") ? "Summary only." : "Evidence reviewed." };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: cut ? "length" : questionCall || operation ? "tool_calls" : "stop" },
    ]) {
      res.write("data: " + JSON.stringify({
        id: "fixture", object: "chat.completion.chunk", created: 1, model, choices: [choice],
      }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  const listen = (server: ReturnType<typeof createServer>) =>
    new Promise<number>((resolveListen) => server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      resolveListen(address.port);
    }));
  const close = (server: ReturnType<typeof createServer>) =>
    new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections();
    });

  const providerPort = await listen(provider);
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const previousEnvFixtureKey = process.env.ALT_THEORY_FIXTURE_ENV_KEY;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.ALT_THEORY_FIXTURE_ENV_KEY = "env-fixture-secret";
  const eventsAbort = new AbortController();
  let instance: ReturnType<typeof createAltTheoryServer> | undefined;
  try {
    await upsertProvider(agentDir, {
      name: "local-fixture",
      baseUrl: "http://127.0.0.1:" + providerPort + "/v1",
      api: "openai-completions",
      apiKey: "fixture-key",
      models: [{ id: "fixture-model" }],
    }, { keyStorage: "literal" });
    await upsertProvider(agentDir, {
      name: "env-fixture",
      baseUrl: "http://127.0.0.1:" + providerPort + "/v1",
      api: "openai-completions",
      apiKey: "ALT_THEORY_FIXTURE_ENV_KEY",
      models: [{ id: "env-fixture-model" }],
    }, { keyStorage: "env" });
    await setActive(agentDir, "local-fixture", "fixture-model");
    instance = createAltTheoryServer({ dataDir, localAgentMode: "desktop" });
    const desktopServer = instance.httpServer;
    await assert.rejects(new Promise<void>((resolveListen, rejectListen) => {
      desktopServer.once("error", rejectListen);
      desktopServer.listen(providerPort, "127.0.0.1", resolveListen);
    }), { code: "EADDRINUSE" });
    const port = await listen(instance.httpServer);
    const path = join(dataDir, "instance.json");
    const found = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(found.port, port);
    assert.throws(() => createAltTheoryServer({ dataDir, localAgentMode: "headless" }), /already serves/);

    const base = "http://127.0.0.1:" + found.port;
    const api = base + "/api/external/v1";
    assert.equal((await fetch(api + "/describe")).status, 401);
    assert.equal((await fetch(api + "/describe", { headers: { Authorization: "Bearer incorrect" } })).status, 401);
    const headers = { Authorization: "Bearer " + found.token };
    assert.equal((await fetch(api + "/describe", { headers: { ...headers, Origin: "https://unrelated.example" } })).status, 403);
    const request = (path: string, body?: object, method = "POST") => fetch(api + path, {
      ...(body ? { method, body: JSON.stringify(body) } : {}),
      headers: { ...headers, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal((await request("/shutdown", {})).status, 403);
    const description = await (await request("/describe")).json();
    assert.ok(description.models.some(({ id }: { id: string }) => id === "fixture-model"));
    assert.ok(description.models.some(({ id }: { id: string }) => id === "env-fixture-model"));

    assert.deepEqual(description.projects, [{
      id: "research", projectId: "research", name: "Research notes", primaryDir: project, secondaryDirs: [secondary],
    }]);
    assert.equal(description.skills.every((skill: Record<string, unknown>) => !("files" in skill)), true);
    const minimalDescription = await (await request("/describe?include=minimal")).json();
    assert.ok(Array.isArray(minimalDescription.models));
    assert.ok(Array.isArray(minimalDescription.projects));
    assert.equal("skills" in minimalDescription, false);
    assert.equal("roles" in minimalDescription, false);
    const skillsOnlyDescription = await (await request("/describe?include=skills")).json();
    assert.ok(Array.isArray(skillsOnlyDescription.skills));
    assert.equal("roles" in skillsOnlyDescription, false);
    assert.equal((await request("/describe?projectId=research")).status, 200);
    assert.equal((await request("/sessions", { settings: { projectId: "missing" } })).status, 404);
    assert.equal((await request("/sessions", { settings: { projectId: "research", workspacePrimaryDir: project } })).status, 400);
    const externalOrigin = { client: "tracecraft-sidebar", externalRef: "quotation:example", listVisibility: "background" };
    const creation = await request("/sessions", {
      settings: { mode: "read-only", smartApproval: false, fullAccess: false, projectId: "research" },
      externalOrigin,
    });
    assert.equal(creation.status, 201, await creation.clone().text());
    const { sessionId } = await creation.json();
    const sessionPath = "/sessions/" + sessionId;
    const recordsDir = join(dataDir, "sessions", sessionId, "records");
    const manifest = () => JSON.parse(readFileSync(join(recordsDir, "assembly-manifest.json"), "utf8"));
    assert.ok(manifest().effectiveThinking.level);
    assert.equal(JSON.parse(readFileSync(join(recordsDir, "session.json"), "utf8")).modelOverride?.thinkingLevel, undefined);
    const configured = await request(sessionPath + "/config", {
      kind: "assets",
      rolePresetSlug: null,
      soulSlug: null,
    }, "PATCH");
    assert.equal(configured.status, 200, await configured.clone().text());
    const configuredSnapshot = (await configured.json()).snapshot;
    assert.deepEqual(configuredSnapshot.externalOrigin, externalOrigin);
    assert.equal(configuredSnapshot.workspacePrimaryDir, project);
    const independent = await request("/sessions", {});
    assert.equal(independent.status, 201);
    const independentId = (await independent.json()).sessionId;
    const bound = await request("/sessions/" + independentId + "/config", {
      kind: "workspace", projectId: "research",
    }, "PATCH");
    assert.equal(bound.status, 200, await bound.clone().text());
    assert.equal((await bound.json()).snapshot.workspacePrimaryDir, project);
    const titled = await request("/sessions", {
      title: "  Stage 1   baseline ",
      settings: { mode: "read-only", workspacePrimaryDir: project },
    });
    assert.equal(titled.status, 201, await titled.clone().text());
    const titledBody = await titled.json();
    assert.equal(titledBody.title, "Stage 1 baseline");
    const titledRecords = join(dataDir, "sessions", titledBody.sessionId, "records");
    assert.equal(JSON.parse(readFileSync(join(titledRecords, "ui-alias.json"), "utf8")).alias, "Stage 1 baseline");
    assert.equal(listSessionSummaries(dataDir).sessions.find((item) => item.sessionId === titledBody.sessionId)?.alias,
      "Stage 1 baseline");
    const listedGui = await (await fetch(base + "/api/sessions")).json();
    assert.equal(listedGui.sessions.find((item: { sessionId: string }) => item.sessionId === titledBody.sessionId).alias,
      "Stage 1 baseline");
    const roleFile = join(root, "external-role.md");
    writeFileSync(roleFile, "ROLE-EXTERNAL: v1\nExternal role file content.", "utf8");
    const roleCreated = await request("/sessions", { title: "Role file record", settings: { mode: "read-only", roleFile } });
    assert.equal(roleCreated.status, 201, await roleCreated.clone().text());
    const roleBody = await roleCreated.json();
    const roleRecords = join(dataDir, "sessions", roleBody.sessionId, "records");
    assert.equal(readFileSync(join(roleRecords, "role-preset.md"), "utf8"), "ROLE-EXTERNAL: v1\nExternal role file content.");
    const roleManifest = JSON.parse(readFileSync(join(roleRecords, "assembly-manifest.json"), "utf8"));
    assert.equal(roleManifest.rolePreset.slug, null);
    assert.equal(roleManifest.rolePreset.source, "file");
    assert.equal(roleManifest.rolePreset.displayName, "external-role.md");
    assert.equal(resolve(roleManifest.rolePreset.path), resolve(join(roleRecords, "role-preset.md")));
    assert.equal(JSON.parse(readFileSync(join(roleRecords, "role-preset.json"), "utf8")).originPath, resolve(roleFile));
    assert.equal(listSessionSummaries(dataDir).sessions.find((item) => item.sessionId === roleBody.sessionId)?.rolePresetFile?.displayName,
      "external-role.md");
    const roleConflict = await request("/sessions", { settings: { roleFile, rolePresetSlug: "alternate" } });
    assert.equal(roleConflict.status, 400);
    assert.equal((await request("/sessions", { title: "   " })).status, 400);
    assert.equal((await request("/sessions", { title: "x".repeat(81) })).status, 400);
    assert.equal((await request("/sessions", { title: 7 })).status, 400);
    const stream = await fetch(api + sessionPath + "/events", {
      headers,
      signal: AbortSignal.any([eventsAbort.signal, AbortSignal.timeout(12_000)]),
    });
    assert.equal(stream.status, 200);
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = "";
    async function waitForEvent(name: string) {
      for (;;) {
        const boundary = buffered.indexOf("\n\n");
        if (boundary < 0) {
          const chunk = await reader.read();
          if (chunk.done) throw new Error("The stream ended before " + name);
          buffered += chunk.value;
          continue;
        }
        const [event, data] = buffered.slice(0, boundary).split("\n");
        buffered = buffered.slice(boundary + 2);
        if (event === "event: " + name) return JSON.parse(data.slice("data: ".length));
        if (event === "event: run_failed" || event === "event: run_completed" || event === "event: run_interrupted") {
          throw new Error("Expected " + name + ", got " + event + " " + data);
        }
      }
    }
    assert.equal((await waitForEvent("session")).snapshot.sessionId, sessionId);

    const form = new FormData();
    form.append("file", new Blob(["Source context."]), "source.txt");
    const upload = await fetch(api + "/attachments", { method: "POST", headers, body: form });
    assert.equal(upload.status, 201);
    const { attachment } = await upload.json();
    const send = await request(sessionPath + "/prompts", {
      text: "Please write the evidence.", attachments: [attachment],
    });
    assert.equal(send.status, 202, await send.clone().text());
    const first = await send.json();
    const approval = await waitForEvent("approval_required");
    assert.equal(approval.sessionId, sessionId);
    assert.ok(approval.options.includes("Allow once"));
    assert.equal(existsSync(join(project, "evidence.md")), false);
    const recovered = await (await request(sessionPath)).json();
    assert.equal(recovered.run.runId, first.runId);
    assert.equal(recovered.pending[0].approvalId, approval.approvalId);
    const compactRead = await (await request(sessionPath + "?tail=1&includeSkills=false&includeLive=false")).json();
    assert.equal("skills" in compactRead, false);
    assert.equal("live" in compactRead, false);
    assert.ok(Array.isArray(compactRead.transcript.messages) && compactRead.transcript.messages.length <= 1);
    const stale = await request(sessionPath + "/prompts", {
      text: "This was meant for another turn.", expectedTurnId: "turn-stale",
    });
    assert.equal(stale.status, 409);
    const steering = await request(sessionPath + "/prompts", {
      text: "Keep the evidence concrete.", expectedTurnId: first.turnId,
    });
    assert.equal((await steering.json()).delivery, "steering");

    const changed = await request(sessionPath + "/config", { kind: "assets", rolePresetSlug: null }, "PATCH");
    assert.equal(changed.status, 200);
    const effort = await request(sessionPath + "/config", { kind: "thinking", thinkingLevel: "high" }, "PATCH");
    assert.equal((await effort.json()).snapshot.pending.thinkingLevel, "high");
    const reply = await request(sessionPath + "/requests/" + approval.approvalId + "/respond", { decision: "accept" });
    assert.equal(reply.status, 204);
    const completed = await waitForEvent("run_completed");
    assert.equal(completed.run.runId, first.runId);
    assert.equal(completed.turnOutcome.hasFinalText, true);
    assert.equal(completed.turnOutcome.stopReason, "stop");
    assert.deepEqual(completed.turnOutcome, completed.run.turnOutcome);
    assert.deepEqual(manifest().effectiveThinking, completed.snapshot.thinking);
    assert.equal(completed.snapshot.modelOverride.thinkingLevel, "high");
    assert.equal(readFileSync(join(recordsDir, "runs.jsonl"), "utf8").includes("Evidence reviewed."), false);
    assert.equal(readFileSync(join(project, "evidence.md"), "utf8"), "Evidence.");
    assert.equal(readFileSync(join(dataDir, "sessions", sessionId, "workspace", "uploads", "source.txt"), "utf8"), "Source context.");

    await request(sessionPath + "/prompts", { text: "Please write the evidence again." });
    const deny = await waitForEvent("approval_required");
    const denied = await request(sessionPath + "/requests/" + deny.approvalId + "/respond", {
      decision: "decline", text: "summarize instead",
    });
    assert.equal(denied.status, 204);
    const summary = await waitForEvent("run_completed");
    const resultPath = (runId: string) => "/runs/" + runId + "?include=result";
    assert.equal((await (await request(sessionPath + resultPath(summary.run.runId))).json()).result, "Summary only.");
    await request(sessionPath + "/prompts", { text: "Use a short budget." });
    const cut = await waitForEvent("run_completed");
    assert.equal(cut.run.status, "completed");
    assert.deepEqual(cut.turnOutcome, {
      stopReason: "length", truncated: true, hasFinalText: false,
      finalAssistantEntryId: cut.rows.at(-1).entryId, finalAssistantRowId: cut.rows.at(-1).rowId,
    });
    assert.equal(cut.rows.at(-1).stopReason, "length");
    assert.equal((await (await request(sessionPath + resultPath(cut.run.runId))).json()).result, null);
    assert.equal((await (await request(sessionPath + resultPath(first.runId))).json()).result, "Evidence reviewed.");

    const bounded = await request(sessionPath + "/prompts", {
      text: "For an unattended task, write the evidence.",
      interactionMode: "policy-bounded",
    });
    assert.equal(bounded.status, 202);
    const stopped = await waitForEvent("needs_human_input");
    assert.equal(stopped.runId, (await bounded.json()).runId);
    assert.equal(stopped.status, "needs_human_input");
    await waitForEvent("run_interrupted");
    assert.equal(existsSync(join(project, "unattended.md")), false);
    const stoppedAgain = await (await request(sessionPath + "/runs/" + stopped.runId)).json();
    assert.equal(stoppedAgain.status, "needs_human_input");
    assert.ok(stoppedAgain.completedAt);
    const afterBounded = await (await request(sessionPath)).json();
    assert.equal(afterBounded.snapshot.recovery?.interruptionCause, "needs_human_input");

    // An external connector has no question-card protocol: ask_questions
    // returns unavailable and the run finishes instead of waiting forever.
    const questionPrompt = await request(sessionPath + "/prompts", {
      text: "question channel check",
      interactionMode: "interactive",
    });
    assert.equal(questionPrompt.status, 202, await questionPrompt.clone().text());
    const questionDone = await waitForEvent("run_completed");
    const questionToolRow = questionDone.rows.find((row: any) =>
      row.role === "tool" && row.toolName === "ask_questions");
    assert.ok(questionToolRow, "the external run completed instead of waiting for a card");
    assert.equal(questionToolRow.question, undefined);
    assert.match(questionToolRow.text, /Questions cannot be shown/);
    assert.equal(questionDone.rows.some((row: any) => row.question), false);

    const next = await request(sessionPath + "/prompts", { text: "Please write the evidence again." });
    const nextRun = await next.json();
    await waitForEvent("approval_required");
    const staleStop = await request(sessionPath + "/interrupt", { runId: first.runId });
    assert.equal(staleStop.status, 409);
    const stop = await request(sessionPath + "/interrupt", { runId: nextRun.runId });
    assert.equal((await stop.json()).stopped, true);
    assert.equal((await waitForEvent("run_interrupted")).run.runId, nextRun.runId);
    eventsAbort.abort();

    const reopened = await (await request(sessionPath)).json();
    assert.equal(reopened.snapshot.sessionId, sessionId);
    assert.deepEqual(reopened.pending, []);
    assert.ok(reopened.transcript.messages.some(({ text }: { text: string }) => text.includes("Evidence reviewed.")));
    const listed = await (await fetch(base + "/api/sessions")).json();
    assert.equal(listed.sessions.find((item: { sessionId: string }) => item.sessionId === sessionId)
      .externalOrigin.listVisibility, "background");
    const extFiltered = await (await request("/sessions?client=tracecraft-sidebar&externalRef=quotation%3Aexample&listVisibility=background&limit=10")).json();
    assert.equal(extFiltered.sessions.length, 1);
    assert.equal(extFiltered.sessions[0].sessionId, sessionId);
    const extPromoted = await request(sessionPath + "/config", { kind: "visibility", listVisibility: "visible" }, "PATCH");
    assert.equal(extPromoted.status, 200);
    assert.equal((await extPromoted.json()).snapshot.externalOrigin.listVisibility, "visible");
    assert.equal(listSessionSummaries(dataDir).sessions.find((item) => item.sessionId === sessionId)
      ?.externalOrigin?.listVisibility, "visible");
    const extBackground = await (await request("/sessions?listVisibility=background")).json();
    assert.equal(extBackground.sessions.length, 0);
    assert.equal((await fetch(base + "/api/sessions/" + sessionId + "/list-membership", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listed: false }),
    })).status, 200);
    assert.equal(listSessionSummaries(dataDir).sessions.find((item) => item.sessionId === sessionId)
      ?.externalOrigin?.listVisibility, "background");

    const empty = await (await request("/sessions", { settings: { mode: "read-only", workspacePrimaryDir: project } })).json();
    await close(instance.httpServer);
    instance = undefined;
    assert.equal(existsSync(path), false);
    instance = createAltTheoryServer({ dataDir, localAgentMode: "headless" });
    await listen(instance.httpServer);
    const restarted = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(restarted.mode, "headless");
    assert.notEqual(restarted.token, found.token);
    const restartApi = "http://127.0.0.1:" + restarted.port + "/api/external/v1/sessions";
    const restartHeaders = { Authorization: "Bearer " + restarted.token };
    const afterRestart = await (await fetch(restartApi, { headers: restartHeaders })).json();
    assert.ok(afterRestart.sessions.some((item: { sessionId: string }) => item.sessionId === empty.sessionId));
    const reopen = await fetch(restartApi + "/" + empty.sessionId, { headers: restartHeaders });
    assert.equal(reopen.status, 200, await reopen.clone().text());
    const reopenedEmpty = await reopen.json();
    assert.equal(reopenedEmpty.snapshot.sessionId, empty.sessionId);
    assert.equal(reopenedEmpty.snapshot.mode, "read-only");
    assert.equal(reopenedEmpty.snapshot.workspacePrimaryDir, project);
    assert.deepEqual(reopenedEmpty.transcript.messages, []);
    const readCold = async (suffix: string) => (await fetch(restartApi + "/" + sessionId + suffix, { headers: restartHeaders })).json();
    const resumePath = join(recordsDir, "resume-manifest.json");
    rmSync(resumePath, { force: true });
    const cold = await readCold("");
    assert.equal(cold.live, null);
    assert.deepEqual(cold.pending, []);
    assert.equal(cold.run.runId, nextRun.runId);
    assert.equal(cold.snapshot.workspacePrimaryDir, project);
    assert.deepEqual(cold.snapshot.thinking, manifest().effectiveThinking);
    assert.ok(cold.skills.length);
    const page = await readCold("/timeline?before=" + encodeURIComponent(cut.turnOutcome.finalAssistantRowId));
    assert.ok(page.messages.some((row: { text: string }) => row.text === "Summary only."));
    assert.equal((await readCold(resultPath(first.runId))).result, "Evidence reviewed.");
    assert.equal("result" in await readCold("/runs/" + first.runId), false);
    assert.equal(existsSync(resumePath), false);

    const shutdown = new URL("/api/external/v1/shutdown", restartApi);
    assert.equal((await fetch(shutdown, { method: "POST" })).status, 401);
    const closed = new Promise<void>((resolve) => instance!.httpServer.once("close", resolve));
    assert.equal((await fetch(shutdown, { method: "POST", headers: restartHeaders })).status, 202);
    await closed;
    instance = undefined;
    assert.equal(existsSync(path), false);
  } finally {
    eventsAbort.abort();
    if (instance) {
      for (const ws of instance.wss.clients) ws.terminate();
      await close(instance.httpServer);
    }
    await close(provider);
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    if (previousEnvFixtureKey === undefined) delete process.env.ALT_THEORY_FIXTURE_ENV_KEY;
    else process.env.ALT_THEORY_FIXTURE_ENV_KEY = previousEnvFixtureKey;
    rmSync(root, { recursive: true, force: true });
  }
});

test("draft and session routes save the same large edit, and desktop reads preserve invalid encoding", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-draft-save-"));
  const project = join(root, "project");
  mkdirSync(project);
  const dataDir = join(root, "data");
  const file = join(project, "notes.md");
  writeFileSync(file, Buffer.from([65, 0xe9, 66]));
  writeAppSettings(dataDir, {
    ...readAppSettings(dataDir),
    workingFolders: { global: [], projects: [{ id: "project", primaryDir: project, secondaryDirs: [] }] },
  });
  const server = createAltTheoryServer({ dataDir, localAgentMode: "desktop" });
  t.after(async () => {
    await new Promise<void>((done) => server.httpServer.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  });
  await new Promise<void>((done) => server.httpServer.listen(0, "127.0.0.1", done));
  const base = "http://127.0.0.1:" + (server.httpServer.address() as { port: number }).port;
  const draft = "/api/draft/files/content?primaryDir=" + encodeURIComponent(project);
  const edit = { owner: { primaryDir: project }, root: "working", path: "primary/notes.md" };
  assert.equal(server.desktopFiles.read(file, edit).readOnlyReason, "encoding");
  assert.equal(server.desktopFiles.read(file, edit).editable, false);
  writeFileSync(file, "ready");
  const content = "x".repeat(800 * 1024);
  const save = (path: string) => fetch(base + path, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root: "working", path: "primary/notes.md", content }),
  });
  const saved = await save(draft);
  assert.equal(saved.status, 200, await saved.clone().text());
  const { token } = JSON.parse(readFileSync(join(dataDir, "instance.json"), "utf8"));
  const created = await fetch(base + "/api/external/v1/sessions", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ settings: { workspacePrimaryDir: project } }),
  });
  const { sessionId } = await created.json();
  assert.equal(created.status, 201);
  assert.equal((await save("/api/sessions/" + sessionId + "/files/content")).status, 200);
  assert.equal(readFileSync(file, "utf8"), content);

  // Desktop direct edit outside any working or session folder: editable, CRLF-preserving, conflict-aware.
  const outside = join(root, "outside.py");
  writeFileSync(outside, "a = 1\r\nb = 2\r\n");
  const outsideRead = server.desktopFiles.read(outside);
  assert.equal(outsideRead.editable, true);
  assert.equal(outsideRead.folderPath, null);
  const outsideSaved = server.desktopFiles.write(outside, "a = 1\nb = 3\n", {
    expectedUpdatedAt: outsideRead.updatedAt,
  });
  assert.equal(outsideSaved.conflict, false);
  assert.equal(readFileSync(outside, "utf8"), "a = 1\r\nb = 3\r\n");
  const conflict = server.desktopFiles.write(outside, "stale", {
    expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
  });
  assert.equal(conflict.conflict, true);
  const copy = server.desktopFiles.write(outside, "mine\n", { conflictCopy: true });
  assert.equal(copy.conflict, false);
  if (!copy.conflict) {
    assert.notEqual(copy.path, outside);
    assert.equal(readFileSync(copy.path, "utf8"), "mine\r\n");
  }
});

test("import permission preserves Smart and downgrades Full, and a project write failure keeps the imported ID", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-import-registration-"));
  const dataDir = join(root, "data");
  const sourceDir = join(root, "pi");
  const cwd = join(root, "project");
  mkdirSync(cwd);
  mkdirSync(sourceDir);
  const history = SessionManager.create(cwd, sourceDir);
  history.newSession({ id: "import-fixture" });
  const timestamp = Date.now();
  history.appendMessage({ role: "user", content: "Question", timestamp });
  history.appendMessage({
    role: "assistant", content: [{ type: "text", text: "Answer" }],
    api: "openai-completions", provider: "test", model: "fixture", stopReason: "stop", timestamp,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  const previousSourceDir = process.env.PI_SESSIONS_DIR;
  process.env.PI_SESSIONS_DIR = sourceDir;
  const server = createAltTheoryServer({ dataDir });
  t.after(async () => {
    if (previousSourceDir === undefined) delete process.env.PI_SESSIONS_DIR;
    else process.env.PI_SESSIONS_DIR = previousSourceDir;
    await new Promise<void>((done) => server.httpServer.close(() => done()));
    rmSync(root, { recursive: true, force: true });
  });
  await new Promise<void>((done) => server.httpServer.listen(0, "127.0.0.1", done));
  const endpoint = "http://127.0.0.1:" + (server.httpServer.address() as { port: number }).port + "/api/session-import/pi";
  const submit = async () => {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: "all", changedSourcePolicy: "copy" }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).results[0];
  };
  for (const defaultPermission of ["smart", "full"] as const) {
    writeAppSettings(dataDir, { ...readAppSettings(dataDir), defaultPermission });
    const result = await submit();
    assert.equal(result.status, "imported");
    assert.equal(result.warning, undefined);
    const header = readV4SessionHeader(join(dataDir, "sessions", result.sessionId, "records"));
    assert.equal(header?.mode, "work"); // Stored tool mode for Ask and Smart.
    assert.equal(header?.smartApproval, true);
    assert.equal(header?.fullAccess, undefined);
  }
  writeAppSettings(dataDir, { ...readAppSettings(dataDir), workingFolders: { global: [], projects: [] } });
  writeFileSync(join(dataDir, "app-settings.json"), "{truncated");
  const partial = await submit();
  assert.equal(partial.status, "imported");
  assert.match(partial.warning, /project registration failed/);
  assert.ok(readSessionDetail(dataDir, partial.sessionId)?.transcript.length);
});
test("real WebSocket guidance: first prompt, two-question submit, direct chat answer, and switch off", { timeout: 30_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "alt-theory-guidance-ws-"));
  const dataDir = join(root, "data");
  const agentDir = join(root, "agent");
  const project = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(project, { recursive: true });
  const bytes = (content: unknown): string => typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: any) => typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "").join("\n")
      : "";
  const requests: Array<{
    parsed: any;
    lastUserText: string;
    afterUserToolText: string;
    allToolText: string;
  }> = [];
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += String(chunk);
    const parsed = JSON.parse(raw);
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const lastUserIndex = messages.findLastIndex((message: any) =>
      message.role === "user" && /ask-two|plain follow up|route X/.test(bytes(message.content)));
    const lastUserText = lastUserIndex >= 0 ? bytes(messages[lastUserIndex].content) : "";
    const actualLastUser = messages.findLast((message: any) => message.role === "user");
    const actualLastUserText = actualLastUser ? bytes(actualLastUser.content) : "";
    const afterUserToolText = messages.slice(lastUserIndex + 1)
      .filter((message: any) => message.role === "tool")
      .map((message: any) => bytes(message.content))
      .join("\n");
    const allToolText = messages.filter((message: any) => message.role === "tool")
      .map((message: any) => bytes(message.content))
      .join("\n");
    requests.push({ parsed, lastUserText: actualLastUserText.includes("[Ephemeral next-turn composer suggestion") ? actualLastUserText : lastUserText, afterUserToolText, allToolText });
    let delta: Record<string, unknown>;
    let finishReason = "stop";
    const toolCall = (id: string, args: unknown) => {
      delta = {
        role: "assistant",
        tool_calls: [{
          index: 0,
          id,
          type: "function",
          function: { name: "ask_questions", arguments: JSON.stringify(args) },
        }],
      };
      finishReason = "tool_calls";
    };
    const isSuggestionReq = actualLastUserText.includes("[Ephemeral next-turn composer suggestion");
    if (isSuggestionReq) {
      delta = {
        role: "assistant",
        content: actualLastUserText.includes("把两个选项的权衡整理成对比表")
          ? "再检查一下方案 A 的潜在风险"
          : "把两个选项的权衡整理成对比表",
      };
    } else if (lastUserText.includes("route X") && allToolText.includes("reply directly")) {
      delta = { role: "assistant", content: "Done two." };
    } else if (afterUserToolText.includes("Selected:")) {
      delta = { role: "assistant", content: "Done one." };
    } else if (afterUserToolText.includes("reply directly")) {
      delta = { role: "assistant", content: "Done two." };
    } else if (lastUserText.includes("ask-two")) {
      toolCall("question-call-1", {
        title: "Two choices",
        questions: [
          {
            question: "Which angles?",
            multiple: true,
            options: [{ label: "A" }, { label: "B" }],
          },
          { question: "How long?", options: [{ label: "Short" }, { label: "Long" }] },
        ],
      });
    } else if (lastUserText.includes("plain follow up")) {
      toolCall("question-call-2", {
        title: "Direct chat",
        questions: [{ question: "Proceed directly?" }],
      });
    } else {
      delta = { role: "assistant", content: "Fallback." };
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: finishReason },
    ]) {
      res.write("data: " + JSON.stringify({
        id: "fixture",
        object: "chat.completion.chunk",
        created: 1,
        model: parsed.model,
        choices: [choice],
        ...(choice.finish_reason && isSuggestionReq
          ? {
              usage: {
                prompt_tokens: 4200,
                completion_tokens: 18,
                total_tokens: 4218,
                prompt_tokens_details: { cached_tokens: 4050 },
              },
            }
          : {}),
      }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  const listen = (server: ReturnType<typeof createServer>) =>
    new Promise<number>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        assert.ok(address && typeof address !== "string");
        resolveListen(address.port);
      });
    });
  const close = (server: ReturnType<typeof createServer>) =>
    new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections();
    });
  const providerPort = await listen(provider);
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  let instance: ReturnType<typeof createAltTheoryServer> | undefined;
  let ws: WebSocket | undefined;
  try {
    await upsertProvider(agentDir, {
      name: "local-fixture",
      baseUrl: "http://127.0.0.1:" + providerPort + "/v1",
      api: "openai-completions",
      apiKey: "fixture-key",
      models: [{ id: "fixture-model" }],
    }, { keyStorage: "literal" });
    await setActive(agentDir, "local-fixture", "fixture-model");
    instance = createAltTheoryServer({ dataDir, localAgentMode: "desktop" });
    const port = await listen(instance.httpServer);
    ws = new WebSocket("ws://127.0.0.1:" + port);
    const inbox: any[] = [];
    const waiters: Array<{ match: (message: any) => boolean; resolve: (message: any) => void }> = [];
    ws.on("message", (data) => {
      const message = JSON.parse(data.toString());
      inbox.push(message);
      for (const waiter of [...waiters]) {
        if (waiter.match(message)) {
          waiters.splice(waiters.indexOf(waiter), 1);
          const at = inbox.indexOf(message);
          if (at >= 0) inbox.splice(at, 1);
          waiter.resolve(message);
        }
      }
    });
    const next = (match: (message: any) => boolean) =>
      new Promise<any>((resolveMessage, reject) => {
        const found = inbox.find(match);
        if (found) {
          inbox.splice(inbox.indexOf(found), 1);
          resolveMessage(found);
          return;
        }
        const timer = setTimeout(() => reject(new Error("Timed out waiting for a WebSocket message")), 12_000);
        waiters.push({
          match,
          resolve: (message) => {
            clearTimeout(timer);
            resolveMessage(message);
          },
        });
      });
    await new Promise<void>((resolveOpen, rejectOpen) => {
      if (ws!.readyState === WebSocket.OPEN) {
        resolveOpen();
        return;
      }
      ws!.once("open", resolveOpen);
      ws!.once("error", rejectOpen);
    });

    const opened = next((message) => message.type === "session_opened");
    const firstQuestion = next((message) => message.type === "question_requested");
    ws.send(JSON.stringify({
      type: "prompt",
      requestId: "guidance-first",
      payload: "ask-two",
      proactiveGuidance: true,
      create: {
        mode: "work",
        kbDomain: "none",
        rolePresetSlug: null,
        soulSlug: null,
        workspacePrimaryDir: project,
      },
    }));
    const openedMsg = await opened;
    const guidedSessionId: string = openedMsg.payload.sessionId;
    const card = await firstQuestion;
    assert.equal(card.payload.title, "Two choices");
    assert.deepEqual(card.payload.questions.map((question: any) => question.id), ["q1", "q2"]);

    // While waiting on the structured question card, composer suggestion must not call the model.
    const requestsBeforePendingCheck = requests.length;
    const pendingSuggestionRes = await fetch(
      `http://127.0.0.1:${port}/api/sessions/${encodeURIComponent(guidedSessionId)}/composer-suggestion`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { critique: false, explore: false, features: false } }),
      },
    );
    const pendingSuggestionBody = (await pendingSuggestionRes.json()) as { suggestion: string | null; skippedReason?: string };
    assert.equal(pendingSuggestionBody.suggestion, null);
    assert.ok(pendingSuggestionBody.skippedReason === "running" || pendingSuggestionBody.skippedReason === "pending_question");
    assert.equal(requests.length, requestsBeforePendingCheck, "no model call while question card is pending");

    const resolvedFirst = next((message) =>
      message.type === "question_resolved" && message.payload.resolution === "answered");
    const completedFirst = next((message) => message.type === "run_completed");
    ws.send(JSON.stringify({
      type: "respond_question",
      requestId: "answer-first",
      payload: {
        questionId: card.payload.questionId,
        answers: [
          { id: "q1", selected: ["A", "B"] },
          { id: "q2", selected: ["Short"] },
        ],
        note: "keep it short",
      },
    }));
    assert.equal((await resolvedFirst).payload.questionId, card.payload.questionId);
    const completedFirstPayload = (await completedFirst).payload;
    assert.equal(completedFirstPayload.snapshot.status, "idle");
    const questionRows = completedFirstPayload.rows.filter((row: any) =>
      row.role === "tool" && row.toolName === "ask_questions");
    assert.equal(questionRows.length, 1, "call and result project as one question row");
    assert.equal(questionRows[0].question?.status, "answered");
    assert.equal(questionRows[0].question?.questionId, card.payload.questionId);
    assert.deepEqual(questionRows[0].question?.answers, [
      { id: "q1", selected: ["A", "B"] },
      { id: "q2", selected: ["Short"] },
    ]);
    assert.equal(questionRows[0].question?.note, "keep it short");
    assert.deepEqual(questionRows[0].question?.request.questions.map((q: any) => q.id), ["q1", "q2"]);

    const guided = requests.filter((request) => request.lastUserText.includes("ask-two"));
    assert.ok(guided.length >= 2, "the tool result round is a second model request");
    assert.match(guided[0].lastUserText, /<proactive_guidance>/);
    assert.match(guided[1].lastUserText, /<proactive_guidance>/);
    assert.deepEqual(
      guided[1].parsed.messages.slice(0, guided[0].parsed.messages.length),
      guided[0].parsed.messages,
      "guidance keeps the previous request as an exact prefix across the tool loop",
    );
    assert.ok(
      guided.some((request) => request.allToolText.includes("Selected: A; B") &&
        request.allToolText.includes("Selected: Short") &&
        request.allToolText.includes("Additional note: keep it short")),
      "both questions and the note reach the model in one tool result",
    );

    // After run_completed with proactiveGuidance=true, composer suggestion must share the exact
    // main-turn request prefix (system prompt, tools, first user message with <proactive_guidance>,
    // tool call, tool result), followed by the finished assistant reply and short instruction.
    const suggestionRes1 = await fetch(
      `http://127.0.0.1:${port}/api/sessions/${encodeURIComponent(guidedSessionId)}/composer-suggestion`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: { critique: false, explore: false, features: false }, lang: "zh-Hans" }),
      },
    );
    const suggestionBody1 = (await suggestionRes1.json()) as {
      suggestion: string | null;
      skippedReason?: string;
      usage: { input: number; cacheRead: number; output: number } | null;
    };
    assert.equal(
      suggestionBody1.suggestion,
      "把两个选项的权衡整理成对比表",
      `unexpected suggestion response: ${JSON.stringify(suggestionBody1)}`,
    );
    assert.equal(suggestionBody1.usage?.cacheRead, 4050);
    assert.equal(suggestionBody1.usage?.input, 150);

    const suggestionReq = requests.find((r) => r.lastUserText.includes("[Ephemeral next-turn composer suggestion"));
    assert.ok(suggestionReq, "suggestion request should reach provider");
    assert.equal(suggestionReq.parsed.tool_choice, "none", "tool execution must be disabled");
    assert.deepEqual(suggestionReq.parsed.tools, guided[1].parsed.tools, "tool declarations must match main request");
    assert.deepEqual(
      suggestionReq.parsed.messages.slice(0, guided[1].parsed.messages.length),
      guided[1].parsed.messages,
      "suggestion request must preserve exact main-turn prefix (system + <proactive_guidance> + tool loop)",
    );
    assert.equal(suggestionReq.parsed.messages[guided[1].parsed.messages.length]?.role, "assistant");
    assert.equal(suggestionReq.parsed.messages[guided[1].parsed.messages.length + 1]?.role, "user");

    // Manual refresh ("换一条") with avoid returns a second direction without polluting history.
    const suggestionRes2 = await fetch(
      `http://127.0.0.1:${port}/api/sessions/${encodeURIComponent(guidedSessionId)}/composer-suggestion`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferences: { critique: false, explore: false, features: false },
          avoid: [suggestionBody1.suggestion],
          lang: "zh-Hans",
        }),
      },
    );
    const suggestionBody2 = (await suggestionRes2.json()) as { suggestion: string | null };
    assert.equal(suggestionBody2.suggestion, "再检查一下方案 A 的潜在风险");

    const secondQuestion = next((message) => message.type === "question_requested");
    ws.send(JSON.stringify({
      type: "prompt",
      requestId: "guidance-second",
      payload: "plain follow up",
      proactiveGuidance: false,
    }));
    const directCard = await secondQuestion;
    assert.equal(directCard.payload.questions[0].question, "Proceed directly?");
    const plain = requests.filter((request) =>
      request.lastUserText.includes("plain follow up") && !request.lastUserText.includes("route X"));
    assert.ok(plain.length >= 1);
    assert.equal(JSON.stringify(plain[0].parsed).includes("<proactive_guidance>"), false);

    const resolvedSecond = next((message) =>
      message.type === "question_resolved" && message.payload.resolution === "chat");
    const completedSecond = next((message) => message.type === "run_completed");
    ws.send(JSON.stringify({
      type: "prompt",
      requestId: "guidance-chat",
      payload: "Let's go with route X",
      proactiveGuidance: false,
    }));
    assert.equal((await resolvedSecond).payload.questionId, directCard.payload.questionId);
    const completedSecondPayload = (await completedSecond).payload;
    assert.equal(completedSecondPayload.snapshot.status, "idle");
    const chatRows = completedSecondPayload.rows.filter((row: any) =>
      row.role === "tool" && row.toolName === "ask_questions");
    assert.equal(chatRows.length, 1);
    assert.equal(chatRows[0].question?.status, "chat");
    assert.equal(chatRows[0].question?.request.questions[0].question, "Proceed directly?");
    assert.equal(JSON.stringify(chatRows[0].question).includes("route X"), false,
      "the chat reply is not repeated inside the question card");
    assert.ok(completedSecondPayload.rows.some((row: any) =>
      row.role === "user" && String(row.text).includes("route X")));
    const direct = requests.filter((request) =>
      request.lastUserText.includes("route X") || request.allToolText.includes("reply directly"));
    assert.ok(
      direct.some((request) => request.allToolText.includes("reply directly")),
      "the ordinary chat reply resolves the tool as a chat answer",
    );
    assert.equal(JSON.stringify(direct[0].parsed).includes("<proactive_guidance>"), false);
    assert.equal(inbox.some((message) => message.type === "error"), false);
  } finally {
    if (ws?.readyState === WebSocket.OPEN) ws.close();
    else ws?.terminate();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    if (instance) {
      await new Promise<void>((resolveClose) => {
        instance!.wss.close(() => instance!.httpServer.close(() => resolveClose()));
      });
    }
    await close(provider);
  }
});

