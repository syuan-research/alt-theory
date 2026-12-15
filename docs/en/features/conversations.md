# Conversations

A conversation is the basic unit in Alt Theory. Branches, BTW, subagents, and advisors are conversations too; how they divide the work is covered in Coordination. This page is about one conversation itself: starting it, what you can do while it runs, reading and organizing it, and deleting and recovering it.

## New conversations and drafts

Click "New conversation" in the left rail to start. Above the composer you pick the conversation's role, knowledge base, model, and main folder; the shield beside the composer picks the permission. A new conversation defaults to the "conceptual theory companion" role with no knowledge base.

The conversation is only truly created when the first message is sent; the choices made before that travel with it.

Every conversation has its own draft. Half-written text and chosen files in the composer survive switching to another conversation and back, and app restarts.

## While it runs

**Queuing**: while a reply is being generated you can keep sending messages. A new message first appears as a queue card the agent sees on its next step. The card can be "Edit"ed or deleted; to change course immediately, choose "Jump the queue" — this stops the current reply and sends this one first.

**Stop**: click "Stop" at any time; what was generated stays. Afterwards there are two ways to continue:

- "Continue" above the composer: pick up from where it stopped.
- The retry icon on the latest message ("Retry latest message"): rerun that message from the start, replacing the previous answer. This works on a completed answer too.

Editing a message after a stop replaces the interrupted attempt in place; no branch is created. For a branch, use `/branch`.

**Switching models**: you can switch while it runs; the new model takes effect from the next turn.

## Editing past messages

The pencil on a user message edits any past message. On send, the original conversation stays as it was and the edited version runs in a sibling branch; compare the two answers in the right pane. While editing you can also choose "Adjust model or role…" to switch model or role first.

This is the comparison use case; see Coordination.

## Context and compaction

The longer the conversation, the more context it uses. The ring beside the composer shows "Context usage". After a compaction, usage shows as unknown until the next reply.

Near the limit, the app compacts automatically, summarizing earlier content into an expandable digest. You can also type `/compact` to compact manually.

After compaction the original messages are fully preserved. Just ask Alt to go back and read some pre-compaction passage when needed.

## Reading and organizing

- **Reader marks**: select text in the conversation, right-click to "Highlight" (four colors), "Underline", or "Strikethrough", or "Remove mark". Marks are for you only and are never sent to the model; like bookmarks, a mark can carry a note.
- **Bookmark**: the message's ⋯ menu has "Bookmark"; a bookmark can carry a note. Bookmarked messages show a corner marker.
- **Find**: Ctrl/Cmd+F. Find goes to whatever column you touched last. In the conversation it opens a find bar with a match count and next/previous; for long conversations, choose "Search whole conversation".
- **Copy reference**: the message's ⋯ menu has "Copy reference", producing a marker pointing at that message. Paste it into another conversation and the agent there can find the spot.
- **Save as prompt**: the message's ⋯ menu and bookmark entries offer "Save as prompt" to turn the text into a saved prompt. The quick-edit card edits the short name and content, optionally pins it to Steer, and can hand it to Alt with "Ask Alt to refine…".

Agents can also read and search your other conversations, including bookmarks and marks. That is how one conversation cites another; see "Reading other conversations" in Coordination.

## Bookmarks

All bookmarks and reader marks gather in the right pane's "Bookmarks" panel. You can add tags, mark items as "Important", and click any entry to jump back to its original spot. Filter by this conversation, its conversation family, its project, or all conversations. When you want to reuse them, drag entries into the composer for an agent, or click "Make a note from these" to save the current list as Markdown.

## The conversation list

The left rail groups conversations by project; conversations with no project sit under "Standalone conversations".

The search field above the list has two modes:

- "Names": titles, project names, and summaries.
- "Content": the text you and Alt wrote, across conversations.

Running, finished-unread, errored, and awaiting-approval conversations each carry a status mark in the list.

The conversation row menu also offers "Pin": pinned conversations show in their own section at the top of the list and stay in place below as well.

- "Rename", "Duplicate": duplicate produces an identical new conversation.
- "Export Markdown": saves the whole conversation as one Markdown file.
- "Copy Session ID": the conversation's ID, for messaging between conversations.
- "Copy session folder path", "Open session folder": locate the conversation's files on disk.

Conversations created by other local Agent tools are gathered in a separate "Background conversations" group, collapsed by default; move one back to the main list with "Show in conversation list" in its menu.

Conversations auto-name after the first turn. The naming model can be set under Settings → General, or auto-naming turned off.

## Desks

Unlike the full list lower in the left rail, "Desks" at the top holds only the handful of conversations you are actively working on. Each desk keeps its own conversation and right-pane state, so switching back and forth does not require reopening files.

By default, switching to a conversation in another project separates it onto its own desk (adjustable under Settings → General → "New desk"); Cmd/Ctrl-click, or "Open on a new desk" in the menu, opens any conversation on a new desk manually.

## Deleting and recovering

- **Delete**: the conversation moves to the Trash, auto-cleared after 30 days; "Restore" any time before that.
- **Delete entire family**: moves a conversation with all its branches, BTW conversations, and subagents to the Trash as one item. Deleting one alone never affects the others.
- **Permanent delete**: under Settings → Trash. This removes the conversation's records but not its attachments or generated files.

The left rail's Assets → Conversation files lists attachments and outputs from all conversation folders, including files left by deleted conversations. It does not include project folders outside the app. Assets also includes Process & plan records across projects and folders; Prompts, Skills, and Roles are managed and edited in Settings.

## Background notifications

When the app window is not in front, a notification pops up if a conversation finishes, errors, or waits for your approval. None pop while the window is in front.

## Interface

- Settings → General switches the interface language, dark or light, and whether thinking blocks start expanded. The interface language does not affect conversations; Alt always answers in the language you write in.
- Settings → Help center has two tabs: "Features & tips" lists common features and tips by category, and "Built-in skills" lists the bundled skills and their triggers. Both are searchable; "Learn more" on an entry or "Ask Alt" opens a help conversation prefilled with the question.
- The desktop app has "View size" scaling, kept across restarts, and a "Hardware acceleration" switch you can re-enable if a compatibility issue turned it off.
- When the window narrows, the left rail collapses to an icon strip that floats over the work area when opened. The right pane drags for width and can take the whole work area.
