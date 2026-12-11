---
title: Models and providers
description: The structure and editing of models.json, auth.json, settings.json, and subagents.json; the providers supported by subscription login and quick setup; how thinking levels and image input are determined; and how to verify a configuration.
---

# Models and providers

Authoritative source: architecture in `development/architecture/provider-model-configuration-and-selection.md`; implementation in `alt-theory-app/web-server/config-store.ts` (config read/write), `provider-auth.ts` (subscription login), `thinking-level.ts` (thinking levels), and `subagent-config.ts` (subagents). The config UI is `frontend/src/pages/ModelConfigPage.tsx`.

Prefer the Settings → Models UI whenever it covers the change: it validates names, saves atomically, and reloads immediately. The file formats below are for cases the UI cannot reach, or for checking the underlying files by hand.

## Three ways to connect

### 1. Subscription login

Under Settings → Models → Add provider: OpenRouter, Grok (xAI), ChatGPT (Codex), GitHub Copilot, Kimi For Coding.

The app tries to copy the sign-in link to your clipboard automatically. You can also copy it manually. Paste the link into your browser to complete authorization. If the provider offers device-code sign-in as an alternative, you can switch to it. Credentials are stored in `auth.json`. There is no Claude subscription login by design. The definitive list is `PROVIDER_AUTH_NAMES` in `web-server/provider-auth.ts`.

### 2. Quick setup (API key)

Built-in presets:

- **DeepSeek platform** (`https://api.deepseek.com`).
- **OpenCode Go** (Chat Completions, Anthropic-compatible, Responses, and Gemini modes, each a separate preset).
- **OpenRouter**.

The three Xiaomi MiMo presets were removed on 2026-10-22. Previously added `xiaomi-mimo-token-plan-cn`, `xiaomi-mimo-api-cn`, and `xiaomi-mimo-api-global` still work, but expose no online model list; models must be added by hand.

The definitive list is `PROVIDER_PRESETS` in `ModelConfigPage.tsx`.

The presets carry base URL, API type, model ids, and the required compatibility fields (`compat`). E.g. DeepSeek's two models (`deepseek-flash`, `deepseek-v4-pro`) need `"compat": {"thinkingFormat": "deepseek", "requiresReasoningContentOnAssistantMessages": true}` or calls fail. Never hand-write a provider that a preset covers; if you must, copy the extra fields from `PROVIDER_PRESETS` in full. Each preset's `keyUrl` points to the provider's key page.

### 3. Custom

For any compatible third-party endpoint, including local model servers. Pick one of four API types: `openai-completions` (widest), `openai-responses`, `anthropic-messages`, `google-generative-ai`.

## models.json

Location: `<Pi dir>/models.json`. Basic shape:

```json
{
  "providers": {
    "<provider id>": {
      "baseUrl": "https://…",
      "api": "openai-completions",
      "apiKey": "MY_PROVIDER_API_KEY",
      "models": [
        {
          "id": "<model id>",
          "reasoning": true,
          "input": ["text", "image"],
          "contextWindow": 200000,
          "maxTokens": 8192,
          "thinkingLevels": ["low", "medium", "high"]
        }
      ]
    }
  }
}
```

- `apiKey`: an environment-variable name (as in the example) makes Pi read the actual key from the environment. A plaintext key typed in the UI is moved safely into `auth.json`; it does not stay in `models.json`. `!command` dynamic scripts are not supported.
- `models`: the saved list is authoritative. "Fetch model list" only proposes candidates; it never overwrites the saved list.
- `input`: `["text"]` or `["text", "image"]`, declaring whether the model accepts images. When support is unknown, the app does not block sending images. To verify a model's image support, follow the help skill's `references/model-image-procedure.md` and check the provider's current docs; do not guess from the name.
- `compat`: protocol-compatibility fields for how the provider returns thinking content and similar details. Presets write these automatically; custom providers usually need none.
- `thinkingLevels`: hand-set or correct the model's offered efforts. When you save in the UI, the app fills in missing `reasoning` and `thinkingLevelMap` values where possible. See Settings and precedence for the order used to determine available levels.
- Ticking "No thinking effort levels" in the model editor writes `reasoning: true` and `thinkingLevels: []`. If the app knows how to switch thinking on and off for the model, the UI offers that switch. Otherwise, requests omit the thinking parameter and use the provider's default.
- A key-free example config ships at `agent-assets/models.example.json`.

## auth.json

Location: `<Pi dir>/auth.json`: plaintext API keys and subscription credentials.

Never read its contents back to the user, and never edit it by hand. Re-login via the provider's "Reconnect" button; change an API key in that provider's editor.

When subscription credentials expire or fail to refresh, the provider shows as unavailable; its provider and model configuration is kept.

## settings.json (Pi)

Location: `<Pi dir>/settings.json`. Three keys drive model choice: `defaultProvider`, `defaultModel`, `defaultThinkingLevel`. Picking the global default at the top of Settings → Models writes here.

If the default model's provider has no usable credentials, or the model was deleted, the app re-points the default at the first usable model; with none usable it clears the default. The app still opens — it just cannot send messages.

## Per-conversation model

The model chosen under a conversation's composer lives in that conversation's `<data dir>/sessions/<Session ID>/records/session.json` as `modelOverride`:

```json
{ "modelOverride": { "provider": "<provider id>", "modelId": "<model id>", "thinkingLevel": "high" } }
```

`thinkingLevel` appears only when the user explicitly picked one. Switching mid-run takes effect after the current reply finishes or is stopped.

Branches, BTW, and subagents inherit the parent's model at creation; afterwards each is independent.

## subagents.json

Location: `<data dir>/subagents.json`. Missing file gives the built-in tiers:

```json
{
  "schemaVersion": 1,
  "defaultAgent": "general-medium",
  "agents": [
    { "id": "general-medium", "model": "inherit:medium", "fallbackModels": [] },
    { "id": "general-low", "model": "inherit:low", "fallbackModels": [] },
    { "id": "general-high", "model": "inherit:high", "fallbackModels": [] }
  ]
}
```

- The three built-in tiers must stay in the list. Custom tiers may be added: `id` allows lowercase letters, digits, `-`, `_` only, and needs a `description` telling the lead agent when to use it. Built-in tiers fall back to their built-in descriptions when omitted.
- `model` and `fallbackModels` use the standard model-reference syntax (see Settings and precedence). Fallbacks are tried in order.
- Any invalid entry voids the whole file: the app falls back to the three built-in tiers with a warning. After hand-editing, open Settings → Subagents and confirm the custom tiers load.
- The file is re-read on every spawn, so changes apply to the next spawned subagent immediately.

## Image generation

With a ChatGPT (Codex) subscription signed in, the agent gets the `imagegen` tool: generate or modify images and save them as PNG. The tool is present only while that subscription login is valid. Saving the PNG goes through the same path-based approval as any write; reading referenced images is checked as a read.

## Verifying the configuration

- "Test connection" on the provider card.
- Start a conversation, pick the model from the chip, send one line, get a reply.
- Thinking levels: open the model menu; the listed efforts are the app's final decision.
- After hand-editing `models.json` or `settings.json`, reopen Settings → Models to confirm the read; conversations already open need reopening to pick it up.

## Not covered here

- Provider-specific fetch-model-list internals (OpenCode Go routing, Codex account parameters): architecture doc §3 "Provider fetch".
- The `models.dev` offline snapshot update script: `scripts/refresh-models-dev-snapshot.ts`.
- Recommended model and reviewer lists: `agent-assets/model-presets/recommended-models.json` and `reviewer-models.json`, each carrying its update date. Recommendations age quickly; when answering "which model should I use", state the list's date.
- The runtime model-switch chain and subagent fallback internals: architecture doc §5, §6.
