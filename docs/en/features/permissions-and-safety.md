# Permissions and safety

Permission decides what Alt may do on its own in a conversation. Each conversation chooses its own, in the shield beside the composer. It has nothing to do with whether the conversation belongs to a project.

## The four tiers

- **"Read-only"**: Alt cannot run commands. Every write or file change asks first; you can "Allow once" or "Deny". The bundled skills that need a command line — web search, page fetch, document conversion — do not appear under this tier.
- **"Ask for approval"**: Alt may run commands, scripts, and file changes in your folders and the system temp folder. The following ask first: pushing to a remote, uploading or publishing, installing software on the computer, reading or writing files outside those folders, changing database files, reading credentials, and git operations that discard work.
- **"Smart approval"** (experimental): the same boundary as "Ask for approval", but a reviewer model answers for you.
- **"Full access"**: no approval prompts. Enabling it asks for confirmation once.

For example: under "Ask for approval", asking Alt to tidy the notes in the working folder just happens; installing an R package asks first; pushing changes to GitHub asks first. Under "Read-only", every single write while tidying asks.

Choosing "Allow in this conversation, also after restart" under "Ask for approval" stops further questions for the same remote, site, package manager, or folder. Note that what a script Alt runs does internally is not checked piece by piece.

## Smart approval

Smart approval has a model answer approval requests for you. It reads your recent requests, the operation Alt is about to perform, and the scripts involved, judging whether the step serves your task.

- **Approved**: the operation runs. The tool row gains a shield icon; hover for the verdict, reason, and reviewer model.
- **Denied**: the reason returns to Alt, which adjusts, or asks you in the conversation. On a third consecutive denial in one round, Alt stops and asks you.
- **No reviewer available**: the request comes to you, as under "Ask for approval".

The reviewer model is set under Settings → General → Smart approval reviewer. "Auto" uses the current conversation's model at low effort; you can also pin a model with fallback order. The page lists suggested reviewers and the list's date.

With Settings → General → "All approval modes (advanced)" on, the permission menu also offers "Strict smart approval", which additionally reviews every command beyond simple reads.

## Where new conversations start

New conversations default to "Smart approval". The default is changed under Settings → General → new-conversation default permission; the change affects only conversations created afterwards.

Derived conversations inherit as follows:

- A branch inherits the parent's permission exactly as it was, including "Full access".
- BTW conversations and subagents inherit the parent's permission but never "Full access": when the parent is on "Full access", they start at "Smart approval".
- After a child exists, later permission changes in the parent do not affect it.
- Imported conversations start at the default, never "Full access".

Switching permission mid-run takes effect at the end of the round, with two immediate exceptions: switching to "Read-only", and turning off "Full access".

## Commands that run without asking

Under Settings → General → "Commands that run without asking" you can list command prefixes, one per line, e.g. `Rscript` or `git status`. Under "Ask for approval" and "Smart approval" these run directly. The high-risk operations listed above remain restricted.

## Refused under every tier

Whatever the tier, including "Full access", these are refused outright:

- Deleting or moving the user's home directory and its major folders (Desktop, Documents, Downloads, Library, Pictures, Movies, Music, and cloud-drive roots);
- Deleting or moving a disk root, or the project folder itself;
- Changing system folders.

## While an approval waits

Approval requests appear above the composer, stating the operation type, the command or path, and the choices.

When another conversation is waiting for your approval, every surface — including Settings — shows a notice; click it to return to that conversation.

Cross-conversation mail also goes through approval. The first contact asks, with "Always allow between these conversations" as an option. Subagents spawned by the current conversation need no approval.

## Records

Every conversation's approval decisions are recorded in its session folder (`records/security-audit.jsonl`). Operations skipped without approval under "Full access" are not recorded.
