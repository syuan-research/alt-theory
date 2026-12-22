**v2.4.0 Beta · 2026-12**
- [Skills] Alt now chooses among three new built-in writing skills by default. Readable prose helps organize reports, memos, and plans, integrate revisions, and trim filler
- [Skills] Academic writing helps restructure early drafts, check the flow of an argument, or lightly polish near-final papers, books, and proposals while preserving citations and notes
- [Skills] Prompt and skill writing helps you draft and revise prompts, roles, and skills by finding instructions agents may misunderstand and reducing the need for extra rules and exceptions
- [Coordination] Other local agents can find, read, and continue Alt Theory conversations and link directly to the original messages. Install or update the skill that connects them in Settings → Skills & Prompts → For other agents
- [Coordination] Ask Alt to find and read conversations saved locally by Codex, Claude Code, and other supported apps without importing them
- [Models] Selecting a preset fills in the base URL and API type. Choose a helper model once for automatic naming, smart approval, and context compaction
- [Other new and fixed] Windows users can choose an installer or the portable version

**v2.3.0 Beta · 2026-12**
- [Skills] Save recurring instructions as reusable prompts from conversations, bookmarks, or files, ask Alt to refine them, and pin prompts and personal skills to the Steer bar above the composer; Settings adds on-demand scanning for local skill folders and side-pane reading and editing
- [Files] Conversation files in the left sidebar expands into Assets, adding a cross-project Process & plan records index alongside Conversation files; you can now edit any text file directly in the right pane regardless of folder, extension, or conversation permission
- [Interface] Added illustrated English and Simplified Chinese Getting Started and Guides documentation alongside updated Features, References, and README editions; redesigned Help center into Features & tips and Built-in skills with refreshed tips, and added side-pane preview and editing for prompts, skills, and roles in Settings

**v2.2.0 Beta · 2026-12**
- [Imports] Added Antigravity (including native compaction checkpoints) and MiniMax Code conversation import, retained history with optional summary restore, and background summary imports
- [Coordination] Added a local external-agent interface with named project binding, refined subagent/peer wake-up batching and failure notices, and made long-running tools cancellable
- [Files] Delimited data files (CSV/TSV) open in a rendered table view, Changes opens renderable files rendered-first, and right-pane Back returns to where a file was opened from
- [Models] Added a dedicated compaction model setting and streamlined OAuth sign-in; reorganized user documentation and the bundled Help skill

**v2.1.0 Beta · 2026-12**
- [Conversation] Bookmarks and text annotations support multi-select tags and an Important flag; filter, group, or drag a tag group into the composer, and browse all bookmarks even with no conversation open
- [Smoothness] Reworked UI state management and session catalog caching cut cached startup with ~500 conversations from roughly 5 seconds to 1.5–2 seconds and reduced lag when typing or running parallel subagents

**v2.0.0 Beta · 2026-12**
- [Interface] The interface changes what stands out as you settle into a conversation. After 30 seconds, other conversations in the sidebar fade. Drag conversations you need to follow together into Desks. Double-click blank areas in the composer controls or side panels to collapse them, then reopen them as needed.
- [Conversation] The Bookmarks panel brings together message bookmarks and text annotations. Filter by conversation family or project, add notes, and jump to the original text. Drag a bookmark into the composer to include its quote, note, and source, or gather bookmarks in a linked Markdown note. Agents can read bookmarks and notes using a dedicated tool that saves context.
- [Files] Open Files collects files opened from the file tree, Changes, or conversation links in a tab strip. Switch between files, bring one to the center to read it, or drag its tab into the composer to reference it.
- [Coordination] Subagents appear by name and status in the conversation that started them. Click a name to read replies or follow up. Drag an agent from the list, a desk, a tab, or a conversation into another composer to refer the receiving agent to it for consultation or a handoff.

**v1.13.0 · 2026-11**
- [Conversation] Agents can search, read, and export past conversations. In a long conversation they can also read the original messages from before context compaction.
- [Conversation] Bookmark messages and model replies and add a note to each bookmark.
- [Models] Updated guidance for GPT, DeepSeek, and MiniMax to reduce defensive replies and excessive verification where they occur.

**v1.12.0 · 2026-11**
- [Domain knowledge] A new knowledge-base skill condenses literature while retaining substantive findings and contributions, builds shareable knowledge bases for a project or field, and leaves the agent more context for discussion, writing and revision

**v1.11.0 · 2026-11**
- [Files] Interactive web pages created by the agent open directly in the right pane, with scripts and forms for exploring charts, reading summaries and entering feedback

**v1.9.0 · 2026-10**
- [Conversation] Messages can be edited and branches created while a reply is running, in side conversations too

**v1.8.0 · 2026-10 · first official release**
- [Permissions and safety] Four permission levels replaced the Understand/Work modes
- [Permissions and safety] Smart approval is on by default; an approval model confirms actions on your behalf
- [Permissions and safety] Deletion protection: your home folder, Desktop, Documents, whole disks and the project itself cannot simply be deleted
- [Coordination] Conversations can message each other; dedicated agents for reading literature, reviewing writing style, and other recurring work can be kept and consulted by users and the main agent across stages or projects
- [Files] New Conversation files page
- [Conversation] Select text to annotate; every conversation keeps its own unsent draft, surviving switches and restarts
- [Smoothness] Long conversations scroll, hold memory, and install noticeably lighter
- [Skills] Bundled skills and the agent's worldview rewritten with the permission system

**v1.7.0 · 2026-09**
- [Conversation] Search conversation names and full text; Files and Changes filter by name
- [Files] Edit text files in working folders directly in the app
- [Conversation] When sending fails or the connection drops, text and attachments return to the input box

**v1.6.0 · 2026-09**
- [Projects and folders] Projects became named entities: renameable, and changing the main folder moves the whole project's conversations together
- [Interface] New desktop look: floating card, view scaling, complete dark mode, unified type scale
- [Interface] In-app update check

**v1.5.0 · 2026-09**
- [Models] Sign in with GitHub Copilot and Kimi subscriptions
- [Projects and folders] Global folders: readable in every conversation, writable by the agent with one tick; projects gained second folders

**v1.4.8 · 2026-08**
- [Skills] Bundled skills reworked: planning skill rewritten, alignment skill deepened

**v1.4.6 · 2026-08**
- [Coordination] Configurable subagents: three preset tiers, or your own model with ordered backups

**v1.4.3 · 2026-08**
- [Reliability] Stopping and resuming a conversation became accurate and reliable
- [Coordination] Opening a running conversation in the right pane shows its live content at once
- [Conversation] Messages sent while the agent works queue into the task and stay editable until delivered

**v1.4.0 · 2026-08**
- [Smoothness] Long conversations stopped slowing down with history

**v1.3.1 · 2026-08**
- [Skills] Steer: one-click entry to the skills that best support understanding and alignment

**v1.3.0.x · 2026-07 ~ 08**
- [Skills] The initial bundled skill set: workspace conventions, retrieval, document conversion
- [Models] Model subscription sign-in (ChatGPT and others); custom endpoint configuration
- [Coordination] Tasks can be handed to several agents running in parallel
- [Interface] Chinese interface (Simplified and Traditional)
- [Interface] Dark mode
- [Permissions and safety] Trash: 30-day recovery and permanent delete

**v1.2.0 · 2026-07**
- [Conversation] Any earlier turn can be edited; a branch can start from any point

**v1.0–1.1 · 2026-07 (alpha)**
- [Conversation] The desktop app took shape: branching conversations (Branch), side conversations (BTW), draggable panels
- [Permissions and safety] Changes outside the working folders require approval first
- [Imports] Bring existing conversations from Pi, OpenCode, Codex, Grok Build

**pre-v1 (v0.x · 2026-03 to 06)**
- [System prompt] Soul: defines the principles Alt follows for social-science research discussion, including honesty and avoiding premature convergence
- [System prompt] Role: scenario-based presets of tone and speaking style; new scenarios can be added
- [Domain knowledge] Knowledge bases: material a conversation can look things up in, making up for gaps in how representative and accurate social-science knowledge is in the model's training data
