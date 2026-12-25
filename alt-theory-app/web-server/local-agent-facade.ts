import {
  APPROVAL_ALLOW_ONCE,
  APPROVAL_ALLOW_SESSION,
  APPROVAL_DENY,
} from "../core/security-extension.js";
import { buildOutgoingPrompt } from "../shared/outgoing-prompt.js";
import { pageBefore, transcriptWindow } from "../frontend/src/lib/transcriptWindow.js";
import { TRANSCRIPT_PAGE_MAX, TRANSCRIPT_TAIL_ROWS } from "./limits.js";
import { readAgentHistory, readSessionSummary, readVisibleTranscript } from "./session-store.js";
import { readConversationRows, type ReadOptions } from "./history-reading.js";
import { adoptStagedAttachments, isStagedAttachment } from "./attachment-staging.js";
import type { ApprovalResponse } from "./approval-bridge.js";
import type { ExternalOrigin } from "./session-records.js";
import type {
  SessionCreationMetadata,
  SessionSelectors,
  SessionService,
  SessionServiceEvent,
} from "./session-service.js";
import type { NewConversationSettings } from "./websocket-protocol.js";
import type { SystemPromptQuery } from "./system-prompt-store.js";
import type { SessionSeedHistory } from "./session-history-seed.js";

type PromptInput = {
  text: string;
  attachments?: string[];
  skill?: string;
  interactionMode?: "interactive" | "policy-bounded";
  expectedTurnId?: string;
};

export class AgentRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function createLocalAgentFacade(args: {
  dataDir: string;
  sessions: SessionService;
  defaults: () => SessionSelectors;
  creationFrom: (draft: NewConversationSettings) => {
    selectors: SessionSelectors;
    metadata: SessionCreationMetadata;
  };
}) {
  const { sessions } = args;

  const preparePrompt = (sessionId: string, text: string, attachments?: string[]) =>
    adoptStagedAttachments(args.dataDir, sessionId, text, attachments);

  async function createSession(
    draft: NewConversationSettings = {},
    externalOrigin?: ExternalOrigin,
    title?: string,
    seedHistory?: SessionSeedHistory,
  ) {
    const { selectors, metadata } = args.creationFrom(draft);
    return sessions.createSession(selectors, {
      ...metadata,
      externalOrigin,
      createdViaExternal: true,
      ...(title ? { title } : {}),
      ...(seedHistory ? { seedHistory } : {}),
    });
  }

  const open = (sessionId: string) => sessions.openSession(sessionId, args.defaults());

  const run = sessions.getAgentRun.bind(sessions);

  function current(sessionId: string) {
    const snapshot = sessions.getSnapshot(sessionId);
    const skills = sessions.getManifest(sessionId).skills?.map(({ name, source }) => ({
      name, source,
    })) ?? [];
    const pending = sessions.listPendingApprovals()
      .filter((request) => request.sessionId === sessionId)
      .map((request) => ({ ...request, responseCapability: "live" as const }));
    return { snapshot, skills, run: run(sessionId), pending };
  }

  function read(sessionId: string) {
    if (!sessions.isLoaded(sessionId)) {
      const history = readAgentHistory(args.dataDir, sessionId);
      if (!history) throw new AgentRequestError(404, "SESSION_NOT_FOUND", "Unknown conversation.");
      return {
        snapshot: history.snapshot, skills: history.skills,
        run: run(sessionId), pending: [], live: null,
        transcript: transcriptWindow(history.messages, TRANSCRIPT_TAIL_ROWS),
      };
    }
    return {
      ...current(sessionId),
      transcript: sessions.getTranscriptWindow(sessionId),
      live: sessions.getLiveRun(sessionId),
    };
  }

  async function sendPrompt(sessionId: string, input: PromptInput) {
    const running = sessions.isRunning(sessionId);
    const active = running ? run(sessionId) : null;
    if (input.expectedTurnId !== undefined &&
      (!active || active.status !== "accepted" || active.turnId !== input.expectedTurnId)) {
      throw new AgentRequestError(409, "TURN_MISMATCH", "The selected turn is no longer running.");
    }
    if (running && (active?.status !== "accepted" || input.skill || input.interactionMode === "policy-bounded")) {
      throw new AgentRequestError(409, "SESSION_BUSY", "Wait for this turn to finish before sending this request.");
    }
    if (input.attachments?.some((path) => !isStagedAttachment(args.dataDir, path))) {
      throw new AgentRequestError(400, "INVALID_ATTACHMENT", "Upload attachments before sending them.");
    }
    const message = buildOutgoingPrompt(input.text, input.attachments ?? []);
    const { text, attachments } = preparePrompt(sessionId, message, input.attachments);
    if (running) {
      const delivery = input.expectedTurnId === undefined ? "followUp" : "steer";
      await sessions.queuePrompt(sessionId, text, attachments, delivery);
      return {
        sessionId,
        delivery: delivery === "steer" ? "steering" : "queued",
        afterRunId: active?.runId,
      };
    }
    const policyBounded = input.interactionMode === "policy-bounded";
    const handle = input.skill
      ? sessions.invokeSkill(sessionId, input.skill, text, { attachments, policyBounded, questionChannel: false })
      : sessions.runPrompt(sessionId, text, attachments, undefined, policyBounded, undefined, false);
    void handle.completion.catch(() => {
      // The service publishes and records the terminal result even without a client.
    });
    return { ...handle.ids, delivery: "started" as const };
  }

  function respond(sessionId: string, requestId: string, response: Record<string, unknown>) {
    const request = sessions.listPendingApprovals().find((entry) =>
      entry.sessionId === sessionId && entry.approvalId === requestId);
    if (!request) throw new AgentRequestError(409, "REQUEST_CLOSED", "This request is no longer waiting.");

    let reply: ApprovalResponse;
    if (response.decision === "cancel") {
      reply = request.kind === "confirm" ? { accept: false }
        : request.kind === "select" ? { choice: null } : { text: null };
    } else if (request.kind === "confirm") {
      if (response.decision === "accept" || response.decision === "decline") {
        reply = { accept: response.decision === "accept" };
      } else if (typeof response.accept === "boolean") {
        reply = { accept: response.accept };
      } else {
        throw new AgentRequestError(400, "INVALID_ANSWER", "Choose whether to allow this request.");
      }
    } else if (request.kind === "select") {
      const choices = { accept: APPROVAL_ALLOW_ONCE, acceptForSession: APPROVAL_ALLOW_SESSION, decline: APPROVAL_DENY };
      const decision = response.decision as keyof typeof choices;
      const choice = response.choice ?? (Object.hasOwn(choices, decision) ? choices[decision] : undefined);
      if (typeof choice !== "string" || !request.options?.includes(choice)) {
        throw new AgentRequestError(400, "INVALID_ANSWER", "Choose one of the options in this request.");
      }
      const note = response.text ?? response.note;
      reply = { choice, ...(choice === APPROVAL_DENY && typeof note === "string" ? { text: note } : {}) };
    } else {
      if (typeof response.text !== "string") {
        throw new AgentRequestError(400, "INVALID_ANSWER", "Enter an answer for this request.");
      }
      reply = { text: response.text };
    }
    if (!sessions.respondApproval(sessionId, requestId, reply)) {
      throw new AgentRequestError(409, "REQUEST_CLOSED", "This request is no longer waiting.");
    }
  }

  async function interrupt(sessionId: string, runId?: string) {
    const active = run(sessionId);
    if (!sessions.isRunning(sessionId)) return false;
    if (runId !== undefined && (active?.runId !== runId || active.status !== "accepted")) {
      throw new AgentRequestError(409, "RUN_MISMATCH", "The selected run is no longer active.");
    }
    await sessions.abort(sessionId, "Stopped from a local Agent client", "user_abort");
    return true;
  }

  return {
    createSession, preparePrompt, open, run, read, current, sendPrompt, respond, interrupt,
    reading(sessionId: string, options: ReadOptions) {
      const loaded = sessions.isLoaded(sessionId);
      const history = loaded ? null : readAgentHistory(args.dataDir, sessionId);
      if (!loaded && !history) throw new AgentRequestError(404, "SESSION_NOT_FOUND", "Unknown conversation.");
      const snapshot = loaded ? sessions.getSnapshot(sessionId) : history!.snapshot;
      const rows = loaded ? sessions.getTranscript(sessionId) : history!.messages;
      const live = loaded && !options.before && !options.row ? sessions.getLiveRun(sessionId) : null;
      return {
        snapshot, run: run(sessionId),
        summary: readSessionSummary(args.dataDir, sessionId, false),
        view: readConversationRows(args.dataDir, sessionId, options, rows),
        live: live ? {
          text: live.events.map((event) => event.type === "assistant_delta" ? event.payload.text : "").join(""),
          ...(options.thinking ? {
            thinking: live.events.map((event) => event.type === "thinking_delta" ? event.payload.text : "").join(""),
          } : {}),
        } : null,
      };
    },
    timeline(sessionId: string, before?: string, limit = TRANSCRIPT_PAGE_MAX) {
      if (sessions.isLoaded(sessionId)) return before
        ? sessions.getTranscriptPage(sessionId, before, limit)
        : sessions.getTranscriptWindow(sessionId);
      const messages = readVisibleTranscript(args.dataDir, sessionId);
      return before ? pageBefore(messages, before, Math.min(limit, TRANSCRIPT_PAGE_MAX))
        : transcriptWindow(messages, TRANSCRIPT_TAIL_ROWS);
    },
    subscribe: (sessionId: string, listener: (event: SessionServiceEvent) => void) =>
      sessions.attach(sessionId, listener),
    setModel: sessions.setSessionModel.bind(sessions),
    setThinking: sessions.setSessionThinking.bind(sessions),
    setDomain: sessions.setKbDomain.bind(sessions),
    setWorkspace: sessions.setSessionWorkspace.bind(sessions),
    setAssets: sessions.switchAssetSelectors.bind(sessions),
    async reloadSkills(sessionId: string) {
      await sessions.reloadSessionSkills(sessionId);
      return current(sessionId);
    },
    systemPrompts(sessionId: string, query: SystemPromptQuery = {}) {
      const info = sessions.systemPromptInfo(sessionId, query);
      if (!info) throw new AgentRequestError(404, "SESSION_NOT_FOUND", "Unknown conversation.");
      return info;
    },
    setListVisibility(sessionId: string, listVisibility: "visible" | "background") {
      const snapshot = sessions.setSessionListed(sessionId, listVisibility === "visible");
      sessions.listChanged(sessionId);
      return snapshot;
    },
    async setPermission(sessionId: string, permission: "read-only" | "ask" | "smart" | "strict" | "full") {
      if (permission === "read-only") return sessions.switchMode(sessionId, "read-only");
      if (permission !== "full") await sessions.setFullAccess(sessionId, false);
      await sessions.switchMode(sessionId, "work");
      const snapshot = await sessions.setSmartApproval(sessionId, permission === "strict" ? "strict" : permission === "smart");
      return permission === "full" ? sessions.setFullAccess(sessionId, true) : snapshot;
    },
  };
}

export type LocalAgentFacade = ReturnType<typeof createLocalAgentFacade>;
