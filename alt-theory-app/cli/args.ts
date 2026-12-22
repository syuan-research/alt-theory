export type Flags = Record<string, string | boolean | string[] | undefined>;
type Mode = "value" | "flag" | "optional" | "repeat";
const globalOptions = { "data-dir": "value", json: "flag", help: "flag" } as const;
const waitOptions = { out: "value", "timeout-ms": "value" } as const;
const sendOptions = { ...waitOptions, prompt: "value", "prompt-file": "value", attach: "repeat",
  skill: "value", "on-approval": "value", async: "flag" } as const;
const selectionOptions = { "skill-dir": "repeat", "exclude-skill": "repeat", "only-skills": "repeat",
  "no-skills": "flag" } as const;
const commands: Record<string, { args: string; options: Record<string, Mode> }> = {
  sessions: { args: "[query]", options: { marks: "optional", family: "value", project: "value", ref: "value", limit: "value",
    source: "value", role: "value", since: "value", until: "value", offset: "value", "wait-index": "flag" } },
  read: { args: "<sessionId|conversation:reference> [...]",
    options: { source: "value", all: "flag", before: "value", after: "value", from: "value", to: "value", row: "value",
      count: "value", full: "flag", thinking: "flag", tools: "flag", "tool-input": "flag", "tool-output": "flag", export: "value" } },
  start: { args: "", options: { ...sendOptions, ...selectionOptions, project: "value", dir: "value", model: "value", thinking: "value", permission: "value",
    role: "value", "role-file": "value", "alttheory-file": "value", kb: "value", soul: "value", ref: "value", visibility: "value", title: "value" } },
  reply: { args: "<sessionId>", options: { ...sendOptions, steer: "value" } },
  wait: { args: "<sessionId>", options: { ...waitOptions, "run-id": "value" } },
  approve: { args: "<sessionId> [requestId]", options: { ...waitOptions, "allow-once": "flag", "allow-session": "flag",
    deny: "optional", choice: "value", text: "value", cancel: "flag", async: "flag" } },
  stop: { args: "<sessionId>", options: { "run-id": "value" } },
  open: { args: "[<sessionId>]", options: { row: "value", "timeout-ms": "value" } },
  link: { args: "<sessionId>", options: { row: "value" } },
  list: { args: "<projects|models|roles|kb|souls|skills>", options: { project: "value", filter: "value" } },
  headless: { args: "<start|stop|status>", options: { "pi-dir": "value" } },
  "sync-config": { args: "[all|models|settings|subagents|kb|roles|projects ...]", options: {} },
  reload: { args: "<sessionId>", options: {} },
  "system-prompt": { args: "<sessionId>", options: { row: "value", run: "value", version: "value" } },
  exp: {
    args: "<list|create|show|add|read> [...]",
    options: { title: "value", description: "value", profile: "value", row: "value", note: "value" },
  },
  lab: { args: "[expId]", options: {} },
};

export function help(command?: string) {
  const rule = command ? commands[command] : undefined;
  if (!rule) return [
    "alt-theory [--data-dir DIR] [--json] <command>",
    ...Object.entries(commands).map(([name, item]) => "  " + [name, item.args].filter(Boolean).join(" ")),
    "Use alt-theory <command> --help for options.",
  ].join("\n");
  const options: Record<string, Mode> = { ...globalOptions, ...rule.options };
  return ["alt-theory " + [command, rule.args, "[options]"].filter(Boolean).join(" "),
    ...Object.entries(options).map(([name, mode]) =>
      "  --" + name + (mode === "flag" ? "" : mode === "optional" ? " [value]" : mode === "repeat" ? " <file> (repeatable)" : " <value>")),
    ...((command === "start" || command === "reply") ? ["Supply the prompt with --prompt, --prompt-file, or stdin."] : []),
    ...(command === "sessions" ? [
      "Search Alt Theory by default. Use --source all or name an app (codex, claude-code, antigravity, opencode, pi, grok-build, minimax-code, deepseek-harness).",
      "--role user finds your own messages; --role assistant finds replies. --since and --until filter the conversation activity date.",
      "For a search across all marks, put the query before --marks. Use --wait-index to wait for indexing to finish.",
    ] : []),
    ...(command === "read" ? [
      "Paste a conversation reference from sessions, or use --source APP with a bare session ID.",
      "--row shows nearby messages. Use --before or --after to page, --from/--to for an inclusive range, or --all for uncut text.",
      "--tools adds call summaries; --tool-input, --tool-output, and --thinking add those parts. --row ID --full expands one row.",
      "--export writes the whole conversation by default, or the selected range. Supply several references with --export to combine them.",
    ] : []),
  ].join("\n");
}

export function parseArgs(argv: string[]) {
  let command: string | undefined;
  const positional: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("--")) {
      if (command) positional.push(token);
      else {
        if (!Object.hasOwn(commands, token)) throw new Error("Unknown command " + token + ". Choose " + Object.keys(commands).join(", ") + ".");
        command = token;
      }
      continue;
    }
    const split = token.indexOf("=");
    const name = token.slice(2, split < 0 ? undefined : split);
    const options = { ...globalOptions, ...(command ? commands[command].options : {}) } as Record<string, Mode>;
    if (!Object.hasOwn(options, name)) throw new Error("Unknown option --" + name + ".");
    const mode = options[name];
    if (flags[name] !== undefined && mode !== "repeat") throw new Error("Use --" + name + " once.");
    if (mode === "flag") {
      if (split >= 0) throw new Error("--" + name + " takes no value.");
      flags[name] = true;
      continue;
    }
    const next = argv[i + 1];
    const value = split >= 0 ? token.slice(split + 1) :
      next !== undefined && !next.startsWith("--") ? argv[++i] : undefined;
    if (value === undefined && mode !== "optional") throw new Error("--" + name + " needs a value.");
    if (mode === "repeat") flags[name] = [...(flags[name] as string[] ?? []), value!];
    else flags[name] = value ?? true;
  }
  return { command, positional, flags };
}

export function value(flags: Flags, name: string) {
  return typeof flags[name] === "string" ? flags[name] as string : undefined;
}

export function choice(flags: Flags, name: string, options: readonly string[]) {
  const selected = value(flags, name);
  if (selected !== undefined && !options.includes(selected)) {
    throw new Error("Choose --" + name + " from " + options.join(", ") + ".");
  }
  return selected;
}

export function integer(flags: Flags, name: string, fallback: number, min: number, max: number) {
  const input = value(flags, name);
  const parsed = input === undefined ? fallback : Number(input);
  if (input === "" || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error("--" + name + " must be an integer from " + min + " to " + max + ".");
  }
  return parsed;
}
