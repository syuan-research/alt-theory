---
name: at-prompt-and-skill-writing
version: 0.3.0
description: Write, diagnose, and iterate agent-facing instructions and specs across the prompting spectrum (system prompts, Roles/Personas, project instructions, rule docs, Skills, and one-off prompts) using pragmatic judgment, positive framing, Case-first evolution, anti-regression editing, and low-cost verification. Skip for human-readable work documents (use a prose skill instead).
---

# Prompt and Skill Writing

Every rule in this Skill is a **default and fallback**. The user's explicit intent, priorities, and framing always override these defaults. Repeat this authority rule inside active Skills when needed: deliberate redundancy counters attention drift in long sessions.

Agent-facing instructions succeed when a competent model knows who is speaking, what responsibility it owns, and when a task is done without wading through defensive patches. This Skill governs agent-facing specs across Harnesses (runtime environments that load tools, instructions, and memory). For human-readable work documents, use a prose skill instead.

## 1. Respect the Instruction Spectrum (and the User's Choice)

Treat agent-facing instructions as one **continuous spectrum** sharing the same writing craft (clear speaker, scope, framing, and stopping condition), even when their loading mechanisms differ. When the user already chose a container, work inside it and only flag a genuine mismatch lightly instead of migrating layers unasked.

- **One-off prompt**: Inline single-turn steering loaded straight into the current context. Keep the opening clear about who is speaking to whom.
- **Referenced rule doc / Skill**: Isomorphic progressive-disclosure containers that load domain rules, workflows, or scripts on demand (whether formally packaged as a Skill or linked from an Agent MD or plan). Choose `model-invoked` for automatic triggers, `user-invoked` (for example `disable-model-invocation: true`) for explicit human triggers, and thin routers only when several independent Skills share a front door.
- **Project instruction file (Agent MD)**: Standing project-level system instructions for scope, conventions, and pointers to referenced rule docs or Skills.
- **Role / Persona system prompt**: Persistent per-conversation identity spanning interaction stance, default output style, and default tool/skill habits. Personal Agent runtimes (such as Alt Theory or Hermes) expose this layer under varying names (`Role`, `Persona`, `soul.md`); Coding Agents typically lack a dedicated Persona layer and rely on project instruction files plus Skills.
- **Model reminders**: Short, version-sensitive baseline adjustments for recurring model tendencies (over-pitching, bureaucratic hedging, ornate coined adjectives). Keep them light and separate from timeless workflow rules.

Match the instruction shape to the task environment before drafting procedures.

- **Local Agent vs web Chatbot**: Local Agents hold tools, inspect files, scout context, and back up outputs. Web Chatbots lack local tools and rely on the user to relay materials. State this boundary directly so web prompts stay self-contained and local briefs delegate scouting cleanly.
- **Coding vs non-Coding writing**: Software tasks often target end-to-end delivery with automated checks. Non-Coding writing tasks return usable drafts, candidate angles, and framing checks for human judgment. Define completion around decision readiness rather than artificial finality.
- **Routing by judgment responsibility**: Split tiers or handoffs by who owns judgment (routine method execution vs value trade-offs and multi-goal conflicts), leaving process traits like searching or iterating out of the routing label.

## 2. Structure, Layout, and Writing Craft

Organize each document along one **pragmatic main spine** with local hybrid branching where tasks genuinely diverge. Pull shared blocks (glossaries, schemas, shared constraints) into one place as a single source of truth.

### Package shape and runtime reachability

Keep active packages flat: one crisp `SKILL.md` holding the core spine, one or two flat `references/` files for deeper guidance, and optional flat `assets/` files for reusable skeletons. Avoid multi-layer pointer chains.

- Name files truthfully by function (`references/*-guide.md` for guidance, `assets/*-template.md` for skeletons). Keep pointer names identical across directory trees, body links, and reference lists.
- **Put every runtime instruction where its reader will actually see it**: if a developing Skill stores Cases in `references/cases/`, place the cue for *when to read them, how to weigh their judgment tags, and to treat them as clues rather than fixed workflows* inside that developing Skill's own `SKILL.md` (or `references/cases/INDEX.md`), not hidden inside a writing guide.
- Keep raw session dumps and evolution logs outside active Skill packages (`notes-and-status/` or `materials/`).
- Balance **context load** (tokens injected at trigger time) against **cognitive load** (effort to find the next action). Put trigger words at the front of each line, assign one clear trigger per branch, and drop body text that merely repeats the title.

### Writing rules that hold up under execution

Precision and salience outperform raw brevity.

- **Lead with the governing point**: State the reason or conclusion first, then list the actions it justifies.
- **Use positive, single-direction framing**: Tell the agent what to do and what counts as true fidelity. Reserve negative phrasing and emphasis words (`must`, `never`, `always`) for genuine hard constraints and recurring failure modes.
- **Prefer precise definitions over lazy enumerations**: Explain the underlying principle first. Add examples or enumerations only after precise descriptions repeatedly fail in live runs.
- **Layer salience intentionally**: Combine a brief conceptual metaphor, crisp definition, clear headings, selective bolding, and concrete steps when introducing a non-default mental model (giving two to three short paragraphs of bridging before procedures).
- **Write actionable exits for loops**: Whenever an instruction asks the agent to reflect, refine, or iterate, specify the stopping condition. Leave open-ended cues (rough percentages, "etc.") open instead of hardening them into rigid quotas.
- **Use assets instead of adjectives for high-dimensional constraints**: Spatial layouts, visual hierarchy, diagram spacing, and exact formatting belong in editable templates, manifests, or code fixtures.
- **Close drafting loopholes early**: Bound conflicting principles with one explicit precedence sentence; tighten vague wording that lets a model satisfy the letter while missing intent (for example, "carries a category" vs "produces usable knowledge"); add a compact literal anchor for Chinese or bilingual failure modes (such as redundant `不是…而是…` pivot frames) when English phrasing alone misses them.
- **Protect author-chosen anchor terms and apply pragmatic restraint**: Keep distinctive author-defined terms (Lead Words) intact, preserve structural synthesis patterns, check only what changes a decision or wording, distinguish internal self-use notes from external-facing specs, and leave non-load-bearing imperfections untouched.

## 3. Evolution Gate: Case vs Direct Edit

New lessons rarely belong inside `SKILL.md` on day one. When a perceived gap appears, screen it with four questions. Treat any "no" as a signal to log a **Case** instead of patching the core text (see [references/case-guide.md](references/case-guide.md)).

1. Is this gap genuinely missing from the current rules?
2. Would a competent model fail to deduce this from the existing spine?
3. Does it address a structural blind spot rather than one isolated model miss?
4. Does it supply non-obvious leverage beyond common sense (for a universal Skill) or recurring user-specific context (for a personal Skill)?

**Guard against overfitting and opposite-extreme swings.** Rejecting one narrow pattern crosses out one tiny dot on a huge map; the valid solution space usually stays vast. When an edit passes all four checks, **rewrite the affected semantic unit** instead of bolting a warning paragraph onto the end: calibrate toward the middle, protect sibling branches from unintended narrowing, and replace growing ban lists with one positive fidelity rule.

## 4. Verification and Merit-Based Rejection

Verify changes with the lightest check that exposes real failure modes, scaling depth to permanence and stakes. Full rubric, rejection reasons, draft-type grading, and delegation prompt rules live in [references/revision-and-review-guide.md](references/revision-and-review-guide.md).

- Run a **no-context blind read** of `SKILL.md` first (attach the review rubric explicitly inside the reviewer prompt so the reviewer sees its own grading criteria), followed by **one or two real scenario checks** for structural defects. Prose review does not validate embedded scripts or sub-agent concurrency budgets; check those separately.
- Keep diagnostic reviewers **report-only** (`P0`/`P1`/`P2`). Ask them to mark suspected overfitting explicitly; the **main agent** evaluates those flags first with full context (resolving clear local issues directly) and escalates to the user only for genuine value trade-offs, unstated priorities, or high-stakes structural changes.
- **Actually reject slop**: roughly **~1/5** rejection acts as a healthy anti-rubber-stamp anchor (never a mechanical quota) for substantive reasons such as premature over-engineering, lost degrees of freedom, or unstated user priorities.
- **Stop cleanly**: end an iteration cycle once a blind read plus real scenarios show zero `P0` defects and remaining `P1`/`P2` items are resolved or logged with rationale, or after two revision rounds with open conflicts escalated to the user.

## 5. Versioning, Snapshots, and Approved Sync

Apply this release discipline to every developed **Skill** and **Role** (including Persona / `soul.md` files), independent of whether new Cases were added:

1. **One editable active folder**: Keep the working copy in one designated location (such as `latest/` alongside `role/` for paired projects).
2. **Freeze snapshots before bumping**: Before editing a major or minor version, copy the previous active tree to a dated archive folder (for example `_archive/<name>-v<version>-<YYYYMMDD>/`).
3. **Bump version and log changes**: Update the version in `SKILL.md` frontmatter (and Role header if paired) and note what changed and why in the project plan-record or change log.
4. **Sync only after user approval**: Copy or install promoted Skills into shared global directories (such as `.agents/skills/` or another user-specified path) **only after explicit user approval**. Keep draft experiments, raw transcripts, and archives out of global install locations.
