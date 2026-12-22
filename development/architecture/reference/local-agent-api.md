# Local Agent API reference

Use this interface when a program on the same machine needs to call Alt Theory.
For runtime ownership and approval behavior, see
[session lifecycle](../session-lifecycle-and-turn-continuity.md#calling-alt-theory-from-another-local-application).

## Connect

Start the desktop app, or run `npm run start:headless` from a source checkout.
Both use `~/.alt-theory/data` unless `ALT_THEORY_DATA_DIR` selects another
directory. If the directory is already in use, connect to the running process.
With a frontend build installed, the headless launcher also serves the desktop
web interface at its printed address.

Read `instance.json` in the data directory and use its `host`, `port`, and
`token`. The listener binds to `127.0.0.1`. Send `Authorization: Bearer <token>`
on every request under `/api/external/v1`, including the event stream. Read the
file again after a restart because the port and token can change. A client such
as Tracecraft can keep the token in its local backend and relay events to its UI.

## Operations

Paths below are relative to `/api/external/v1`.

| Operation | Method and path | Request or result |
|---|---|---|
| Discover options | `GET /describe` | Defaults, models and thinking levels, permissions, projects, roles, knowledge bases, Souls, instructions, and Skills (summaries only; companion file trees and prompt bodies are omitted). Pass `include=minimal` for routing fields only, or comma-separated sections (`roles,kb,souls,instructions,skills,prompts,projectSkills,steer,reviewer`). Pass `projectId` or `workspaceDir` for workspace Skill candidates. |
| Find conversations | `GET /sessions` | Returns `sessions`, excluding Trash. Filter by `client`, `externalRef`, or `listVisibility`. `limit` accepts 1–200. |
| Create | `POST /sessions` | Send `settings`, optionally `externalOrigin` and `title` (shown in the desktop list; trimmed, at most 80 characters). Save the returned `sessionId` and `title`. |
| Read a conversation | `GET /sessions/:sessionId` | Returns `snapshot`, `skills`, latest `run`, `pending` requests, a `transcript` window, and the `live` buffer. Optional query parameters: `tail` (1–200), `includeSkills=false`, `includeLive=false`. |
| Read older messages | `GET /sessions/:sessionId/timeline` | Send `before` with a transcript row ID and optionally `limit` (1–200). If the row is unavailable, read the latest window again. |
| Read with collections | `GET /sessions/:sessionId/reading` | Get the session snapshot, latest run, selected transcript and marks in one response. Supports `all`, `before`, `row`, `count`, `full`, `thinking`, and `export`. In-flight output is returned separately from settled rows. |
| Change configuration | `PATCH /sessions/:sessionId/config` | Send one change described below. The response includes the current session snapshot. |
| Upload a file | `POST /attachments` | Upload multipart field `file`. Put the returned `attachment` value in the prompt's `attachments` array. |
| Send | `POST /sessions/:sessionId/prompts` | Send `text` with optional `skill`, `attachments`, `interactionMode`, or `expectedTurnId`. |
| Observe or reconnect | `GET /sessions/:sessionId/events` | The first `session` event contains the snapshot, history window, in-flight buffer, and pending requests. |
| Read a run | `GET /sessions/:sessionId/runs/:runId` | Read state, `turnOutcome` and any human input request. Add `?include=result` for the final text of that run in `result` (string or null). |
| Respond | `POST /sessions/:sessionId/requests/:requestId/respond` | Use the approval ID as the request ID. The reply body depends on the request kind. |
| Stop | `POST /sessions/:sessionId/interrupt` | Include the displayed `runId` to target that run. |
| Shut down | `POST /shutdown` | An authenticated headless instance replies 202 before closing and releasing discovery ownership. Desktop instances return 403. |

Conversation, timeline and run reads use the loaded session when available.
For unloaded conversations they read saved history without starting a runtime
or delivering mail. The snapshot uses the saved workspace and configuration,
with `live: null` and `pending: []` alongside it. The assembly manifest records
`effectiveThinking` (level, source and optional chosen level). Earlier histories
can supply a recorded level with source `history`, otherwise thinking is null.

For a new conversation, `settings` accepts desktop draft fields including
`projectId` for a named project or `workspacePrimaryDir` for a custom directory, plus `modelOverride` (provider, modelId, and optional
thinkingLevel), `mode`, `smartApproval`, `fullAccess`, `rolePresetSlug`,
`roleFile`, `kbDomain`, `soulSlug`, and `customInstructionRef`. Use `externalOrigin.client`
to identify the application and `externalOrigin.externalRef` for its own
reference, such as a Tracecraft project or quotation ID. These values can
identify the conversation in a later search. `externalOrigin.listVisibility`
defaults to `visible`. Use `background` to place it under Background conversations.
A successfully created session can be listed and reopened by ID across a
restart, including before its first prompt.

To use a temporary role file, pass `roleFile` (an absolute local path) instead
of a role slug. The server copies the file at creation into the conversation's
`records/role-preset.md` with `records/role-preset.json` provenance metadata
(source path, display name, SHA-256), and uses that snapshot as the real
`## Role` prompt layer. Later edits or removal of the source file do not change
the conversation: each conversation keeps its own version, and the snapshot
is read-only through the file API. Do not send `roleFile` with a non-null
`rolePresetSlug`. Reads expose the active file role as `rolePresetFile` and any
restorable saved snapshot as `savedRolePresetFile` in the snapshot, session
summary, and effective config. Selecting `rolePresetSlug` through `kind: "assets"`
(including `null`) leaves an active file role while keeping the saved snapshot.

To change settings on an existing conversation, send `kind` and the corresponding
fields to its `config` route.

| Kind | Fields |
|---|---|
| `model` | `modelOverride`, or `null` to return to the default |
| `thinking` | `thinkingLevel` applies to the conversation model in use when the change takes effect. |
| `permission` | `permission`: `read-only`, `ask`, `smart`, `strict`, or `full` |
| `knowledge` | `kbDomain` |
| `assets` | `rolePresetSlug` (selecting a slug or `null` leaves an active file role), `soulSlug`, or `customInstructionRef` |
| `workspace` | `projectId` or `workspacePrimaryDir`. Uses the desktop workspace move and recalculates working-folder permissions. |
| `visibility` | `listVisibility`: `visible` or `background` changes where the conversation appears in the desktop list |

Read the applied and pending settings from the snapshot. Changes that require a
runtime switch can be deferred while a run is active.

## Sending, approving, and reconnecting

1. Open a conversation and subscribe to its event stream. Render the first
   `session` event before applying live events. Do the same after reconnecting.
2. Send a prompt. A `started` receipt gives the native `runId` and `turnId`.
   During a run, an ordinary interactive message can be `queued` for follow-up.
   Include the active `expectedTurnId` to request `steering`. A stale turn ID
   returns a conflict. Both queue receipts identify the current run as `afterRunId`.
3. For an interactive request, render `approval_required` using its `kind` and
   offered options. Respond with `accept` (boolean) for `confirm`, `choice` (the
   offered string) for `select`, or `text` for `input`. Include `text` with
   `decision: "decline"` to explain a denied tool request. To cancel, send
   `{"decision":"cancel"}`. Pending requests are included when reconnecting.
4. Track terminal events and keep the run ID. If disconnected, read that run and
   the conversation before deciding whether to resend a prompt. A
   `needs_human_input` event can arrive while the run finishes stopping. The run
   record lets the client read the reason again after it settles.

The `run_completed` event and run record report `turnOutcome` from the final
assistant entry added by that attempt. Check `stopReason`, `truncated` and
`hasFinalText` before treating the result as complete. A length cut during
thinking can leave a completed run with no text. Use `finalAssistantEntryId`
and `finalAssistantRowId` to locate it. Run records store these pointers and
the server retrieves the text on demand, even after later turns.

The route implementation is in `alt-theory-app/web-server/external-agent-routes.ts`.
The end-to-end client flow is in `backend-server.integration.ts`.

The source CLI runs via `npm run alt-theory -- <command>`. When an instance
owns the profile it serves both online collaboration and local history search.
Offline commands open the profile's derived SQLite index directly through the
same history worker. Model tools apply their conversation access checks before
using the shared index and read selection.

`POST /history/search` accepts `query` and `sources` (including `alt-theory`
and the import harness IDs). Optional fields include `role` (`user` or
`assistant`), `sessionIds`, `projectDir`, ISO activity dates `since` and `until`,
and `limit` and `offset`. Responses group matching rows by conversation and
include a reference for each excerpt, the other row locations, and index
coverage. `coverage.pending` means the response covers only currently indexed
records. Set `wait: true` to wait for coverage. A later page uses `nextOffset`.

`GET /history/:source/:sessionId` reads an external source without importing
it. Copy references from search as `conversation:<source>/<sessionId>#<row>`
and pass them to `read`. Native references retain their earlier
`conversation:<sessionId>#<row>` form. Use the existing
`GET /sessions/:sessionId/reading` for native session context and live state.
Both read routes accept `row`, `before`, `after`, `from`, `to`, `count`, and the
detail switches listed by `read --help`. `read --export` uses the same row
selection, with full conversation text by default and references in the output.
General settings can disable external search and indexing for the profile;
manual import stays available.

The disposable index under `<dataDir>/cache` contains message bodies, titles
and native collection text. It uses FTS5 trigram with literal verification,
including a scan of cached text for terms shorter than three characters.
The worker compares searchable rows with the cached version and writes content
changes only. Tool output and thinking stay outside search. A separate SQLite
lease gives each profile one index writer. Scope filters select conversations
in SQLite before body matching. Known references read original records.
Desktop indexing uses conversation notifications and filesystem events, checks
for newly available roots, and periodically reconciles against disk. Searches
prioritize the requested sources while the index is building. Offline searches
commit the work completed so far and report coverage. Use `--wait-index` when
the current search needs full coverage.
Use `alt-theory wait <sessionId> --run-id <runId>` after a timeout. A successful
run with final text can write `--out` atomically, after the run settles.

`start`, `reply` and `wait` receipts include a stable `url` for the conversation
(and `row` when the final assistant row is known), so reports can link to it
without another `link` call. When `ALT_THEORY_CLI_PREFIX` is set (the Lab
wrapper sets `alt-lab`), continuation commands in `next` use that launcher
instead of `alt-theory --data-dir`. The CLI `list` command also wakes the
desktop window for its profile when the backend is offline.

The CLI can name a conversation at creation with `start --title "<name>"` and
run a temporary role file with `start --role-file <path>` (not together with
`--role`). Each conversation keeps its own snapshot of that file. Use
`link <sessionId> [--row <rowId>]` to print its stable link
(`alttheory-<profile>://session/<sessionId>[?row=<rowId>]`, daily `alttheory://`),
or `open [sessionId] [--row <rowId>]` to focus or launch the desktop window at
that conversation. The link carries the environment; a second launch forwards
the target to the running window instead of starting another backend.
Alt Theory clients also hand `alttheory-<profile>://` links to the OS handler
from Markdown links and HTML previews; a Lab report opened in the daily client
therefore switches to the Lab conversation. Profile seeding runs the default
`models` sync scope once in the instance that acquires the isolated-profile
lock, refreshing Pi `models.json`, `auth.json` and `settings.json` from the
daily profile (a second launch only wakes the running window). The offline CLI
command `sync-config [categories]` (`alt-lab sync-config ...`) runs the same
implementation on demand: bare = `models`; optional scopes are `settings`
(helper/approval/compaction models, command allowlist and the shared app
behavior keys present in daily settings), `subagents`, `kb` (`extraKbDirs`),
`roles` (role-preset files and `extraRolePresetDirs`), `projects` (merges
daily projects into the Lab, keeping Lab's own projects), or `all`. Only the
selected scope changes: Lab projects, pins and unselected settings stay, and a
key absent from the daily settings leaves the Lab value unchanged. Restart the
Lab window to apply a manual sync made while it is running.

The desktop bundle runs the same CLI via `AltTheory --cli`. Windows also ships
`alt-theory.cmd` next to the executable. The launcher uses the embedded Node
runtime so Windows terminal pipes carry UTF-8 through the CLI. On macOS the command uses the
executable in `AltTheory.app/Contents/MacOS`. CLI and headless launches branch
outside the desktop single-instance lock. The headless backend runs in its
own process with the selected data and Pi directories.

**Settings → Skills & Prompts → For other agents** installs the bundled
Drive Alt Theory skill via the native desktop bridge. The selected folder
receives the two Markdown files and the command for the current app path.
