---
doc_type: architecture-decision
status: current
date: 2026-09-15
architecture: [workspace-files-and-action-safety, information-architecture]
source:
  - "Owner Decision 2026-09-15: working-folder text editing"
  - "git commit cf70974"
---

# Separate user file edits from agent write permission

Alt Theory lets a local user edit any readable UTF-8 text file they can open in
the right-pane file preview (up to the 1 MiB edit cap). On desktop, files opened
by absolute path edit and save directly through the sender-checked Electron
`desktopFiles.write` channel regardless of which folder they live in; session
roots (records and workspace) also accept any text file extension for the user's
own edits. This route is independent of the folder's agent Edit grant and of the
agent's sensitive-path guard (`.ssh`, `.aws`, `.netrc`, etc.): those guardrails
control autonomous agent access, not the user's direct reading or editing of
their own files. When the user views or edits a file that the agent's
sensitive-path guard hides from AI tools, the preview shows a calm informational
note rather than blocking the user. Hosted mode does not expose working-folder
or desktop write routes.

The editor uses optimistic conflict detection rather than a file lock. It sends
the modification time observed at load; a changed file returns a conflict and
requires an explicit choice before the stale draft can replace the current file.

## Considered alternatives

- Reusing the agent Edit grant for user edits was rejected because it would
  make an agent capability setting unexpectedly restrict the user's own action.
- Blind last-write-wins was rejected because an agent or external editor could
  be overwritten silently.
- File locks were not added: the timestamp check covers the main overwrite risk
  without introducing lock recovery.

## Consequences

- Browser/HTTP routes remain local-only and keep working-root containment (without
  applying the agent's sensitive-path block to the human user). Desktop edits
  outside scoped roots go through the sender-checked in-process IPC channel,
  never over HTTP.
- Agent tools continue to use `path-verdict.ts` `verdict()` unchanged, so
  sensitive credential paths remain blocked for autonomous agent reads/writes.
- Records, managed workspace, working-folder, and desktop direct edits share the
  same `writeUserTextFile` helper: `expectedUpdatedAt`, explicit force/copy
  resolution, atomic identity-preserving replacement, 1 MiB cap, and CRLF/BOM
  preservation.
- Files changed without a modification-time change are outside the optimistic
  check; a stronger content identity is warranted only if evidence shows that
  case matters.
