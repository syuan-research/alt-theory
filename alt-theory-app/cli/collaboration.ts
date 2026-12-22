import { randomUUID } from "node:crypto";
import { existsSync, openAsBlob, statSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { THINKING_LEVEL_ORDER } from "../web-server/thinking-level.js";
import { choice, integer, value, type Flags } from "./args.js";
import { ApiError, Client, selectProject, sessionPath, type Description, type Run, type SessionState } from "./client.js";
import { cleanRow, sessionUrl } from "./desktop-profile.js";

export interface Receipt {
  status: string;
  exitCode: number;
  lines?: string[];
  [field: string]: unknown;
}

export function receipt(status: string, exitCode = 0, fields: Record<string, unknown> = {}): Receipt {
  return { status, exitCode, ...fields };
}

/** Creation-time title: trimmed, single-spaced, at most 80 characters (the
 *  same limit the conversation list and rename use). */
export function normalizeTitle(raw: string) {
  const title = raw.trim().replace(/\s+/g, " ");
  if (!title) throw new Error("Choose a non-empty --title.");
  if (title.length > 80) throw new Error("Keep --title within 80 characters.");
  return title;
}

export function quote(text: string) {
  return "'" + text.replaceAll("'", process.platform === "win32" ? "''" : "'\\''") + "'";
}

export async function atomicWrite(path: string, content: string) {
  const file = resolve(path);
  const temp = join(dirname(file), "." + basename(file) + "." + randomUUID() + ".tmp");
  try {
    await writeFile(temp, content, { encoding: "utf8", flag: "wx" });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

const failure = (error: unknown) => error instanceof Error ? error.message : String(error);
const waitBudget = (flags: Flags) => integer(flags, "timeout-ms", 600_000, 1, 2_147_483_647);

function outputState(flags: Flags) {
  return value(flags, "out") ? { outputWritten: false } : {};
}

export function commandPrefix(flags: Flags, env: NodeJS.ProcessEnv = process.env) {
  const configured = env.ALT_THEORY_CLI_PREFIX?.trim();
  if (configured) return configured;
  const launcher = env.ALT_THEORY_APP_VERSION
    ? process.platform === "win32"
      ? '"' + join(dirname(process.execPath), "alt-theory.cmd") + '"'
      : quote(process.execPath) + " --cli"
    : "alt-theory";
  const dataDir = value(flags, "data-dir");
  if (dataDir === undefined) return launcher;
  const path = resolve(dataDir);
  // Double quotes paste into cmd.exe and PowerShell alike; single quotes break cmd.exe.
  return launcher + " --data-dir " + (process.platform === "win32" ? '"' + path + '"' : quote(path));
}

/** The stable conversation link for a profile, when the profile is known. */
function linkFields(dataDir: string | undefined, sessionId: string | undefined, row?: string | null) {
  if (!dataDir || !sessionId) return {};
  const clean = cleanRow(row ?? undefined);
  try {
    return clean ? { url: sessionUrl(dataDir, sessionId, clean), row: clean } : { url: sessionUrl(dataDir, sessionId) };
  } catch {
    return {};
  }
}

async function promptText(flags: Flags) {
  if (flags.prompt !== undefined && flags["prompt-file"] !== undefined) {
    throw new Error("Choose --prompt or --prompt-file.");
  }
  if (flags.prompt !== undefined) return value(flags, "prompt")!;
  const file = value(flags, "prompt-file");
  if (file !== undefined) return readFile(file, "utf8");
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function modelChoice(models: Description["models"], query: string) {
  const exact = models.filter((item) => item.provider + "/" + item.id === query);
  const matches = exact.length ? exact : models.filter((item) => item.id === query);
  if (matches.length === 1) return { provider: matches[0].provider, modelId: matches[0].id };
  throw new Error((matches.length ? "Ambiguous model " : "Unknown model ") + query + ". Models: " +
    (matches.length ? matches : models).map((item) => item.provider + "/" + item.id).join(", "));
}

function selector(flags: Flags, key: string, defaultToNone = false) {
  const selected = value(flags, key) ?? (defaultToNone ? "none" : undefined);
  return selected === "default" ? undefined : selected === "none" ? null : selected;
}

function effectiveConfig(state: SessionState["snapshot"], settings: object, skill?: string) {
  const { mode, fullAccess, smartApproval } = state;
  return {
    model: state.currentModel ?? null, thinking: state.thinking ?? null,
    permission: mode === "read-only" ? "read-only" : fullAccess ? "full" :
      smartApproval === "strict" ? "strict" : smartApproval ? "smart" : "ask",
    role: state.rolePresetSlug ?? null, roleFile: state.rolePresetFile ?? null,
    kb: state.currentDomain, soul: state.soulSlug ?? null,
    instruction: state.customInstructionRef ?? null, skill: skill ?? null,
    cwd: state.workspace?.primaryDir ?? null, visibility: state.externalOrigin?.listVisibility,
    ...settings,
  };
}

export async function send(client: Client, flags: Flags, sessionId?: string, dataDir?: string): Promise<Receipt> {
  const text = await promptText(flags);
  const files = flags.attach as string[] | undefined ?? [];
  const skill = value(flags, "skill");
  if (!text.trim() && !skill && !files.length) throw new Error("Supply a prompt, attachment, or Skill.");
  const budget = waitBudget(flags);
  const approval = choice(flags, "on-approval", ["ask", "stop"]) ?? "ask";
  const interactionMode = approval === "stop" ? "policy-bounded" : "interactive";
  const expectedTurnId = value(flags, "steer");
  let config: ReturnType<typeof effectiveConfig> | undefined;
  let title: string | undefined;
  if (!sessionId) {
    const titleFlag = value(flags, "title");
    if (titleFlag !== undefined) title = normalizeTitle(titleFlag);
    const project = value(flags, "project");
    const dir = value(flags, "dir");
    if (project !== undefined && dir !== undefined) throw new Error("Choose --project or --dir.");
    const permission = choice(flags, "permission", ["smart", "strict", "ask", "full", "scoped-auto"]);
    const visibility = choice(flags, "visibility", ["background", "visible"]) ?? "visible";
    const thinkingLevel = choice(flags, "thinking", THINKING_LEVEL_ORDER);
    const model = value(flags, "model");
    const describe = project !== undefined || model !== undefined || thinkingLevel
      ? await client.describe() : undefined;
    const named = project === undefined ? undefined : selectProject(describe!.projects, project);
    const target = model !== undefined ? modelChoice(describe!.models, model) :
      thinkingLevel ? describe!.defaults.model : undefined;
    if (thinkingLevel && !target) throw new Error("Choose --model before setting an effort.");
    const roleFileFlag = value(flags, "role-file");
    if (roleFileFlag !== undefined && flags.role !== undefined) throw new Error("Choose --role or --role-file.");
    const roleFile = roleFileFlag !== undefined ? resolve(roleFileFlag) : undefined;
    const repeated = (name: string) => Array.isArray(flags[name]) ? flags[name] as string[] : [];
    const alttheoryFileFlag = value(flags, "alttheory-file");
    const skillDirs = repeated("skill-dir").map((dir) => resolve(dir));
    const excludeSkills = repeated("exclude-skill");
    const onlySkills = repeated("only-skills").map((item) => {
      const resolved = resolve(item);
      return existsSync(resolved) && statSync(resolved).isDirectory() ? resolved : item;
    });
    const noSkills = flags["no-skills"] === true;
    const settings = {
      ...(named ? { projectId: named.projectId } : dir !== undefined ? { workspacePrimaryDir: resolve(dir) } : {}),
      ...(target ? { modelOverride: { ...target, thinkingLevel } } : {}),
      ...(permission ? { mode: "work", fullAccess: permission === "full",
        scopedAuto: permission === "scoped-auto",
        smartApproval: permission === "strict" ? "strict" : permission === "smart" } : {}),
      rolePresetSlug: roleFile ? null : selector(flags, "role", true),
      ...(roleFile ? { roleFile } : {}),
      ...(alttheoryFileFlag !== undefined ? { appContextFile: resolve(alttheoryFileFlag) } : {}),
      ...(skillDirs.length ? { skillDirs } : {}),
      ...(excludeSkills.length ? { excludeSkills } : {}),
      ...(onlySkills.length ? { onlySkills } : {}),
      ...(noSkills ? { noSkills: true } : {}),
      kbDomain: selector(flags, "kb", true) ?? (value(flags, "kb") === "default" ? undefined : "none"),
      soulSlug: selector(flags, "soul"),
    };
    const created = await client.request<SessionState & { sessionId: string }>("/sessions", "POST", {
      settings,
      ...(title ? { title } : {}),
      externalOrigin: { client: "alt-theory-cli", externalRef: value(flags, "ref"), listVisibility: visibility },
    }, AbortSignal.timeout(60_000));
    sessionId = created.sessionId;
    config = effectiveConfig(created.snapshot, {
      project: named?.name, onApproval: approval, ...(title ? { title } : {}),
    }, skill);
  }
  const base = { sessionId, ...linkFields(dataDir, sessionId), ...(title ? { title } : {}), ...(config ? { config } : {}) };
  const path = sessionPath(sessionId);
  const attachments: string[] = [];
  let step = "attachments";
  let currentFile: string | undefined;
  let sent: { runId?: string; turnId?: string; afterRunId?: string; delivery: string };
  try {
    for (const file of files) {
      currentFile = file;
      const form = new FormData();
      form.append("file", await openAsBlob(resolve(file)), basename(file));
      const uploaded = await client.request<{ attachment: string }>("/attachments", "POST", form, AbortSignal.timeout(60_000));
      attachments.push(uploaded.attachment);
    }
    currentFile = undefined;
    step = "send";
    sent = await client.request(path + "/prompts", "POST",
      { text, attachments, skill, interactionMode, expectedTurnId }, AbortSignal.timeout(60_000));
  } catch (error) {
    const retry = step === "attachments" || error instanceof ApiError;
    const promptFile = value(flags, "prompt-file");
    const promptOption = promptFile !== undefined ? " --prompt-file " + quote(promptFile) :
      value(flags, "prompt") !== undefined ? " --prompt " + quote(value(flags, "prompt")!) : " --prompt \"<message>\"";
    const reply = commandPrefix(flags) + " reply " + quote(sessionId) + promptOption +
      files.map((file) => " --attach " + quote(file)).join("") + (skill ? " --skill " + quote(skill) : "") +
      (approval === "stop" ? " --on-approval stop" : "") + (expectedTurnId ? " --steer " + quote(expectedTurnId) : "") +
      (value(flags, "out") ? " --out " + quote(value(flags, "out")!) : "");
    return receipt("error", 1, {
      ...base, step, file: currentFile, error: failure(error), ...outputState(flags),
      next: retry ? reply : commandPrefix(flags) + " read " + quote(sessionId),
      ...(!retry ? { replyIfNotDelivered: reply } : {}),
    });
  }
  if (sent.delivery === "queued" || sent.delivery === "steering") {
    return receipt(sent.delivery, 0, { ...base, afterRunId: sent.afterRunId, ...outputState(flags) });
  }
  if (!sent.runId) return receipt("error", 1, { ...base, error: "The server did not return a run ID.", ...outputState(flags) });
  if (flags.async) return receipt("started", 0, { ...base, runId: sent.runId, turnId: sent.turnId, ...outputState(flags) });
  return { ...base, ...await waitForRun(client, sessionId, sent.runId, flags, budget, dataDir) };
}

function pendingReceipt(id: string, runId: string, request: SessionState["pending"][number], flags: Flags, dataDir?: string) {
  const options = request.options ?? [];
  const canAllow = options.includes("Allow once") || request.kind === "confirm";
  const action = canAllow ? " --allow-once" : request.kind === "input" ? ' --text "<answer>"' :
    options.length ? " --choice " + quote(options[0]) : " --cancel";
  return receipt("approval_required", 2, {
    sessionId: id, runId, request, ...linkFields(dataDir, id), ...outputState(flags),
    next: commandPrefix(flags) + " approve " + quote(id) + " " + quote(request.approvalId) + action,
  });
}

export async function waitForRun(client: Client, id: string, requestedId: string | undefined, flags: Flags, budget = waitBudget(flags), dataDir?: string): Promise<Receipt> {
  const signal = AbortSignal.timeout(budget);
  const prefix = commandPrefix(flags);
  let runId = requestedId;
  try {
    while (!signal.aborted) {
      const state = await client.state(id, signal);
      runId ??= state.run?.runId;
      if (!runId) return receipt("error", 1, { sessionId: id, ...linkFields(dataDir, id), error: "This conversation has no run.", ...outputState(flags) });
      const current = state.run?.runId === runId;
      const run = current && state.run?.status === "accepted" ? state.run : await client.run(id, runId, signal);
      if (run.status !== "accepted") {
        // A policy-bounded run can announce the pending question before it has stopped.
        if (run.status !== "needs_human_input" || run.completedAt) return finish(run, id, flags, dataDir);
      } else {
        if (!current || state.snapshot.status === "idle") {
          return receipt("interrupted", 1, {
            sessionId: id, runId, ...linkFields(dataDir, id), error: "The run is no longer active.", ...outputState(flags),
          });
        }
        if (state.pending.length) return pendingReceipt(id, runId, state.pending[0], flags, dataDir);
      }
      await delay(250, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) return receipt("error", 1, { sessionId: id, runId, ...linkFields(dataDir, id), error: failure(error), ...outputState(flags) });
  }
  return receipt("timeout", 3, {
    sessionId: id, runId, ...linkFields(dataDir, id), ...outputState(flags),
    next: prefix + " wait " + quote(id) + (runId ? " --run-id " + quote(runId) : "") +
      (value(flags, "out") ? " --out " + quote(value(flags, "out")!) : ""),
  });
}

async function finish(run: Run, id: string, flags: Flags, dataDir?: string): Promise<Receipt> {
  const base = { sessionId: id, runId: run.runId, turnOutcome: run.turnOutcome, ...linkFields(dataDir, id, run.turnOutcome?.finalAssistantRowId), ...outputState(flags) };
  const prefix = commandPrefix(flags);
  const continuation = prefix + " reply " + quote(id) + ' --prompt "Continue and provide the final answer."';
  if (run.status === "needs_human_input") return receipt("needs_human_input", 2, {
    ...base, humanInput: run.humanInput, message: "Alt Theory stopped this run for human input.",
    next: prefix + " reply " + quote(id) + ' --prompt "<answer>"',
  });
  if (run.status !== "completed") return receipt(run.status === "failed" ? "failed" : "interrupted", 1, {
    ...base, message: "Run ended as " + run.status + ".",
  });
  const result = run.result?.trim() ? run.result : null;
  if (run.turnOutcome?.truncated) {
    const row = run.turnOutcome.finalAssistantRowId;
    return receipt(result ? "truncated" : "truncated_empty", 3, {
      ...base, result, next: continuation,
      ...(row ? { inspect: prefix + " read " + quote(id) + " --row " + quote(row) + " --full" } : {}),
    });
  }
  if (!run.turnOutcome?.hasFinalText || run.turnOutcome.stopReason === "toolUse" || !result) {
    return receipt("empty_response", 3, { ...base, next: continuation });
  }
  const file = value(flags, "out");
  if (file !== undefined) {
    try {
      await atomicWrite(file, result);
    } catch (error) {
      return receipt("error", 1, { ...base, result, step: "output", error: failure(error),
        next: prefix + " wait " + quote(id) + " --run-id " + quote(run.runId) + " --out " + quote(file) });
    }
  }
  return receipt("completed", 0, { ...base, result, ...(file !== undefined ? { outputWritten: true, outputPath: resolve(file) } : {}) });
}

export async function approve(client: Client, flags: Flags, id: string, requestId?: string, dataDir?: string) {
  const budget = waitBudget(flags);
  const selected = ["allow-once", "allow-session", "deny", "choice", "text", "cancel"].filter((key) => flags[key] !== undefined);
  if (selected.length !== 1) throw new Error("Choose exactly one of --" + selectedApprovalOptions.join(", --") + ".");
  const state = await client.state(id);
  const runId = state.run?.runId;
  if (!runId) throw new Error("This conversation has no run.");
  if (!requestId && state.pending.length > 1) throw new Error("Use a request ID: " + state.pending.map((p) => p.approvalId).join(", "));
  const pending = requestId ? state.pending.find((item) => item.approvalId === requestId) : state.pending[0];
  if (!pending) {
    if (state.run?.status === "needs_human_input") return waitForRun(client, id, runId, flags, budget, dataDir);
    throw new Error("This approval is no longer pending.");
  }
  const [action] = selected;
  const body = action === "allow-once" ? { decision: "accept" } :
    action === "allow-session" ? { decision: "acceptForSession" } :
    action === "deny" ? { decision: "decline", text: value(flags, "deny") } :
    action === "choice" ? { choice: value(flags, "choice") } :
    action === "text" ? { text: value(flags, "text") } : { decision: "cancel" };
  await client.request(sessionPath(id) + "/requests/" + encodeURIComponent(pending.approvalId) + "/respond", "POST", body);
  if (flags.async) return receipt("submitted", 0, { sessionId: id, runId, requestId: pending.approvalId, ...linkFields(dataDir, id), ...outputState(flags) });
  return waitForRun(client, id, runId, flags, budget, dataDir);
}

const selectedApprovalOptions = ["allow-once", "allow-session", "deny [note]", "choice", "text", "cancel"];
