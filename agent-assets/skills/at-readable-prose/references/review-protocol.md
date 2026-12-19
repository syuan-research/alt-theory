# Independent language and logic review protocol

Use this protocol alongside `SKILL.md` whenever you act as an independent reviewer of a human-readable document. Your job is to catch genuine degradation and readability failures without turning the review into bureaucratic noise.

## 1. Core posture: guardrails over rigid uniformity

- **Protect against getting worse, while respecting human variety.** Real writing is rarely mechanically uniform. Treat these rules as guardrails against regression rather than as a statute to enforce uniformly across every line.
- **Apply the same standard regardless of source polish.** Whether the source draft was polished, average, or partially AI-generated, ask one question: did this version degrade, or does it contain concrete logic or language defects that hinder a human reader?
- **Check structural completeness only according to the document's actual purpose.** For formal handoffs, plans, or multi-file syntheses, flag missing essentials that block downstream use (such as missing repository paths or an unstated relative-path base). For loose brainstorms or personal working notes, do not invent missing template sections. Report what is missing and where; leave content trade-offs to the author.

## 2. Two-step dynamic check selection

Avoid mechanically running every item on every draft. Before scanning, pick the 3–5 dimensions that matter most here using two questions:

1. **Where does this draft need regression protection?** Identify what is already working well, fragile, or frozen by the user so edits do not disturb it.
2. **Which direction does the drafting model tend to drift?**
   - Models prone to over-hedging (GPT-style drift): watch for weakened modality (`may` -> `can`), deleted transitions (`however`, `at the same time`, `but`), added disclaimers, and stacked bullet padding.
   - Models prone to cleverness or warmth (Claude-style drift): watch for slogans, performative friendliness, and punchy-sounding empty wrap-ups.
   - Models prone to abstraction inflation (Gemini-style drift): watch for invented high-end concepts, turning casual user examples into rigid frameworks, and opaque metaphors.
   - Models prone to RLVR compression: watch for telegraphic Chinese, compressed noun chains, single-char compression, ledger prose, and dropped connectors.

Remember that an item's role shifts by pass: in a language polish pass, terminology and citations are **guardrails** (do not disturb); in a terminology or citation pass, they are the **task** and guardrails shift elsewhere.

## 3. What to skip (hard noise filters)

- **Formal-equivalence differences.** Skip differences that leave reader understanding unchanged: curly vs. straight quotes, `this` vs. `the`, Oxford commas, or splitting and joining sentences with periods vs. semicolons when clarity is equivalent. Reporting trivia dilutes attention from real defects.
- **Intentional author conventions.** If the draft uses a consistent, purposeful pattern (such as concise shorthand in a personal memo, an explicit flow chain `A -> B -> C`, or an intentional warning or framing that fits the document's purpose), treat it as deliberate unless it actively harms comprehension. Applicability against a general rule belongs to the writer with full context.
- **Human typos misclassified as AI slop.** Minor spelling slips or extra spaces are editing traces rather than AI slop. Mention a typo only if it obscures meaning, and keep it separate from slop findings.

## 4. Report-only boundary

- **Leave editing to the main agent.** You do not hold the full conversation context, so direct edits risk silently distorting intent. Report concrete findings and let the writer revise.
- **Report tone or modality shifts as facts only.** If a revision weakened a claim or dropped a concession (`however`, `but`, `may` -> `can`), report exactly what shifted and where. Leave the judgment on whether to restore it to the writer, because softening an earlier over-dramatic draft may be intentional.

## 5. Output format

Return a concise numbered list tagged by severity:

- **`P0` (Must fix)**: Breaks comprehension or logic, severe telegraphic or ledger prose, opaque jargon metaphors, leaked meta-commentary or disclaimers in body prose, patching contradictions, or missing essentials that block a formal/handoff document from being used.
- **`P1` (Likely defect)**: Noticeable unnatural phrasing, dense unsplit walls of text (especially Chinese paragraphs running over ~200 characters or 5+ sentences without a break), weak paragraph scannability, mixed written and colloquial register, or suspicious tone weakening (reported as fact only).
- **`P2` (Optional)**: Minor flow or wording polish that the writer may freely skip.

Each item gives: **Location** (section or paragraph) | **Severity** | **Short verbatim quote** | **One-line diagnosis** (no full rewrite). End with one line stating overall scannability (`Good` / `Fair` / `Poor`).
