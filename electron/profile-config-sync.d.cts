export type SyncCategory = "models" | "settings" | "subagents" | "kb" | "roles" | "projects";

export interface SyncReport {
  source: { dataDir: string; piDir: string };
  target: { dataDir: string; piDir: string };
  categories: SyncCategory[];
  updated: string[];
  unchanged: string[];
  warnings: string[];
}

export interface SyncProfile {
  dataDir: string;
  piDir: string;
  isDefault?: boolean;
}

export const SYNC_CATEGORIES: SyncCategory[];
export const DEFAULT_SYNC_CATEGORIES: SyncCategory[];

export function resolveSyncTarget(options: {
  dataDir: string;
  home: string;
  env?: NodeJS.ProcessEnv;
  platform?: string;
}): SyncProfile & { dailyDataDir: string; dailyPiDir: string };

export function syncProfileConfig(options: {
  profile: SyncProfile;
  home: string;
  categories?: string[];
  platform?: string;
}): SyncReport;
