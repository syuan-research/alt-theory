---
doc_type: architecture
slug: core-session-engine
scope: Alt Theory's high-level module map and managed-session integration overview
summary: Compatibility entry point for the current session substrate, neighboring modules, and their interfaces
status: current
last_reviewed: 2026-09-15
tags: [core, backend, session, architecture-map]
depends_on: []
---

# Architecture: Core Session Engine

This file remains the public compatibility entry point for Alt Theory's session
architecture. It is now an overview and navigation map, not the detailed source
of truth for every session-related behavior. Follow the owning document before
changing a module.

## How to use this map

Start with the high-level module that owns the behavior being changed. Read the
linked document and its verification anchors, then inspect the current code. If
the change crosses modules, read each affected owner and preserve the interface
described here. Do not use this map to infer that the implementation is cleanly
partitioned.

The map is grounded in current implementation. It provides ownership and
navigation, not a complete file partition or an immediate refactor mandate.
Historical coupling may cross these module boundaries and is recorded below.

## High-level modules

The following modules are current, high-level mechanisms. “Module” is used in
the scale-agnostic `codebase-design` sense: a mechanism with an interface and
an implementation, including one that spans frontend, backend, storage, or
several files. Each module has implementation evidence, but its code boundary
may be uneven.

| Module | Owning document | Current boundary maturity |
|---|---|---|
| Session lifecycle and turn continuity | [`session-lifecycle-and-turn-continuity.md`](session-lifecycle-and-turn-continuity.md) | Coherent mechanism; historically coupled in `SessionService` and runtime code. |
| Conversation lineage and related sessions | [`branch-family-semantics.md`](branch-family-semantics.md) | Relatively clear behavioral boundary, with shared session/workspace interfaces. |
| Agent behavior and prompt composition | [`agent-behavior-and-assets.md`](agent-behavior-and-assets.md) | Coherent mechanism; prompt assembly and runtime asset loading remain coupled. |
| Provider/model configuration and selection | [`provider-model-configuration-and-selection.md`](provider-model-configuration-and-selection.md) | Coherent mechanism; persistence, UI, runtime resolution, and Pi are distributed. |
| Workspace, files, and action safety | [`workspace-files-and-action-safety.md`](workspace-files-and-action-safety.md) | Coherent policy mechanism; roots, lifecycle, routes, and Pi interception are distributed. |
| Access policy, study designation, export marker, and deletion | [`research-identity-visibility-privacy-and-retention.md`](research-identity-visibility-privacy-and-retention.md) | One seam (`web-server/access-policy.ts`, local policy only); designation and marker are stable; researcher workflow remains provisional. |
| External-session import | [`session-import-adapters.md`](session-import-adapters.md) | Relatively clear adapter boundary in front of the ordinary session path. |

The maturity descriptions are honest descriptions of the current code, not
quality grades. They do not require every file to move under its module or every
historical coupling to be removed.

## What the session substrate connects

The managed session is the shared execution substrate for desktop, local API,
reopened, replaced, imported, related, and subagent conversations.
The important current interfaces are:

```mermaid
flowchart LR
  UI[React shell] <-->|WebSocket| WS[web-server/server.ts]
  UI -->|REST| WS
  WS --> SS[SessionService]
  WS --> F[LocalAgentFacade]
  LOCAL[Local applications] <-->|HTTP/SSE| EXT[Local Agent routes]
  EXT --> F
  F --> SS
  SS --> CORE[core/alt-theory-core.ts]
  CORE --> PI[Pi AgentSession / ModelRuntime]
  CORE --> ASSETS[agent-assets]
  SS --> HIST[Pi JSONL history]
  SS --> RECORDS[Alt Theory records]
  CONFIG[config-store.ts] --> SS
  LINEAGE[session-store.ts / lineage] --> SS
```

See [calling Alt Theory from another local application](session-lifecycle-and-turn-continuity.md#calling-alt-theory-from-another-local-application)
for runtime ownership, approvals, and reconnect. The
[local Agent API reference](reference/local-agent-api.md) covers client requests.

Since Pi 0.86 the Pi JSONL history also carries the model-visible prompt and
tool loadout: the first request stores one `system` message with every prompt
section and tool declaration (about 64 KB for an Alt Theory conversation), and
later changes (a permission switch, a working-folder change) store patch
`system` messages. Pi builds each provider request from that history (0.87:
the session file, not `agent.state.messages`, is canonical); Alt Theory folds
the system messages into one current prompt at the head of every request
(`createSystemHeadExtension`, the pre-0.86 shape) and keeps Pi's cache warming
off. Alt Theory's
transcript projection, snippets, search, and export skip `system` messages,
`context_edit`, and `usage` entries; after moving the Pi leaf, Alt calls
`session.refreshContext()`.

### Shared implementation anchors

These are integration anchors, not a claim that one file owns every behavior:

- `alt-theory-app/web-server/session-service.ts` — managed runtime registry,
  materialization, open/reopen/replacement, run operations, conversation
  subscription, agent-team delivery, and several cross-module mutations.
- `alt-theory-app/core/alt-theory-core.ts` — Pi runtime/resource loading,
  prompt/runtime assembly, tools, workspace roots, and interception binding.
- `alt-theory-app/web-server/server.ts` — REST and WebSocket boundaries,
  draft creation, and surface protocol dispatch.
- `alt-theory-app/web-server/access-policy.ts` — who may list a conversation
  and read or act on its content; every route asks it.
- `alt-theory-app/web-server/session-store.ts` — persisted session discovery,
  detail/transcript projection, lineage derivation, and family-facing records.
- `alt-theory-app/web-server/session-records.ts` — foundation record schemas and
  durable session paths.
- `alt-theory-app/web-server/config-store.ts` — provider/model configuration
  persistence, discovery views, and capability metadata.
- `alt-theory-app/web-server/run-state.ts`, `thinking-level.ts`,
  `child-outcome.ts`, and `alt-theory-app/core/failure.ts` — the four
  single-rule modules the v1.5 round added inside the session substrate: run
  phase and deferred switches, thinking-level resolution, lead-facing child
  outcomes, and the shared failure envelope. Each owning document above
  records their facts.
- `alt-theory-app/core/agent-assets.ts` — curated runtime asset roots and hashes.
- `alt-theory-app/web-server/websocket-protocol.ts` — shared transport types.

The running web server retains one derived session catalog per data directory
before startup invariant healing runs. List requests, startup heal, trash
retention, and agent lookup share the catalog in `session-store.ts`. A change
to a session's durable records refreshes that row on the next catalog read.
Adding or removing folders reconciles directory names separately. The catalog
persists a purely derived, stat-fingerprinted cache in
`session-catalog-cache.json` (plus the last trash-sweep timestamp) so restarts
skip re-parsing unchanged `runs.jsonl` and Pi JSONL tails; missing or corrupt
cache entries rebuild cleanly from durable records. The same lineage projection
still runs over the resulting rows, including Trash. The WebSocket remains the
source of live activity. Approval transitions update the badge in place, while
changes to durable list fields can request a fresh snapshot from the catalog.

### Persistence and authority

Pi's JSONL history remains the conversation-body authority. Alt Theory's
`records/` files are thin control and projection records: session headers,
assembly/resume manifests, metrics, events, run lineage, security audit, and
optional UI aliases. They must not become a second conversation-body store.

The owning documents explain which record is authoritative for each mechanism:

- lifecycle, runs, active-leaf projection, retry/continue, compaction, and
  live-run state — [`session-lifecycle-and-turn-continuity.md`](session-lifecycle-and-turn-continuity.md);
- immutable lineage, family membership, promotion, deletion/restore, and family
  workspace unity — [`branch-family-semantics.md`](branch-family-semantics.md);
- provider/model configuration, defaults, capability metadata, overrides, and
  runtime resolution — [`provider-model-configuration-and-selection.md`](provider-model-configuration-and-selection.md);
- workspace roots, file routes, approvals, guarded actions, and audit —
  [`workspace-files-and-action-safety.md`](workspace-files-and-action-safety.md);
- access policy, study designation, the export marker, and what deletes a
  conversation —
  [`research-identity-visibility-privacy-and-retention.md`](research-identity-visibility-privacy-and-retention.md);
- source provenance and imported-session records —
  [`session-import-adapters.md`](session-import-adapters.md).

## Important cross-module interfaces

### Session lifecycle and neighboring modules

`SessionService` assembles and manages the live `AgentSession`, but the
selection and policy details belong elsewhere:

- prompt layers, roles, custom instructions, knowledge declarations, skills,
  and generated facts are owned by
  [`agent-behavior-and-assets.md`](agent-behavior-and-assets.md);
- provider/model resolution and session overrides are owned by
  [`provider-model-configuration-and-selection.md`](provider-model-configuration-and-selection.md);
- workspace roots, tools, approvals, and action mediation are owned by
  [`workspace-files-and-action-safety.md`](workspace-files-and-action-safety.md);
- lineage, family membership, and related-child semantics are owned by
  [`branch-family-semantics.md`](branch-family-semantics.md);
- access, study designation, the export marker, and deletion are owned by
  [`research-identity-visibility-privacy-and-retention.md`](research-identity-visibility-privacy-and-retention.md);
- imported sessions enter the ordinary lifecycle after adapter preflight and
  projection, as described in [`session-import-adapters.md`](session-import-adapters.md).

An implementation change may therefore touch `SessionService` without making
the changed behavior part of the lifecycle module. Use the owning document and
the interface being changed to decide where the factual documentation belongs.

### Current historical coupling

The current process is not seven isolated code packages. In particular,
`SessionService` still contains or coordinates prompt assembly, model
resolution, workspace changes, agent-team delivery, privacy/retention updates,
and lineage-adjacent operations. The core runtime also combines resource
loading, tools, workspace policy, and Pi interception. Frontend surfaces,
backend routes, persisted records, and Pi runtime behavior form one product
mechanism across several trees.

Within `SessionService`, session assembly has one resolver (v1.5 part 2,
card 6): `assemblyArgs({sessionId, selectors, workspace, modelArgs, altMode,
forkPurpose})` produces the shared `AltTheoryConfig` keys (asset paths, role
/ soul / instruction resolution, KB, app-settings-driven flags, trusted and
skill roots, external skills, extension factories, agent-team tools and
prompt sections, and the live folder-policy reader). The four
open paths — `createManagedFromDirs`, reopen, replace with new selectors,
`openManagedRuntime` — spread it and add only what names the session on
disk (dirs, cwd, Pi file, original manifest, cwd override). A new assembly
input lands in the resolver once.

This coupling is a current fact. It is not evidence that all of these concerns
should be merged, nor evidence that the current map has already been enforced by
code. When authorized work touches a module, improving locality or clarifying
an interface is useful when the benefit justifies it; there is no repository-wide
cleanup tax.

## Supporting maps and cross-cutting references

These documents remain useful but are not additional high-level modules:

- [`information-architecture.md`](information-architecture.md) — product-surface
  placement, user-visible state, and navigation rules. It points to owning
  module documents for detailed behavior.
- [`researcher-console.md`](researcher-console.md) — current researcher-facing
  surface facts. Its study/review product meaning is provisional; unfinished
  user stories and pause reasons remain in private issues or SWE Plans.
- [`i18n.md`](i18n.md) — the small cross-cutting language mechanism.
- [`repo-structure-v0.3.md`](repo-structure-v0.3.md) — public repository and
  documentation boundaries; the filename is retained for link compatibility.
- [`local-windows-bundle.md`](local-windows-bundle.md) — historical pointer to
  the current release procedure.
- [`adr/`](adr/) — durable design choices and their trade-offs. The former
  [`prompt-cache-safety.md`](prompt-cache-safety.md) path is a compatibility
  pointer to [`adr/0004-prompt-cache-safety.md`](adr/0004-prompt-cache-safety.md).

Supporting documents may describe current facts or cross-cutting placement. They
must not silently become a second detailed owner for one of the seven modules.

## Current truth, intent, and partial features

Architecture records the system that exists now. A proposed or target design
belongs in the active private SWE Plan until it is implemented. An accepted ADR
may precede implementation, but this map and its owning Architecture documents
must not describe the target as current fact.

Code existence does not prove design intent. Describe current behavior from code
or runtime evidence. State a stronger invariant, rationale, or intentional
constraint only when an ADR or traceable Owner source supports it.

An implemented feature that was paused may keep a module document if its
implemented portion has a coherent contract; that document must state the
partial boundary and current gap. If implementation remains scattered and the
business logic is unsettled, keep useful current facts in the most natural
existing Architecture document, while the pause, unfinished user stories, and
future direction stay in a private issue or SWE Plan. Do not create a new public
document type for this case.

The current researcher console follows the latter rule: its implemented surface
facts remain documented, while its unresolved study setup, comparison protocol,
review meaning, and export direction are not Architecture facts.

## Verification and change guidance

For an Architecture update or reorganization:

1. Read this map and the owning module document.
2. Verify changed claims against current code, tests, or runtime evidence.
3. Check links and remove duplicate detailed claims from this overview.
4. Update only the factual scope affected by the authorized work.

Use the focused verification anchors in each owning document. The broad backend
check is:

```text
npm run test:backend
```

For module/interface/seam/depth questions, load the `codebase-design` skill.
For changing product terms or conceptual relationships, load
`domain-modeling`. For public Architecture or ADR maintenance, load the
`architecture` skill. Adding, deleting, splitting, merging, renaming, or
redefining a high-level module changes this map and must be discussed with the
Owner before it is persisted.

## Related decisions

The most relevant durable decisions are:

- [`ADR 0001 — session-scoped security extension`](adr/0001-session-scoped-security-extension.md)
  — Pi-native interception with Alt-owned session roots, approvals, and audit.
- [`ADR 0002 — mediated child-session substrate`](adr/0002-mediated-child-session-substrate.md)
  — related and subagent work uses ordinary managed sessions. The retired
  Helper conversation kind now reads as an ordinary root or listed side chat.
- [`ADR 0003 — deterministic external-session import`](adr/0003-deterministic-external-session-import.md)
  — source-specific projection, provenance, and explicit loss/refusal.
- [`ADR 0004 — prompt-cache safety`](adr/0004-prompt-cache-safety.md)
  — truthful short-horizon prefix reuse without an application TTL model.
- [`ADR 0005 — project-owned folder composition`](adr/0005-project-owned-folder-composition.md)
  — projects have stable identity and own companion folders; sessions persist
  only their main folder.
- [`ADR 0006 — Pi-owned queued-prompt lifecycle`](adr/0006-pi-owned-queued-prompt-lifecycle.md)
  — Pi owns the live queue, while visible delivery waits for Pi to start the
  queued user turn.
- [`ADR 0007 — user file edits versus agent write permission`](adr/0007-separate-user-file-edits-from-agent-write-permission.md)
  — local user editing has its own authority and optimistic conflict boundary.
- [`ADR 0008 — per-conversation client state and request receipts`](adr/0008-per-conversation-client-state-and-request-receipts.md)
  — one pure client transition per conversation; every request answered once.

These ADRs explain selected durable “why” choices. They do not replace the
current-behavior documents linked above.
