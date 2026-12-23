// Keep a matching local trial, otherwise unpack the published Windows build.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const git = (...args) => execFileSync("git", args, {encoding:"utf8"}).trim();
const trial = path.resolve(__dirname, "../../dist/win-unpacked");
const executable = dir => path.resolve(dir, "AltTheory.exe");
const marker = path.join(trial, ".trial-source");
const releaseMarker = path.join(trial, ".release-source");
const inputs = ["alt-theory-app", "electron", "agent-assets", "docs", "development/architecture",
  "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "scripts/compile-bundle.cjs"];

function rememberTrial() {
  if (process.platform !== "win32" || !fs.existsSync(executable(trial))) return;
  fs.rmSync(marker, {force:true});
  fs.rmSync(releaseMarker, {force:true});
  try {
    if (!git("status", "--porcelain", "--", ...inputs)) fs.writeFileSync(marker, git("rev-parse", "HEAD"));
  } catch { /* A local build also works outside a Git checkout. */ }
}

function installBundle(temp, revision) {
  const next = path.join(temp, "AltTheory");
  const previous = path.join(temp, "previous");
  if (!fs.existsSync(executable(next))) throw Error("Missing AltTheory.exe");
  fs.writeFileSync(path.join(next, ".release-source"), revision);
  if (fs.existsSync(trial)) fs.renameSync(trial, previous);
  const runs = path.join(previous, "resources", "runs");
  const nextRuns = path.join(next, "resources", "runs");
  try {
    if (fs.existsSync(runs)) fs.renameSync(runs, nextRuns);
    fs.renameSync(next, trial);
  } catch (error) {
    if (fs.existsSync(previous)) {
      if (fs.existsSync(nextRuns) && !fs.existsSync(runs)) fs.renameSync(nextRuns, runs);
      fs.renameSync(previous, trial);
    }
    throw error;
  }
}

function localBundle(tag, revision) {
  if (fs.existsSync(executable(trial)) && fs.existsSync(releaseMarker) &&
      fs.readFileSync(releaseMarker, "utf8").trim() === revision) return executable(trial);
  if (fs.existsSync(executable(trial)) && fs.existsSync(marker)) {
    const built = fs.readFileSync(marker, "utf8").trim();
    if (/^[a-f0-9]{40}$/.test(built) && !git("diff", "--name-only", built, revision, "--", ...inputs)) {
      return executable(trial);
    }
  }
  const dist = path.dirname(trial);
  fs.mkdirSync(dist, {recursive:true});
  const temp = fs.mkdtempSync(path.join(dist, "download-"));
  try {
    const zip = "AltTheory-" + tag.slice(1) + "-win.zip";
    execFileSync("gh", ["release", "download", tag, "--pattern", zip, "--dir", temp], {stdio:"inherit"});
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:AT_ZIP -DestinationPath $env:AT_STAGE"],
      {stdio:"inherit", env:{...process.env, AT_ZIP:path.join(temp, zip), AT_STAGE:temp}});
    installBundle(temp, revision);
    return executable(trial);
  } finally {
    // Keep the previous copy if Windows prevented rollback.
    if (fs.existsSync(executable(trial)) || !fs.existsSync(path.join(temp, "previous"))) {
      fs.rmSync(temp, {recursive:true, force:true, maxRetries:3});
    }
  }
}

if (require.main === module) rememberTrial();
module.exports = {localBundle};
