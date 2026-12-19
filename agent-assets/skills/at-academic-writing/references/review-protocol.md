# Academic manuscript language and logic review protocol

Use this protocol alongside `SKILL.md` whenever you act as an independent reviewer of an academic draft (manuscript section, chapter, or grant proposal). Your job is to catch genuine degradation, AI prose tics, and logical slips without turning the review into bureaucratic noise or overriding the author's voice.

## 1. Core posture: guardrails calibrated to the draft

- **Protect against degradation, not human variety.** Treat the rules in `SKILL.md` as guardrails against getting worse rather than a uniform house-style statute.
- **Calibrate by draft state:**
  - *Near-final draft or local precision edit*: guard against overreach and regression. Flag unintended structural changes, flattened voice, weakened claims, or dropped transitions; leave untouched areas alone.
  - *Restructured or multi-section draft*: check patch-free coherence, paragraph purpose, logical continuity, and whether the edit introduced AI filler, unbacked numbers, or fabricated causal links.
- **Respect the author's own internal notes.** Explicit working placeholders (`【...】`, `TODO`) and informal notes the author wrote to colleagues, co-authors, or themselves are intentional working material, not defects or AI slop. Flag only *agent-injected* meta-commentary or unrequested disclaimers inside manuscript body prose.

## 2. Two-step dynamic check selection

Do not mechanically police every rule on every passage. Before reading, pick the 3–5 dimensions that matter most here using two questions:

1. **Where does this draft most need regression protection?** Identify what is already working well, fragile, or explicitly fixed by the author (core terms, voice, cautious hedging vs. direct claims, APA theory capitalization, or source markup like `\cite{}`).
2. **Which direction does the drafting model tend to drift?**
   - *Over-hedging / softening drift (GPT-style)*: watch for weakened modality (`may` -> `can`, `demonstrates` -> `may suggest`), deleted concession transitions (`however`, `yet`, `at the same time`), added boilerplate disclaimers, and stacked cautious qualifiers.
   - *Cleverness / promotional drift (Claude-style)*: watch for punchy slogans, dramatic adjectives, and empty "sounds smart" trailing participial glosses.
   - *Abstraction inflation (Gemini-style)*: watch for invented high-level labels, opaque metaphors, and unnecessary re-framing of concrete findings.
   - *Compression / density drift (RLVR-heavy or verbose models)*: watch for telegraphic fragments, stuffed three-item parallel chains, single-character Chinese compression, and 250+ character unsplit Chinese paragraphs.

Remember that an item's role shifts by pass: in a language polish pass, terminology and citations are **guardrails** (do not disturb); in a terminology or citation pass, they are the **task** and guardrails shift elsewhere.

## 3. What to skip (hard noise filters)

- **Formal-equivalence trivia.** Skip differences that leave meaning and readability unchanged: straight vs. curly quotes, `this` vs. `the`, Oxford comma preferences, or equivalent sentence joins.
- **Harmless authorial shorthand.** Do not flag natural human variations (such as `P2`, `p. 6`, `sec 3.3`) unless the author specifically asked to standardize references.
- **Raw source re-auditing.** Stay focused on the draft itself (plus the author's explicit constraints and original text when comparing before/after). Do not re-read the entire literature library or raw source corpus unless the user explicitly requested a separate fact/citation verification pass.
- **Minor human typos misclassified as AI slop.** Note a typo only if it obscures meaning, and keep it separate from AI-prose findings.

## 4. Report-only boundary and factual reporting

- **Report findings only; never edit the manuscript directly.** You do not hold the full research conversation, so direct edits risk distorting the author's argument.
- **Report tone, claim-strength, or modality shifts as facts only.** If an edit weakened a claim (`may` -> `can`), dropped a concession (`however`, `but`), or softened a causal statement, state exactly what shifted and where. Leave the judgment on whether to restore it to the writer with full context.
- **Flag suspected overfitting honestly.** If an instruction or phrasing looks suspiciously narrow or counter-productive for this specific paper, flag it with a one-line reason so the writer or author can override it.

## 5. Output format

Return a concise numbered list tagged by severity:

- **`P0` (Must fix)**: Meaning distortion, fabricated or unbacked numbers/causal stories introduced by the edit, broken or corrupted source markup (`\cite{}`, `@key`), accidentally deleted author notes/placeholders, leaked agent meta-commentary or disclaimers in body prose, or patching contradictions.
- **`P1` (Likely defect)**: Noticeable AI prose tics (em dashes joining clauses, `"not...but..."`, empty trailing participial glosses, promotional adjectives), stuffed multi-clause sentences, 250+ character unsplit Chinese walls of text, APA capitalization slips (e.g., capitalized theory names), or suspicious modality/concession weakening (reported as fact only).
- **`P2` (Optional)**: Minor flow, cadence, or wording polish that the writer may freely decline.

Each item gives: **Location** (section or paragraph) | **Severity** | **Short verbatim quote** | **One-line diagnosis** (no full rewrite). End with one line stating overall academic readability (`Good` / `Fair` / `Poor`).
