# Projects, folders, and the right pane

Most research happens around real files: literature, drafts, data scripts, and outputs produced by agents. Setting up clean folders and using the right pane well removes the constant overhead of uploading, downloading, and spelling out file paths by hand.

## Joining a project vs. starting a standalone conversation

When you start a new conversation in Alt Theory, you can attach it to a project or intentionally leave it unattached as a **Standalone conversation**.

- **Project**: tied to one **main folder** on disk, plus any number of **companion folders** (for instance, a shared literature library or data directory). Every conversation in the project can read and write those folders and automatically loads the project's instructions. For cross-project reference material, add **Global folders** under **Settings → Projects & folders** and set each one to **Assets index only**, **Read-only in chats**, or **Read & write in chats**.
- **Standalone conversation**: belongs to no project and uses a temporary workspace assigned by the app. Leaving a conversation unattached is often deliberate: when you want to explore a question from first principles without existing drafts and project history pulling the agent in one direction, a standalone thread stays clean.

## Organizing a project folder

A recurring question is whether project files should be organized by content type or by time, stage, and conversation order.

Think about how you already write a paper. You do not split literature collected during the proposal stage from literature collected during final revisions—references stay together by type. At the same time, you do not dump proposal memos and final-stage reports into one undifferentiated folder—stage-bound outputs naturally follow chronological order.

Working with AI agents follows the same logic. **Content-based grouping and chronological ordering always end up mixed together; keep the directory tree flat rather than nesting both dimensions deep inside each other.** You do not need an elaborate layout on day one. Starting with four locations and expanding as the project matures is enough:

- **Reference and input material (grouped by content)**: literature you collected, assignment or journal specifications, and raw data. As literature grows, distill it into a project knowledge base. Once data analysis stabilizes, separate raw data from processed datasets.
- **Temporary and in-progress agent outputs (ordered by date or conversation)**: for example, an `output/` directory where exploratory notes, draft fragments, one-off scripts, and charts accumulate chronologically. You avoid debating whether each artifact belongs under "drafts," "analysis," or "figures" at the moment it is created, and organize only what proves useful.
- **Settled artifacts revised collaboratively (placed in a stable location by content)**: once a manuscript, research design, analysis script, or presentation deck settles enough to serve as the working reference for writing, talks, or reviewer responses, move it out of the chronological output folder into a fixed home (such as a dedicated folder for shared drafts or working packages). Later sessions can point straight to that stable file instead of digging through old exploratory outputs.
- **Process and plan records (by stage, linking past and present)**: use plan records to capture why a decision was made, which alternatives were ruled out, how confident you are, and where the related files live. Alt Theory automatically groups these records by project inside **Assets** in the left rail. Weeks later, a fresh conversation can read one or two records and immediately distinguish current baselines from superseded attempts, instead of corrupting a new draft with stale material.

![Hybrid folder layout mixing content categories and chronological outputs](../assets/hybrid-project-folders.png)

## Reading, annotating, and inspecting outputs in the right pane

The right pane is more than a file tree; it gathers the main file views in one place:

- **Files**: displays every folder the current conversation can reach as a filterable tree, sortable by name or recently modified.
- **Open files**: holds every file you open from the tree, **Changes**, or links in the conversation as persistent tabs. When comparing several tables or notes, each tab stays at the scroll position where you left it. Tabs can be dragged directly into the composer as references, and long documents or large images can be expanded into the center pane for reading.
- **Changes**: lists every file written by the current conversation, its branches, and its subagents, sortable by agent or most recently modified. When several subagents run in parallel, this is the fastest place to inspect what each one produced.

When revising a draft in the right pane, there is a more accurate workflow than describing edits in chat. Switch the Markdown file to **Edit** and insert bracketed comments right where changes are needed—for example, `([this drifts from my point; emphasize ... instead])`. The file auto-saves about a second after you stop typing. Drag that file into the composer and tell the agent to revise according to your inline notes. Anchoring feedback to exact lines sharply reduces the risk of the model editing the wrong passage or rewriting neighboring paragraphs unasked.

The right pane handles more than plain text. Interactive HTML pages generated by an agent—such as charted analysis summaries, side-by-side comparisons, or fillable checklists—render and work directly in the pane, and CSV/TSV files open as tables by default. Editing any text file yourself in the right pane is never restricted by conversation permissions, file extensions, or working-folder boundaries.

## Setting boundaries with a short `AGENTS.md` and permissions

Once a project's layout roughly settles, place a short `AGENTS.md` file in the root of the main folder. A few paragraphs covering project background, where each category of file lives, and where agents should place newly generated files are plenty. Every new conversation in the project reads it on open, and you can update it as the project evolves rather than drafting a rigid manual upfront.

Keep in mind that `AGENTS.md` is a written agreement for the model to reduce communication overhead—not a hard technical lock. Whenever an action must be blocked reliably by the app itself, use the permissions shield beside the composer:

- Switch to **Read-only** when you only want to talk through ideas and want no files modified.
- Keep the default **Smart approval** for everyday drafting, organizing, and routine scripts; higher-risk operations pause for review.
- Switch to **Ask for approval** when reorganizing important directories or whenever you want to approve every write and command outside safe defaults yourself.

For complete details on folder management, `AGENTS.md` inheritance rules, all four permission tiers, and hard-blocked protected paths, see [Projects, folders and files](../features/projects-folders-and-files.md) and [Permissions and safety](../features/permissions-and-safety.md) in Features.
