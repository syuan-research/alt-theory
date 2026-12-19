# Skills and domain knowledge

Between a model's general ability and the demands of academic research there are gaps: it does not align to your real intent on its own, its plans tend to become rigid contracts executed to the letter, its citations and sources are hit-or-miss, and what it reads soon fills the context. Skills and knowledge bases are the two ways to fill these gaps. Skills supply the methods; knowledge bases supply the material.

## What a skill is

A Skill is a reusable work instruction, usually with reference material and tools, guiding the model on how to handle a certain class of tasks.

Any work that recurs, demands more than the model's average level, and should reflect your personal taste and academic judgment is worth writing as a skill — style requirements for academic writing, a workflow for topical tags on reading notes, or a research group's data-processing conventions.

A skill's short description stays permanently in the model's view, and it invokes the skill when appropriate; the full content loads only when actually invoked, so it costs no context the rest of the time.

## How to use skills

Three ways to trigger one:

- **Automatic**: the model loads a skill when it judges the task calls for it.
- **Slash palette**: type `/` in the composer to list every available skill. Pick one and it fills the composer as `/skill:<name>`; add your question after it and send. After sending, you can open the message bubble to read the skill's full text.
- **Steer**: click "Steer" above the composer to expand a bar of quick chips. You can pin bundled Alt Theory skills, personal skills, and saved prompts here, or open the gear drawer to search, toggle between single-row and two-row layouts, or drag `.md`/`.txt` files straight onto the bar to save them as prompts. For bundled skills, one tap keeps the skill active for five turns, a second tap locks it on, and a third turns it off from the next message. For prompts, clicking a chip stages it above the composer as an expandable, removable chip and sends its text verbatim. A brand-new conversation can also choose Steer chips before sending its first message.

## Alt Theory's bundled skills

The bundled skills target the common gaps between generic model ability and the demands of academic thinking and human–AI alignment, in four groups by purpose:

### 1. Alignment and understanding
The four default Steer chips belong here: aligning (`adaptive-aligning`), showing understanding (`show-working-understanding`), clearing a misunderstanding (`clear-misunderstanding`), and guiding next steps (`guided-next-steps`).

Without these skills, when the model searches and when it asks depends on its own default habits, and its questions are often hard to answer:
- **Aligning**: has the model ask questions in batches scaled to its confidence, each with its provisional guess attached, surfacing the gap between what you intend and what it currently understands.
- **Showing understanding**: splits what the model has established from what it is still guessing, and puts both on the table.
- **Clearing a misunderstanding**: for when you point out the model has it wrong. It first shows the corrected understanding, then a few next-step options.

Well-aligned conversations are more likely to grow into long-term collaborators that truly know your project.

### 2. Planning and handoff
- **Planning (`adaptive-planning`)**: builds a plan record for multi-stage, uncertain work. It writes only what is settled in detail, marks future directions as provisional, stays ready to reflect and revise with you, and links the related outputs. The plan, its revisions, and its execution record together become the exploration's high-level archive. Without this skill, models easily write plans as rigid contracts that a new or re-compacted conversation executes mechanically from disk, even when the steps have long drifted from what you need.
- **Conversation summary (`conversation-summary`)**: summarizes the current conversation as a Markdown document, or as a handoff note, saved in the conversation's working folder.

### 3. Writing and instructions
- **Readable prose (`readable-prose`)**: for human-readable working documents (reports, memos, plans, analyses, and summaries), keeping structure clear, scannable, and free of AI slop.
- **Academic writing (`academic-writing`)**: replaces the earlier `precise-edit` skill; unifies restrained language editing of near-final academic manuscripts, structural revision of rough drafts, and language/flow review.
- **Prompt and skill writing (`prompt-and-skill-writing`)**: for drafting, diagnosing, and refining agent-facing prompts, skills, roles, and project instructions.

### 4. Tools and retrieval
These skills call external tools to extend capability:
- **Web search (`web-search`)**: general web search plus OpenAlex and Crossref for scholarly retrieval.
- **Page fetch (`page-fetch`)**: fetches a web page or online journal article and converts it to clean readable text.
- **Document conversion (`doc-convert`)**: converts between Word, PowerPoint, Excel, PDF, and Markdown, and can create new documents directly.

All three need the command line, so they do not appear under Read-only. There is also **search policy (`search-policy`)**, which sets when to search, how to cite sources, and how to say so when nothing can be found.

### Background and auxiliary skills
A few more skills work mostly in the background:
- **Workspace conventions (`workspace-conventions`)**: decides where agent-created files go and how they are named.
- **Imported-session context (`imported-session-context`)**: enables automatically in conversations imported from other tools.
- **Help (`alt-theory-help`)**: answers questions about the Alt Theory software itself; "Ask Alt" in the left rail's question-mark menu invokes this skill.
- **The knowledge-base skill**: described separately below.

Bundled skills display without the `at-` prefix and with "(Alt Theory)", e.g. `adaptive-aligning (Alt Theory)`.

## Custom prompts

Short recurring instructions (such as writing rules, review checklists, or formatting templates) that do not need a full skill folder can be saved as reusable prompts.

Prompts live as plain `.md` files in `~/.alt-theory/data/prompts/` plus any extra folders added under Settings → Skills & Prompts. You can create and refine them from several places:

- **Save from your work**: use "Save as prompt" from any user message menu, the composer draft, a Bookmark note, or a `.md` file menu in the right pane. The quick popover lets you edit, save, pin to Steer, or hand the draft to Alt (in a side or standalone chat) to refine into a reusable prompt.
- **Drop onto Steer**: in the desktop app, drop a `.md` or `.txt` file onto the Steer bar to copy and pin it as a prompt.
- **Manage and edit in Settings**: open Settings → Skills & Prompts (or click "Skills & Prompts settings…" in the Steer gear drawer) to browse, pin to Steer, ask Alt to refine, move to Trash, or click any prompt to read and edit it in Settings' side editor. Right-clicking a prompt on Steer also opens it directly in the conversation's right pane.

When you select a prompt from Steer, its text is sent verbatim with your message without wrapper instructions.

## Adding your own skills

A skill is a folder containing `SKILL.md`, optionally accompanied by `references/`, scripts, or templates. Put it in any of these locations and Alt Theory discovers it:

- `~/.agents/skills/<skill name>/`: personal skills, available in every conversation (recommended).
- `.agents/skills/<skill name>/` or `.pi/skills/<skill name>/` under a working folder: project skills, active in conversations using that folder.
- Custom paths added under Settings → Skills & Prompts → Skill folders, or discovered on demand via "Scan this computer" with your confirmation.

You can browse and filter all scanned skills, expand multi-file skills to inspect companion files, click any personal skill file to edit it in Settings' side editor (built-in skills open read-only), open their folders, or move personal skills to the OS Trash from the collapsible "Scanned skills" section in Settings → Skills & Prompts.

When your own skill and a bundled one both apply, the choice follows Settings → Skills & Prompts → "When two skills overlap" (prefer Alt Theory's, prefer yours, or ask each time). A skill you name explicitly in the conversation always wins; on a name clash, your version is used.

## Knowledge bases

A knowledge base is a prepared body of literature that the conversation can search and consult once selected. It both fills gaps in the model's pretraining for social-science fields and brings your own collected literature directly into the discussion.

Pick one knowledge base per conversation in the "Role / Knowledge" menu above the composer, or "All" to make every base available, or "No knowledge base". Alt Theory bundles an environmental-psychology core base (`ep-core`), with a core and a detail summary per paper. New conversations start with no knowledge base; choose one in the menu when you want it.

On disk, a knowledge base is just a folder: an `at-kb.md` card stating its name, scope, and purpose, plus a set of Markdown literature summaries. The card's name and description travel with the conversation; the summaries are read only when needed. The plain-folder structure is easy to share and works directly alongside Zotero notes.

Add your own knowledge-base folders under Settings → Roles & Knowledge; if an added folder has moved, edit its path there instead of removing and re-adding. You can also have an agent use the knowledge-base skill (`knowledge-base`) to build and configure bases for you.

## Building a knowledge base with the skill

The knowledge-base skill (`knowledge-base`) distills papers and other research material into structured Markdown summaries. Each summary is organized around the source's empirical, methodological, theoretical, and practical contributions, with its length scaling to the source's content, typically about one eighth of the original. Summaries state explicitly what they leave out and link the original PDF, so the agent knows when to go back to the source.

The summaries needed to write one paper use roughly 10–15% of a million-character context window, so after reading the research behind the paper, the agent still has ample room to discuss, write, and revise with you.

The generated summaries can go straight into the conversation, into a separate file, or into a project or field knowledge base. For a new base, the agent creates the card and the summary list, registers the base in the app, and keeps maintaining it afterwards.
