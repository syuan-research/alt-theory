import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { help, integer, parseArgs, value, type Flags } from "./args.js";
import { requireClient, selectProject, sessionPath } from "./client.js";
import { approve, receipt, send, waitForRun, type Receipt } from "./collaboration.js";
import { conversationLink, ensureClient, openDesktop } from "./desktop.js";
import { headless } from "./headless.js";
import { runExpCommand, runLabOpenCommand } from "./lab.js";
import { syncConfig } from "./profile-sync.js";
import { systemPrompt } from "./system-prompt.js";
import { read, readMany, sessions } from "./reading.js";

function positionals(args: string[], min: number, max: number, command: string) {
  if (args.length < min || args.length > max) throw new Error(help(command));
}

async function list(dataDir: string, name: string, flags: Flags) {
  const sections: Record<string, string> = {
    projects: "projects", models: "models", roles: "roles", kb: "kbDomains", souls: "souls", skills: "skills",
  };
  if (!Object.hasOwn(sections, name)) throw new Error("Choose a list from " + Object.keys(sections).join(", ") + ".");
  const client = await ensureClient(dataDir);
  const project = value(flags, "project");
  const include = name === "projects" || name === "models" ? "minimal" : name === "skills" ? "skills,projectSkills" : name;
  const params = new URLSearchParams({ include });
  if (project !== undefined) params.set("projectId", selectProject((await client.describe()).projects, project).projectId);
  const catalog = await client.describe(params.toString());
  type Option = { name?: string; displayName?: string; label?: string; slug?: string; id?: string;
    provider?: string; projectId?: string; primaryDir?: string; secondaryDirs?: string[]; thinkingLevels?: string[]; source?: string };
  const rows = catalog[sections[name]] as Option[];
  const combined: Option[] = name === "skills" ? [...rows, ...(catalog.projectSkills as Option[] ?? [])] : rows;
  const format = (item: Option) => {
    const id = item.provider ? item.provider + "/" + item.id : item.projectId ?? item.slug ?? item.name ?? item.id;
    return [id, item.displayName ?? item.label ?? (item.name !== id ? item.name : undefined),
      item.primaryDir, ...(item.secondaryDirs ?? []), item.thinkingLevels?.join(", "), item.source].filter(Boolean).join(" | ");
  };
  const filter = value(flags, "filter")?.toLocaleLowerCase() ?? "";
  const items = combined.filter((item) => format(item).toLocaleLowerCase().includes(filter));
  return receipt("ok", 0, { items, lines: items.map(format) });
}

export async function runCli(argv: string[]): Promise<Receipt> {
  let wantsOutput = false;
  try {
    const { command, flags, positional } = parseArgs(argv);
    wantsOutput = flags.out !== undefined;
    if (!command || flags.help) return receipt("ok", 0, { lines: [help(command)] });
    const [id, requestId] = positional;
    const dataDir = resolve(value(flags, "data-dir") ?? process.env.ALT_THEORY_DATA_DIR ?? join(homedir(), ".alt-theory", "data"));
    switch (command) {
      case "sessions": return await sessions(dataDir, flags, positional.join(" "));
      case "read":
        positionals(positional, 1, flags.export ? Number.MAX_SAFE_INTEGER : 1, command);
        if (positional.length > 1) return await readMany(dataDir, flags, positional);
        return await read(dataDir, flags, id);
      case "headless":
        positionals(positional, 1, 1, command);
        return await headless(id, flags, dataDir);
      case "list":
        positionals(positional, 1, 1, command);
        return await list(dataDir, id, flags);
      case "start":
        positionals(positional, 0, 0, command);
        return await send(await ensureClient(dataDir), flags, undefined, dataDir);
      case "reply":
        positionals(positional, 1, 1, command);
        return await send(await ensureClient(dataDir), flags, id, dataDir);
      case "open": {
        positionals(positional, 0, 1, command);
        const row = value(flags, "row");
        if (row !== undefined && !id) throw new Error("Use --row together with a session ID.");
        const timeoutMs = integer(flags, "timeout-ms", 45_000, 1, 2_147_483_647);
        const opened = await openDesktop(dataDir, { sessionId: id, row, timeoutMs });
        return receipt(opened.status, 0, { ...opened });
      }
      case "link": {
        positionals(positional, 1, 1, command);
        const linked = conversationLink(dataDir, { sessionId: id!, row: value(flags, "row") });
        return receipt("ok", 0, { ...linked, dataDir, lines: [linked.url] });
      }
      case "sync-config":
        positionals(positional, 0, 12, command);
        return syncConfig(dataDir, positional);
      case "reload": {
        positionals(positional, 1, 1, command);
        const client = await ensureClient(dataDir);
        const result = await client.request<{
          skills?: Array<{ name: string; source?: string }>;
        }>(sessionPath(id!) + "/reload", "POST", {});
        const linked = conversationLink(dataDir, { sessionId: id! });
        const skills = result.skills ?? [];
        return receipt("reloaded", 0, {
          sessionId: id,
          ...linked,
          skills,
          lines: [
            "Session: " + id,
            "Skills: " + (skills.length ? skills.map((skill) => skill.name + (skill.source ? " (" + skill.source + ")" : "")).join(", ") : "(none)"),
            linked.url,
          ],
        });
      }
      case "system-prompt":
        positionals(positional, 1, 1, command);
        return await systemPrompt(dataDir, flags, id!);
      case "wait":
        positionals(positional, 1, 1, command);
        return await waitForRun(requireClient(dataDir), id, value(flags, "run-id"), flags, undefined, dataDir);
      case "approve":
        positionals(positional, 1, 2, command);
        return await approve(requireClient(dataDir), flags, id, requestId, dataDir);
      case "stop": {
        positionals(positional, 1, 1, command);
        const runId = value(flags, "run-id");
        const result = await requireClient(dataDir).request<{ stopped: boolean }>(sessionPath(id) + "/interrupt", "POST", { runId });
        return receipt(result.stopped ? "stopped" : "idle", 0, { sessionId: id, runId, ...result });
      }
      case "exp":
        positionals(positional, 1, Number.MAX_SAFE_INTEGER, command);
        return await runExpCommand(positional, flags);
      case "lab":
        positionals(positional, 0, 1, command);
        return await runLabOpenCommand(positional);
      default: throw new Error(help());
    }
  } catch (error) {
    return receipt("error", 1, { error: error instanceof Error ? error.message : String(error),
      ...(wantsOutput ? { outputWritten: false } : {}) });
  }
}

function render(output: Receipt) {
  if (Array.isArray(output.lines)) return [...output.lines, ...(output.next ? ["", "Next: " + output.next] : [])].join("\n");
  const fields = ["sessionId", "runId", "afterRunId", "step", "file", "error", "message", "outputWritten", "outputPath",
    "request", "humanInput", "config", "title", "url", "row", "launch", "mode", "dataDir", "piDir", "piScope", "pid", "port", "log"];
  return [
    output.status,
    ...fields.filter((key) => output[key] !== undefined).map((key) =>
      key + " | " + (typeof output[key] === "string" ? output[key] : JSON.stringify(output[key]))),
    ...(output.result ? ["", String(output.result)] : []),
    ...(output.next ? ["", "Next: " + output.next] : []),
    ...(output.replyIfNotDelivered ? ["If the prompt did not arrive: " + output.replyIfNotDelivered] : []),
    ...(output.inspect ? ["Inspect: " + output.inspect] : []),
  ].join("\n");
}

export async function main(argv = process.argv.slice(2)) {
  const output = await runCli(argv);
  if (argv.slice(0, argv.includes("--") ? argv.indexOf("--") : argv.length).includes("--json")) {
    const { lines: _text, ...data } = output;
    console.log(JSON.stringify(_text && Object.keys(data).length === 2 ? { ...data, text: _text.join("\n") } : data));
  } else console.log(render(output));
  return output.exitCode;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main();
}
