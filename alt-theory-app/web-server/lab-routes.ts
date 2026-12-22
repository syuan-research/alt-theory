/**
 * Express REST router for Alt Theory Lab (/api/lab).
 *
 * Exposes shared experiment storage (~/.alt-theory/experiments/) and
 * cross-profile session reading (Daily + Isolated) to both the Lab window
 * and external/internal agents.
 */

import express, { type Request, type Response } from "express";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { isPathInside } from "../core/path-verdict.js";
import { ExperimentService, PlanRevisionConflictError } from "./lab-store.js";
import { LabRunner } from "./lab-runner.js";
import type { LocalAgentFacade } from "./local-agent-facade.js";
import type { SessionService } from "./session-service.js";
import { parseProfileLink, ProfileBridge } from "./profile-bridge.js";
import { inspectNativeBranchHistory } from "./session-history-seed.js";
import { readSessionSystemPromptInfo } from "./system-prompt-store.js";
import type { LabProfileId, LabStartPoint } from "./lab-types.js";

export interface LabRoutesDeps {
  experiments: ExperimentService;
  profiles: ProfileBridge;
  runner?: LabRunner;
  facade?: LocalAgentFacade;
  sessions?: SessionService;
  getCatalog?: (profile?: LabProfileId) => Promise<{ models: unknown[]; roles: unknown[]; skills: unknown[] }> | { models: unknown[]; roles: unknown[]; skills: unknown[] };
}

function asProfileId(raw: unknown): LabProfileId | null {
  if (raw === "daily" || raw === "isolated") return raw;
  return null;
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof PlanRevisionConflictError) {
    res.status(409).json({
      error: error.message,
      code: error.code,
      expectedRevision: error.expectedRevision,
      current: error.current,
    });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  const status = /Unknown (experiment|material|start point)/i.test(message)
    ? 404
    : /Invalid /i.test(message)
      ? 400
      : 500;
  res.status(status).json({ error: message });
}

export function createLabRoutes(deps: LabRoutesDeps) {
  const router = express.Router();
  const { experiments, profiles, runner } = deps;

  router.get("/catalog", async (req: Request, res: Response) => {
    try {
      const profile = asProfileId(req.query.profile) ?? undefined;
      if (profile === "isolated") {
        // Query live Isolated server if online so models/roles/skills reflect Isolated.
        try {
          const live = await profiles.requestProfile<{
            models?: Array<{ provider: string; modelId: string; label?: string; thinkingLevels?: string[] }>;
            roles?: Array<{ slug: string; label?: string; name?: string }>;
            skills?: Array<{ name: string; source?: string; path?: string }>;
          }>("isolated", "/api/external/v1/describe?include=full", "GET");
          res.json({
            models: (live.models ?? []).map((m) => ({
              provider: m.provider,
              modelId: m.modelId,
              label: m.label || `${m.provider}/${m.modelId}`,
              thinkingLevels: m.thinkingLevels,
            })),
            roles: (live.roles ?? []).map((r) => ({ slug: r.slug, label: r.label || r.name || r.slug })),
            skills: (live.skills ?? []).map((s) => ({ name: s.name, source: s.source || "isolated", path: s.path || "" })),
          });
          return;
        } catch {
          // Offline: fall back to host catalog below.
        }
      }
      const catalog = deps.getCatalog ? await deps.getCatalog(profile) : { models: [], roles: [], skills: [] };
      res.json(catalog);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/profiles", (_req: Request, res: Response) => {
    try {
      res.json({ profiles: profiles.listProfiles() });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/profiles/sessions", (req: Request, res: Response) => {
    try {
      const profileParam = typeof req.query.profile === "string" ? req.query.profile : "all";
      const profile: LabProfileId | "all" =
        profileParam === "daily" || profileParam === "isolated" ? profileParam : "all";
      const q = typeof req.query.q === "string" ? req.query.q : undefined;
      const ref = typeof req.query.ref === "string" ? req.query.ref : undefined;
      const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
      const limit = Number.isFinite(limitRaw) ? limitRaw : undefined;
      const sessions = profiles.listSessions({ profile, q, ref, limit });
      res.json({ sessions });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/profiles/:profile/sessions/:sessionId", (req: Request, res: Response) => {
    try {
      const profile = asProfileId(req.params.profile);
      if (!profile) {
        res.status(400).json({ error: "Invalid profile; expected daily or isolated." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      const full = req.query.full === "1" || req.query.full === "true";
      const row = typeof req.query.row === "string" ? req.query.row : undefined;
      const countRaw = typeof req.query.count === "string" ? Number(req.query.count) : undefined;
      const count = Number.isFinite(countRaw) ? countRaw : undefined;
      const detail = profiles.readSession(profile, sessionId, { full, row, count });
      if (!detail) {
        res.status(404).json({ error: `Unknown session ${sessionId} in ${profile}.` });
        return;
      }
      res.json(detail);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/profiles/:profile/sessions/:sessionId/native-history", (req: Request, res: Response) => {
    try {
      const profile = asProfileId(req.params.profile);
      if (!profile) {
        res.status(400).json({ error: "Invalid profile; expected daily or isolated." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      const rowId = typeof req.query.rowId === "string" && req.query.rowId.trim() ? req.query.rowId.trim() : undefined;
      const mode = req.query.mode === "before_user" ? "before_user" : "after_row";
      const history = inspectNativeBranchHistory({
        sourceDataDir: profiles.dataDirFor(profile),
        sourceSessionId: sessionId,
        ...(rowId ? { rowId, mode } : {}),
      });
      res.json(history);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/profiles/:profile/sessions/:sessionId/system-prompts", (req: Request, res: Response) => {
    try {
      const profile = asProfileId(req.params.profile);
      if (!profile) {
        res.status(400).json({ error: "Invalid profile; expected daily or isolated." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      const info = readSessionSystemPromptInfo(profiles.dataDirFor(profile), sessionId, {
        entryId: typeof req.query.entryId === "string" ? req.query.entryId : undefined,
        rowId: typeof req.query.rowId === "string" ? req.query.rowId : undefined,
        runId: typeof req.query.runId === "string" ? req.query.runId : undefined,
      });
      if (!info) {
        res.status(404).json({ error: `Unknown session ${sessionId} in ${profile}.` });
        return;
      }
      res.json(info);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/parse-link", (req: Request, res: Response) => {
    const raw = typeof req.body?.link === "string" ? req.body.link : "";
    const parsed = parseProfileLink(raw);
    if (!parsed) {
      res.status(400).json({ error: "Unrecognized Alt Theory session link." });
      return;
    }
    res.json(parsed);
  });

  router.get("/experiments", (_req: Request, res: Response) => {
    try {
      res.json({ experiments: experiments.listExperiments() });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/experiments", (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        title?: string;
        description?: string;
        materials?: Array<{
          profile: LabProfileId;
          sessionId: string;
          title?: string;
          projectName?: string;
          note?: string;
        }>;
      };
      const enrichedMaterials = (body.materials ?? [])
        .filter((m) => asProfileId(m.profile) && typeof m.sessionId === "string" && m.sessionId.trim())
        .map((m) => {
          const read = profiles.readSession(m.profile, m.sessionId, { count: 1 });
          return {
            profile: m.profile,
            sessionId: m.sessionId.trim(),
            title: m.title || read?.title || m.sessionId.trim(),
            projectName: m.projectName || read?.summary?.workspacePrimaryDir || undefined,
            note: m.note,
          };
        });
      const detail = experiments.createExperiment({
        title: typeof body.title === "string" ? body.title : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        materials: enrichedMaterials,
      });
      res.status(201).json(detail);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/experiments/:expId", (req: Request, res: Response) => {
    try {
      const detail = experiments.getExperiment(String(req.params.expId));
      if (!detail) {
        res.status(404).json({ error: `Unknown experiment: ${req.params.expId}` });
        return;
      }
      res.json(detail);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.patch("/experiments/:expId", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as { title?: string; description?: string };
      const meta = await experiments.updateMeta(String(req.params.expId), {
        ...(typeof body.title === "string" ? { title: body.title } : {}),
        ...(typeof body.description === "string" ? { description: body.description } : {}),
      });
      res.json({ meta });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete("/experiments/:expId", async (req: Request, res: Response) => {
    try {
      const deleted = await experiments.deleteExperiment(String(req.params.expId));
      if (!deleted) {
        res.status(404).json({ error: `Unknown experiment: ${req.params.expId}` });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/experiments/:expId/materials", async (req: Request, res: Response) => {
    try {
      const rawItems = Array.isArray(req.body?.items)
        ? req.body.items
        : req.body?.sessionId
          ? [req.body]
          : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: "Provide at least one material item with profile and sessionId." });
        return;
      }
      const normalized = [];
      for (const item of rawItems) {
        let profile = asProfileId(item?.profile);
        let sessionId = typeof item?.sessionId === "string" ? item.sessionId.trim() : "";
        let rowId = typeof item?.rowId === "string" ? item.rowId.trim() : undefined;
        if (!profile && typeof item?.link === "string") {
          const parsed = parseProfileLink(item.link);
          if (parsed) {
            profile = parsed.profile;
            sessionId = parsed.sessionId;
            rowId = rowId || parsed.rowId;
          }
        }
        if (!profile || !sessionId) {
          res.status(400).json({ error: "Each material requires profile (daily|isolated) and sessionId." });
          return;
        }
        const read = profiles.readSession(profile, sessionId, { count: 1 });
        normalized.push({
          profile,
          sessionId,
          title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : read?.title || sessionId,
          projectName:
            typeof item.projectName === "string" && item.projectName.trim()
              ? item.projectName.trim()
              : read?.summary?.workspacePrimaryDir || undefined,
          note: typeof item.note === "string" ? item.note : undefined,
          ...(item.initialStartPoint
            ? { initialStartPoint: item.initialStartPoint }
            : rowId
              ? {
                  initialStartPoint: {
                    label: `Row ${rowId}`,
                    rowId,
                    mode: "after_row" as const,
                  },
                }
              : {}),
        });
      }
      const result = await experiments.addMaterials(String(req.params.expId), normalized);
      res.status(201).json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete("/experiments/:expId/materials/:materialId", async (req: Request, res: Response) => {
    try {
      const meta = await experiments.removeMaterial(String(req.params.expId), String(req.params.materialId));
      res.json({ meta });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/experiments/:expId/materials/:materialId/start-points", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Partial<LabStartPoint>;
      const mode = body.mode === "after_row" ? "after_row" : "before_user";
      const label =
        typeof body.label === "string" && body.label.trim()
          ? body.label.trim()
          : body.rowId
            ? `${mode === "before_user" ? "Retry" : "Continue"} @ ${body.rowId}`
            : "Start point";
      const result = await experiments.addStartPoint(
        String(req.params.expId),
        String(req.params.materialId),
        {
          label,
          mode,
          ...(typeof body.rowId === "string" && body.rowId.trim() ? { rowId: body.rowId.trim() } : {}),
          ...(typeof body.note === "string" ? { note: body.note } : {}),
          ...(body.derivedContext ? { derivedContext: body.derivedContext } : {}),
        },
      );
      res.status(201).json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.patch(
    "/experiments/:expId/materials/:materialId/start-points/:startPointId",
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Partial<LabStartPoint>;
        const patch: Partial<Omit<LabStartPoint, "id" | "createdAt">> = {};
        if (typeof body.label === "string") patch.label = body.label;
        if (body.mode === "before_user" || body.mode === "after_row") patch.mode = body.mode;
        if (body.rowId !== undefined) patch.rowId = body.rowId || undefined;
        if (body.note !== undefined) patch.note = body.note;
        if (body.derivedContext !== undefined) patch.derivedContext = body.derivedContext;
        const result = await experiments.updateStartPoint(
          String(req.params.expId),
          String(req.params.materialId),
          String(req.params.startPointId),
          patch,
        );
        res.json(result);
      } catch (error) {
        sendError(res, error);
      }
    },
  );

  router.delete(
    "/experiments/:expId/materials/:materialId/start-points/:startPointId",
    async (req: Request, res: Response) => {
      try {
        const meta = await experiments.removeStartPoint(
          String(req.params.expId),
          String(req.params.materialId),
          String(req.params.startPointId),
        );
        res.json({ meta });
      } catch (error) {
        sendError(res, error);
      }
    },
  );

  router.put("/experiments/:expId/plan", async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        expectedRevision?: number;
        base?: Record<string, unknown>;
        items?: unknown[];
      };
      const plan = await experiments.updatePlan(String(req.params.expId), {
        ...(typeof body.expectedRevision === "number" ? { expectedRevision: body.expectedRevision } : {}),
        ...(body.base && typeof body.base === "object" ? { base: body.base } : {}),
        ...(Array.isArray(body.items) ? { items: body.items as never } : {}),
      });
      res.json({ plan });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/experiments/:expId/status", (req: Request, res: Response) => {
    const expId = String(req.params.expId);
    res.json({ activeBatch: runner?.getActiveBatchForExperiment(expId) ?? null });
  });

  router.post("/experiments/:expId/run", async (req: Request, res: Response) => {
    try {
      if (!runner) {
        res.status(501).json({ error: "Lab runner is not configured on this server." });
        return;
      }
      const itemIds = Array.isArray(req.body?.itemIds)
        ? req.body.itemIds.filter((id: unknown): id is string => typeof id === "string")
        : undefined;
      const result = await runner.startBatch(String(req.params.expId), { itemIds });
      res.status(202).json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/experiments/:expId/stop", async (req: Request, res: Response) => {
    try {
      if (!runner) {
        res.status(501).json({ error: "Lab runner is not configured on this server." });
        return;
      }
      const attemptId = typeof req.body?.attemptId === "string" ? req.body.attemptId : undefined;
      const result = await runner.stopExperiment(String(req.params.expId), attemptId);
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/experiments/:expId/attempts/:attemptId/artifact", (req: Request, res: Response) => {
    try {
      const expId = String(req.params.expId);
      const attemptId = String(req.params.attemptId);
      const rel = typeof req.query.path === "string" ? req.query.path : "";
      if (!rel) {
        res.status(400).json({ error: "path query parameter is required." });
        return;
      }
      const attempts = experiments.readAttempts(expId);
      const attempt = attempts.find((a) => a.attemptId === attemptId);
      if (!attempt || !attempt.workspaceDir) {
        res.status(404).json({ error: "Attempt workspace not found." });
        return;
      }
      const baseDir = resolve(attempt.workspaceDir);
      const target = resolve(baseDir, rel);
      if (!isPathInside(target, baseDir) || !existsSync(target) || !statSync(target).isFile()) {
        res.status(404).json({ error: "Artifact not found." });
        return;
      }
      const ext = extname(target).toLowerCase();
      const mime: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
        ".svg": "image/svg+xml; charset=utf-8",
        ".md": "text/markdown; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
      };
      res.setHeader("Content-Type", mime[ext] || "application/octet-stream");
      res.setHeader("Content-Security-Policy", "sandbox allow-scripts");
      res.send(readFileSync(target));
    } catch (error) {
      sendError(res, error);
    }
  });

  // ─── Local Lab Right-Rail Chat Routes (same-origin local UI, no external Bearer token) ───
  router.post("/chat/sessions", async (req: Request, res: Response) => {
    try {
      if (!deps.facade) {
        res.status(501).json({ error: "Local session facade is not configured." });
        return;
      }
      const body = (req.body ?? {}) as {
        title?: string;
        settings?: { mode?: "work" | "read-only"; rolePresetSlug?: string };
      };
      const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 80) : undefined;
      const snapshot = await deps.facade.createSession(
        {
          mode: body.settings?.mode === "read-only" ? "read-only" : "work",
          ...(typeof body.settings?.rolePresetSlug === "string" && body.settings.rolePresetSlug
            ? { rolePresetSlug: body.settings.rolePresetSlug }
            : {}),
        },
        { client: "alt-theory-lab", listVisibility: "visible" },
        title,
      );
      deps.sessions?.enableLabTools(snapshot.sessionId);
      res.status(201).json({ sessionId: snapshot.sessionId });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/chat/sessions/:sessionId/activate", (req: Request, res: Response) => {
    try {
      const sessionId = String(req.params.sessionId || "");
      const enabled = deps.sessions ? deps.sessions.enableLabTools(sessionId) : false;
      res.json({ sessionId, labToolsEnabled: enabled });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/chat/sessions/:sessionId", (req: Request, res: Response) => {
    try {
      if (!deps.facade) {
        res.status(501).json({ error: "Local session facade is not configured." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      // Selecting a Daily conversation in the Lab right rail activates Lab tools on demand.
      deps.sessions?.enableLabTools(sessionId);
      const full = deps.facade.read(sessionId);
      const transcript = (full.transcript?.messages ?? []).map((m) => ({
        id: m.rowId ?? m.entryId ?? undefined,
        role: m.role,
        text: m.text,
        thinking: m.thinking,
        timestamp: m.timestamp,
      }));
      const pending = (full.pending ?? []).map((p) => ({
        requestId: p.approvalId,
        kind: p.kind,
        toolName: p.title,
        summary: p.message || p.title,
        options: p.options,
      }));
      res.json({
        sessionId,
        run: full.run,
        pending,
        transcript,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/chat/sessions/:sessionId/prompts", async (req: Request, res: Response) => {
    try {
      if (!deps.facade) {
        res.status(501).json({ error: "Local session facade is not configured." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      const text = typeof req.body?.text === "string" ? req.body.text : "";
      if (!text.trim()) {
        res.status(400).json({ error: "Enter a message." });
        return;
      }
      await deps.facade.open(sessionId);
      deps.sessions?.enableLabTools(sessionId);
      const result = await deps.facade.sendPrompt(sessionId, { text });
      res.status(202).json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/chat/sessions/:sessionId/interrupt", async (req: Request, res: Response) => {
    try {
      if (!deps.facade) {
        res.status(501).json({ error: "Local session facade is not configured." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      await deps.facade.open(sessionId);
      const stopped = await deps.facade.interrupt(sessionId);
      res.json({ stopped });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/chat/sessions/:sessionId/requests/:requestId/respond", async (req: Request, res: Response) => {
    try {
      if (!deps.facade) {
        res.status(501).json({ error: "Local session facade is not configured." });
        return;
      }
      const sessionId = String(req.params.sessionId || "");
      const requestId = String(req.params.requestId || "");
      const rawDecision = typeof req.body?.decision === "string" ? req.body.decision : "";
      const mappedDecision =
        rawDecision === "allow" ? "accept" : rawDecision === "deny" ? "decline" : rawDecision;
      await deps.facade.open(sessionId);
      deps.facade.respond(sessionId, requestId, { ...req.body, decision: mappedDecision });
      res.status(204).end();
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
