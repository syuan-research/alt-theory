---
name: drive-alt-theory
description: Find, read, and export local conversations across agent apps, or collaborate with an Alt Theory peer using the product CLI.
---

# Drive Alt Theory

Treat an Alt Theory conversation as a peer or subagent. Read the thread to pick up prior work. Give the peer a specific task, the material it needs, and the expected result.

**CLI command.** `alt-theory`. Use this command as the prefix for the examples below. Use `--help` on any subcommand and `--json` when you need receipts as data.

## Read a conversation

- **Find.** `sessions [query]` searches Alt Theory. Use `--source all` across local apps or select one source by name. Use `--role user` to find the user's own words. If the index is still building, repeat the query or add `--wait-index`. Use `sessions [query] --marks [sessionId]` to find Alt Theory bookmarks, annotations and notes.
- **Read.** Paste the returned reference into `read "<reference>"` to open the match with context. Use `--before <rowId>` or `--after <rowId>` to page, or `--all` for complete text. Add `--tools`, `--tool-input`, `--tool-output`, or `--thinking` as needed. Use `--row <rowId> --full` to expand one row.
- **Export.** `read <sessionId> --export <file.md>` writes the conversation as Markdown. Select a span with `--from <rowId> --to <rowId>` or pass the references you want to combine in one file. Keep the conversation and row references when handing evidence to another agent.
- Reading works offline. If the client is unavailable, use [the session data format](references/session-data-format.md) to read the files.

## Work with a peer

- `start --prompt "<task>"` creates a conversation. `reply <sessionId> --prompt "<message>"` continues it. Both accept stdin, `--prompt-file` and repeated `--attach`. Pass `--title "<name>"` to `start` so the user can recognize the conversation in the desktop list.
- `start --role-file <path>` runs a temporary local Markdown file as the conversation's role prompt without installing a preset or changing a global role. The conversation snapshots that file at creation, so later edits to the source file do not alter it. Use it instead of `--role`, not both.
- Give the peer the smallest working folder that supports the task. Use `--project` for an existing project or `--dir` for a specific folder. Pass external evidence with `--attach` so it travels with the prompt.
- The running desktop app serves online commands. For an isolated run, use `headless start --data-dir <dir> --pi-dir <dir>`. Use the same `--data-dir` for the run and `headless stop`.
- `link <sessionId> [--row <rowId>]` prints the stable link for this app profile. `open [sessionId] [--row <rowId>]` brings the desktop window forward at that conversation, launching it if needed. Give the link to the user in reports so they can open the original conversation themselves.
- `wait <sessionId> --run-id <runId>` retrieves an exact run. With `--out <file>`, complete final text replaces the file atomically. Queued or steering messages return the current `afterRunId`. Keep the session ID if a start receipt gives you a `reply` command after partial failure.

## Follow the receipt

| Exit | Status | Next action |
| --- | --- | --- |
| 0 | `completed`, `started`, `queued`, `steering`, or a successful read/control command | Use the final result for `completed`. For `started`, keep the run ID to wait. |
| 2 | `approval_required` | Resolve the question with the user and use the returned `approve` command. An approval waits for the original run by default. |
| 2 | `needs_human_input` | The run stopped. Use `reply` with the answer. |
| 3 | `timeout` | Use the returned `wait --run-id` command. |
| 3 | `truncated_empty`, `truncated`, `empty_response` | Use the returned `reply` command to seek the final text. Use `read --row … --full` when the receipt gives a row to inspect. |
| 1 | `failed`, `interrupted`, `error` | Read the receipt and use its recovery command when provided. |
