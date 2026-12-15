# Continuity, retrieval, and reuse

Over days, weeks, or across stages of a long research project, hard-won trade-offs, clear explanations, and working logic end up scattered across old conversations. Open a fresh thread, and the agent has no idea why you already rejected an approach—so it proposes it again, forcing you to re-explain the background from scratch.

This page covers the mechanisms in Alt Theory that keep past thinking accessible, easy to retrieve, and usable in later work.

## What to do after long conversations compact

As a conversation grows, it uses more of the context window, tracked by the **Context usage** ring beside the composer. Near the limit, the app compacts earlier turns into a digest automatically; you can also run `/compact` manually.

Compaction keeps a long thread moving, yet a digest only preserves the main trunk. Subtle premises, preferences, and shared footing built up across earlier turns weaken once compacted, leaving a thread that once understood your project feeling unfamiliar again.

Two habits counter this:

- **Delay compaction where possible**: send noisy, high-volume tasks—reading batches of papers, web searches, running scripts—to subagents so the main conversation holds only directional discussion and key decisions. The leaner the main thread stays, the longer its shared understanding lasts.
- **Read back the original messages when needed**: compaction never deletes history; every pre-compaction message remains intact on disk. When the agent seems to have forgotten a specific earlier exchange, ask it directly to read back that pre-compaction passage instead of digging through raw logs yourself.

## Preserving key judgments and explanations in Bookmarks

Discussions regularly produce passages worth returning to: a statistical method finally explained clearly, an important trade-off you just settled, or a phrasing that captures your exact intent.

Open a message's `⋯` menu and click **Bookmark**, or select any span of text in the conversation to add a reader mark (highlight, underline, strikethrough) along with a short note recording why you kept it. Bookmarks and marks are there for you and for agents you authorize—they are never silently injected into every turn sent to the model.

Everything you bookmark or mark gathers in the **Bookmarks** panel in the right pane. You can attach multiple tags, flag entries as **Important**, and filter by the current conversation, its conversation family, its project, or all conversations—even when no conversation is open. Clicking any entry jumps straight back to its original spot.

More importantly, bookmarks are built to be reused:

- **Drag into a new conversation**: drag a single bookmark, or an entire tag-filtered group, straight into the composer; Alt Theory brings along the original text, your note, and the source reference.
- **Compile into a note**: click **Make a note from these** to export the filtered set as a Markdown note with links back to the original messages, ready as a stage reference.
- **Let agents read them at low context cost**: agents have a dedicated tool for reading bookmarks and notes, letting them pick up your highlighted decisions and rationale without rereading an entire long transcript.

## Tracking threads across weeks with plan records and Assets

For work spanning days or weeks, scrolling through old chat histories is a poor way to recover the big picture. A steadier habit is maintaining a plan record with the built-in `adaptive-planning` skill: write down what is settled for the current stage, mark later directions as provisional, and record rejected paths alongside links to key outputs. No matter how much time passes, reading that single record puts both you and a new agent back in sync with where things stand.

To locate work artifacts across conversations and projects in one place, click **Assets** in the top-left card of the left rail (there is also an entry at the bottom of a blank conversation screen). Assets opens as a list view with an on-demand preview and editor on the right, organized into two sections:

- **Process & plan records**: automatically grouped by project and global folder, indexing `.md` and `.txt` plans, roadmaps, retrospectives, and reconstructions. If your project uses its own naming conventions, open **Matching rules** to add keywords or regular expressions—or click **Ask Alt to help with rules**—and ignore folders you do not want indexed. If a folder should appear in Assets without being exposed to conversations, set it to **Assets index only** under **Settings → Projects & folders → Global folders**.
- **Conversation files**: gathers attachments and generated outputs across all conversations, including files kept from trashed or permanently deleted threads.

![Assets view showing Process & plan records with side preview](../assets/assets-center.png)

## Desks, dragging conversations, and importing prior work

When you are actively advancing two or three directions at once, keep them in **Desks** at the top of the left rail. Each desk preserves both its conversation and its open right-pane files, so switching desks drops you right back into the same working state without reopening anything.

When a new conversation needs to pick up from an earlier phase—or consult a long-lived specialist thread, such as one that has read your core literature or knows your writing standards—drag that older conversation directly from the left rail, right pane, or **Desks** into the composer.

If you already have work underway in Codex, Claude Code, Antigravity, OpenCode, MiniMax Code, or DeepSeek Harness, you do not have to start over. Click **Import conversations…** in the left rail, pick the source tool and thread, and Alt Theory inspects the original record end to end before importing it as an ordinary conversation, automatically matching its working folder to the corresponding Alt Theory project. For source tools that store earlier history or compaction checkpoints (such as Antigravity), you can optionally restore history or generate a compaction summary. Importing is strictly read-only and never modifies the source files.

For full interaction details on Bookmarks, Desks, Trash, and cross-tool imports, see [Conversations](../features/conversations.md), [Projects, folders and files](../features/projects-folders-and-files.md), and [Import](../features/import.md) in Features.
