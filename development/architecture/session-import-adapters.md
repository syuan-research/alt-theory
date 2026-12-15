# Session Import Adapters

The durable import boundary is recorded in [ADR 0003](adr/0003-deterministic-external-session-import.md).
This document owns the implemented adapter behavior; the ADR explains the
determinism, provenance, and refusal trade-off.

This document describes the session-import behavior implemented in the product.
Upstream harness storage research lives under
`development/compound/research-agent-session-history/`. Historical decisions
and feature records are not the current behavior contract.

## Boundary

Session import is a local-only adapter layer in front of the existing session
engine. It does not introduce another runtime or managed-session type.

The implemented boundary is:

1. discover source roots;
2. classify an earlier import as `new`, `unchanged`, or `changed`;
3. preflight the complete selected root;
4. project verified source semantics to Pi JSONL;
5. register that JSONL through the normal managed-session path;
6. open and continue it as an ordinary Alt Theory session.

The import check offers a shorter import when the adapter projects a source
compaction boundary. This keeps the latest readable summary and retained
messages, without copying source files that contain the discarded prefix.
For either import scope, the user can proceed without an unavailable source
summary or select Add summary to generate one during import. The dialog closes
on submission. Summary generation and registration continue at the app shell,
which shows the result and refreshes the project and conversation lists.
Successful background imports highlight the new row once when the sidebar is
open and its search is closed. The notification opens the conversation on
demand. A failed import can reopen the checked selection with its options.
The Settings > General compaction model is tried first, with the application
default as the fallback. If neither can be resolved, the import notice links to
the model setting and offers to return to the selected import.
Pi's summary generator uses recent discarded turns and up to
50 earlier user messages, preserving the first 10 and last 40 across longer
histories. The selected model's context window bounds each request. If the recent
segment exceeds that budget, it prioritizes its newest turns and the
completion notification reports the shortened input.

`session-import.ts` owns the `ImportAdapter` interface
(`{harness, label, discover(), matchesPrior(), fingerprint(),
preflight(), register()}`) and one adapter table keyed by harness. Shared
discovery dispatch, repeat classification, managed registration,
provenance, aliases, workspace validation, and atomic cleanup live there;
each harness row carries its own discovery, preflight, and registration
mapping. The external harness readers are:

- `opencode-session-import.ts`
- `opencode-v2-session-import.ts` (V2 reader behind the OpenCode adapter)
- `codex-session-import.ts`
- `grok-session-import.ts`
- `claude-code-session-import.ts`
- `antigravity-session-import.ts`
- `minimax-session-import.ts`
- `deepseek-harness-session-import.ts`

Adding a harness means one adapter module plus one table row (and the
`IMPORT_HARNESSES` tuple entry and i18n labels); a backend test asserts the
table and the frontend `IMPORTABLE_HARNESSES` union agree.

The local API exposes the ready harnesses through
`GET /api/session-import/harnesses`, discovery through
`GET /api/session-import/:harness/sessions`, and preflight/import through
`POST /api/session-import/:harness`.

## Three representations

An import keeps three concepts separate.

### Recoverable visible transcript

This is the conversation a person should see: recoverable user and assistant
messages, thinking, tool activity, images, attachments, errors, and compact
boundaries. Source model-context snapshots are not automatically a UI
transcript; doing so can create fake user-only histories.

### Portable active context

This is the verified context that Pi should use when the conversation
continues. A plaintext source summary may become native Pi compaction.
Encrypted or provider-private state cannot. When an exact compact summary is
unavailable, the adapter retains the recoverable transcript and inserts a
labelled limitation rather than inventing a replacement summary.

### Raw source evidence

Every selected root record is retained as raw Pi custom data or in a managed
source snapshot. Available child/subagent material is copied as indexed
`records/source-context/` evidence. Raw retention is searchable recovery
material; it is not a claim that Pi replayed the same semantics.

## Preflight and refusal

External-session `preflightOnly` parses the complete selected root before
managed storage exists. The result contains either:

- prepared Pi JSONL and declared transformations; or
- a structured refusal with source record type, count, and reason.

Known transformations use native Pi/transcript forms where available.
Historical system/project/reminder text becomes labelled collapsed context,
not a human message. Lifecycle/provider activity becomes an existing marker,
labelled provenance, or raw-only evidence.

Unknown active semantics, malformed content, ambiguous lineage, and unmatched
tool pairs refuse the selected session. An explicit source interruption may
close a missing tool result with a labelled error; a call with no output and no
interruption evidence still refuses.

After successful preflight, registration parses the prepared Pi JSONL again,
creates the managed session, opens the Pi file, writes foundation/provenance
records, and removes the newly allocated session root if any step fails.

## Managed records and repeat import

`records/session-import-source.json` stores:

- harness and source store;
- source IDs and fingerprint/version;
- declared transformations;
- source snapshot/context pointers;
- import ordinal and timestamp.

Discovery compares the current source version or fingerprint with prior
records:

- `new`: no earlier import;
- `unchanged`: open the latest matching managed session;
- `changed`: create a new managed session.

A changed source never merges into or overwrites an Alt Theory continuation.
The alias is
`{source name} · {harness} import {date} #{ordinal}`.

The imported cwd uses the normal `workspace.primaryDir`. It must exist unless
the caller supplies an existing replacement. Import resolves that folder to an
existing project by exact main-folder match first, then exact secondary-folder
match. On Windows, ordinary and namespace-prefixed spellings of the same drive
or network path match the same project. Multiple secondary matches are ordered
by the latest actual conversation activity within each project, using
shared/session-recency.ts; preflight returns
the candidates and selected project. The dialog preselects the most recent and
allows a change without another confirmation. The selected project's main folder
becomes the imported conversation's main folder. With no match, successful import
registers a new project for the source/replacement folder. No standalone target
or parent-directory matching is offered. Mode, role, soul, tools,
permissions, model, and system prompt are normal Alt Theory runtime choices;
source runtime configuration is historical evidence, not active
configuration.

On reopen, Pi's loaded final entry remains active until persisted Alt Theory
run state selects another leaf. Transcript reads rebuild from persisted Pi
history. The first Alt Theory run invokes `imported-session-context`; that
skill can search one bounded child artifact when source context is relevant.
Later runs are ordinary prompts.

## Implemented harness behavior

### Pi

Pi is registered through the same adapter table as the external harnesses.
Discovery lists `~/.pi/agent/sessions` (overridable by `PI_SESSIONS_DIR`),
including encoded-cwd subdirectories, and does not use Alt Theory's isolated
`PI_CODING_AGENT_DIR`. Preflight verifies the source
file is readable, parses to a session header plus at least one entry (the
current tip), and reports the file's sha256 fingerprint; the prepared
import is the source JSONL itself with no transformations. Registration
copies that JSONL into the managed history directory through the shared
path. Repeat classification compares the stored fingerprint with the
current file hash; Pi source sessions only reach disk once they contain an
assistant turn, so user-only drafts are not discoverable.

### OpenCode

The adapter opens the SQLite store read-only and lists unarchived root sessions
only. Stored messages and parts form the recoverable transcript; OpenCode's
compaction selection separately determines portable active context.

Implemented mappings include text, collapsible reasoning, distinct historical
system snapshots, assistant errors, paired tools, images, tool-result image
attachments, and plaintext compaction. Text/directory file parts already
represented by source-visible text remain raw; other non-replayable files use
labelled placeholders. Unknown V1 parts or tool states refuse.

V2 reads `session_v2`, ordered `session_message` rows, and attached
`session_part` rows. A migrated V2 row at the same revision as its V1
counterpart uses the existing V1 projection. A newer or V2-only row uses the
V2 reader. Both use the same session ID for repeat detection. V2 maps text,
reasoning, tool pairs, embedded and SQLite-backed images, plaintext compaction,
and historical skill or shell context. Other message types remain in raw
source records.

### Codex

Discovery combines saved rollout files with metadata and rollout paths from
`state_5.sqlite.threads`. It excludes archived, attached, and subagent threads.

The default session directory is `$CODEX_HOME/sessions` or `~/.codex/sessions`.
For the state database, `CODEX_STATE_DB_PATH` takes precedence, followed by
`sqlite_home` in the selected Codex home's `config.toml`, the inherited
`CODEX_SQLITE_HOME`, and the selected home. A relative `sqlite_home` in that
file resolves from its directory.
Discovery accepts both JSONL and Zstandard-compressed JSONL. A state index
path that still points to the uncompressed file can resolve to its compressed
sibling. Discovery scans the session directory even when the read-only state
index is available. It lists each thread ID once, taking the first candidate
in descending rollout filename order. Discovery reads the complete initial
metadata record and bounds the bytes read for the preview separately.
The state index supplies titles and visibility metadata. Missing titles use
the latest name in `session_index.jsonl` when available. Import-list grouping uses
the Codex project root when available, including assignments in desktop state,
and otherwise uses the recorded working folder. Discovery does not filter by
Codex account.

For a rollout with `history_base`, import follows the referenced local
rollout IDs and reads each inherited prefix up to the stored byte boundary
after decompression. The selected rollout supplies the session metadata.
The inherited records are projected in order and kept in source context.

Top-level response items form the recoverable transcript.
`replacement_history` is active context rather than a display transcript.
The adapter uses the real compaction boundary, maps plaintext reasoning
summaries to thinking, and keeps encrypted reasoning/summary state raw. When
the compact summary is encrypted, continuation starts from the post-compaction
suffix with a labelled limitation while earlier transcript remains searchable.

Implemented mappings include historical system/developer context, paired
function/custom tools, provider-search provenance, embedded/generated images,
and readable local PNG/JPEG/GIF/WebP attachments. Runtime/event state, dynamic
tool definitions, tool-search definitions, and inter-agent control metadata
are not reactivated.

Explicit bounded `thread_rolled_back {num_turns}` controls remove those turns
from active history. Retained interrupted calls without output receive a
labelled error result. Ambiguous rollback, incomplete lineage, unknown response
items, and unmatched calls without interruption evidence refuse.

### Grok Build

Discovery follows Grok's two-level session directory and reads current
`chat_history.jsonl`. Text, visible reasoning, exact local tool pairs, user
images, and known provider-search provenance map to Pi. Tool-result images use
labelled retained-source placeholders.

Known synthetic user-role records do not become human bubbles:

- `system_reminder` and `project_instructions`: collapsed imported context;
- `compaction_meta`: compaction context;
- `task_completed`: lifecycle/raw-only.

Unknown synthetic reasons refuse. Prior compaction requests/checkpoints are
retained, but the observed source data does not deterministically link the
current head to one earlier visible chain, so the adapter does not invent one.
The complete source directory is copied to `records/source-snapshot/` and its
content fingerprint is verified after copy.

### Claude Code

Discovery scans direct project-root JSONL. `sessions-index.json` is optional
metadata: indexed paths are verified, stale indexes cannot hide direct root
files, and empty control-only or subagent files are not listed as
conversations.

`last-prompt.leafUuid` and `parentUuid` select current lineage segments across
plaintext compaction. Abandoned branches remain raw. Consecutive assistant
fragments sharing one Claude `message.id` are consolidated into one turn.
Implemented mappings include thinking, text, paired tools, images,
model-visible attachments, source errors, metadata context, and plaintext
compact summaries. Unknown row, system, attachment, or active content-block
semantics refuse.

Subagent JSONL is copied into indexed source context, participates in repeat
detection, and is not replayed as an independent main conversation.

### Antigravity

Discovery scans the Antigravity App, CLI, and ACP data directories under
`~/.gemini` for saved local conversations. `ANTIGRAVITY_DATA_DIR` overrides the
search with a specific Antigravity data directory. The summary cache helps with
names, project folders, and visibility. Each conversation ID is listed once,
with its SQLite database taking precedence over an older transcript.

Preflight reads the current SQLite steps in index order, including committed
changes in the write-ahead log. It recovers user and assistant text, thinking,
supported inline images, and tool results linked to their calls. Earlier
`.pb` conversations use the accompanying Antigravity transcript when present.
Preflight identifies that source to the user because the log can truncate
messages and tool output. Completed context checkpoints map to Pi compaction
entries and carry the readable continuation summary and captured user requests.
Both full and shorter imports can use or supply a summary through the shared
import flow.
Separately stored subagent conversations and unsupported content stay outside
the active context. A full import saves the read source steps or transcript
under `records/source-context/`.

### MiniMax Code

The desktop and CLI use the same local session catalog in
`v2/sqlite/runtime-state.sqlite` and current Pi messages in the dated
`v2/sessions` tree. Discovery reads visible conversation IDs from the catalog,
using the recorded history directory or matching a dated manifest. It also
supports earlier local-runtime Pi history stored as SQLite rows or an array.
The current catalog takes precedence over older catalog rows for the same ID.

Preflight maps current Pi user, assistant, and tool messages. For a saved
compaction summary, verified parent snapshots recover earlier visible messages
while Pi continues from the summary and retained messages. Import check reports
when earlier history is unavailable. Source envelopes and runtime records are
saved under `records/source-context/`.

### DeepSeek Harness

Desktop and CLI share the default session tree under `$DSH_HOME/sessions`.
Discovery reads V4 JSONL and its default Zstandard encoding, picks one saved
conversation per native Session ID, and refreshes metadata when its generation
changes. Subagent Sessions remain outside the picker. Project grouping uses
the stored working directory.

Preflight reads the selected log, replays its surface replacements, and maps
messages, tool results, and available local images to Pi entries. A saved
checkpoint defines continuation. The full import also keeps the earlier
messages and original event log, while the shorter import starts at the
checkpoint. File references remain named placeholders.

## Current product surface

The shared React dialog lists harnesses served by
`GET /api/session-import/harnesses` (Pi, OpenCode, Codex, Grok Build,
Claude Code, Antigravity, MiniMax Code, and DeepSeek Harness) and requires dry
preflight for every harness, Pi included.
The dialog matches unordered words across source title, opening preview,
folder, and source ID, keeps recent activity first within each folder group,
folds technical details, and opens the resulting normal catalog session.
The preview is bounded discovery text, not a full-history search: Codex, Grok,
and Claude Code take up to three opening user turns with replies from records
already read for discovery (Codex has a 512 KiB head limit). Only turns a
person typed count: Claude Code tool-result rows and Codex's injected
`<environment_context>` / instruction messages are skipped. OpenCode takes the
first six user/assistant text parts in its list query, excluding assistant
compaction summaries and synthetic attachment text. OpenCode V2 uses opening
user text. Pi takes the first 960
characters of Pi's flattened user/assistant text. Selected preflight still
reads and checks the complete source.
