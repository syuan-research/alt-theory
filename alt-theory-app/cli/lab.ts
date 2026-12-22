/**
 * CLI commands for Alt Theory Lab:
 *   - alt-theory exp list|create|show|add|read
 *   - alt-theory lab [expId]
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { value, type Flags } from "./args.js";
import { receipt, type Receipt } from "./collaboration.js";
import { openDesktop } from "./desktop.js";
import { ExperimentService } from "../web-server/lab-store.js";
import { parseProfileLink, ProfileBridge } from "../web-server/profile-bridge.js";
import type { LabProfileId } from "../web-server/lab-types.js";

function profileFromFlags(flags: Flags, fallback: LabProfileId = "daily"): LabProfileId {
  const raw = value(flags, "profile");
  if (!raw) return fallback;
  if (raw === "daily" || raw === "isolated") return raw;
  throw new Error("Choose --profile from daily, isolated.");
}

export async function runExpCommand(positional: string[], flags: Flags): Promise<Receipt> {
  const [sub, ...rest] = positional;
  const store = new ExperimentService();
  const bridge = new ProfileBridge();

  switch (sub) {
    case "list": {
      const items = store.listExperiments();
      const lines = items.length
        ? items.map(
            (e) =>
              `${e.id} | ${e.title} | materials=${e.materials.length} | items=${e.itemCount} | attempts=${e.attemptCount} | ${e.updatedAt.slice(0, 16)}`,
          )
        : ["No experiments yet. Run: alt-theory exp create \"Title\""];
      return receipt("ok", 0, { experiments: items, lines });
    }
    case "create": {
      const title = rest.join(" ").trim() || value(flags, "title");
      const description = value(flags, "description") ?? "";
      const created = store.createExperiment({ title, description });
      return receipt("ok", 0, {
        experiment: created.meta,
        lines: [`Created ${created.meta.id} | ${created.meta.title}`],
      });
    }
    case "show": {
      const target = rest[0];
      if (!target) throw new Error("Usage: alt-theory exp show <expId|title>");
      const meta = store.findExperiment(target);
      if (!meta) throw new Error(`Unknown experiment: ${target}`);
      const detail = store.getExperiment(meta.id)!;
      const lines = [
        `${detail.meta.id} | ${detail.meta.title}`,
        ...(detail.meta.description ? [`Description: ${detail.meta.description}`] : []),
        `Materials (${detail.meta.materials.length}):`,
        ...detail.meta.materials.map(
          (m) => `  - [${m.profile}] ${m.sessionId} (${m.title || "Untitled"}) · ${m.startPoints.length} start points`,
        ),
        `Plan (rev ${detail.plan.revision}, ${detail.plan.items.length} items):`,
        ...detail.plan.items.map(
          (it) => `  - ${it.id} | ${it.label}${it.overrides?.model ? ` | model=${it.overrides.model}` : ""}`,
        ),
        `Attempts (${detail.attempts.length}):`,
        ...detail.attempts.map(
          (a) => `  - ${a.attemptId} | ${a.label} | ${a.status}${a.sessionId ? ` | session=${a.sessionId}` : ""}`,
        ),
      ];
      return receipt("ok", 0, { detail, lines });
    }
    case "add": {
      const [expRef, sessionRef] = rest;
      if (!expRef || !sessionRef) {
        throw new Error("Usage: alt-theory exp add <expId> <sessionId|alttheory-link> [--profile daily|isolated] [--note TEXT]");
      }
      const meta = store.findExperiment(expRef);
      if (!meta) throw new Error(`Unknown experiment: ${expRef}`);
      const parsed = parseProfileLink(sessionRef);
      const profile = parsed ? parsed.profile : profileFromFlags(flags, "daily");
      const sessionId = parsed ? parsed.sessionId : sessionRef;
      const rowId = parsed?.rowId ?? value(flags, "row");
      const read = bridge.readSession(profile, sessionId, { count: 1 });
      const { added } = await store.addMaterials(meta.id, [
        {
          profile,
          sessionId,
          title: read?.title ?? sessionId,
          projectName: read?.summary?.workspacePrimaryDir ?? undefined,
          note: value(flags, "note"),
          ...(rowId
            ? {
                initialStartPoint: {
                  label: `Row ${rowId}`,
                  rowId,
                  mode: "after_row",
                },
              }
            : {}),
        },
      ]);
      return receipt("ok", 0, {
        experimentId: meta.id,
        material: added[0],
        lines: [`Added [${profile}] ${sessionId} to ${meta.id}`],
      });
    }
    case "read": {
      const [expRef] = rest;
      if (!expRef) throw new Error("Usage: alt-theory exp read <expId>");
      const meta = store.findExperiment(expRef);
      if (!meta) throw new Error(`Unknown experiment: ${expRef}`);
      const detail = store.getExperiment(meta.id)!;
      const lines = detail.attempts.length
        ? detail.attempts.flatMap((a) => [
            `=== ${a.label} (${a.attemptId}, ${a.status}) ===`,
            a.finalText ? a.finalText : a.error ? `Error: ${a.error}` : "(no output yet)",
            "",
          ])
        : ["No completed attempts yet in " + meta.id];
      return receipt("ok", 0, { experimentId: meta.id, attempts: detail.attempts, lines });
    }
    default:
      throw new Error("Choose an exp action: list, create, show, add, read.");
  }
}

export async function runLabOpenCommand(positional: string[]): Promise<Receipt> {
  const expId = positional[0];
  const dailyDataDir = process.env.ALT_THEORY_DAILY_DATA_DIR || join(homedir(), ".alt-theory", "data");
  const url = expId ? `alttheory://lab/${encodeURIComponent(expId)}` : "alttheory://lab";
  try {
    await openDesktop(dailyDataDir, {});
  } catch {
    // If desktop executable is not available in dev mode, return the direct URL cleanly.
  }
  return receipt("ok", 0, {
    url,
    ...(expId ? { expId } : {}),
    lines: [`Lab URL: ${url}`],
  });
}
