---
doc_type: architecture
slug: provider-model-configuration-and-selection
scope: Provider configuration, model discovery, capability metadata, defaults, per-session model choice, and runtime model resolution
summary: Current truth for how Alt Theory stores, discovers, selects, and applies providers and models
status: current
last_reviewed: 2026-09-15
tags: [core, backend, frontend, models, providers, settings]
depends_on: [core-session-engine, information-architecture]
implements: []
---

# Architecture: Provider, Model Configuration, and Selection

This document records the provider/model mechanism that currently exists. It
does not claim that the implementation is a cleanly isolated module: durable
configuration and discovery live in the web server, session application lives
in `SessionService` and the core runtime boundary, and the user-facing
selection flow lives in the frontend.

The product-surface rules and user mental model are maintained in
[`information-architecture.md`](information-architecture.md). The broader
session lifecycle and turn-continuity contract remains in
[`session-lifecycle-and-turn-continuity.md`](session-lifecycle-and-turn-continuity.md).

## 1. Configuration sources and authority

Alt Theory uses Pi's native configuration store rather than a parallel model
registry. The local agent directory is resolved through Pi's `getAgentDir()`;
the product's local-mode setup may select it with `PI_CODING_AGENT_DIR`.

The relevant files are:

- `models.json` — provider blocks, endpoint/API information, model rows, and
  optional environment-variable key markers. A model row may contain an id,
  display name, reasoning flag, capability fields, compatibility fields,
  costs, and an optional user-corrected `thinkingLevels` list.
- `auth.json` — Pi-native stored API-key or OAuth credentials. The Alt Theory
  read view exposes credential state, not key plaintext. Literal API keys are
  written through Pi's `ModelRuntime`; environment-variable names remain in
  the provider block for Pi to resolve at runtime.
- `settings.json` — Pi's active/default provider and model, written and read
  through `SettingsManager` as `defaultProvider` and `defaultModel`.

`web-server/config-store.ts` is the management layer over those files. Its
write paths validate provider/API names, reject Pi's `!command` key form,
normalize provider-specific base URLs, write JSON atomically, and re-read the
normal view after saving. Read views sanitize stale auth markers in memory
without writing; only an explicit write persists repaired state. See
`config-store.ts` (`readProviderView` and the provider write paths).

The saved model list is authoritative for the configured provider. Fetching a
provider list returns candidates to the settings UI; it does not silently
replace the saved list. Pi built-in model metadata is bootstrap/fallback
metadata for built-in providers, not permission to silently mutate a user's
saved model list. This is the configuration contract described in
[`information-architecture.md`](information-architecture.md), §Model and
provider configuration.

## 2. Provider and model views

`listProviders(agentDir)` builds the safe settings view from `models.json`,
Pi's built-in provider/model catalogue, credential state, and
`settings.json`'s active pointer (`config-store.ts`, `listProviders`). A configured
provider with a non-empty saved model list uses that list. GitHub Copilot
intersects those saved ids with the credential's `availableModelIds` at read
time; the saved file is not rewritten. A built-in provider without a saved
block can be represented from Pi's built-in model list when it is otherwise
discoverable.

The view combines several different kinds of fact; they must not be treated as
one source:

- **Saved configuration:** provider id, API adapter, base URL, saved model
  rows, and key marker.
- **Credential state:** stored API key, OAuth credential, configured
  environment variable, or missing credential. OAuth status is read from
  Pi's `auth.json` metadata.
- **Capability metadata:** model fields saved by the user, returned by a
  provider endpoint, supplied by the local models.dev cache, or supplied by
  Pi's built-in model definitions.
- **Active pointer:** the deployment/global default from `settings.json`.

The frontend consumes this view through `/api/config/providers` and edits it
through the corresponding config routes. `ModelConfigPage.tsx` keeps the
settings editor's draft separate from saved provider state, merges fetched
model rows into the draft, and explicitly calls the active-model route when
the user chooses a default (`frontend/src/pages/ModelConfigPage.tsx`).

## 3. Model discovery and capability metadata

### Saved and built-in metadata

For each visible model, `availableThinkingLevels` is resolved in this order:

1. the model's user-corrected `thinkingLevels` in `models.json`, when it names
   at least one level;
2. the saved `thinkingLevelMap`, by Pi's own rule — the levels Pi will really
   offer (a switch model offers `off` and its on level);
3. a matching `reasoning_options` entry in the local models.dev cache (kept
   in memory with only the fields these lookups read; before the first
   successful fetch, or offline, the snapshot shipped at
   `agent-assets/model-presets/models-dev-snapshot.json.gz` answers —
   regenerated by `scripts/refresh-models-dev-snapshot.ts`);
4. Pi's built-in `thinkingLevelMap` for a built-in model.

The resolved `availableThinkingLevels` is a view field; it is not persisted
back into `models.json`. A saved `thinkingLevels` correction is normalized to
the supported vocabulary (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`,
`max`). A catalog entry with no effort values can therefore leave a model with
no selectable effort levels even if other metadata says `reasoning: true`.
`reasoning: true` alone is not a universal thinking-level contract.

On an explicit provider write (`upsertProvider`), a saved row that omits
`thinkingLevelMap` gets one from Pi's shipped definition of the same model
first (same provider id, or same base URL and model id — the one Pi's request
code was built against), then from the local models.dev cache (match as the
picker: provider name, then base URL, then model id). The switch format that
goes with it (`compat.thinkingFormat`, `supportsReasoningEffort`) comes from
the same source. A user-supplied `thinkingLevels`, `thinkingLevelMap`,
`reasoning`, or format is kept. User-supplied `thinkingLevels` also produce a
`thinkingLevelMap` so Pi's runtime reads the same levels.

`thinkingLevels: []` is the explicit "thinking, no effort levels" choice (the
settings page's *No thinking effort levels*, shown checked whenever the
offered levels hold at most one non-`off` level). Such a model gets on/off
— `off` plus one level, no effort ever sent — where a switch format is known,
and otherwise a table with no level, so no thinking parameter is sent and the
provider's default applies. A reasoning model that neither Pi nor models.dev
knows gets that same empty table. Pi's own `off` is never sent as an effort
value: an off level carries the provider's word where models.dev names one
(`none`), and otherwise the key is left out, which makes Pi send nothing for
it. A miss everywhere writes the row as supplied — no network, no error, and
no migration of already-saved rows until the next edit/save.

The thinking level a session runs at is decided in one place,
`resolveThinkingLevel()` (`web-server/thinking-level.ts`). It takes the
model's supported levels and the user's explicit choice, if any, and returns
`{level, source, chosen}` with `source` one of `user`, `model-default`, or
`clamped`. With no choice it picks the lower positional midpoint of the
non-`off` levels, or `medium` when no levels are known — a default for opening
or applying a model, not a persistent app-wide preference. A chosen level the
model cannot run is clamped by Pi's own rule (nearest higher supported level,
else nearest lower) and reported as `clamped` with the choice kept; it is
never silently replaced. `thinkingLevelsForModel()` (`config-store.ts`) supplies
the registry's level list for the draft path; a live session uses Pi's
`getSupportedThinkingLevels(model)` (`thinking-level.test.ts` pins parity with
pi-ai's clamp).

### Provider fetch

`fetchProviderModels()` reads a saved provider definition and fetches the
provider's model endpoint. A draft can be fetched before it is saved through
`fetchProviderModelsFromDraftResult()` in `config-store.ts`. The
endpoint response is normalized from the common array, `{data: [...]}`, or
`{models: [...]}` shapes; ids, names, input modalities, context/output limits,
reasoning options, and thinking-level maps are retained when recognizable
by the same fetch helpers.

The endpoint and authentication details depend on the provider/API definition:

- ordinary providers use a normalized `/models` URL, with an additional
  `/v1/models` attempt for Anthropic-compatible endpoints when needed;
- the OpenAI Codex OAuth route uses its Codex model endpoint and may send the
  account id extracted from the credential token;
- OAuth-backed xAI and Codex discovery uses the provider's Pi/built-in route;
- OpenCode Go uses `https://opencode.ai/inference/go/v1/models`, split into
  Chat Completions, Responses, Anthropic Messages, and Google Generative AI
  views. Dated official-route corrections take precedence over bundled Pi
  metadata, saved classification, and the local catalogue. A returned model
  that cannot be classified is retained and reported as unclassified.
- Go's protocol-specific inference routes use Bearer authentication. The core
  Pi header hook and the shared auxiliary-completion path send the conversation
  ID as `x-opencode-session`, including for custom provider names. Legacy
  `/zen/go` base URLs are normalized when saving provider configuration.

The implementation retries a failed request once, bounds each request, and
reports endpoint/JSON/model-list failures as configuration errors. Provider
fetch is discovery; saving the resulting rows is a separate user action.

## 4. Defaults and usability

`readActive()` reads the configured default through Pi's `SettingsManager`.
`usableActive()` verifies that the pointed-to provider has a usable credential,
at least one model, and the pointed-to model id. If the pointer is stale, it
repairs it to the first usable saved/built-in model; if no usable provider
exists, it clears the default pointer (`config-store.ts`, `usableActive` and
the active-pointer write path). A default is a convenience, not the only way
to choose a model.

`getRuntimeModelConfig()` returns the current usable provider/model plus the
Pi `models.json` and `auth.json` paths. `getConfigStatus()` exposes whether any
provider is usable and whether the active pointer is usable. An expired OAuth
credential is checked through Pi's runtime auth resolver by
`getVerifiedConfigStatus()`; a timeout or refresh failure marks the active
configuration unusable without deleting the provider (`config-store.ts`).

Before a local prompt can run, the backend requires a usable provider/model
configuration. `createAltTheorySession()` creates a Pi `ModelRuntime` from the
configured paths, resolves the requested provider/model, and refuses an unknown
or incomplete explicit selection. When no explicit model is supplied, the core
installs an inert “No model selected” placeholder; the application blocks
sending until a usable model is selected (`core/alt-theory-core.ts`,
`createAltTheorySession`).

## 5. From configuration to runtime state

The transition is distributed across three boundaries:

```text
models.json + auth.json + settings.json
             │
             ▼
web-server/config-store.ts
  safe provider view / active runtime config / capability view
             │
             ▼
SessionService.modelArgsFor()
  deployment default or persisted session override
             │
             ▼
createAltTheorySession()
  Pi ModelRuntime + resolved Model
             │
             ▼
SessionService.applyThinking()
  resolver answer against the live model → Pi setThinkingLevel
             │
             ▼
live Pi session state, assembly manifest, snapshot.thinking
```

`SessionService.resolveRuntimeModelConfig()` obtains the deployment/global
configuration through the configured resolver.

`modelArgsFor()` applies a persisted session override over that deployment
configuration. It carries the override's provider/model id and only an
explicit thinking choice (the override's, else the deployment config's).
`createAltTheorySession()` resolves the model through the `ModelRuntime`
created with the current `models.json` and `auth.json` paths; once the managed
session exists, `applyThinking()` resolves the choice against that model's
supported levels, sets it on Pi, and records the answer in `managed.thinking`,
which the session snapshot exposes as `thinking`. Pi's
`thinking_level_changed` is subscribed: a level Pi moves on its own is
reported as `clamped`. The draft (pre-session) path resolves the same way
from the registry's levels, so the chip renders the resolver's answer in both
states and computes no level itself.

The resulting model/provider are live runtime state. The assembly manifest
records the effective provider/model for inspection, while the v0.4 session
header preserves the optional `modelOverride` that determines later open/resume
behavior. The manifest is evidence of what was applied; it is not the global
configuration source.

## 6. Per-session model selection

A materialized session may persist:

```json
{
  "modelOverride": {
    "provider": "provider-id",
    "modelId": "model-id",
    "thinkingLevel": "high"
  }
}
```

The override is stored in that session's `records/session.json`. It takes
precedence over the deployment/global default on creation and open/resume. If
its thinking level is omitted, the model-specific initial-level resolver is
used. A valid user override does not require the global default to be valid.

`set_session_model` calls `SessionService.setSessionModel()`. The choice is
accepted whether or not a turn is running: while idle it applies now; during a
run it is deferred through the session's run state and applied when the turn
ends or is stopped, with the pending value in the snapshot (see the session
lifecycle document). The applier, `applyModel()`, persists or clears the
header field and, for a resolvable choice, switches the live Pi session
through `switchLiveModel()` — the one path shared with the subagent fallback:
thinking resolved against the target model, Pi `setModel`, manifest and
header updated. A choice absent from the current runtime registry is persisted
and reported as applying on the next open; the running model keeps its level,
re-resolved so a user choice is never replaced. Clearing the override
symmetrically returns the session to the effective deployment default when
that default resolves. Changes append a `model_override_changed` event.
Fork/related-session creation passes the parent's override, including a
hand-picked thinking level, when the child is created; the child then has its
own session header and runtime state. A `thinkingLevel` in the override means
the user chose it; its absence means the resolver's model default applies.

If an override's model is no longer in `models.json` when a conversation is
reopened, the open path catches Pi's unknown-model error, opens with the
deployment default, and records a visible resume warning. The stale override
remains in the header so a later reopen can restore it if the model returns
(`session-service.ts`, `openManagedRuntime`). This is current recovery behavior, not a
claim that the manifest is authoritative for future opens.

## 7. Runtime model fallback

Settings > General offers a dedicated compaction model. With a dedicated
model selected, both manual and automatic compaction try it first and let Pi
fall back to the conversation's model when the request fails. The selection
does not change the model used for subsequent conversation turns. The default
setting uses Pi's normal compaction. Import summary generation uses the same
dedicated selection with the application default as its final candidate.

The one runtime fallback is the **subagent preset chain**: a child-session
initial-spawn chain, resolved against the parent's live `ModelRuntime` and
governed by the agent-team mechanism (`session-service.ts`
`trySubagentModelFallback`, `core/model-switch.ts`). It applies only until the
child first produces work. Its preset semantics belong with agent behavior and
session lifecycle; this document only records that it shares the runtime model
registry and is not a provider discovery source. (The deployment-level
`ALT_THEORY_MODEL_FALLBACK_PATH` chain, which nothing set, was removed on
2026-09-26.)

## 8. Interfaces and current coupling

The effective mechanism crosses these interfaces:

- `web-server/config-store.ts` — native-file persistence, provider views,
  capability enrichment, fetch/normalization, active-pointer repair, and
  connection probes;
- `web-server/server.ts` — HTTP routes exposing the config-store operations;
- `frontend/src/pages/ModelConfigPage.tsx` and model-chip components — saved
  provider editing, default selection, capability display, and conversation
  choice;
- `web-server/session-service.ts` — deployment resolution, session override
  precedence, live model switching, resume recovery, and fallback switching;
- `web-server/thinking-level.ts` — the thinking-level resolver (midpoint
  default, Pi's clamp rule, provenance);
- `web-server/run-state.ts` — accepts or defers a model switch during a run;
- `core/failure.ts` — the failure envelope the fallback rules match on;
- `core/alt-theory-core.ts` — Pi `ModelRuntime` creation and concrete model
  resolution;
- Pi's `ModelRuntime`/`SettingsManager` — credential handling, provider/model
  registry construction, active settings, and SDK-specific runtime behavior.

Consequently, a provider/model change can affect settings views, draft
selectors, session materialization, existing-session reopen, live model
switching, and fallback behavior through different paths. This document maps
those seams; it does not claim one shared in-memory registry or one lifecycle
for every path.

## 9. Boundary clarity

This is a high-level module in the Architecture map because provider/model
configuration is a coherent product mechanism with identifiable persisted
state, capability metadata, selection rules, and runtime interfaces. Its
implementation boundary is currently uneven: the durable store and discovery
logic are centralized in `config-store.ts`, but runtime selection and session
state are distributed between `SessionService`, the core runtime wrapper, the
frontend, and Pi.

The module therefore owns the facts and interfaces above, not every occurrence
of a provider/model string in the repository. Agent-team preset chains,
conversation lineage, and general run continuity remain in their owning
Architecture documents even when they resolve through the same Pi model
runtime.

## 10. Verification anchors

Focused tests that pin the current behavior include:

- `web-server/backend-server.integration.ts` — thinking-level
  midpoint selection and model-list metadata normalization;
- `web-server/backend-server.integration.ts` — OpenCode Go provider
  family classification and retention of endpoint-returned models;
- `web-server/backend-server.integration.ts` — built-in OAuth
  resolution, exact saved model-list preservation, and OAuth fetch behavior;
- `web-server/backend-server.integration.ts` — draft/session model
  override WebSocket state;
- `web-server/config-store.test.ts` — native config persistence and
  response-envelope normalization;
- `web-server/config-store.test.ts` — provider write fills Pi-readable
  `reasoning` / `thinkingLevelMap` from the local catalog; a miss stays
  bare; user-explicit `thinkingLevels` survive; a model Pi ships a definition
  for takes Pi's thinking fields whatever the provider is called; a model with
  thinking but no effort levels, and a ticked `off`, send no effort on the wire
  (request bodies captured through Pi's real runtime);
- `web-server/session-service.test.ts` — persisted session model
  override behavior;
- `web-server/session-service.test.ts` — a fork preserves the parent's explicit
  thinking choice as part of the copied override;
- `web-server/thinking-level.test.ts` and the v1.5 cases at the end of
  `session-service.test.ts` — user level kept or reported clamped, model
  default, deferred switch applied at settle.

The repository-wide backend command remains the authoritative broader check:

```text
npm run test:backend
```
