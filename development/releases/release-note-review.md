# Release Note Review Standard

Optional writing aid. Preserve approved wording and focus on substantive changes.

## Checklist

All items are equal; there is no core/optional split.

1. **Terms the reader can understand.** Two checks under this item:
   a term the reader has not met (a mode name, a component, a mechanism)
   must be defined where it first appears; and the description sits at a
   specification level a non-technical reader understands — when it does
   not, fix by changing the specification level or using a relatable name.
2. **The opening is the thing itself.** A bullet's first sentence names
   the thing the reader cares about (a conversation, a page, a
   permission), not a mechanism seen from the writer's seat. A bug fix may
   name the faulty behavior it corrects.
3. **Complete sentences.** No telegraph fragments, no label-plus-colon
   stacks of noun phrases standing in for sentences.
4. **Low-value content.** Behavior a reader would take for
   granted stays out; numbers the reader cannot act on (MB, milliseconds)
   stay out.
5. **Natural framing for the change and language.** Avoid narrated chains
   and gratuitous contrasts. Improvements normally lead with the new behavior;
   English fixes may use "no longer" or name the problem fixed. Chinese fixes
   normally use “修复／解决……问题”, without mechanically translating "no longer"
   as “不再”. Do not reject acceptable English just to match Chinese phrasing.
6. **One theme, one item.** A single theme is not split across bullets;
   the unit of organization is an entity the reader understands (one
   feature, one change in experience).
7. **Promotion-wording budget.** Apart from the opening sentence, no laudatory
   adjectives or adverbs and no inflated implications.
8. **Worked examples: provenance only.** An example may come only from
   the user's own wording, a purpose obvious from the feature itself, or
   the docs; usage scenarios are never invented.
9. **Fix items state the repair only.** Benefits the feature shipped with
   earlier belong to that release's notes.

## Format

- One `## vX.Y.Z — YYYY-MM-DD` section per release, newest first.
- One or two plain sentences under the heading stating what the release is
  for. No marketing register, no atmospheric openers; the opener may state
  the release's scale in plain terms (for example, "the biggest update
  since v1.7", or that this is the first official release) and nothing
  beyond that.
- Choose the format first by version increment: patch releases (+0.0.1)
  default to per-item tags; minor releases (+0.1) default to heading sections.
  These are defaults, not hard limits: a patch with enough content to repeat
  the same tag across several items may use sections instead.
- For heading sections, organize the main changes under two to four `### Topic` headings named for
  the user's purpose or work area (for example, Find and organize work, Help
  without leaving the app, Approvals and continuity). Prefer a small number
  of coherent themes over separate headings for every feature or
  implementation area. Most headings should come from the recurring
  vocabulary in [`release-headings.md`](release-headings.md) (Chinese and
  English); a release may occasionally carry a one-off heading or the
  `### Other new and fixed` catch-all when something genuinely does not fit.
- For per-item tags, prefix each bullet with a bracketed topic:
  `[Interface]` in English, `[界面]` in Chinese. Tags use the same heading
  vocabulary. Put a space between the closing bracket and the item text;
  avoid adding mostly one-item heading sections.
- Each topic normally has one or two bullets. Combine changes when they
  support the same user outcome; do not turn commit history, individual
  fixes, or every UI adjustment into separate release-note entries. A
  release explicitly regarded as a big release may carry more topic
  headings and more bullets per topic.
- If a release contains a few worthwhile changes that do not form a theme,
  end with `### Other new and fixed`. Removals and behavior simplifications
  end under `### Removed and reworked`. Keep both shorter than the main
  themes—normally no more than two bullets each—and omit details that do not
  matter to users.
- Each bullet states the user-visible change first, at a level a
  non-technical reader understands — adjust the specification level or use
  a relatable name until it does. The mechanism or prior behavior follows
  only when it helps. No restatement sentence after a complete list.
- Write complete, natural sentences; avoid narrated chains, telegraph
  fragments and label-headed stacks of noun phrases.
- Match the framing to the change and language. Improvements normally lead
  with the new behavior ("X now does Y"). English bug fixes may use "no longer"
  or name the problem fixed; neither form is banned. Chinese normally uses
  “修复了……的问题” or “解决了……的问题” for a fix rather than mechanically
  translating "no longer" as “不再”. Do not force identical sentence structures
  across languages. Fix items state the repair only. Benefits the feature
  shipped with earlier belong to that release's notes.
- A release note does not invent usage scenarios. A worked example may
  appear only for a new feature or a major change, and only when the purpose
  is obvious from the feature itself or the docs state the use; this
  allowance yields to the conciseness rules above — when the example
  competes with them, drop it.
- Single language per file. `CHANGELOG.md` is English; the Chinese
  counterparts are separate files (next subsection). Translated copies are
  separate files matched to the README languages, not inline bilingual
  blocks.
- Engineering detail, commit hashes, internal names, and numbers the reader
  cannot act on (memory figures, timing budgets, internal counts) stay out.
  Behavior a reader would take for granted also stays out: state a change
  only if the reader would notice or care. Link to the relevant architecture
  doc or commit history instead.
- Being visible does not by itself make a change worth listing. Omit tiny
  styling and layout fixes such as scrollbar widths, icon substitutions, and
  button ordering. A substantial group may be summarized as UI improvements;
  do not enumerate its small adjustments.

## Chinese changelogs

- `CHANGELOG.zh-Hans.md` and `CHANGELOG.zh-Hant-HK.md` mirror `CHANGELOG.md`:
  one file per language, and each release appends one section — never one
  file per release. Their headers point back at the English file; the
  English file's header points at both.
- Translate from the English section of that release; match terms to the UI
  catalogs (`alt-theory-app/frontend/src/i18n/`) and the i18n glossary.
  Chinese sections exist from v1.8.0 on; earlier releases stay English-only.
- The GitHub Release page links the Chinese changelogs **pinned to this
  release's tag** (`…/blob/vX.Y.Z/CHANGELOG.zh-Hans.md`), so every release
  page keeps showing its own content permanently; READMEs link the live
  files on the default branch.
