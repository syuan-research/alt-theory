# Capturing reusable practices: prompts, skills, and knowledge bases

Research comes with recurring standards: your academic writing register, how you structure reviewer responses, how you extract reading notes, or the data-processing conventions of your group. Rewriting those instructions from memory—or digging through old conversations to copy them—quickly becomes tiresome enough that people stop doing it.

Alt Theory splits reusable practices across three layers by complexity and scope: saved prompts, skills, and local knowledge bases.

## Saved prompts and the Steer bar

For a short instruction you repeat often that does not need a multi-step workflow, saving it as a prompt is the quickest option—for example, a prose-style checklist, a reviewer-response template, or a short correction you regularly give a particular model.

You do not need to create prompt files by hand; two direct routes handle it:

- **Save from your work**: click **Save as prompt** from the menu on any message you sent, from an entry in **Bookmarks**, or from a `.md` file's menu in the right pane. The quick editor lets you trim and save it and optionally pin it to **Steer**. If the original message is mixed with details specific to that one chat, click **Ask Alt to refine…** to have an agent strip out the one-off material and turn it into a reusable prompt.
- **Drop onto Steer**: in the desktop app, drag a local `.md` or `.txt` file onto the **Steer** bar above the composer to copy, save, and pin it as a shortcut chip.

In daily use, open the **Steer** bar above the composer and click a pinned prompt chip. It attaches above the composer as a removable tag and sends its text verbatim with your turn, without extra wrapper wording. The gear button on the left of Steer lets you search all prompts and toggle between a single-row and two-row layout.

![Two-row Steer bar above the composer with pinned skills and prompts](../assets/steer-bar.png)

Every saved prompt is a plain `.md` file on disk. Under **Settings → Skills & Prompts**, you can browse, search, pin to Steer, or delete prompts, and click any entry to preview and edit it directly in the side editor.

## Skills

Some recurring tasks demand far more than a model's default behavior: they need criteria for when to apply, concrete judgment steps, rules, reference examples, or helper scripts—for example, editing and auditing a paper to your personal standard, distilling literature into structured summaries, or converting documents reliably. Those belong in a **Skill**.

Most of the time, only a skill's short name and description sit in the model's view, costing almost no context; its full instructions load only when invoked. You can let the model invoke a skill automatically, type `/` in the composer to pick `/skill:<name>` explicitly, or pin your most-used skills to **Steer**.

### Commonly used built-in skills

Alt Theory ships with bundled skills built for research collaboration and human–AI alignment. You do not need to memorize the full catalog; the ones used most often fall into three groups:

- **Alignment and course correction**: `adaptive-aligning`, `show-working-understanding`, `clear-misunderstanding`, and `guided-next-steps`, pinned to **Steer** by default. One tap keeps a skill active for the next five turns; a second tap locks it on continuously.
- **Planning and handoff**: `adaptive-planning` maintains a plan record across stages—detailing only what is settled now and marking later directions as provisional so new conversations do not execute stale plans as rigid contracts. `conversation-summary` wraps up a conversation or prepares a handoff note.
- **Writing and documents**: `readable-prose` writes, restructures, and reviews working documents; `academic-writing` handles both restrained polish on near-final manuscripts and structural revision of rough drafts; `prompt-and-skill-writing` drafts and refines prompts, skills, and roles; `doc-convert` converts between Word, PowerPoint, Excel, PDF, and Markdown.

### Adding and creating your own skills

Once you have a stable set of review criteria or a repeatable workflow, ask Alt directly in conversation to turn it into a skill—a folder containing `SKILL.md`—and save it under `~/.agents/skills/`. Alt Theory picks it up automatically.

If you have already accumulated skills in Codex, Claude Code, or other tools, you do not need to copy them by hand. Open **Settings → Skills & Prompts** and click **Scan this computer** under skill folders: the app runs a read-only scan of common locations and lets you choose which folders to add.

The collapsible section at the bottom of **Settings → Skills & Prompts** lists every built-in and personal skill. Click any skill (including multi-file skills with reference docs or scripts) to inspect it in the side viewer, open its folder on disk, or move personal skills to the system Trash. Built-in skills open read-only; personal skills can be edited in place.

![Settings → Skills & Prompts list and side preview editor](../assets/settings-skills-prompts.png)

## When you still need a Role

Ordered from narrowest to broadest scope: a saved prompt applies to one turn, a skill loads on demand for a specific class of task, and a **Role** stays active on every turn of a conversation.

Define a role when you want an entire thread to hold a consistent stance (such as a demanding peer reviewer or a mentor who probes with questions), follow a standing style of explanation (such as always stating the basis of a claim and illustrating structure with diagrams or HTML), or default to a preferred combination of skills. Select roles per conversation from the **Role / Knowledge** menu above the composer. Roles and skills stack cleanly: the role sets the thread's overall posture and dispatch habits, while skills hold task-specific procedures. For configuring custom roles, see [System prompt](../features/system-prompt.md) in Features.

## Local knowledge bases

General-purpose models have uneven coverage of specialized social-science subfields: pretraining often misses foundational papers in your niche or blurs adjacent concepts together. A local knowledge base turns your own collected literature into material any conversation can search and consult on demand.

In Alt Theory, a knowledge base is a plain folder containing an `at-kb.md` index card (stating its scope and purpose) alongside Markdown summaries of the papers. Because it is just a folder of plain files, it is easy to share within a research group and works naturally alongside Zotero notes.

You do not have to write those summaries by hand. Calling the built-in `knowledge-base` skill directs the agent to distill papers into structured Markdown covering empirical, methodological, theoretical, and practical contributions—typically about one eighth the length of the original—while stating explicitly what was left out and linking back to the source PDF. That preserves plenty of context window for discussion and writing, and lets you scan the batch quickly yourself before deciding which core papers to read in full.

New conversations start with no knowledge base loaded; when you want a field library in view, pick it in the **Role / Knowledge** menu above the composer. You can add or update paths to your own bases under **Settings → Roles & Knowledge**.

For full details on the Steer bar, skill-overlap precedence, and knowledge-base file formats, see [Skills and domain knowledge](../features/skills-and-domain-knowledge.md) in Features and [Assets](../references/assets.md) in References.
