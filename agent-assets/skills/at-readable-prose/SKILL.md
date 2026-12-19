---
name: at-readable-prose
description: Write, structure, revise, and review substantial human-readable work documents (reports, memos, plans, analyses, and summaries) so they stay logically coherent, scannable, and free of AI slop. Use when producing or reworking working documents meant for people to read, or when running an independent language and logic review on a draft. Not for academic journal manuscripts (use the academic writing skill) or agent prompts and skills.
category: writing
subtypes: [prose, review]
---

# Readable prose: write, revise, and review

Substantial work documents produced by agents fail in three linked ways: loose structure without a clear backbone, degradation when revised by patching, and unreadable AI prose that obscures substance. Writer and reviewer share the standards below. User instructions always take precedence over default rules.

## 1. Structure and logical flow

- **Build around a pragmatic backbone, not a forced matrix.** Organize the document around one clear main line of progression so a reader can immediately see how each section relates to the whole, and future edits have one obvious place to land. Keep local notes, caveats, and exceptions directly inside the section, case, or step they belong to rather than spinning them off into miscellaneous end sections. When a second grouping genuinely helps inside only one part of the document (for instance, one branch splits further by subtype while other branches do not), use that hybrid structure only where it earns its keep instead of forcing every section into a uniform two-dimensional grid. Conversely, do not force material into the backbone when doing so hurts clarity: pull items into a standalone list or section (such as a reference list, glossary, or shared source inventory) whenever multiple sections repeatedly point to them or strong convention expects it.
- **Lead each unit with its governing point.** Within a paragraph, or a lead sentence plus its bullets, open with the fundamental reason or main judgment so supporting points visibly follow from it. Merge scattered remarks about the same topic rather than returning to it twice; when two points partially overlap, split them down and recombine cleanly.
- **State ideas directly and precisely.** Write in one clear direction: state what something is without stacking what it is not (use negative framing only when defining a genuine anti-pattern). Prefer a precise description over a lazy enumeration of examples; add examples only when the description alone repeatedly fails. Reserve emphasis words like "must" or "critical" for the rare constraints that would otherwise be ignored.
- **Keep terminology deliberate.** Preserve core domain terms and user-defined anchor concepts (Lead Words) verbatim instead of swapping them for casual synonyms, and avoid coining impressive-sounding terms where plain wording works.

## 2. Revising existing text without degradation

Revised prose must meet the same logical and language standard as freshly written text.

- **Rewrite the unit, never bolt on a patch.** When a sentence covers A, B, and C and the change affects B, rewrite the sentence cleanly or split it instead of appending a second clarifying sentence behind it. If a revision reveals the same idea scattered in several places, fix the underlying structure rather than patching one copy.
- **Correct direction without swinging to the opposite extreme.** When a passage or rule went too far, weaken it, add a condition, delete it, or anchor it in its underlying purpose. Do not rewrite it into the opposite extreme.
- **Hold granularity and untouched content steady.** Keep the document's level of detail consistent before and after edits. Avoid bloating revised text with defensive additions or silently compressing prose into terse bullets. Leave unrequested passages substantively unchanged and, where practical, verbally intact.

## 3. Natural prose, scannability, and anti-slop

- **Write complete, active sentences for human readers.** Eliminate telegraphic noun chains (such as compressed verb-less labels like「两押」「三轨夜班」), compressed fragments, and ledger-style audit prose (stamping every sentence with verification tags, nesting parentheticals, or writing headless enumerations). Do not use `=` or `->` to replace verbs in prose sentences; arrows are fine only in explicit flow chains or diagrams.
- **Use plain words instead of opaque metaphors.** When an ordinary word states the action clearly, use it. Do not replace normal terms with insider or jargon metaphors (for example, do not write「对账」for「核对」「对齐」or「校验」).
- **Cut AI filler and keep meta-commentary strictly separate from body prose.** Strip filler that brings no reader value: hollow assurances about problems nobody worried about, unrequested disclaimers, explaining the obvious, performative warmth, slogans, "not X, but Y" pseudo-precision, and promotional adjectives. Keep the register active and direct rather than padded with defensive hedges ("not yet verified", "cannot yet prove"). Place open questions, items needing confirmation, or process notes in your chat reply or in a separate file. At most, if they must remain in the same file, isolate them clearly at the very top or bottom outside the main text. Never inject unsolicited "needs verification" or "not yet confirmed" rigor notices into a user's personal notes or communication drafts, because the agent does not decide what level of rigor an internal note or human message requires.
- **Format for genuine scanning.** Break dense paragraphs at perspective shifts (typically three to four sentences, such as moving from procedure to mechanism or from normal case to exception). Turn multi-point paragraphs into complete-sentence bullets. Use bolding for genuine locating value: in scan-first reports and reviews, concise bold paragraph lead-ins or full-sentence anchors on key takeaways help scanning; avoid slapping decorative two-word labels onto every bullet when they add no locating value, and keep bolding minimal in personal notes the user will edit. Keep numbers focused on comprehension rather than machine-readable density.
- **Handle quotes and provenance cleanly.** Keep primary quotes short, clearly marked, and unpacked in plain prose. Preserve verbatim wording (including informal or blunt phrasing) and link directly to the original file or to an organized extract whose entries carry source IDs and turn or line anchors, rather than to opaque codes or scratch inventories.

### 中文特有语病专项

撰写或修改中文可读文档时，使用平实、流畅的现代中文书面语，不在欧化直译腔与粗白话两个极端之间摇摆（跨语种的电报体与台账腔已由上节覆盖，此处专盯中文特有问题）：

- **双字词不硬压成单字**：不把「面向」写成「面」、「制造」写成「造」、「毛病」写成「病」、「明确写着」写成「明写」。
- **补全中文谓宾与轻量衔接词**：不用裸名词充当及物动词（如「也能编辑和分支」应补全动宾），也不要把「当……时」「如果……可以……」这类中文必需的衔接词抽干。
- **书面词与粗口语不随意混搭**：避免「解释空间还开着」这类失配搭配，消除欧化前置长定语、生硬副词卡位和字面硬译或俗语（如「出生时」「谁说了算」）；标题、表头、frontmatter 等导航骨架语体比正文更严，不用大白话、拟人称呼或俗语。
- **中文自然段勤分段，不堆文字墙**：中文单段一般控制在 3 到 4 句（约 150 到 200 字以内），话题换视角、举完核心例证或进入转折对比时直接另起一段，不要把五六个长句挤进一段 300 字的密块里。
- **标点自然**：正文不使用破折号连接分句；普通自然段内少用冒号，优先用逗号、句号或「比如」「具体来说」过渡，把冒号留给引出列表或格式示例。

## 4. Adapt formatting, tone, and provenance to how the document will be used

Do not apply one report template to every readable file. Match markup density, register, and citation weight to what the user will actually do with the document:

- **Personal notes, memos, and drafts the user will keep editing** (Obsidian notes, working thoughts, outlines, rough drafts): Keep formatting light so the user can edit prose directly without peeling off markup. Avoid bolding lead-in labels on every bullet or nesting deep headings; a plain phrase title before a section is fine, and continuous paragraphs work better than dense formatted lists. Preserve the user's own thinking layers, concrete details, and open-ended tone. Do not turn an exploratory note or memo into a directive action plan, command checklist, or locked status table, and do not scatter "unverified" or "needs confirmation" checks through the body. Put reference links compactly in a short end note when needed rather than breaking up the prose.
- **Scan-first reports, summaries, and comparisons** (literature syntheses, option comparisons, meeting summaries, review reports): Optimize for fast reading and selective lookup. Clear section headings, complete-sentence bullets, occasional full-sentence bold anchors on key takeaways, and compact comparison tables help the reader grasp the main structure quickly. Keep options genuinely distinct with concrete trade-offs instead of padding with near-duplicate variants.
- **Cross-session or shared living work documents** (plan-records, handoffs, progress logs, experiment records): Optimize for continuity so a fresh session or collaborator can pick up without losing context. Distinguish clearly between decided commitments, working assumptions, open questions, and deferred items; preserve the reasoning and boundaries behind choices; and include accurate, clickable source and file paths.
- **Communication drafts sent to real people** (emails, collaborator replies, student or mentor messages, informal responses): Write in natural, continuous prose calibrated to the relationship and stakes. Strip all report scaffolding (no bold-lead bullet stacks, executive summaries, or multi-level headings) and remove all internal tool names, workspace paths, and process statuses. Keep any agent questions or items to double-check strictly outside the draft text.

## 5. Independent review workflow

Do not trigger subagent review mechanically by word or section count. Decide whether to run a review pass by **permanence and stakes**, and route who reviews by **efficiency and context fit**:

- **When to deliver directly vs. auto-review:**
  - **Working drafts, exploratory syntheses, and personal notes** (first passes the user will read, steer, or edit): deliver the draft directly without silently running a background review pass. Add one short, plain sentence at the end of your reply offering a quick independent review pass if the user wants to polish or finalize it.
  - **Final, outward-facing, or high-reuse deliverables** (or when the user asks you to polish, check, or produce a final version): run **one** fast independent review pass automatically, provided a lightweight/fast reviewer tier is available. Never auto-spawn a slow, heavy model to review its own output, and immediately honor any casual user cue ("skip review" or "give it a quick review").
- **Hard scope boundary (draft-only by default):** Give the reviewer **this `SKILL.md`**, **`references/review-protocol.md`**, the draft file, and a brief note on the task plus the 3–5 dimensions that most need regression protection (see `references/review-protocol.md`). **Do not ask a prose and logic reviewer to re-read the entire raw source corpus or full set of literature summaries.** Source verification belongs to a separate check when the user asks for it, or at most a targeted spot-check on one or two specific claims the writer doubts.
- **Reuse existing reviewers and peers first:** Before spawning a new subagent, check whether an existing reviewer subagent or a standing peer reviewer already fits the job (especially on a second review round or across related drafts) and reuse it via messaging for efficiency. Spawn a fresh, context-free subagent only when the check specifically needs an uncontaminated blind read and existing agents already carry the drafting context.
- **Report-only and writer discretion:** The reviewer reports findings only (graded `P0` / `P1` / `P2`) and never edits the draft directly. The writer applies valid fixes in full context, retaining discretion to reject roughly up to 1/5 of items when context or user intent warrants keeping the original.
