# Import

If you already have work in progress inside another AI tool, you can import that conversation into Alt Theory and continue it here.

## What can be imported

Alt Theory can import local conversations from Pi, OpenCode (both save formats), Codex (ChatGPT), Grok Build, Claude Code, Antigravity, MiniMax Code, and DeepSeek Harness (V4 JSONL).

The entry point is "Import conversations…" in the left rail; the new-conversation screen has one too.

## The process

1. Pick the source tool in the import window and find the conversation. Search by title, the first few turns, folder, or ID.
2. Before importing, the app checks the source conversation end to end. Content that cannot be converted reliably is refused with the reasons; a broken version is never imported.
3. After the check passes, the conversation becomes an ordinary Alt Theory conversation. When the source includes earlier history or compaction checkpoints, you can restore or generate a compaction summary; summary-generating imports run in the background and reveal the finished conversation in the list when ready.

Importing only reads the source records; it never modifies them.

## After importing

- **Project**: the app matches the source conversation's working folder against existing projects, first by main folder, then by companion folders. When several match, the most recently active is chosen by default, and you can change it. When none match, a project is created for that folder. The original folder must still exist; otherwise you point to where it is now.
- **Settings**: model, role, and permission are chosen fresh, Alt Theory's way; the source tool's settings remain as history. Permission starts at the default, never "Full access".
- **How Alt continues**: on the first run, Alt uses the imported-conversation context skill to establish what the import kept and what it lost, and returns to the source records when needed.

## Re-importing

When the same conversation is imported again:

- If the source is unchanged, the previous import opens directly.
- If the source gained new content, a new conversation is created; what you continued in Alt Theory is never overwritten.

Imported conversations auto-name in the form "original title · source tool import date #n".
