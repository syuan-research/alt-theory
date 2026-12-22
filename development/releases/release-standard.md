# Release Standard

## Publish

Prepare the three changelogs and both in-app timelines in `docs/{en,zh-Hans}/major-updates.md`.
Keep the agreed wording. Commit product changes separately. From main, run:

```sh
npm run release -- 2.4.0
```

Use the target version. Append `--dry-run` to preview the release page without
writing files or pushing. The command updates the package version fields,
commits only the five notes and package metadata if needed, then pushes main
and the new lightweight tag together. **Pushing a new vX.Y.Z tag publishes
the release automatically.** Do not create a separate tag or GitHub draft.

[Release](../../.github/workflows/release.yml) builds Windows x64 and macOS
Apple Silicon concurrently from the tag. Both jobs install locked dependencies,
package the app, extract the portable ZIP and check startup. The publisher
waits for both platforms, assembles the [page](../../scripts/release/page.md)
with the English changelog, and publishes both ZIPs, the Windows installer
and the two checksum files. V2 uses Beta in the title and a regular GitHub
release. GitHub Actions needs permission to write repository contents in
the publish job. No local desktop shutdown or packaging is needed.

If a runner or upload fails, use **Re-run failed jobs** on that run.
Successful jobs supply their artifacts to the retry. Leave published tags
in place. Source fixes need a new version. The standalone macOS workflow
remains available for build-only runs.

Reuse completed checks. Refresh models.dev separately when model data needs
updating. Test installation, upgrades, data migration and packaging changes
when their implementation changes. Keep installation instructions in the
page template, READMEs and bundled guides in sync.

### Format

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

### Chinese changelogs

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

Use the [writing checklist](release-note-review.md) as needed. There is no
review quota or additional approval round for already agreed text.

## What the bundle reads

The executable source of truth is `build.files` plus `build.extraResources` in
`package.json`. The current bundle contains:

- `electron/`: desktop entry, preload bridge, and bundled-server loader;
- `alt-theory-app/web-server/public-v6/`: the static frontend (built from
  `alt-theory-app/frontend` via `npm run build:frontend-v6`; the legacy
  `public/` directory was removed when the pre-v6 vanilla UI was deleted);
- `dist-bundle/`: esbuild's backend ESM entry, lazy chunks, and linked source
  maps from `npm run compile:bundle`; production packages stay in `node_modules`;
- `agent-assets/`: external ordinary files under `resources/`, containing
  runtime roles, souls, skills, KBs, and Alt Theory guidance;
- `docs/en/` and `docs/zh-Hans/`: external ordinary Help sources under
  `resources/docs/`;
- `development/architecture/`: public architecture documents under
  `resources/development/architecture/`, available to the Help skill;
- `package.json` and required production `node_modules/`.

The package intentionally excludes:

- `agent-assets/*/snapshots/` and `agent-assets/*/experimental/`; packaging,
  rather than a second scanner, decides whether optional asset sets ship;
- all `@mistralai` SDK trees, because Alt Theory does not expose Mistral and
  those files caused the Alpha 6 Windows path-length failure.

Application code and production dependencies are packaged in
`resources/app.asar`. Runtime assets, Help docs and architecture docs stay
outside it as `extraResources`. Packaged mode resolves code from
`app.getAppPath()` and physical resources from `process.resourcesPath`; repo
mode resolves both from the checkout root. Do not point `process.cwd()` at
`app.asar` or add a packaged-only asset-path branch.
