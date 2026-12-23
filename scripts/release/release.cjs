// Local: prepare only release files and push a lightweight tag with main.
// CI: render the release page from the tagged checkout without modifying it.
const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const read = file => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const [version, mode, ...rest] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version) || rest.length || ![undefined, "--dry-run", "--notes"].includes(mode)) {
  throw Error("Usage: npm run release -- X.Y.Z [--dry-run]");
}
const tag = "v" + version;
const changes = ["CHANGELOG.md", "CHANGELOG.zh-Hans.md", "CHANGELOG.zh-Hant-HK.md"];
const updates = ["docs/en/major-updates.md", "docs/zh-Hans/major-updates.md"];
const sections = changes.map(file => {
  const section = read(file).split(/^## (?=v\d)/m)[1];
  if (!section?.startsWith(tag + " — ")) throw Error("Expected " + tag + " at the top of " + file);
  return "## " + section.trim();
});
for (const file of updates) {
  if (!read(file).startsWith("**" + tag + " ")) throw Error("Expected " + tag + " in " + file);
}
const pkg = JSON.parse(read("package.json"));
pkg.version = version;
pkg.shortVersionWindows = pkg.build.buildVersion = version + ".0";
const body = read("scripts/release/page.md").trim().replaceAll("{X.Y.Z}", version) + "\n\n" + sections[0];
if (mode === "--notes") {
  console.log(body);
  process.exit(0);
}
if (git("branch", "--show-current") !== "main") throw Error("Run from main");
const files = ["package.json", ...changes, ...updates];
const unrelated = git("diff", "--name-only", "HEAD", "--", ".", ...files.map(f => ":(exclude)" + f));
if (unrelated) throw Error("Commit unrelated tracked changes separately:\n" + unrelated);
const previous = JSON.parse(git("show", "HEAD:package.json"));
previous.version = version;
previous.shortVersionWindows = previous.build.buildVersion = version + ".0";
if (JSON.stringify(previous) !== JSON.stringify(pkg)) throw Error("Commit unrelated package changes first");
if (mode === "--dry-run") {
  console.log(body + "\n\nPreview only. No changes or push.");
  process.exit(0);
}
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" }).trim();
const existing = git("ls-remote", "--tags", "origin", "refs/tags/" + tag).split("\t")[0];
if (!existing) {
  const original = read("package.json");
  const updated = original.replace(/^(  "version": |  "shortVersionWindows": |    "buildVersion": )"[^"]+"/gm,
    (_, prefix) => prefix + JSON.stringify(prefix.includes('"version"') ? version : version + ".0"));
  if (JSON.stringify(JSON.parse(updated)) !== JSON.stringify(pkg)) throw Error("Unexpected version fields");
  if (updated !== original) writeFileSync("package.json", updated);
  if (git("diff", "--name-only", "HEAD", "--", ...files)) {
    git("commit", "--only", "-m", "Release " + tag, "--", ...files);
  }
  git("push", "--atomic", "origin", "HEAD:refs/heads/main", "HEAD:refs/tags/" + tag);
  console.log("Pushed " + tag + " at " + git("rev-parse", "--short", "HEAD"));
}
const revision = existing || git("rev-parse", "HEAD");
async function finishRelease() {
  // A retry may have published the tag from a different workflow run.
  if (existing) {
    const releases = JSON.parse(gh("release", "list", "--json", "tagName,isDraft"));
    if (releases.some(r => r.tagName === tag && !r.isDraft)) return showRelease();
  }
  for (let i = 0; i < 12; i++) {
    const runs = JSON.parse(gh("run", "list", "--workflow", "release.yml", "--commit", revision,
      "--json", "databaseId,headBranch,url,status,conclusion"));
    const run = runs.find(r => r.headBranch === tag);
    if (!run) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      continue;
    }
    console.log(run.url);
    if (run.status !== "completed") {
      execFileSync("gh", ["run", "watch", String(run.databaseId), "--interval", "45", "--exit-status"], {stdio:"inherit"});
    } else if (run.conclusion !== "success") {
      throw Error("Re-run failed jobs at " + run.url);
    }
    return showRelease();
  }
  throw Error("Check https://github.com/syuan-research/alt-theory/actions/workflows/release.yml");
}
function showRelease() {
  console.log(gh("release", "view", tag, "--json", "url", "--jq", ".url"));
  if (process.platform === "win32") console.log(require("./local-windows.cjs").localBundle(tag, revision));
}
finishRelease().catch(error => { console.error(error.message); process.exitCode = 1; });
