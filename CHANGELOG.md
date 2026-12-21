# Alt Theory — Release Notes

中文版本：[CHANGELOG.zh-Hans.md](CHANGELOG.zh-Hans.md) ·
[CHANGELOG.zh-Hant-HK.md](CHANGELOG.zh-Hant-HK.md)（从 v1.8.0 起提供；更早版本见本文件）

---

## v2.4.0 — 2026-12-20

This update lets other agent tools read and continue your Alt Theory conversations, combines background model settings under one helper model, adds Trash deletion and clearer approval prompts, and updates the built-in writing skills.

### Coordination

- Other local agent tools can now search and read your Alt Theory conversations and bookmarks, or send messages to an Alt Theory conversation from the command line.
- Settings → Skills & Prompts → For other agents installs or updates a guide for your shared skills folder or detected tools (such as Claude Code, Codex, and Gemini CLI) in one click.
- A separate Alt Theory Lab window and desktop shortcut keep experiments beside your everyday conversations, with their own conversation list, projects, and settings. External agents can launch titled runs, reopen a conversation or exact message from a link, and experiment with a temporary role file without changing installed roles.

### Permissions and safety

- When deleting drafts or old output folders, agents now move files to your computer's Trash instead of deleting them permanently.
- Approval prompts now show a plain explanation alongside command details and let you add a reason when declining. Tool steps also display completed, failed, cancelled, and interrupted states clearly.

### Models

- Smart approval, auto-naming, and context compaction now share a single Helper model under Settings → General, with optional per-task overrides.

### Interface

- Bookmarks now use cleaner cards with a single-row filter bar, a card menu, and copy options; jumping to a message pins it in view.
- Images in replies display inline and open larger when clicked, and the right-pane file tree adds search across the main folder. Clicking a desktop notification now brings the Alt Theory window to the front.
- Conversation steps are easier to scan, with a brief summary above each run and elapsed time for long steps.
- Conversations in Desks now offer the full conversation right-click menu. Hovering over a message, process summary, thinking block, or compression summary shows its local timestamp, and images replaced under the same filename refresh in replies and the right pane.

### Skills

These three skills replace the previous editing skill and are used by default.

- Added a readable prose skill for reports, memos, and plans that keeps structure clear, avoids patched rewrites, and trims filler.
- Added an academic writing skill for manuscripts, chapters, and proposals supporting light edits, restructuring, and flow checks while keeping citations and notes intact.
- Added a prompt and skill writing skill for drafting and refining prompts, roles, and skills without stacking defensive patches.

### Other new and fixed

- Opening a conversation from the list now uses its own desk by default (adjustable under Settings → General → New desk).
- Fixed an issue where Markdown list markers were hidden in file previews and where the Continue button inside truncated replies was unstyled.
- Added a Windows installer option alongside the portable folder build.

## v2.3.0 — 2026-12-16

Continuing V2's compounding-experience theme, this update adds reusable saved prompts and a customizable Steer bar, expands Conversation files into Assets with a cross-project Process & plan records index, and ships illustrated Getting Started and Guides documentation with a redesigned Help center.

### Skills

- You can save recurring instructions as reusable prompts from messages, bookmarks, drafts, right-pane files, or by dropping `.md` or `.txt` files onto the Steer bar above the composer.
- When saving or managing a prompt, you can ask Alt to strip out one-off details and shorten it into a reusable version.
- Personal skills and saved prompts can now be pinned to the Steer bar, searched, and shown in a single-row or two-row layout.
- Settings → Skills & Prompts can scan local skill directories from other agent tools on demand and move personal skills to the system Trash.

### Files

- Conversation files in the left sidebar expands into Assets, adding Process & plan records to gather plans, roadmaps, and reflections across projects, global folders, and conversation workspaces, with editable matching rules and Alt-assisted rule setup.
- Global folders now support three access levels (Assets index only, Read-only in chats, and Read & write in chats), so reference folders can be indexed under Process & plan records without exposing them to agents.
- You can now edit any text file directly in the right pane regardless of its folder, file extension, or the conversation's agent permissions, including sensitive files kept hidden from agents.

### Interface

- Added illustrated English and Simplified Chinese Getting Started and Guides documentation covering setup, multi-thread work, reusable practices, and continuity, and updated the Features, References, and README editions.
- Settings → Help center is now split into Features & tips and Built-in skills with updated usage tips.
- Clicking any prompt, skill (including multi-file skills), or role in Settings now opens it directly in the side pane for reading and editing.

### Reliability

- On Windows computers without Git Bash installed, agents can now run commands using Windows' built-in PowerShell.
- Fixed intermittent grey screens when launching the desktop app; the window now retries automatically if loading fails and switches to a compatibility rendering mode after repeated launch failures.

### Other new and fixed

- Added local conversation import for DeepSeek Harness, and clarified source folders and project destinations in the import dialog.
- Fixed an issue where opening a running subagent or branch conversation before its first turn finished showed duplicate prompts and tool steps.

## v2.2.0 — 2026-12-12

This update adds Antigravity and MiniMax Code conversation import, a local host interface for external agents, and reorganized user documentation, alongside improvements to multi-agent coordination, file reading, OAuth sign-in, update prompts, knowledge bases, and UI responsiveness.

### Imports

- Added local conversation import for Antigravity (including native compaction checkpoints) and MiniMax Code.
- Imports can now retain earlier history and optionally restore or generate compaction summaries; summary-generating imports run in the background.

### Coordination

- Refined how subagent and cross-conversation messages wake and batch so agents interrupt each other less often, and added automatic failure notices when a messaged peer fails.
- Fixed direct chats, queue jumps, or retries in a subagent window triggering unwanted lead turns, fixed missing status feedback for Stop and Jump the queue, and made long-running tools such as document conversion cancellable.
- Added a local external-agent interface with named project binding and background session visibility so other local tools can run conversations through Alt Theory.

### Files

- Delimited data files (CSV, TSV) now open in a rendered table view (including extra columns appearing in later rows, with word wrap off by default in source view and toggleable); opening a renderable file from Changes also starts in Rendered view.
- Fixed simultaneous center/right-pane editing overwriting saved changes, switching tabs missing external edits, saving non-UTF-8 files corrupting original text, draft saves hitting a lower size cap, and same-stem Word/PDF extractions overwriting each other.

### Models

- Added a dedicated compaction model setting (with fallback order) for conversation compaction and import summaries.
- Streamlined OAuth sign-in, and updated Test connection to report accurately what was verified.

### Interface

- Improved right-pane navigation: Back from an open file returns to where it was opened from, and Open files adds a list view for reading long filenames.
- The Versions window now clearly distinguishes "Updated to" from "New version available" and prompts automatically when a newer release is found.

### Domain knowledge

- Fixed switching knowledge bases continuing to use the previous knowledge-base instructions.
- Knowledge-base folders in Settings can now be retargeted in place, with missing folders marked; fixed false positives in knowledge-base index checks.

### Smoothness

- Made dragging the left and right sidebar dividers more responsive and reduced layout reflow overhead for long conversations, long Markdown documents, and large plain-text files.
- Hidden file tabs no longer re-read full files on every background run completion, and in-pane Find is no longer disrupted by streaming updates in another pane.

### Other new and fixed

- Reorganized and updated the English and Simplified Chinese user documentation (Features and References) and the bundled Help skill, removing outdated legacy pages.
- Removed roughly 3,000 lines of redundant and retired code.
- Fixed turn resumption reliability, imported sessions dropping default Smart Approval, re-imports opening trashed copies, model fetches writing into a switched provider, file-tree search losing prior folder expansion, and image-only PPTX or empty XLSX files reporting extracted text; update check failures now explain what went wrong and link to the releases page.

## v2.1.1 — 2026-12-05

This patch adds desktop hardware acceleration and fixes sidebar issues. See the [v2.1.0 Beta changelog](https://github.com/syuan-research/alt-theory/blob/v2.1.0/CHANGELOG.md#v210--2026-12-04) from the same day for the main updates.

- [Smoothness] The desktop app uses GPU acceleration by default and falls back to software rendering if needed.
- [Smoothness] Slightly improved desktop startup.
- [Interface] Fixed lag when dragging the right sidebar divider with an HTML preview open.
- [Interface] Long project names fit on one line, and the file rename field appears below the tabs again.

## v2.1.0 — 2026-12-04

This update reworks the app’s underlying UI and state architecture to make startup, typing, and parallel subagent work faster and smoother, improves multi-agent stop controls and composer parity, and fixes several Desks, Bookmarks, and menu issues. Continuing V2’s compounding-experience theme, Bookmarks adds tags and an Important flag so saved ideas are easier to organize and reuse across conversations.

### Coordination

- Stop a single agent, all subagents in the current conversation family, or every running agent across the app from conversation menus, inline agent references, and the Related panel. The Related tab strip also adds a family stop button.
- Stop, interrupt, and retry notices for subagents are now bundled into a single quiet context update for the lead agent instead of interrupting it repeatedly.
- Right-pane conversations now share the center composer layout, including role/knowledge and Steer cards, and new conversations can enable Steer before the first message is sent.

### Bookmarks

- Message bookmarks and text annotations now support multi-select tags and an Important flag. Filter the Bookmarks panel by tags or Important, group entries by tag, or drag an entire tag group into the composer for an agent to reference.
- The Bookmarks panel now works even when no conversation is open, showing all conversations, and long excerpts expand or collapse by clicking the text directly.

### Interface

- Hovering a desk temporarily highlights and scrolls to its conversation in the left sidebar and restores your scroll position on exit. Opening a conversation that is already on another desk now switches to that desk instead of creating duplicate desk entries.
- The center header briefly shows the current conversation’s title after switching (and keeps it visible while the left sidebar is collapsed), with the full title on hover. Auto-generated Chinese and English titles are more concise, and the left Alt Theory wordmark dims and recovers alongside the conversation list.
- Conversation and file menus now offer consistent actions across the app and open with the same keyboard shortcut.
- Double-clicking blank space to fold panels and the composer now works reliably across empty panel areas.

### Smoothness

- App startup with a large conversation history is faster: with around 500 conversations, cached launches drop from roughly 5 seconds to about 1.5–2 seconds.
- Reduced UI lag when typing in the composer, running several subagents in parallel, or streaming long replies in conversations with text annotations.

### Other new and fixed

- Fixed right-pane conversations missing bookmark corner markers on first open, the Bookmarks panel occasionally showing outdated text after editing an annotation, and recently typed annotation notes getting lost on quick conversation switches.
- Fixed deleted conversations and renamed or closed files staying visible in background desks or center file previews, and ensured unsaved file edits are saved when closing the app.
- Refined the bundled knowledge-base skill’s guidance for damaged sources, linking shared source files and figures without duplicating them, and calibrating summary length by source type.

## v2.0.0 — 2026-12-02

2.0.0 Beta is the first major release on the way to Alt Theory V2.

### Alt Theory V2: Compounding experience and an ADHD-friendly interface

Shuai’s years of using Obsidian and Zotero inspired the first theme. Both help us build on what we have already read and thought through.

An agent might suggest several statistical methods or introduce specialized concepts. We can try the analysis, but we still need to understand the method before deciding whether to use it. We may ask follow-up questions in a main or side conversation or make an HTML page with illustrations. Later, when we make the final decision or use the same method in a new project, how do we find that explanation again?

Early in a project, we often discuss the options before writing an outline or a first draft. When a new agent takes over the draft, it may guess why we wrote it that way and bring back ideas we already ruled out. How can it read the reasoning that led to the draft? And when lessons about writing or drawing are spread across projects and agent apps, how can we find them and turn them into reusable guidance, such as skills?

The work should build on what we have already learned. That means finding prompts, options, plans, and outlines again through search, bookmarks, annotations, and conversation references. A new agent could also consult one that has already worked through the problem. The transition releases starting with 2.0.0 Beta will develop these capabilities and improve the planning and record-keeping skills.

The second theme comes from Shuai and friends finding the interface crowded. Much of what we need before starting a conversation becomes familiar background once we are working in it. In V2, that information recedes during the conversation, while information we need across conversations stays within reach. Starting with 2.0.0 Beta, we will keep refining the visual hierarchy and interactions as we add ways to recover and reuse material.

### Conversation and coordination

- Subagents now appear by name and status in the conversation that started them. Click a name to read its replies or continue the conversation. Hover over the name to highlight its conversation family in the left sidebar.
- Keep conversations you need to follow together in Desks and switch between them like browser or Obsidian tabs. Drag conversations into Desks to keep them in view as the rest of the list fades after 30 seconds. Set when Desks open automatically under Settings → General → New desk.
- Drag an agent from the sidebar, a desk, a right-side tab, or its name in a conversation into another composer. The receiving agent can use the reference for a handoff or consultation.
- Type part of a command name after `/` to find it.

### Bookmarks and files

- The Bookmarks panel in the right sidebar collects message bookmarks and text annotations. Add notes and click an entry to return to the original text. View bookmarks from a conversation family, a project, or all conversations.
- Drag a bookmark card into the composer to include the quote, note, and source. You can also drag bookmarks from several conversations into one note, or gather the bookmarks you are viewing into a Markdown note with links to the original messages.
- Agents can read saved excerpts and notes directly through a dedicated tool.
- The Open files tab in the right sidebar collects files opened from the file tree, the Changes list, or conversation links. Switch between files, bring one to the center to read it, or drag its tab into the composer to reference it.

### Interface

- The top of the left sidebar groups conversation tools, search, and Desks in one card. The open conversation stands out, and Desks can be collapsed into a compact row.
- Above the composer, switch between role and knowledge base settings, Steer presets, and Desks. The controls can collapse into a floating tray to leave more room for the conversation.
- Double-click an empty area of the composer to fold it into one line or expand it again. The side panels also support double-clicking blank space to collapse and expand them.
- Some buttons in lists and messages appear on hover. After 30 seconds in a conversation, the left conversation list fades to a lighter gray. Hover over it to restore the normal text color.

### Imports

- Alt Theory can now import OpenCode V2 conversations.
- The Codex importer finds and groups conversations by project more accurately. It also fixes an issue where one conversation appeared as multiple conversations.
- Clarified the pre-import checks and results.

### Permissions and safety

- New branches inherit the original conversation’s permission settings.

### Models

- When signing in with another subscription, the app copies the authorization link instead of immediately opening the browser.
- Added a configuration option for models that do not support thinking levels.
- Agents can generate images using a ChatGPT subscription.

### Other new and fixed

- Updated the underlying agent runtime to Pi 1.6.0.

## v1.13.0 — 2026-11-20

This update helps the agent recover useful material from earlier conversations and lets you bookmark messages with notes. Updated model guidance helps supported models stay focused on your goal.

### Conversations

- Ask the agent to find, read, or export earlier conversations.
- After context compaction, the agent can return to the original messages. It reads the conversation text first, skipping reasoning traces and long tool outputs to save tokens.
- Branches and new conversations can draw on multiple earlier conversations to extract useful material and reflect on what worked when developing rules or skills.
- Bookmark your messages or model replies and add notes to revisit later. (Experimental)

### Files and knowledge bases

- Attachments retain the original file. When the agent cannot read a document directly, it can convert the document before reading it.
- New and imported conversations start with no knowledge base selected.

### Models and coordination

- Updated guidance for GPT and DeepSeek Flash prioritizes moving toward your goal and reduces defensive replies and unnecessary checks of your request.
- Updated guidance for MiniMax 3.1 Flash asks it to answer promptly from the material it has, with fewer extra searches and repeat checks.
- When you name a model for a subagent, the lead agent specifies its thinking effort. If you leave the effort open, the lead chooses low or medium based on the task and defaults to low when unsure.

### Permissions and safety

- Smart approval can consult relevant conversation history, including your original intent when a task is relayed from another conversation.

## v1.12.0 — 2026-11-12

This update lets you build and use your own knowledge bases with the agent.

### Domain knowledge

- The new bundled knowledge-base skill organizes paper summaries around their empirical, methodological, theoretical and practical contributions. It adjusts each summary to the amount of content while aiming to retain the substance in about one eighth of the original length.
- For a model with a million-character context window, the knowledge-base summaries needed to write one paper use only 10–15% of that context. They retain substantive findings and contributions, leaving the agent ample room to discuss, write and revise with you after reading the research behind the paper.
- Summaries identify what they leave out and link to the original PDF, helping the agent recognize when to consult the source. The agent also has updated guidance for searching knowledge bases.
- You can summarize material in the conversation, save it to a file, or build a knowledge base for your project or field. Knowledge bases consist of Markdown summaries and an `at-kb.md` file, are easy to share, and can be used alongside Zotero notes. The agent can add a knowledge base to the app and maintain its card and list of summaries.

### Files

- Fixed a problem that kept you from expanding folders and opening files in the Files pane before starting a conversation.
- The right-hand composer now accepts file drops; files the conversation can already read are linked to their originals.

### Conversations

- Agents can check and wait for peers they can message or have communicated with; waiting without a target list includes all eligible agents currently working.
- Fixed the model picker losing the configured thinking effort when choosing the app's default model.
- Connection errors can now retry up to five times.

### Interface

- Improved pane sizing and window dragging.
- Project lists show a shorter preview of their conversations.

## v1.11.0 — 2026-11-01

This update lets you read what conversations produce inside the app, and refines everyday details.

### Files

- Web pages and images a conversation produces now open inside the app for reading.

### Conversations

- The running-conversation count on the app logo looks more polished.
- The status area above the message box is more minimal.

### Skills

- Fixed bundled skills possibly overriding your own; with the same name, yours takes effect.

### Interface

- Fixed display problems with the diagram viewer.

## v1.10.0 — 2026-10-27

This update improves project imports, interface design and the experience.

### Imports

- Imported conversations now reuse a matching project by main or companion folder.

### Conversations

- Merely opening a conversation leaves its activity time and list position unchanged.
- The conversation composer on the right now lets you choose the role and knowledge base, add skills and files, and see how much context the conversation has used.
- When the pane is narrow, the composer's labels collapse into icons.
- The conversation list and the Related conversations panel now use the same status marks for running, finished, and needs-attention conversations.
- Commands screened by Smart approval show a shield icon; hover it to see whether the command was approved and the reason.

### Interface

- The Versions menu shows the release notes for this version and for earlier major ones, checks for updates, and downloads new versions when available.
- When the app is in the background, a completion notification appears for the conversation open in the center of the window.
- Diagrams open in a viewer with zoom, pan, and an optional white background for screenshots.
- The Files and Changes controls can now be collapsed.
- The Changes panel can hide folder and editor labels.
- Other visual and wording details are clearer across the app.

## v1.9.1 — 2026-10-23

Long error messages use a limited, scrollable area. Subagent selection is refined, and the bundled model catalog is refreshed.

## v1.9.0 — 2026-10-22

This update improves everyday use and fixes a few issues.

### Conversations

- You can edit or branch messages while a reply runs, including in side conversations.
- Errors remain visible when you return to a conversation and clear after the next successful model response.
- After a break, Alt receives the local time; after several days, it is reminded that older matters may already be resolved.

### Skills and model setup

- Skills provide reusable instructions. Choosing one keeps it in your draft; after sending, you can open its instructions from the message.
- Settings lets you add skill folders, find models, and choose how much thinking the default model uses.
- Quick setup adds DeepSeek Platform and more OpenCode Go models.

### Other new and fixed

- Alt chooses subagent tiers by the judgment needed throughout a task and favors reusing existing subagents for similar work.
- You can sort and filter related conversations in the side panel.

## v1.8.0 — 2026-10-20

This is the biggest update since v1.7 — and Alt Theory's first official release: a redesigned approval and safety system, conversations that can work together, and improvements to file management and long-conversation performance. This version has been in daily use for three weeks and has been stable.

### Permissions and approvals

- Every conversation has its own permission, chosen from four levels: Read-only (look but don't touch), Ask for approval (each action confirmed with you first), Smart approval (an approval model screens actions on your behalf), and Full access (no interruptions). Child conversations follow their parent's permission.
- New: Smart approval. Actions that would normally ask for your confirmation are judged by an approval model instead; when it declines, the reason goes back to the agent so it can adjust its approach or turn to you. Which approval model to use — and which takes over when it can't — is set in Settings.
- New conversations start with Smart approval by default. A stricter level, Strict approval, has the model also review every command beyond simple reads; it suits work like tidying up folders that involves changing or deleting files, and can be enabled under Settings' advanced options.
- Ordinary work needs no confirmation: reading and writing files, running scripts, and data analysis proceed directly; far-reaching actions such as pushes, uploads, and software installs are the ones that ask, and confirming once covers the same thing from then on. Deletions and moves have an extra guard: your home folder, places like Desktop and Documents, whole disks, and the project folder itself cannot simply be deleted or moved.
- The Understand/Work pair of modes is replaced by the permission system.

### Conversations working together

- Two conversations can message each other: give one conversation's Session ID to the agent in another, and they can talk directly. The first contact needs your approval; your own subagents are exempt. You can keep dedicated agents — for example one that reads the literature, or one that reviews writing style — that both you and the main agent can consult by messaging, and reuse across stages or projects; agents exploring in parallel can also coordinate and follow up through them.
- A branch keeps the subagents started before the fork point; you can keep assigning them work and collecting their results.

### Reading and annotation

- Select text in a conversation to annotate it and make the important parts easy to find again; highlighting, underlining, and strikethrough are supported.

### Conversations and the interface

- Every conversation keeps its own draft: unsent text and attachments stay with the conversation, surviving switches and app restarts.
- Reply display is steadier: a finished answer appears in one step at the end of a turn; when sending fails or the connection drops, your text and attachments return to the input box.
- The right panel keeps its place while you switch conversations; the Files, Changes, and Related conversations lists can be sorted and filtered.

### Files

- New Conversation files page: everything your conversations produced and attached, on one page — browse by conversation or by time, and delete from here.
- Attachments are gathered into the conversation's own folder; Word, PDF, Excel, and PowerPoint files are converted to text you can question and search; images can be pasted straight in.
- The file editor supports Ctrl+F full-text search, and files changed by an agent refresh automatically; programs and scripts an agent produces are shown, never run, when you click them.

### Performance

- Long conversations of several hundred turns scroll without stutter, and earlier content fills in as you scroll up; very long tool outputs are collapsed by default and open on demand.
- The installer is about a quarter smaller than the previous release, and memory stays level even with many conversations left open for a long time.

### Removed and reworked

- The Helper conversation type (asking for help now happens in an ordinary conversation), the research-participation setting, and the account sign-in screens are gone.

## v1.7.0-beta.1 — 2026-09-24

Finding earlier conversations and files is easier, including work outside the ordinary conversation list. You can also edit text in working folders and keep more control over a conversation while an agent is running.

### Find earlier work

- Search conversation names with words in any order, or switch to conversation text to find an earlier discussion without opening every candidate. Related conversations can appear in search results without changing where they normally live.
- Files and Changes filter by each item's own name; add a slash to search a path. Matching folders can be opened in the ordinary file tree and returned to the results. Ctrl+F focuses a list's filter or finds and steps through matches in an open conversation or file.

### Bring in and work with files

- The conversation importer is easier to search by name, folder, source ID, or opening conversation text; its preview includes more of the first exchanges when available.
- Edit text files in working folders directly in the app. Unsaved edits stay available while you navigate, and a conflicting save is surfaced before it can replace a newer file.

### Keep conversations on track

- Messages sent while an agent is working appear when they are actually delivered. Interrupt-and-send keeps the visible conversation, queue, and active run in step; after a failed run, Continue remains available when the conversation can resume.
- Changes to role, knowledge, instructions, or visibility selected during a run wait until the turn ends. Newly spawned subagents appear promptly in Related conversations.

### Other new and fixed

- File previews keep their scroll position when you switch panels, and changed Markdown opens in its rendered view. Search text remains in the left rail when you visit Settings.

## v1.6.0-beta.1 — 2026-09-10

Projects and global folders make read/write permission control more
flexible and reduce the number of approvals. The desktop gets a new look
that helps you focus, with a scalable view size and unified dark mode.
Stop and failure notices in conversation status are more precise — along
with many other stability and user-experience improvements and fixes.

### Projects and folders

- Every working folder is now a project with its own name. The name
  defaults to the folder's name and can be edited on the Projects and
  global folders page; the conversation list shows it.
- A project's main folder can be changed on the same page: every
  conversation of the project moves to the new folder together. A
  conversation that is working right now refuses the move — nothing
  changes until it is idle.
- Folders that belong to a project can be added from the conversation
  list too (Add a folder to this project).
- The conversation list no longer shows a project's other folders as rows
  under it. Hover the project's name instead: the tooltip lists its main
  folder, its companion folders, and its name.
- The project menu (the ⋯ button) gains Manage folders in this project,
  which opens Settings → Projects and global folders. File actions and
  folder actions in that menu are separated by a line.
- The old "working folder" wording is retired everywhere: management
  actions speak of projects, the folders a project brings are its project
  folders, and the one a conversation runs in is its main folder. The
  remove action now says what it does — Remove this project from the
  list — and its confirmation is written the same way.
- The file browser (Browse folders in the toolbox) now lists global
  folders beside a project's folders. Alt could already read them; the
  browser now shows the same set, each row labelled Main folder,
  Companion folder, or Global folder.
- A project whose main folder has gone missing (renamed, moved, an
  unmounted drive) stays on the page with a note instead of silently
  disappearing; starting a conversation in it is refused until you point
  the project at a folder that exists.

### Desktop window and appearance

- The work area is now a floating card on a quiet grey background, with
  the window's title bar hidden — drag the top edge of the window to move
  it. (Landed on Windows; Mac verification is in progress.)
- View size scales the whole app — Ctrl+= / Ctrl+- / Ctrl+0, or the
  slider under Settings → General — and keeps your choice after restart.
- Scrollbars are unified app-wide, and dark mode closes its gaps: the
  title-bar controls, native controls, and the file-diff view all follow
  the theme.
- Dropdown menus replace the native ones across settings and adapt to
  narrow windows; the window's minimum width is now 600 px.

### Conversation status

- The app no longer says a reply is finished before it is. Automatic
  compaction after a reply used to arrive after a false "done": a message
  sent in that moment was quietly folded into the closing reply and its
  bubble did not appear until later. The status now waits for the whole
  turn.
- After a compaction the context ring shows an empty dial with a note,
  instead of vanishing, until the next reply reports its usage.
- The line under an unfinished reply now marks exactly what the model
  cannot see. A stopped or failed attempt is invisible to the model as a
  whole, so all of its text sits on a light background — red-tinted when
  something failed, grey when you stopped it — with one line underneath.
  Completed replies, tool calls and their results before a failure are
  never called lost. A reply cut off for being too long keeps its text in
  the model's context; the line no longer suggests otherwise. During a
  connection retry, a lost-output line appears only when the dropped
  attempt had actually written something.
- Tool rows now say what actually happened. A finished write reads
  "Wrote notes.md", not "Writing notes.md" with a tick; a call that never
  ran — the tools of a stopped or failed reply are never run — shows a
  neutral dash and "Writing did not complete for notes.md" instead of a
  tick, on screen and in the Markdown export alike. Every tool has the
  same four states: running, finished, failed, did not complete.
- A running command shows the last line of its output beside "Running a
  command…", in the conversation and in the header, so a long command is
  no longer a bare spinner.
- A failed reply no longer paints the conversation badge "Error"; the
  notice and the retry / continue options say what happened.
- If a subscription login (GitHub Copilot, Kimi) can no longer be
  refreshed, the notice says so and points to Settings → Models.

### Reading and typography

- Font sizes across the app follow one five-step scale; the conversation
  body settles at 14 px. Menus, rails, panels and dialogs draw from the
  same steps.
- Chinese text in the brand serif renders in Noto Serif SC; Western text
  stays Georgia. Project names in the left rail use a monospace face.
- Same-job text greys are unified across menus, list titles, chips and
  card bodies; full-path lines everywhere share one secondary monospace
  style.

### Updates

- The desktop app looks up the latest GitHub release at most once a day.
  About has a Check for updates button. When a newer version is
  available, the left rail shows one line with a download link; Dismiss
  hides that version.

### File changes

- Opening the Changes pane again no longer starts from a blank loading
  state when nothing in the conversation has changed.

### Other improvements and fixes

- A long thinking or file block can be collapsed by clicking anywhere on
  it. Dragging to select text does not collapse it.
- Copilot's saved model list hides models your account does not offer.
- A conversation that spawns subagents can start one with one of your
  existing roles. A role name that does not exist refuses the spawn
  instead of leaving a half-made subagent.
- Editing a message you sent opens an editor as wide as its bubble,
  instead of a narrow fixed box.
- Forking a session keeps the thinking level you had picked for it.

## v1.5.0-beta.1 — 2026-09-04

This is a large update. It adds a Working folders page, subscription sign-in
for GitHub Copilot and Kimi For Coding, filtering and search for related
conversations, and a reorganized file-changes view, along with many other
improvements and fixes.

### Working folders

- A new page under Settings, in two sections. **Projects** lists your
  project folders; each project can have second folders outside it, added
  and removed on the page.
- **Global folders** are folders the app can read in every conversation —
  the page says so in one line above the list. Each has an **Edit** tick:
  ticked, the agent can also write files there without asking; unticked,
  it asks first. The tick applies to conversations that are already open —
  no reopening needed.

### Sign in with Copilot and Kimi

- The Providers page can sign in to **GitHub Copilot** and **Kimi For
  Coding** with your subscription. A login window shows the device code
  and waits for your browser approval; a connected account then shows as
  **Connected**, with Disconnect and Sign in again.
- Copilot's model list follows your account, so new models appear without
  an app update.

### Related conversations

- The Related pane has a filter row — Branches, Subagents, BTW, Helpers,
  and a whole-family scope — plus search; the left rail's magnifier now
  filters the conversation list in place.

### File changes

- Changes are grouped by folder. Markdown and HTML files open as
  Rendered / Source; code files open as a diff with a whole-file toggle.
  The right pane remembers what you had open and where you had scrolled.

### Other improvements and fixes

- Switching model, thinking level, or permission mode during a reply is
  accepted and applied when the turn ends, or at Stop; turning Full access
  off is immediate.
- The thinking chip reports what will actually be sent, including a
  provider clamp ("low — model uses medium"), and saved models keep the
  catalog's thinking levels so the chip and the request agree.
- Queued messages can again be edited or deleted while a reply runs, and
  editing brings the attachments back with the text.
- A stopped reply reads "Stopped here. The model keeps this part."; a
  failed one reads "Failed here. The model does not keep this part." — in
  the conversation and after reopening.
- Errors name what failed — "Could not reach DeepSeek (network)" instead of
  "fetch failed" — and a busy conversation shows one plain line instead of
  a session id.
- A subagent you stopped reports "the user stopped this" to its lead, and
  the lead does not restart it.
- An unreadable settings file no longer resets your settings; the last
  good settings are kept.
- Mermaid diagrams gained a source toggle; left-rail folder names use
  normal capitalization.
- Pi's own session files can be imported, with a preflight check before
  the import runs.
- Dependency refresh: production dependencies report no known
  vulnerabilities.

## v1.4.8-beta.1 — 2026-08-31

This version adds a per-conversation permission mode with a Full Access
option, makes the working-folder row's buttons unambiguous, and updates the
bundled guidance skills.

### Approvals and Full Access

- Next to the Toolbox in the composer there is now a shield control for the
  conversation's permission mode — including on the new-conversation screen,
  where the choice applies once you send the first message. The default,
  **Ask for approval**, keeps today's behavior: risky commands and file
  changes outside your folders ask first. Switching to **Full access** lets
  tools run without those prompts for this conversation only; enabling asks
  for confirmation, turning it back is immediate. It is available in local
  Work and Native Pi modes, it is never saved, and reopening the conversation
  or restarting the app restores the default.

### Starting conversations

- New conversation buttons now use a compose icon instead of a plus, and
  adding a working folder has its own plus button beside the folder picker —
  the old single plus could read as "add a folder" when it meant "start a
  conversation". Adding a working folder is no longer buried in the folder
  menu.

### Bundled guidance

- The plan-record skill is replaced by an adaptive planning skill, the
  adaptive aligning skill is deepened, and Alt's response standards for
  natural language answers are updated.

---

## v1.4.7-beta.3 — 2026-08-29

This release lets you stop a waiting conversation immediately, keeps the
model menu steady from search through thinking-effort selection, and makes
the subagent model chain reorderable end to end.

### Waiting on subagents

- Pressing stop while the conversation is waiting for subagents now releases
  the wait at once, so you can send your next message right away. The
  subagents keep running in the background and their results still arrive.

### Model picker

- The model menu stays where you left it while browsing and searching; it no
  longer keeps snapping back to the top. Picking a model from search now
  shows its thinking-effort options with the model name kept in view.

### Subagent model configuration

- The default model and its fallbacks now form one reorderable chain: move
  any entry up or down, and promoting a fallback makes it the default.

---

## v1.4.7-beta.2 — 2026-08-28

This release makes tooltips instant and readable, fixes conversation
auto-naming, and stops the model picker from jumping while you choose.

### Tooltips you can actually catch

- Tooltips across the app now appear right away in a styled card instead of
  after the browser's slow native delay. Tooltips that explain a concept (for
  example the context ring) show a small label above the text, and the
  context ring separates its fill line from its cost line.

### Conversation auto-naming

- Conversations are named by a model summary again — the naming request had
  been going out without credentials and silently failing, leaving every
  conversation named by its first sentence. Names now also follow the
  language you asked in: a Chinese conversation gets a Chinese title.

### Model picker

- Choosing a model no longer scrolls the list out from under you. The menu
  holds its place, and the thinking-effort choices expand directly beneath
  the model you picked.

## v1.4.7-beta.1 — 2026-08-27

This release keeps conversations intact across interruptions and settings
changes, makes compaction visible in real time, and reworks the provider
setup panel.

### Conversation continuity and reliability

- Opening Settings or Review no longer restarts the conversation you were
  writing in; your draft, including undo history, is exactly as you left it.
- When a subagent's turn ends — completed, failed, or interrupted — the parent
  conversation learns about it exactly once. Stopping a conversation is now
  reported as an interruption rather than a failure.
- A newly spawned subagent that cannot start on its first model still falls
  back to its preset chain, but only until it starts doing real work; later
  turns never silently switch models underneath it.
- Subagent spawn validation follows the configuration snapshot each
  conversation was opened with; new conversations pick up configuration
  changes immediately without disturbing open ones.

### Compaction you can see

- Long conversations announce their automatic summarization as it happens:
  the transcript gains its compaction marker immediately, and the context ring
  drops to unknown instead of showing a stale percentage until real usage
  arrives. Manually compacting uses the same path.

### Model setup

- The add-provider panel is organized into three labeled groups: sign in with
  an official account (OAuth), configure a custom provider with endpoint and
  key, and quick setups for recommended providers. A note explains why the
  quick setups are what they are, and the OpenAI API, Anthropic API, and Qwen
  3.7 Max (Bailian) entries are gone — GPT models remain available through the
  ChatGPT (Codex) OAuth sign-in.
- Each model shows its own thinking-level choices where the provider offers
  them, instead of one switch for all models under a provider.

## v1.4.6-beta.1 — 2026-08-21

This release makes subagents configurable, improves model-account recovery, and
removes several ways conversations could become blocked.

### Subagents for different kinds of work

- Settings now includes three ready-to-use subagent profiles: `general-medium`
  for most work, `general-low` for high-volume or clearly bounded work, and
  `general-high` for strategic review and complex architecture. Custom profiles
  can choose a provider/model, thinking level, and ordered fallback models.
- Alt can select a profile for each task, override its model or thinking level
  when needed, and let an active subagent delegate further work. Up to ten
  subagent conversations can run at once.

### Model setup and account recovery

- Saved OAuth providers now keep **Reconnect** visible in their existing card.
  Expired or failed authorization is reported with a direct route back to model
  settings instead of a generic network-only error.
- Provider model discovery now keeps the provider's live result as the source of
  truth, including models newer than bundled metadata. OpenAI Codex subscription
  accounts use their supported model-list endpoint, while manual model entry
  remains available when a provider does not publish a list.

### Conversation control and reliability

- Completed subagent work no longer leaves the parent conversation indefinitely
  processing or stopping. Escape still closes the active menu first, then stops
  the running conversation in the focused pane.
- Deleted or stale default models no longer prevent conversations from opening;
  a model is required only when a message is actually sent. Conversation menus
  also include recoverable **Delete entire family**, and transcript export now
  reports the real outcome.
- Approval actions are localized, and denied or failed tools no longer appear as
  successful reads, commands, edits, or file changes.

---

## v1.4.5-beta.2 — 2026-08-13

- Fixed a regression from v1.4.4-beta.1 that could replace conversation names
  with truncated IDs when the session list contained more than 20 conversations.

---

## v1.4.5-beta.1 — 2026-08-11

This release makes Alt Theory easier to navigate and ask for help, while making
approval-dependent work substantially harder to lose or interrupt.

### Find and organize work

- Conversation order can follow names or the most recently accepted prompt.
  Working folders have compact Search, collapse, expand, and sort controls;
  conversation families remain independently foldable.
- The Files pane now filters results inside the existing tree. Contextual actions
  copy paths, reveal files in the tree or file manager, and provide session
  identifiers and folders only when requested.

### Help without leaving the app

- The global Help menu opens either a focused Help center or a new Helper
  conversation. Help content, setup guidance, Skills, and localized tips now
  share one user-oriented entry point.
- Model setup includes the complete external-AI configuration prompt inside Alt
  Theory, with no required detour through the documentation.

### Approvals and continuity

- Pending approvals survive reopen and reconnect. A global notice returns you to
  the correct center or Related conversation, including approvals belonging to
  right-pane work.
- Routine reads from agent-resource directories require fewer interruptions.
  Approval actions and their owning conversation stay connected across panes.

### Other new and fixed

- Trash now supports selecting, restoring, or permanently deleting multiple
  conversations without replacing the remaining list with a loading screen.
- Context menus stay open during unrelated output, and repeatedly revealing
  different files no longer causes a white screen.

---

## v1.4.4-beta.1 — 2026-08-10

This release makes model setup non-blocking, makes provider saves finish
truthfully, and adopts ASAR packaging while keeping runtime resources readable.

### Models and providers

- Saving a provider now visibly completes as soon as its model and credential
  data are durable. A slow, unrelated catalog refresh no longer leaves Save
  silently stuck.
- A model selected for a conversation runs without requiring a global default.
  The default is now only the fallback when a conversation has no selection.
- Provider setup no longer silently makes the first saved model the default.

### First launch

- Alt Theory opens the normal app even when no model is configured. The composer
  explains what is missing and links directly to **Settings → Models**.
- The blocking first-run provider page was removed. **Settings → Models** is now
  the single model-configuration surface.

### Desktop package

- Application code and dependencies now use ASAR. Agent assets and Help docs
  remain ordinary readable files under the app's resources directory.

---

## v1.4.3-beta.1 — 2026-08-09

This release keeps active work visible and recoverable across panes, retries,
restarts, and compaction. The Files pane now scales to large working folders.

### Related conversations (right pane)

- A conversation opened mid-run shows the running turn immediately — the
  prompt, the stream so far, and live progress. Previously the pane
  stayed blank until the whole task finished, and replies could appear
  and vanish on reopen.
- You can scroll up and select text while the answer streams; the pane
  no longer forces itself to the bottom.
- The rail now shows the conversation's parents too — the whole chain up
  to the root, so a child always sees where it came from.

### Composer

- Sending while the AI runs now means one thing, in both panes: your
  message waits as a card and slips into the running task at the AI's
  next step — during a long tool call it waits for exactly that call, not
  for the whole task. Until it slips in you can still edit or delete it.
  Previously the center held messages until the entire run finished and
  the right pane injected immediately — two silently different behaviors.
- A message that entered a running task appears in every open view of
  that conversation, including views opened later.

### Conversation recovery

- Retry now lives with the latest user message and keeps that message visible
  while the replacement answer starts. It reruns the same prompt in the same
  conversation without creating a comparison branch.
- After Stop, Continue resumes completed work from the breakpoint; Retry starts
  the prompt again; editing replaces the stopped attempt without branching.
- If the app closes during a long task, reopening keeps durable partial work
  visible and available to continue instead of rolling back to the prior turn.
- A successful compaction boundary appears immediately, and its summary is
  identified to the model as compacted earlier context.

### Files

- Working folders load on demand instead of silently stopping after 1,000
  files, so large folders remain complete without an expensive full scan.
- The tree now supports Expand all, Collapse all, keyboard navigation, and
  accessible selection. File rows can copy the full path with quiet feedback.
- Long text files open directly in the preview without a separate "Show full
  file" gate.

### Subagents

- A subagent now inherits its lead conversation's mode: a Work lead
  spawns Work subagents by default (previously they silently defaulted to
  Understand unless the lead asked). An Understand lead still never
  spawns Work subagents.
- Messaging an idle subagent now always makes it act. Previously the
  message could just sit in its inbox unless the lead remembered an
  obscure flag — subagents that "got the message but never ran".

### Under the hood

- Center and right pane share one conversation engine, renderer, and
  prompt queue; the two panes can no longer drift apart.

## v1.4.2-beta.1 — 2026-08-06

Family relations are now derived by one rule from lineage; the "random"
family bugs go away at the root.

### Conversation families

- A deleted middle branch no longer splinters the family: grandchildren
  attach to the nearest living ancestor.
- BTW / Helper / subagent conversations belong to the family, not one
  parent: they survive until the family's last branch or listed member
  goes.
- The Related rail shows the family's attached conversations from every
  member, each labeled with its origin. A small legend explains the
  name tokens.
- Branch names are short mechanical paths — `br1`, `br1-btw2`, `sa1` —
  unambiguous at any depth. Numbering stays stable when siblings are
  deleted; your own renames are kept.

### Conversation list & composer

- Moving a conversation no longer pre-selects "also move all other
  conversations"; the family itself still moves together.
- A row's 3-dots menu opens at the row you clicked and flips upward near
  the bottom edge.
- A side conversation's role and model menus close on any outside click.
- Files and folders drag from the right-hand file tree straight into the
  composer.

## v1.4.1-beta.1 — 2026-08-05

Bug fixes from 1.4.0 field testing. A conversation family now behaves like a
family: one working folder, and a survivor takes over when the mainline goes.

### Conversation families

- Moving a conversation to another working folder now moves its whole
  family — every branch, branch-of-branch, and attached conversation — no
  matter which member you drag. Previously, dragging a promoted branch
  could leave part of the tree behind in the old folder, or with no folder
  at all.
- On every start the app repairs families that older versions left
  inconsistent: members re-align to the family root's working folder, and
  a family that had lost all its visible members gets one back.
- Deleting a mainline no longer scatters its branches into separate
  top-level rows: the oldest branch becomes the family's head in the list
  and the others stay nested under it.
- "Make this the main conversation" works again in families whose mainline
  is gone: crown any other member — a branch-of-branch included — to make
  it the family's head, and the current head now carries a crown marker in
  the list. Previously these families lost the option entirely — there was
  no mainline left to step down, so the crown never appeared.
- Promoting a branch-of-branch in a normal family no longer makes the
  whole family disappear from the conversation list (a display-cycle bug).

### Conversation list

- Folders in the conversation list now sort by name and stay put;
  previously any click made the active folder jump to the top of the list.

### Settings

- Interface settings (thinking display, dark mode, panel sizes) survive a
  restart of the desktop app. The app now keeps a stable local address
  across launches; previously each launch got a fresh address, which
  silently reset browser-stored settings every time.

### Steer

- Steer offers Alt Theory's bundled skills only (they are written for
  steering; this may open up later).
- Each steer button's tooltip tells you what that skill does; the Steer
  toggle explains what steering is. A squeezed button shows its full name
  on hover.
- Switching between the role/knowledge card and Steer shows a one-line
  hint about what each card is for.
- The align-first skill now insists harder: the moment it is activated,
  the AI must stop and discuss before doing any work. Some faster models
  used to skip straight to executing.

## v1.4.0-beta.1 — 2026-08-04

This 1.4.0 beta release makes long conversations fast and cleans out
retired machinery. Nothing about how you work changes.

### Performance

- Long conversations no longer slow down with age: sending, switching
  models or modes, and stopping a run respond instantly regardless of
  history length.
- While the AI is typing, the interface stays smooth: each incoming word
  redraws only the growing answer, not the whole transcript.
- The conversation list refreshes faster; permanently deleted
  conversations no longer cost anything in the background.

### Trash

- The 30-day automatic cleanup of the trash skips a damaged conversation
  instead of silently stopping.
- Temporary "Compare responses" (A/B) conversations are deleted together
  with their parent instead of lingering invisibly on disk.

### Removed code

- Roughly 10,000 lines of retired machinery removed (pre-v1 interface, an
  unreachable "projects" feature, an obsolete Chinese-docs pipeline, old
  scripts, unused dependencies). No user-visible change.
