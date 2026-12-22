import { Router, type Request, type RequestHandler, type Response } from "express";
import { stageAttachment } from "./attachment-staging.js";
import type { ownLocalAgentInstance } from "./instance-discovery.js";
import { AgentRequestError, type LocalAgentFacade } from "./local-agent-facade.js";
import type { ExternalOrigin, SessionModelOverride } from "./session-records.js";
import type { SessionSummary } from "./session-store.js";
import { THINKING_LEVEL_ORDER } from "./thinking-level.js";
import type { NewConversationSettings } from "./websocket-protocol.js";
import type { HistoryQuery } from "./local-history-index.js";
import type { LocalHistory } from "./local-history.js";
import { isHistorySource } from "./history-ref.js";

function invalid(message: string): never {
  throw new AgentRequestError(400, "INVALID_REQUEST", message);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Expected a JSON object.");
  return value as Record<string, unknown>;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) invalid(name + " is required.");
  return value;
}

function optionalText(value: unknown, name: string): string | undefined {
  return value === undefined ? undefined : text(value, name);
}

function thinking(value: unknown) {
  const level = THINKING_LEVEL_ORDER.find((candidate) => candidate === value);
  if (!level) invalid("Unknown thinking level.");
  return level;
}

function model(value: unknown): SessionModelOverride | null {
  if (value === null) return null;
  const { provider, modelId, thinkingLevel } = object(value);
  return {
    provider: text(provider, "provider"),
    modelId: text(modelId, "modelId"),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel: thinking(thinkingLevel) }),
  };
}

function nullableText(value: unknown, name: string): string | null {
  return value === null ? null : text(value, name);
}

function stringList(value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    invalid(name + " must be a list of non-empty strings.");
  }
  return value as string[];
}

function selectors(value: Record<string, unknown>) {
  return {
    ...(value.rolePresetSlug === undefined ? {} : { rolePresetSlug: nullableText(value.rolePresetSlug, "rolePresetSlug") }),
    ...(value.soulSlug === undefined ? {} : { soulSlug: nullableText(value.soulSlug, "soulSlug") }),
    ...(value.customInstructionRef === undefined ? {} : { customInstructionRef: nullableText(value.customInstructionRef, "customInstructionRef") }),
  };
}

function draft(value: unknown): NewConversationSettings {
  if (value === undefined) return {};
  const body = object(value);
  const { fullAccess, smartApproval, mode } = body;
  if (fullAccess !== undefined && typeof fullAccess !== "boolean") invalid("fullAccess must be a boolean.");
  if (smartApproval !== undefined && typeof smartApproval !== "boolean" && smartApproval !== "strict") {
    invalid("Invalid smartApproval value.");
  }
  if (mode !== undefined && mode !== "read-only" && mode !== "work") invalid("Invalid conversation mode.");
  if (body.noSkills !== undefined && typeof body.noSkills !== "boolean") invalid("noSkills must be a boolean.");
  if (body.scopedAuto !== undefined && typeof body.scopedAuto !== "boolean") invalid("scopedAuto must be a boolean.");
  if (body.allowInstalls !== undefined && typeof body.allowInstalls !== "boolean") invalid("allowInstalls must be a boolean.");
  const skillDirs = stringList(body.skillDirs, "skillDirs");
  const excludeSkills = stringList(body.excludeSkills, "excludeSkills");
  const onlySkills = stringList(body.onlySkills, "onlySkills");
  const extraWritableDirs = stringList(body.extraWritableDirs, "extraWritableDirs");
  return {
    ...selectors(body),
    mode: mode as NewConversationSettings["mode"],
    fullAccess: fullAccess as NewConversationSettings["fullAccess"],
    smartApproval: smartApproval as NewConversationSettings["smartApproval"],
    ...(body.scopedAuto === undefined ? {} : { scopedAuto: body.scopedAuto === true }),
    ...(body.allowInstalls === undefined ? {} : { allowInstalls: body.allowInstalls === true }),
    ...(extraWritableDirs ? { extraWritableDirs } : {}),
    kbDomain: optionalText(body.kbDomain, "kbDomain"),
    ...(body.roleFile === undefined ? {} : { roleFile: text(body.roleFile, "roleFile") }),
    ...(body.appContextFile === undefined ? {} : { appContextFile: text(body.appContextFile, "appContextFile") }),
    ...(skillDirs ? { skillDirs } : {}),
    ...(excludeSkills ? { excludeSkills } : {}),
    ...(onlySkills ? { onlySkills } : {}),
    ...(body.noSkills === undefined ? {} : { noSkills: body.noSkills === true }),
    workspacePrimaryDir: body.workspacePrimaryDir === undefined ? undefined : nullableText(body.workspacePrimaryDir, "workspacePrimaryDir"),
    ...(body.modelOverride === undefined ? {} : { modelOverride: model(body.modelOverride) }),
  };
}

function conversationTitle(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") invalid("title must be a string.");
  const title = value.trim().replace(/\s+/g, " ");
  if (!title) invalid("title must not be empty.");
  if (title.length > 80) invalid("Keep title within 80 characters.");
  return title;
}

function origin(value: unknown): ExternalOrigin {
  const body = value === undefined ? {} : object(value);
  const client = body.client === undefined ? "local-client" : text(body.client, "client").trim();
  const listVisibility = body.listVisibility ?? "visible";
  const externalRef = optionalText(body.externalRef, "externalRef");
  if (listVisibility !== "visible" && listVisibility !== "background") invalid("Invalid list visibility.");
  if (client.length > 80 || (externalRef?.length ?? 0) > 2048) invalid("The origin label or reference is too long.");
  return { client, listVisibility, externalRef };
}

function prompt(value: unknown) {
  const body = object(value);
  const { attachments, interactionMode } = body;
  if (attachments !== undefined && (!Array.isArray(attachments) || attachments.some((item) => typeof item !== "string"))) {
    invalid("attachments must contain upload handles.");
  }
  const staged = attachments as string[] | undefined;
  if (interactionMode !== undefined && interactionMode !== "interactive" && interactionMode !== "policy-bounded") {
    invalid("Unknown interaction mode.");
  }
  const skill = optionalText(body.skill, "skill");
  const message = body.text === undefined ? "" : body.text;
  if (typeof message !== "string" || (!message.trim() && !skill && !staged?.length)) {
    invalid("Enter a message, choose a Skill, or attach a file.");
  }
  return {
    text: message,
    skill,
    attachments: staged,
    interactionMode: interactionMode as "interactive" | "policy-bounded" | undefined,
    expectedTurnId: optionalText(body.expectedTurnId, "expectedTurnId"),
  };
}

function sendError(res: Response, error: unknown) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof AgentRequestError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  // Native request handlers may reject settings (e.g. an unknown model or role).
  const message = error instanceof Error ? error.message : String(error);
  res.status(400).json({ error: message, code: "REQUEST_REFUSED" });
}

export type ExternalDescribeInclude =
  | "minimal"
  | "all"
  | "roles"
  | "kb"
  | "souls"
  | "instructions"
  | "skills"
  | "prompts"
  | "projectSkills"
  | "steer"
  | "reviewer";

const DESCRIBE_INCLUDE_TOKENS = new Set<ExternalDescribeInclude>([
  "minimal",
  "all",
  "roles",
  "kb",
  "souls",
  "instructions",
  "skills",
  "prompts",
  "projectSkills",
  "steer",
  "reviewer",
]);

function parseDescribeInclude(value: unknown): ReadonlySet<ExternalDescribeInclude> | undefined {
  if (value === undefined) return undefined;
  const raw = text(value, "include");
  const tokens = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!tokens.length) invalid("include must name at least one section or minimal.");
  const result = new Set<ExternalDescribeInclude>();
  for (const token of tokens) {
    if (!DESCRIBE_INCLUDE_TOKENS.has(token as ExternalDescribeInclude)) {
      invalid(`Unknown include section: ${token}.`);
    }
    result.add(token as ExternalDescribeInclude);
  }
  return result;
}

function optionalBoolFlag(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  invalid(`${name} must be true or false.`);
}

function readingOptions(req: Request) {
  const count = req.query.count === undefined ? undefined : Number(req.query.count);
  if (count !== undefined && (!Number.isInteger(count) || count < 0 || count > 200)) invalid("Use a count between 0 and 200.");
  return {
    count,
    row: optionalText(req.query.row, "row"), before: optionalText(req.query.before, "before"),
    after: optionalText(req.query.after, "after"), from: optionalText(req.query.from, "from"), to: optionalText(req.query.to, "to"),
    full: optionalBoolFlag(req.query.full, "full"), all: optionalBoolFlag(req.query.all, "all"),
    thinking: optionalBoolFlag(req.query.thinking, "thinking"), tools: optionalBoolFlag(req.query.tools, "tools"),
    toolInput: optionalBoolFlag(req.query.toolInput, "toolInput"), toolOutput: optionalBoolFlag(req.query.toolOutput, "toolOutput"),
    export: optionalBoolFlag(req.query.export, "export"),
  };
}

export function externalAgentRoutes(args: {
  facade: LocalAgentFacade;
  history: LocalHistory;
  canReadHistory: (req: Request, id: string) => boolean;
  instance: ReturnType<typeof ownLocalAgentInstance>;
  shutdownHeadless?: () => Promise<void>;
  describe: (workspaceDir?: string, include?: ReadonlySet<ExternalDescribeInclude>) => unknown;
  projectDirectory: (projectId: string) => string;
  listSessions: (req: Request) => SessionSummary[];
  dataDir: string;
  upload: RequestHandler;
  sessionAccess: (req: Request, res: Response, id: string) => boolean;
}) {
  const { facade } = args;
  const routes = Router();
  routes.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (!args.instance.isLocal(req)) {
      res.status(403).json({ error: "The Agent API is available on this machine." });
      return;
    }
    if (!args.instance.authenticate(req)) {
      res.setHeader("WWW-Authenticate", "Bearer");
      res.status(401).json({ error: "A valid local Agent bearer token is required." });
      return;
    }
    next();
  });

  const raw = (handler: (req: Request, res: Response) => unknown): RequestHandler => async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      sendError(res, error);
    }
  };

  type SessionHandler = (id: string, req: Request, res: Response) => unknown;
  const accessible = (handler: SessionHandler) => raw((req, res) => {
    const id = String(req.params.sessionId);
    if (!args.sessionAccess(req, res, id)) return;
    return handler(id, req, res);
  });
  const session = (handler: SessionHandler) => accessible(async (id, req, res) => {
    await facade.open(id);
    if (res.destroyed) return;
    await handler(id, req, res);
  });

  function projectDirectory(value: Record<string, unknown>) {
    const projectId = optionalText(value.projectId, "projectId");
    if (projectId === undefined) return undefined;
    if (value.workspacePrimaryDir !== undefined || value.workspaceDir !== undefined) {
      invalid("Choose a projectId or a custom directory.");
    }
    return args.projectDirectory(projectId);
  }

  routes.post("/shutdown", raw((_req, res) => {
    const shutdown = args.shutdownHeadless;
    if (!shutdown) throw new AgentRequestError(403, "DESKTOP_INSTANCE", "Close the desktop app from its window.");
    res.once("finish", () => {
      void shutdown().catch((error) => console.error("Headless shutdown failed", error));
    });
    res.status(202).json({ status: "stopping" });
  }));
  routes.get("/describe", raw((req, res) =>
    res.json(
      args.describe(
        projectDirectory(req.query) ?? optionalText(req.query.workspaceDir, "workspaceDir"),
        parseDescribeInclude(req.query.include),
      ),
    )));
  routes.post("/history/search", raw(async (req, res) => {
    const body = object(req.body);
    const query = typeof body.query === "string" ? body.query.trim() : "";
    if (query.length > 256) invalid("Keep the search within 256 characters.");
    if (!Array.isArray(body.sources) || !body.sources.every((source) => typeof source === "string" && isHistorySource(source))) {
      invalid("Choose valid history sources.");
    }
    const sources = body.sources as HistoryQuery["sources"];
    const role = body.role === "user" || body.role === "assistant" ? body.role : undefined;
    if (body.role !== undefined && role === undefined) invalid("Choose user or assistant.");
    const sessionIds = body.sessionIds;
    if (sessionIds !== undefined && (!Array.isArray(sessionIds) || sessionIds.some((id) => typeof id !== "string"))) {
      invalid("sessionIds must contain conversation IDs.");
    }
    const selected = Array.isArray(sessionIds) ? new Set(sessionIds as string[]) : undefined;
    const limit = Number(body.limit ?? 20);
    const offset = Number(body.offset ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) {
      invalid("Use a limit from 1 to 200 and a nonnegative offset.");
    }
    const date = (value: unknown, name: string) => {
      if (value === undefined) return undefined;
      if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) invalid(name + " must be an ISO date.");
      return new Date(value).toISOString();
    };
    const nativeIds = sources.includes("alt-theory") ? args.listSessions(req)
      .filter((session) => (!selected || selected.has(session.sessionId)) && args.canReadHistory(req, session.sessionId))
      .map((session) => session.sessionId) : undefined;
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const found = await args.history.search({
      query, sources, role, limit, offset, nativeIds,
      sessionIds: selected ? [...selected] : undefined,
      projectDir: optionalText(body.projectDir, "projectDir"),
      since: date(body.since, "since"), until: date(body.until, "until"),
    }, { signal: controller.signal, wait: body.wait === true });
    if (!res.destroyed) res.json(found);
  }));
  routes.get("/history/:source/:sessionId", raw(async (req, res) => {
    const source = String(req.params.source);
    const sessionId = String(req.params.sessionId);
    if (!isHistorySource(source)) invalid("Unknown history source.");
    if (source === "alt-theory" && !args.sessionAccess(req, res, sessionId)) return;
    const options = readingOptions(req);
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const reading = await args.history.read({ source, sessionId }, options, controller.signal);
    if (!res.destroyed) res.json(reading);
  }));
  routes.get("/sessions", raw((req, res) => {
    const client = optionalText(req.query.client, "client");
    const externalRef = optionalText(req.query.externalRef, "externalRef");
    const listVisibility = optionalText(req.query.listVisibility, "listVisibility");
    if (listVisibility !== undefined && listVisibility !== "visible" && listVisibility !== "background") {
      invalid("Invalid list visibility.");
    }
    const limit = req.query.limit === undefined ? undefined : Number(req.query.limit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
      invalid("Use a limit between 1 and 200.");
    }
    let sessions = args.listSessions(req).filter((item) => {
      if (client !== undefined && item.externalOrigin?.client !== client) return false;
      if (externalRef !== undefined && item.externalOrigin?.externalRef !== externalRef) return false;
      if (listVisibility !== undefined && item.externalOrigin?.listVisibility !== listVisibility) return false;
      return true;
    });
    if (limit !== undefined) sessions = sessions.slice(0, limit);
    res.json({ sessions });
  }));
  routes.post("/attachments", args.upload, raw(async (req, res) => {
    if (!req.file) invalid("file is required.");
    const staged = await stageAttachment(args.dataDir, req.file.originalname, req.file.buffer);
    res.status(201).json({ attachment: staged.path });
  }));
  routes.post("/sessions", raw(async (req, res) => {
    const body = object(req.body);
    const externalOrigin = origin(body.externalOrigin);
    const title = conversationTitle(body.title);
    const settings = body.settings === undefined ? {} : object(body.settings);
    const projectDir = projectDirectory(settings);
    let seedHistory: { entries: Array<Record<string, unknown>>; promptCacheFamilyId?: string } | undefined;
    if (body.seedHistory !== undefined) {
      const rawSeed = object(body.seedHistory);
      if (!Array.isArray(rawSeed.entries) || rawSeed.entries.some((item) => !item || typeof item !== "object")) {
        invalid("seedHistory.entries must be an array of history entry objects.");
      }
      seedHistory = {
        entries: rawSeed.entries as Array<Record<string, unknown>>,
        ...(typeof rawSeed.promptCacheFamilyId === "string" ? { promptCacheFamilyId: rawSeed.promptCacheFamilyId } : {}),
      };
    }
    const snapshot = await facade.createSession({
      ...draft(settings),
      ...(projectDir === undefined ? {} : { workspacePrimaryDir: projectDir }),
    }, externalOrigin, title, seedHistory);
    const includeSkills = optionalBoolFlag(req.query.includeSkills, "includeSkills") ?? true;
    const state = facade.current(snapshot.sessionId);
    const payload = includeSkills
      ? state
      : { snapshot: state.snapshot, run: state.run, pending: state.pending };
    res.status(201).json({
      sessionId: snapshot.sessionId, externalOrigin, ...(title ? { title } : {}), ...payload,
    });
  }));
  routes.get("/sessions/:sessionId", accessible((id, req, res) => {
    const tail = req.query.tail === undefined ? undefined : Number(req.query.tail);
    if (tail !== undefined && (!Number.isInteger(tail) || tail < 1 || tail > 200)) {
      invalid("Use a tail between 1 and 200.");
    }
    const includeSkills = optionalBoolFlag(req.query.includeSkills, "includeSkills") ?? true;
    const includeLive = optionalBoolFlag(req.query.includeLive, "includeLive") ?? true;
    const full = facade.read(id);
    const messages = full.transcript.messages;
    const transcript =
      tail !== undefined && messages.length > tail
        ? {
            ...full.transcript,
            messages: messages.slice(-tail),
            hasMore: true,
          }
        : full.transcript;
    res.json({
      snapshot: full.snapshot,
      ...(includeSkills ? { skills: full.skills } : {}),
      run: full.run,
      pending: full.pending,
      transcript,
      ...(includeLive ? { live: full.live } : {}),
    });
  }));
  routes.get("/sessions/:sessionId/reading", accessible((id, req, res) => {
    res.json(facade.reading(id, readingOptions(req)));
  }));
  routes.get("/sessions/:sessionId/timeline", accessible((id, req, res) => {
    const before = optionalText(req.query.before, "before");
    const limit = req.query.limit === undefined ? undefined : Number(req.query.limit);
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) invalid("Use a limit between 1 and 200.");
    const page = facade.timeline(id, before, limit);
    if (!page) throw new AgentRequestError(404, "CURSOR_NOT_FOUND", "Read the latest transcript window again.");
    res.json(page);
  }));
  routes.post("/sessions/:sessionId/prompts", session(async (id, req, res) => {
    res.status(202).json(await facade.sendPrompt(id, prompt(req.body)));
  }));
  routes.post("/sessions/:sessionId/reload", session(async (id, _req, res) => {
    res.json(await facade.reloadSkills(id));
  }));
  routes.get("/sessions/:sessionId/system-prompts", accessible((id, req, res) => {
    res.json(facade.systemPrompts(id, {
      entryId: optionalText(req.query.entryId, "entryId"),
      rowId: optionalText(req.query.rowId, "rowId"),
      runId: optionalText(req.query.runId, "runId"),
    }));
  }));
  routes.get("/sessions/:sessionId/runs/:runId", accessible((id, req, res) => {
    if (req.query.include !== undefined && req.query.include !== "result") invalid("Use include=result.");
    const run = facade.run(id, String(req.params.runId), req.query.include === "result");
    if (!run) throw new AgentRequestError(404, "RUN_NOT_FOUND", "Unknown run.");
    res.json(run);
  }));
  routes.post("/sessions/:sessionId/interrupt", session(async (id, req, res) => {
    const runId = optionalText(req.body?.runId, "runId");
    res.json({ stopped: await facade.interrupt(id, runId) });
  }));
  routes.post("/sessions/:sessionId/requests/:requestId/respond", session((id, req, res) => {
    facade.respond(id, String(req.params.requestId), object(req.body));
    res.status(204).end();
  }));
  routes.patch("/sessions/:sessionId/config", session(async (id, req, res) => {
    const body = object(req.body);
    switch (body.kind) {
      case "thinking":
        await facade.setThinking(id, thinking(body.thinkingLevel));
        break;
      case "model":
        await facade.setModel(id, model(body.modelOverride));
        break;
      case "permission": {
        const value = body.permission;
        if (value !== "read-only" && value !== "ask" && value !== "smart" && value !== "strict" && value !== "full") {
          invalid("Unknown permission mode.");
        }
        await facade.setPermission(id, value);
        break;
      }
      case "knowledge":
        await facade.setDomain(id, text(body.kbDomain, "kbDomain"));
        break;
      case "assets":
        await facade.setAssets(id, selectors(body));
        break;
      case "workspace": {
        const primaryDir = projectDirectory(body) ?? nullableText(body.workspacePrimaryDir, "workspacePrimaryDir");
        await facade.setWorkspace(id, primaryDir);
        break;
      }
      case "visibility": {
        const value = body.listVisibility;
        if (value !== "visible" && value !== "background") invalid("Invalid list visibility.");
        facade.setListVisibility(id, value);
        break;
      }
      default:
        invalid("Choose a configuration change.");
    }
    res.json(facade.current(id));
  }));

  routes.get("/sessions/:sessionId/events", session((id, _req, res) => {
    const initial = facade.read(id);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("X-Accel-Buffering", "no");
    const send = (event: string, data: unknown) => {
      if (res.destroyed) return;
      if (res.writableLength > 4 * 1024 * 1024) {
        // A client that falls behind reconnects for a fresh snapshot.
        res.destroy();
        return;
      }
      res.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
    };
    let lastHumanRun = initial.run?.humanInput ? initial.run.runId : undefined;
    let lastStartedRun = initial.run?.status === "accepted" ? initial.run.runId : undefined;
    const detach = facade.subscribe(id, (event) => {
      if (event.type === "session_metadata") {
        send("configuration", facade.current(id));
        return;
      }
      if (event.type === "approval_requested") {
        send("approval_required", { ...event.payload, responseCapability: "live" });
        return;
      }
      if (event.type === "session_updated") {
        const run = facade.run(id);
        if (run?.humanInput && run.runId !== lastHumanRun) {
          lastHumanRun = run.runId;
          send("needs_human_input", { sessionId: id, ...run });
        }
      }
      if (event.type === "run_phase" && event.payload.phase === "connecting") {
        const run = facade.run(id);
        if (run?.status === "accepted" && run.runId !== lastStartedRun) {
          lastStartedRun = run.runId;
          send("run_started", { sessionId: id, ...run });
        }
      }
      const terminal = event.type === "run_completed" || event.type === "run_failed";
      const run = terminal ? facade.run(id, event.payload.runId) : null;
      const eventName = run?.status === "interrupted" || run?.status === "needs_human_input"
        ? "run_interrupted" : event.type;
      send(eventName, terminal ? { ...event.payload, run, turnOutcome: run?.turnOutcome } : event.payload);
    });
    const heartbeat = setInterval(() => {
      if (!res.destroyed && res.writableLength === 0) res.write(": keepalive\n\n");
    }, 15_000);
    res.once("close", () => {
      clearInterval(heartbeat);
      detach();
    });
    send("session", initial);
  }));

  return routes;
}
