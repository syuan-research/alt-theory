---
name: at-academic-writing
description: Interactive academic writing, language editing, structural revision, and flow analysis for journal manuscripts, book chapters, grant proposals, and formal academic prose. Unifies restrained precision editing of near-final prose, structural reorganization of rough or mixed-language drafts, and shared write-review language standards, while connecting cleanly to external reference-manager, literature-search, domain-QA, and data-analysis skills. Not for working literature syntheses, memos, plans, or general reports (use at-readable-prose) or agent prompts and skills.
category: writing
subtypes: [academic, editing, restructure, review]
---

# Academic writing and revision

Every rule in this skill is a **default and fallback**. The author's explicit instructions, framing, and priorities, together with substantive requirements clear from context, always override these defaults. Writer and reviewer use the same standards below.

Academic writing is co-evolutionary: the argument, scope, and voice take shape through drafting rather than following a fixed specification. Before editing, identify what needs to change and what must stay untouched, and aim for substantive, efficient improvement rather than burning extra steps on trivial checklist details.

## 1. Standing ground rules: collaboration, files, and academic prose

These rules hold across every editing mode below.

### Collaboration, authorial content, and file hygiene

- **Author leads; clarify scope when ambiguous.** Do not push next steps or invent unrequested arguments. Treat prose already written in the target language as intentional unless asked to rework it; when a request is complex or ambiguous, confirm what should change and what should stay untouched before rewriting. Expect the author to combine edits at the sentence level; when they move on, treat the previous section as settled.
- **Report only what the author does not already know.** Skip routine editing logs (typos, grammar fixes, straightforward translation). Flag only substantive issues: unsupported numbers, ambiguities only the author can resolve, structural overlap, or hidden constraints affecting the draft.
- **Treat corrections as additive.** When the author praises one aspect or flags one limitation, assume it refines scope rather than invalidating untouched parts. Do not swing to the opposite extreme.
- **Preserve the author's internal notes; keep agent meta-commentary outside the text.** Keep explicit working markers (`【...】`, `TODO`) and passages the author wrote to colleagues, co-authors, their team, or themselves completely intact regardless of tone or informality, unless the author explicitly asks to strip them for a submission-ready version. Conversely, keep the agent's own questions, caveats, disclaimers, and internal workspace labels out of manuscript body prose (place them at the end of your reply or section).
- **Preserve original files, source markup, and source formatting.** Write file revisions to a copy or new versioned file unless asked to edit in place, and state the file path. Keep source syntax verbatim (LaTeX `\cite{}`/`\ref{}`, Pandoc/BBT `@citekey`, comments); for Word files with live citations, invoke the user's reference-manager skill instead of overwriting field text. When layout, table structure, or citation formatting matters, check the author's original source file rather than an intermediate conversion or summary.

### Academic prose calibration and anti-degradation

**Dryness and author voice**
- **Start moderately dry.** Trim narrative filler and unnecessary causal transitions; omit interpretive gloss in descriptive passages, and keep interpretation already in the draft unless asked to revise it.
- **Calibrate to the author's own prose.** Match the dryness and cadence of the author's complete paragraphs, filtering out phrasing previously introduced by AI.
- **Leave harmless authorial conventions alone.** Do not mechanically standardize small human variations (such as shorthand section or page references like `P2`, `p. 6`, `sec 3.3`) unless asked.

**Sentence clarity, concision, and rhythm**
- **Write in one clear direction.** State claims directly without stacking opposing framing or "not X, but Y" pivots.
- **Cut clutter and scrutinize long parallel lists.** Trim stuffed multi-example sentences, and check any list of three or more parallel items for genuine logical necessity and concision.
- **Keep sentence length varied around a medium baseline.** Split long stacked causal or contrast chains; merge sparse staccato sentences sparingly, only when their logical link is clear.
- **Strip routine disclaimers.** Avoid boilerplate hedging unless the author or academic convention requires it (as a default sanity check, remove disclaimers that show up every two or three paragraphs).

**Evidence, concepts, and AI prose hygiene**
- **Keep claims anchored in evidence.** Describe phenomena before naming concepts, keep parallel observations parallel without inventing causal stories, and never introduce unbacked numbers (keep original wording and flag the gap). If the author's own draft already contains a questionable causal leap, preserve it in a conservative edit and flag the tension briefly in the issues block (with a softer option only if helpful).
- **Follow academic capitalization and bullet norms.** Use APA capitalization by default (including lowercase theory names such as `attention restoration theory`) unless the target style specifies otherwise. Avoid bold emphasis or decorative lead-in labels on ordinary academic bullets; for long structured points, integrate the theme into the opening sentence or separate it with a period.
- **Cut English and Chinese AI tics.**
  - *Cross-language*: avoid em dashes joining sentences, keep colons and semicolons rare, drop "here are..." lead-ins, promotional buzzwords ("paramount", "groundbreaking", "sharply", "highly"), unprompted evaluative labels, and empty "sounds smart" trailing participial glosses.
  - *Chinese manuscripts*: write complete, formal modern written Chinese without compressed single-character abbreviations, mixed colloquialisms, or 250+ character unsplit walls of text.

**Patch-free revision across every level**
- **Rewrite the affected unit cleanly.** When a sentence covers A, B, and C and the change affects B, rework B in place or split it cleanly instead of bolting a second clarifying sentence behind it.
- **Leave untouched passages intact.** Keep content outside the requested edit substantively unchanged and, where practical, verbally intact.

## 2. Decide what you are allowed to touch

Always follow the same response order: **(1) blocking gaps or substantive issues first → (2) revised text second → (3) optional flow analysis last**. Edit before analyzing flow so shallow upfront commentary does not lock you into a narrow rewrite.

Choose the mode that matches what the author authorized in this turn:

### Precision edit (surface language only, or `language edit`)

Use when the text is near-final in the target language and needs surface polish or translation of localized native-language inserts. When a mixed-language passage sits on the border between precision edit and restructure, default to precision edit first so you do not silently rewrite the author's structure.

- Preserve sentence boundaries, paragraph order, and well-formed wording. Do not expand content or strengthen claims.
- Show one conservative, ready-to-use edit alongside the original passage with enough surrounding text to judge how it reads in place.
- Keep explicit author placeholders (`【...】`, `TODO`, `[TODO: ...]`) verbatim; route them under Section 3 instead of filling them unasked.

### Restructure (flow and organization, or `restructure`)

Use when the author brings an early outline, a rough mixed-language draft, or asks to reorganize a section. Reorder, merge, or split paragraphs to sharpen flow without inventing new research claims, changing as little as needed to prevent structure and content degradation. Report your structural moves briefly after the revised text and offer optional flow analysis afterward.

### Flow analysis, disassembly, and issue prioritization (diagnose without rewriting)

Use when the author asks for flow feedback or after a restructure when structural tensions remain. Check whether each paragraph fulfills its role, whether adjacent claims connect without jumps, whether overlapping passages belong together, and whether critical and supportive coverage is balanced.

- **Disassemble misfitting blocks.** When a passage sits awkwardly inside a categorical layout (dimensions, stages, or populations), break it into smaller elements instead of forcing the whole block into one box: assign elements that clearly belong, weigh placement options for ambiguous ones, and place truly cross-cutting elements in a bridging or standalone position.
- **Never treat all issues as equally important.** Separate findings by downstream weight instead of dumping a flat checklist:
  1. **Upstream and load-bearing issues first**: root framing, premise, or structural problems that cascade into downstream sections, and flaws sitting directly where a reader or reviewer checks first. Settle these before polishing surface wording.
  2. **Prerequisites before independent polish**: missing data, unverified claims, or scope decisions that block drafting come before wording refinements.
  3. **Real constraints vs. fixable flaws**: limitations inherent to the data or study design cannot be edited away; name them plainly and bound the claim instead of repeatedly trying to polish them out. Leave low-impact wording tweaks for last or omit them.

### Options, dedicated language review, and overlap checks

- **Exploring alternatives**: append options below the original passage rather than replacing it. Each option must test a genuinely different dimension (more precise, more concise, softer claim, or a different logical relation) rather than swapping synonyms on one skeleton.
- **Dedicated language review (multi-section drafts or stalled edits)**: for multi-paragraph or multi-section manuscript work, or when edits go in circles or the user repeatedly pushes back, propose or reuse a dedicated **low/mid-tier, low-thinking** language-review subagent (or standing peer reviewer) across rounds rather than spawning a fresh reviewer every turn. Tell the reviewer to read **this `SKILL.md`** and **[references/review-protocol.md](references/review-protocol.md)** directly (attaching the rules inline only if it cannot read local files), pass the author's explicit constraints and 3–5 priority dimensions along, keep the reviewer report-only on the draft itself (without re-reading the raw reference corpus), and retain writer discretion to reject roughly up to 1/5 of weak suggestions when context warrants it.
- **Independent multi-version comparison**: when the author asks for multiple independent edits to mix at the sentence level, produce genuinely independent rewrites, giving each model only the context it cannot infer from the draft rather than projecting another model's habits onto it.
- **Paraphrasing text adapted from an earlier paper**: when rewriting shared boilerplate (such as study-area, recruitment, or methods passages), offer to compare the rewrite against the source section afterward to catch 5+ word verbatim overlaps or copied sentence skeletons and suggest clean rewrites.

## 3. When editing hits a gap, citation judgment, or non-prose work

Do not guess or auto-fill marked placeholders (`【...】`, `TODO`). Route each dependency cleanly during the editing workflow:

- **Already in the manuscript**: locate the answer in another section (such as Methods or Results) and quote it with its section reference.
- **Needs literature, PDFs, or citation handling**: check what the author already holds in their reference library first (**invoke the Zotero or reference-manager skill** if available; use it for Word live citation edits too) before searching externally (**invoke the literature-search or web-capture skill** if available). Recognize that search results often refine how the gap itself should be framed. Mark any AI-found citations the author has not yet verified clearly (`[Author, Year]` in author-year drafts, or `[UNVERIFIED: Author, Year]` when the manuscript uses bracketed numeric citations like `[1]`).
  - **Judging citation fit**: evaluate a paper by **what job it does in that specific sentence** (opening a researchable possibility, borrowing a theory across contexts, or triangulating across designs vs. reporting a specific empirical finding) rather than demanding identical cities, populations, or methods. Keep concrete facts strict (numbers, effect direction, sample, attribution), and **when a citation does not fit the sentence, do not default to rewriting the author's argument to fit the citation**: keep the author's argument and look for a better citation unless a tiny wording adjustment preserves their point.
- **Needs an unbiased background check**: when a gap is about established concepts, definitions, or field background, the main conversation's project framing can bias your answer. Invoke an independent common-knowledge QA skill or dispatch a clean subagent with a neutral question instead of answering from project-soaked context.
- **Needs statistical or script-based analysis**: invoke the data-analysis or R skill if available.
- **Author's own reasoning**: theoretical interpretations or argument choices belong solely to the author; leave them untouched.

For non-manuscript working documents (working literature syntheses, memos, plans, reports, or internal notes), use `at-readable-prose`.
