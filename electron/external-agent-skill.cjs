const { randomUUID } = require("node:crypto");
const { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");

const name = "drive-alt-theory";
const destinations = [
  { id: "agents", folder: ".agents", label: "~/.agents/skills" },
  { id: "claude", folder: ".claude", label: "Claude Code" },
  { id: "codex", folder: ".codex", label: "Codex" },
  { id: "gemini", folder: ".gemini", label: "Gemini CLI" },
];

function listDestinations(home) {
  return destinations.flatMap(({ id, folder, label }) => {
    const root = join(home, folder, "skills");
    if (id !== "agents" && !statSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
    const path = join(root, name);
    return [{ id, label, path, installed: existsSync(join(path, "SKILL.md")) }];
  });
}

function cliInvocation({ packaged, codeRoot, executable, platform }) {
  if (platform === "win32") {
    const doubleQuote = (text) => '"' + text + '"';
    if (!packaged) return "npm --prefix " + doubleQuote(codeRoot) + " run --silent alt-theory --";
    return doubleQuote(join(dirname(executable), "alt-theory.cmd"));
  }
  const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";
  if (!packaged) return "npm --prefix " + quote(codeRoot) + " run --silent alt-theory --";
  return quote(executable) + " --cli";
}

function installSkill({ home, resourceRoot, invocation }, id) {
  const destination = listDestinations(home).find((item) => item.id === id);
  if (!destination) throw new Error("That skill destination is unavailable.");
  const source = join(resourceRoot, "agent-assets", "external-skill", name);
  const files = ["SKILL.md", "references/session-data-format.md"].map((file) => ({
    path: join(destination.path, file),
    content: readFileSync(join(source, file), "utf8"),
  }));
  const commandLine = "**CLI command.** `alt-theory`";
  if (!files[0].content.includes(commandLine)) throw new Error("The bundled skill is missing its CLI command.");
  const shellHint = invocation.startsWith('"') ? " (prefix with `&` in PowerShell)" : "";
  files[0].content = files[0].content.replace(commandLine, () => "**CLI command.** `" + invocation + "`" + shellHint);
  const references = join(destination.path, "references");
  for (const dir of [destination.path, references]) {
    if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Choose a skill destination with an ordinary skill folder.");
    }
  }
  mkdirSync(references, { recursive: true });
  // Publish the command-bearing entry point after its reference exists.
  for (const { path, content } of files.reverse()) {
    const temp = path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temp, content, { encoding: "utf8", flag: "wx" });
      renameSync(temp, path);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  return { ...destination, installed: true };
}

module.exports = { cliInvocation, listDestinations, installSkill };
