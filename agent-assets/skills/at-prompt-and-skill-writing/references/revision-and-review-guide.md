# Revision and Review Guide

Use this guide when rewriting an existing instruction doc, running independent verification, deciding whether to reject reviewer suggestions, or scoping file-discovery subagents. (Initial drafting checks and versioning/sync live in `SKILL.md`.)

## 1. Semantic-Unit Rewriting

Appending post-mortem patches creates bloated, contradictory instructions. Locate the single paragraph or section that owns the behavior, state the governing principle clearly, and rewrite that unit as one coherent block while preserving sibling branches and author-chosen anchor terms.

## 2. Independent Review Protocol and Rubric

Default review posture is draft-only and report-only. Reviewers diagnose defects, mark suspected overfitting, and cite exact lines; the **main agent** holding full context evaluates each flag first (resolving clear local issues directly) and escalates to the user only for genuine value trade-offs, unstated priorities, or high-stakes structural changes.

| Severity | Definition | Typical Action |
| --- | --- | --- |
| **P0** | Structural defect, factual contradiction, broken routing, or direct self-violation of a core rule. | Fix before release. |
| **P1** | Ambiguous boundary, missing exit condition, suspected overfitting, extreme phrasing, or pointer mismatch. | Fix or record explicit rejection rationale. |
| **P2** | Minor wording polish, stylistic preference, or low-impact formatting cleanup. | Adopt selectively; actively reject slop or low-value churn. |

### Rejecting slop (~1/5 anti-rubber-stamp anchor)

Agents default to accepting every reviewer note, even when the reviewer generates slop or misses context. Treat roughly one-fifth rejection as an anti-rubber-stamp sanity check (never a mechanical quota): if you accepted every single finding without pushing back on anything, pause and check whether you yielded to pedantry or bad advice.

Common **substantive reasons** to decline a suggestion (examples, not an exhaustive list; subagents often cannot see these):

1. **Premature over-engineering**: Adds abstraction layers, extra fields, or rigid schemas that make future user edits and extensions harder.
2. **Lost degrees of freedom**: Over-specifies wording, quotas, or steps, consuming the complexity headroom the user intentionally left open.
3. **Unstated or implied user priorities**: Conflicts with interests, values, or trade-offs the user signaled outside the reviewed file.
4. **Low-visibility perfectionism**: Polishes subtle details off the load-bearing structure for negligible practical gain.
5. **Opposite-extreme swing**: Overcorrects a flagged flaw by turning the simple inverse into a new rigid rule.

### Flagging overfitting during review

Reviewers cannot verify every claim in a Skill or rule doc. Instead of silently certifying questionable rules, explicitly tag:
- Rules distilled from a single narrow anecdote or project
- Inverse bans that close off valid alternatives in the remaining 95% of the space
- Platform- or tool-specific quirks masquerading as timeless universal guidance

### Draft-type calibrated grading

- **Strong draft**: Guard against regression. Keep the author's tone, anchor terms, and structure intact; flag only real contradictions, missing constraints, or stale references.
- **Weak draft with local edit scope**: Guard against overreach. Repair the requested section cleanly without rewriting unrelated sections or imposing an unasked-for architecture.
- **Boundary draft (AI-written from rich author alignment)**: Adopt a consultative, low-intervention stance. Surface the few highest-probability suspect passages for discussion instead of assuming widespread slop or rubber-stamping the entire text.

## 3. Running Blind Reads, Real Scenarios, and Discovery Prompts

1. **No-context blind read**: Send only the target `SKILL.md` (zero conversation summary, design rationale, or companion guides) to a fresh reader, **and paste the review rubric above (`P0`/`P1`/`P2` + overfitting flags + draft-type stance) directly into the reviewer prompt** so the reviewer can see its own criteria. Ask it to restate: (a) spectrum slot and task, (b) triggers and non-triggers, (c) main workflow, and (d) self-violations, suspected overfitting, or unclear wording.
2. **Real scenario diagnostic**: Pair the blind read with one or two real existing specs to surface empty shells, bloated enumerations, missing exits, extreme phrasing, stale patches, pointer drift, or single-project pollution. Verify embedded scripts and sub-agent concurrency budgets separately.
3. **File-discovery (inventory) prompts**: When delegating file scouting before an edit or audit, include concrete **seed anchors** (exact names, directories, or key phrases) plus explicit **file-type classification** (active spec, template, case log, or archive) so the subagent returns clean, categorized evidence.
4. **Reuse before multiplying**: Reuse an existing reviewer thread for follow-up checks on the same draft when context carryover helps, keeping fresh no-context isolation strictly for the initial blind read.
5. **Stopping condition**: Stop once a blind read plus real scenarios report zero `P0` defects and remaining `P1`/`P2` items are resolved or logged with rationale, or after two revision rounds with open conflicts escalated to the user.
