import assert from "node:assert/strict";
import { existsSync, readFileSync } from "fs";
import { join, resolve } from "path";
import test from "node:test";

// The one user-facing help route: the at-alt-theory-help skill answers from
// the canonical docs set (`features/` + `references/`). These checks keep the
// skill, its routing table, and the packaged docs from drifting apart.

const helpRoot = resolve("agent-assets", "skills", "at-alt-theory-help");
const docsRoot = resolve("docs");
const englishDocsRoot = resolve(docsRoot, "en");
const zhHansDocsRoot = resolve(docsRoot, "zh-Hans");

test("alt-theory-help routes to the canonical docs set it promises", () => {
  assert.ok(existsSync(join(helpRoot, "SKILL.md")));
  const skill = readFileSync(join(helpRoot, "SKILL.md"), "utf-8");
  assert.match(skill, /^name: at-alt-theory-help$/m);
  assert.match(skill, /references\/setup-procedure\.md/);
  assert.match(skill, /references\/model-image-procedure\.md/);
  assert.equal(existsSync(join(helpRoot, "references", "docs-map.md")), false);
  assert.ok(existsSync(join(helpRoot, "references", "setup-procedure.md")));
  assert.ok(existsSync(join(helpRoot, "references", "model-image-procedure.md")));
  assert.equal(existsSync(resolve("agent-assets", "skills", "setup-helper")), false);
  assert.equal(
    existsSync(resolve("agent-assets", "skills", "model-image-support")),
    false,
  );

  // Every docs/...md path named in SKILL.md must exist in the canonical set.
  const docRefs = [...skill.matchAll(/`docs\/([^`]+\.md)`/g)].map((m) => m[1]);
  assert.ok(docRefs.length >= 10, `SKILL.md names too few docs pages: ${docRefs.length}`);
  for (const ref of docRefs) {
    assert.ok(existsSync(join(docsRoot, ref)), `SKILL.md references missing page: docs/${ref}`);
  }

  // Every development/...md path named in SKILL.md must exist too.
  const devRefs = [...skill.matchAll(/`(development\/[^`]+\.md)`/g)].map((m) => m[1]);
  for (const ref of devRefs) {
    assert.ok(existsSync(resolve(ref)), `SKILL.md references missing doc: ${ref}`);
  }

  for (const langRoot of [englishDocsRoot, zhHansDocsRoot]) {
    for (const section of ["features", "references"]) {
      assert.ok(existsSync(join(langRoot, section)), `missing docs section: ${join(langRoot, section)}`);
    }
  }
});

test("canonical docs are packaged and README links resolve", () => {
  const packageJson = JSON.parse(readFileSync(resolve("package.json"), "utf-8"));
  for (const dir of ["docs/en", "docs/zh-Hans"]) {
    assert.ok(
      packageJson.build.extraResources.some(
        (entry: { from?: string; to?: string }) => entry.from === dir && entry.to === dir,
      ),
      `package.json should package ${dir}`,
    );
  }

  for (const langRoot of [englishDocsRoot, zhHansDocsRoot]) {
    const readmePath = join(langRoot, "README.md");
    assert.ok(existsSync(readmePath), `missing ${readmePath}`);
    const readme = readFileSync(readmePath, "utf-8");
    const links = [...readme.matchAll(/\]\(([^)#]+\.md)\)/g)]
      .map((m) => m[1])
      .filter((link) => !link.startsWith("http"));
    assert.ok(links.length >= 15, `suspiciously few README links in ${readmePath}: ${links.length}`);
    for (const link of links) {
      assert.ok(
        existsSync(resolve(langRoot, link)),
        `${readmePath} links to missing page: ${link}`,
      );
    }
  }
});
