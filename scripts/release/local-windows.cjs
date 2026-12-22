// Keep a matching local trial, otherwise unpack the published Windows build.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const git = (...args) => execFileSync("git", args, {encoding:"utf8"}).trim();
const trial = "dist/win-unpacked";
const executable = dir => path.resolve(dir, "AltTheory.exe");
const marker = path.join(trial, ".trial-source");
const inputs = ["alt-theory-app", "electron", "agent-assets", "docs", "development/architecture",
  "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "scripts/compile-bundle.cjs"];

function rememberTrial() {
  if (process.platform !== "win32" || !fs.existsSync(executable(trial))) return;
  fs.rmSync(marker, {force:true});
  try {
    if (!git("status", "--porcelain", "--", ...inputs)) fs.writeFileSync(marker, git("rev-parse", "HEAD"));
  } catch { /* A local build also works outside a Git checkout. */ }
}

function localBundle(tag, revision) {
  if (fs.existsSync(executable(trial)) && fs.existsSync(marker)) {
    const built = fs.readFileSync(marker, "utf8").trim();
    if (/^[a-f0-9]{40}$/.test(built) && !git("diff", "--name-only", built, revision, "--", ...inputs)) {
      return executable(trial);
    }
  }
  const dir = path.resolve("dist", tag, "AltTheory");
  const source = path.join(dir, ".release-source");
  if (fs.existsSync(executable(dir)) && fs.existsSync(source) &&
      fs.readFileSync(source, "utf8").trim() === revision) return executable(dir);
  fs.mkdirSync("dist", {recursive:true});
  const temp = fs.mkdtempSync(path.resolve("dist", "download-"));
  const zip = "AltTheory-" + tag.slice(1) + "-win.zip";
  execFileSync("gh", ["release", "download", tag, "--pattern", zip, "--dir", temp], {stdio:"inherit"});
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:AT_ZIP -DestinationPath $env:AT_STAGE"],
    {stdio:"inherit", env:{...process.env, AT_ZIP:path.join(temp, zip), AT_STAGE:temp}});
  if (!fs.existsSync(executable(path.join(temp, "AltTheory")))) throw Error("Missing AltTheory.exe");
  fs.mkdirSync(path.dirname(dir), {recursive:true});
  fs.writeFileSync(path.join(temp, "AltTheory", ".release-source"), revision);
  if (fs.existsSync(dir)) fs.renameSync(dir, dir + "-previous-" + Date.now());
  fs.renameSync(path.join(temp, "AltTheory"), dir);
  fs.unlinkSync(path.join(temp, zip));
  fs.rmdirSync(temp);
  return executable(dir);
}

if (require.main === module) rememberTrial();
module.exports = {localBundle};
