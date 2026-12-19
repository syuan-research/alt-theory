# Case Guide

Use this guide when capturing a real session lesson as a Case or synthesizing accumulated Cases into a Skill. (Versioning, snapshots, and global install sync live in `SKILL.md` Section 5.)

## 1. Core Principle and Failure-Mode Guardrails

A Case preserves firsthand evidence for a future agent that never saw the original session. Its core standard is simple: **let a cold reader understand what actually happened, tell apart what worked from what failed or wasted effort with clear judgment provenance, and avoid being misled into replaying flawed or inefficient paths.**

That single sentence sets direction; four practical guardrails keep a Case from failing its reader. These are **quality checks, not section headings**: let actual material and existing project conventions shape the document structure, and never invent a rigid template or forced taxonomy.

1. **Prevent confusion (context)**: Open with a brief summary (a few plain sentences covering the situation, goal, and rough outcome, plus source/session pointers and date) so a cold reader can orient without opening the original transcript.
2. **Prevent over-trusting (facts and locality)**: Separate observed results from inference, record only real deltas (skip known common sense and avoid padding sections to look complete), and keep local environment or tool constraints visible so one incident is not misread as a universal rule.
3. **Prevent imitating flawed or inefficient paths (outcome and provenance)**: Never assume a Case is overall "good" or "bad," or efficient or wasteful. Name specifically what worked, what failed, and what burned unnecessary effort, and tag **who made each judgment**:
   - `user-confirmed`: explicitly stated, approved, or corrected by the user (highest authority)
   - `agent self-assessment`: the model's own judgment (never disguised as settled fact)
   - `unverified`: observed or suspected without direct verification yet
4. **Prevent acting on stale conclusions (corrections)**: When later runs overturn or refine an earlier conclusion, mark it `superseded` and add a dated correction note instead of erasing history.

## 2. Making Cases Reachable at Runtime

Instructions written inside this guide cannot reach a future agent executing a *different* Skill. Whenever you create `references/cases/` inside a developing Skill, place the **runtime reading trigger** directly inside that developing Skill's own `SKILL.md` (and optionally at the top of `references/cases/INDEX.md`):

- State plainly **when** to consult `references/cases/` (only the relevant Case on demand).
- Remind the reader to **check judgment tags and local constraints first**, treating each Case as grounded evidence and clues rather than a winning workflow to imitate verbatim.

When multiple Cases accumulate, a minimal four-column `INDEX.md` (`Case / Rough Situation / Status & Notes / Source & Date`) keeps lookup cheap without forcing models to invent rigid "preconditions & boundaries" columns prematurely.

## 3. Pragmatic Reading and Promotion to `SKILL.md`

When evaluating or synthesizing accumulated Cases, apply a **pragmatic lens**: ask what genuinely **generalizes**, what **applies** to the current situation, and what stays tied to one project or moment. Leave non-load-bearing flaws untouched when fixing them yields little value, and keep behind-the-scenes strategy rationale separate from the foreground tone of user-facing outputs.

Wait until several similar Cases accumulate across separate sessions and the pattern stabilizes (often two to four Cases, treated as a rough cue rather than a quota), then synthesize in a later or fresh session and promote the stable principle into `SKILL.md`. Mark the originating Cases as `promoted` in `INDEX.md` (keeping them only for traceability or nuanced boundary context when still useful).
