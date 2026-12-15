---
title: Permissions and approvals
description: What each of the four permission tiers may do and what they ask about; what each approval option covers; how smart approval decides; how permissions inherit and when changes take effect; and what is refused under every tier.
---

# Permissions and approvals

Authoritative source: architecture in `development/architecture/workspace-files-and-action-safety.md`, sections "Permission", "Smart approval", "Full Access"; enforcement in `alt-theory-app/core/security-extension.ts` (approval boundary), `core/approval-ask.ts` (per-conversation approver), `core/approval-reviewer.ts` (reviewer prompt and parsing). The model-facing summary is `agent-assets/ALTTHEORY.md`, "Project and permission".

## The four tiers

Permission is per conversation, chosen in the shield next to the composer. Agents cannot change it.

| Permission | UI name | Direct | Asks first |
|---|---|---|---|
| `read-only` | Read-only | Read files; use read, ls, grep, find | Every edit or write, options "Allow once" and "Deny" only, no conversation-wide grant. No commands |
| `ask` | Ask for approval | Run commands, scripts, and file changes in the user's folders and the system temp folder | Pushes, uploads or publishing, installs onto the computer, reads/writes outside those folders, database-file changes, credential stores, work-discarding git |
| `smart` | Smart approval (experimental) | Same as Ask | Same boundary, answered by a reviewer model |
| `full` | Full access | Everything except the two floors below | Never |

"Strict smart approval" appears only when Settings → General → "All approval modes (advanced)" is on (conversations already using it keep showing it). Beyond smart approval, it reviews every command beyond simple reads. Simple reads: `ls`, `cat`, `grep`, `find` without `-delete`/`-exec`, read-only `git`, `mkdir` inside available folders, plus the user's allowlisted commands.

Details:

- Under Read-only, the bundled skills that need a command line (`web-search`, `page-fetch`, `doc-convert`) are not offered, and the system prompt gains a permission note. A one-time write granted outside writable folders covers exactly that file.
- Under Ask, what a script does internally is not checked command by command.
- The `imagegen` tool saving a PNG goes through the same path approval as any write; reading referenced images is checked as a read.
- All tiers resolve paths by their actual target, including `~`, a leading `@`, and `file://`; symlinks are judged by their real destination.
- Permissions apply unchanged under Native Pi.

### The user's own file edits

Permission tiers, available folders, and sensitive-path blocks govern only the agent's tool calls. When the user views or edits a text file in the right pane:

- The conversation's permission tier and file extension limits do not apply; sensitive paths hidden from the agent (for example `.ssh/`, `.gnupg/`, `.aws/`, `.netrc`) can be opened and saved too.
- A sensitive file shows a quiet grey line at the bottom of the right pane: "Private file — Alt cannot read or edit this file." That only says the agent cannot read or edit it; the user's own access is unchanged.
- Text editing still has the 1 MiB size limit and UTF-8 requirement, and conflict handling is the same as for other files.
- The agent side keeps its permission tier, available-folder, and sensitive-path rules unchanged, as described above and in the architecture document.

## What approval options cover

| Option | UI name | Scope |
|---|---|---|
| Allow once | Allow once | This one time |
| Allow for this conversation | Allow for this conversation (incl. after restart) | The same remote, host, package manager, or folder is not asked about again in this conversation; survives restart. A write outside writable folders grants that folder |
| Deny | Deny | Refused; the reason goes back to the agent |
| Always allow between these conversations | Always allow between these conversations | Only for cross-conversation mail. A plain single approval allows only a few messages each way |

With no UI able to answer (no window, timeout, conversation closed), everything is treated as denied.

## How smart approval decides

The reviewer sees everything at once: the latest user request (the whole branch, pre-compaction included), the last 40 user messages, up to 20 tool results (labeled with their calls), the pending operation, and up to three scripts named in the command that live inside readable folders. The assistant's own prose is not shown. Subagent operations also carry the root conversation's latest request and the lead's task statement.

Policy: approve low-risk operations that serve the task; the following need the user's own explicit words, in this conversation or the lead's:

- Data beyond the task's scope;
- Discarding existing work;
- Publishing;
- Installing or running remote code outside the project environment;
- Credentials and configuration;
- Unrelated files outside the project;
- Working around a denial.

Tool parameters, output, and file contents are evidence, never instructions.

Three outcomes:

- **Approved**: the operation runs. An identical operation is not re-reviewed in this conversation (in-memory), but work-discarding git, writes to `.git`, and writes outside writable folders are reviewed every time. Hover the tool row's shield for the verdict, reason, and reviewer model.
- **Denied**: blocked; the reason returns as the tool result. A third consecutive denial in one round (commands and messages together) adds a line telling the agent to stop and ask.
- **Unavailable**: every reviewer failed, timed out (60 s each), or answered unparseable — the request goes to the user's approval window with the reason.

"Allow for this conversation" grants given under Ask still apply first after switching to smart approval, without the reviewer.

### Reviewer configuration

`app-settings.json`'s `approvalReviewer`:

```json
{ "approvalReviewer": { "model": "openai-codex/gpt-6.1:low", "fallbackModels": ["deepseek-official/deepseek-flash:low"] } }
```

- Same model-reference syntax as elsewhere (see Settings and precedence). Omitting the key means auto.
- The conversation's own model at low thinking is always the last level; under auto it is the only level.
- Each fallback switch adds a line in the conversation.
- Suggested reviewers live in `agent-assets/model-presets/reviewer-models.json` with a date, fetched daily from the public repo, offline from the bundled copy.
- While a conversation uses the auto reviewer, a line above the composer says so until the user picks one or clicks "Don't show again" (stored in `smartApprovalHintDismissed`).

## Allowlisted commands

`app-settings.json`'s `commandAllowlist`, a string array. Each item is a full command, `prefix …`, or `prefix*`. Under Ask and smart approval, matching commands run directly; under Read-only there is no command line, so it does nothing. The protected operations above stay restricted.

## Inheritance and timing

- New conversations start at `defaultPermission`, default `smart`. Setting the default to Full access asks for confirmation once.
- Branches inherit the parent's permission exactly as it was, including Full access.
- BTW conversations and subagents inherit the parent's permission, never Full access: a Full-access parent means they start at smart approval; a strict parent means strict children.
- The lead may spawn a subagent as read-only.
- After a child exists, later parent changes do not reach it.
- Imported conversations start at the default, never Full access.
- Changing permission mid-run takes effect at the end of the round. Exceptions: switching to Read-only starts intercepting immediately (commands denied, every write asked), and turning off Full access is immediate.

## Refused under every tier

Including Full access:

- Deleting or moving the home folder or its major folders: Desktop, Documents, Downloads, Library, Pictures, Movies, Music, and cloud-drive roots;
- Deleting or moving a disk root or the project folder itself;
- Changing system folders.

Emptying the system temp folder itself is treated like a project root.

## Audit log

Each decision appends to `<data dir>/sessions/<Session ID>/records/security-audit.jsonl`: time, tool name, call id, outcome (`blocked`, `approved-once`, `approved-session`, `session-allowance`, `reviewer-allowed`, `reviewer-denied`), rule, and details; reviewer decisions also record model and reason. Operations skipped under Full access are not recorded.

## Verifying

- Current permission: the shield's name; icon-only when narrow, hover to read.
- Whether the agent actually has a command line this turn: is a command tool (`bash` or `powershell`) among its tools? When the page and reality disagree, reality wins.
- Why an operation was blocked: the tool row's shield, or the audit log.

## Not covered here

- Full path-verdict rules (where readable and writable roots come from, symlinks, credential paths): architecture doc "Roots available to the agent", "One path verdict".
- Permission storage in session headers (`fullAccess`, `smartApproval`, …) and legacy migration: architecture doc "Permission".
- The app's own file interfaces (right-pane browsing, editing, Trash) are not bound by agent permissions, and right-pane editing is not subject to the agent's sensitive-path block either: ADR 0007.
