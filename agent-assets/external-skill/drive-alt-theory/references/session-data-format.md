# Alt Theory session data

Use this reference when the client is unavailable and you need to read conversation files. Treat the files as read-only evidence. By default, skip thinking and full tool outputs. Include them only when explicitly requested or needed for a selected row.

## Locate a session

The default data root is `~/.alt-theory/data`. Use `ALT_THEORY_DATA_DIR` when set. Each `sessions/<sessionId>/` contains:

- `records/session.json` for the session ID, workspace, configuration overrides and fork lineage. A fork has its own session ID. Skip sessions with `records/deleted.json` when listing active conversations.
- `records/assembly-manifest.json` for the model, effective thinking level and selected prompt layers. It gives the Pi history path. Use a path within this session’s `history/`; if it has moved with the data root, match the filename there.
- `history/*.jsonl` for the Pi header and entries. `records/runs.jsonl` maps Alt Theory run IDs to history entry IDs. `records/marks.json` holds the collection.

## Recover the visible branch

The first Pi JSONL row is the session header. Subsequent entries form a tree with `id` and `parentId`. To resolve the active leaf, fold `runs.jsonl` by `runId`, retaining the last record for each run in first-seen run order. Scan backward, skipping `deleted` and `superseded`. Use the last assistant entry ID from the first run with entry IDs, or its `userEntryId` when no assistant entry exists. Without a run pointer, start from the latest Pi entry. Follow child `custom_message` and `compaction` entries appended after the run, then walk parents back from the leaf and reverse the path.

Suppress user and assistant entries claimed only by deleted or superseded runs. A continued attempt can adopt earlier entries, so keep an entry if an active run claims it too. Imported histories can expose detached branches when `records/session-import-source.json` is present.

Render user and assistant `message` text in branch order. Summarize a `toolCall` by name and match its `toolResult` using the call ID and branch order. Providers can reuse short call IDs. Render `compaction` as a summary marker and keep the earlier visible messages. Compaction changes model context, while the history retains the messages.

## Resolve a bookmark or annotation

Display row IDs use `<entryId>:<ordinal>` with a zero-based ordinal within that entry. A single assistant entry can have separate rows around tool calls. Preserve the original ordinals when omitting thinking or tool output. A `#thinking` suffix points to the thinking part of that row.

`marks.json` has `bookmarks` and `marks` arrays. A bookmark tracks its `row`, `note` and timestamps. A mark tracks `id`, `row`, `kind`, `quote`, `prefix` and `suffix`, with optional `note`, `tags` and `flagged`. Keep marks outside the current branch locatable by ID. For a saved run’s final answer, use its `turnOutcome.finalAssistantEntryId` and check `hasFinalText` and `truncated` before treating it as complete.
