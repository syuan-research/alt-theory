import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  SyncCategory,
  SyncProfile,
  SyncReport,
} from "../../electron/profile-config-sync.cjs";
import { receipt, type Receipt } from "./collaboration.js";

interface ProfileSyncModule {
  SYNC_CATEGORIES: SyncCategory[];
  resolveSyncTarget(options: {
    dataDir: string;
    home: string;
    env?: NodeJS.ProcessEnv;
    platform?: string;
  }): SyncProfile & { dailyDataDir: string; dailyPiDir: string };
  syncProfileConfig(options: {
    profile: SyncProfile;
    home: string;
    categories?: string[];
    platform?: string;
  }): SyncReport;
}

/** Load the Electron-shared CJS module at runtime: bundled ESM cannot execute
 *  the CJS module's own `require("node:...") calls once esbuild inlines it. */
function loadProfileSyncModule(): ProfileSyncModule {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "electron", "profile-config-sync.cjs"),
    join(here, "..", "..", "..", "electron", "profile-config-sync.cjs"),
  ];
  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (!resolved) {
    throw new Error("Could not find electron/profile-config-sync.cjs near " + here + ".");
  }
  return createRequire(import.meta.url)(resolved) as ProfileSyncModule;
}

const { SYNC_CATEGORIES, resolveSyncTarget, syncProfileConfig } = loadProfileSyncModule();

/** Categories for `sync-config`; bare command = models (the same scope the
 *  Lab desktop applies on startup), `all` adds the optional scopes. */
export function parseSyncCategories(tokens: string[]): SyncCategory[] {
  const requested = tokens.length
    ? tokens.flatMap((token) => token.split(",")).map((token) => token.trim().toLowerCase()).filter(Boolean)
    : ["models"];
  if (!requested.length) {
    throw new Error("Choose sync-config categories from all, " + SYNC_CATEGORIES.join(", ") + ".");
  }
  const chosen = new Set<SyncCategory>();
  for (const token of requested) {
    if (token === "all") {
      for (const category of SYNC_CATEGORIES) chosen.add(category);
      continue;
    }
    if (!(SYNC_CATEGORIES as string[]).includes(token)) {
      throw new Error("Unknown sync category " + token + ". Choose all, " + SYNC_CATEGORIES.join(", ") + ".");
    }
    chosen.add(token as SyncCategory);
  }
  return SYNC_CATEGORIES.filter((category) => chosen.has(category));
}

export function syncConfig(dataDir: string, tokens: string[], home = homedir()): Receipt {
  const categories = parseSyncCategories(tokens);
  const target = resolveSyncTarget({ dataDir, home });
  if (target.isDefault) {
    throw new Error("The daily profile does not sync from itself. Pass --data-dir for the Lab profile.");
  }
  if (!existsSync(target.dailyDataDir) && !existsSync(target.dailyPiDir)) {
    throw new Error("Daily Alt Theory config not found at " + join(home, ".alt-theory") + ".");
  }
  const report = syncProfileConfig({ profile: target, home, categories });
  const updated = report.updated;
  const lines = [
    "Synced " + report.categories.join(", ") + " into " + report.target.dataDir,
    updated.length
      ? "Updated: " + updated.join(", ")
      : "Updated: nothing (already up to date)",
    ...(report.unchanged.length ? ["Already up to date: " + report.unchanged.join(", ")] : []),
    ...report.warnings.map((warning) => "Note: " + warning),
    ...(updated.length ? ["Restart the Alt Theory Lab window to apply the updated configuration."] : []),
  ];
  return receipt("ok", 0, {
    dataDir: target.dataDir,
    source: report.source,
    categories: report.categories,
    updated,
    unchanged: report.unchanged,
    warnings: report.warnings,
    restartRequired: updated.length > 0,
    lines,
  });
}
