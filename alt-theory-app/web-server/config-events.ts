import { randomUUID } from "crypto";
import { existsSync, readFileSync, appendFileSync } from "fs";
import { join } from "path";
import type {
  AltMode,
  AssemblyManifest,
  ResourceDiscoveryMode,
} from "../core/alt-theory-core.js";
import { ROLE_FILE_SNAPSHOT_NAME, type RolePresetFileInfo } from "../shared/role-file.js";

export interface EffectiveSessionConfig {
  appContext: {
    source: "default" | "file";
    displayName: string | null;
    path: string | null;
    sha256: string | null;
    originPath: string | null;
  };
  rolePresetSlug: string | null;
  /** Present when the role came from a session-owned file snapshot. */
  rolePresetFile?: RolePresetFileInfo;
  soulSlug: string | null;
  kbDomain: string;
  provider: string | null;
  model: string | null;
  customInstruction: {
    ref: string | null;
    path: string | null;
    sha256: string | null;
  };
  skills: Array<{
    name: string;
    path: string;
    sha256: string | null;
    source: "alt-theory" | "external" | "workspace" | "session";
  }>;
  altMode: AltMode;
  resourceDiscovery: ResourceDiscoveryMode;
}

export interface ConfigEvent {
  schemaVersion: 1;
  recordType: "config-event";
  eventId: string;
  sessionId: string;
  branchId: string;
  at: string;
  reason: "creation" | "user_change" | "resume_fallback";
  effective: EffectiveSessionConfig;
  changedFields: string[];
  warnings: string[];
}

export function roleFileInfoOf(
  manifest: AssemblyManifest | null | undefined
): RolePresetFileInfo | null {
  const role = manifest?.rolePreset;
  if (role?.source !== "file" || !role.path) return null;
  return {
    displayName: role.displayName ?? ROLE_FILE_SNAPSHOT_NAME,
    sha256: role.sha256 ?? null,
    path: ROLE_FILE_SNAPSHOT_NAME,
  };
}

export function buildEffectiveConfig(
  manifest: AssemblyManifest
): EffectiveSessionConfig {
  const roleFile = roleFileInfoOf(manifest);
  const appContext = manifest.appContext;
  return {
    appContext: {
      source: appContext?.source === "file" ? "file" : "default",
      displayName: appContext?.displayName ?? null,
      path: appContext?.path ?? null,
      sha256: appContext?.sha256 ?? null,
      originPath: appContext?.originPath ?? null,
    },
    rolePresetSlug: manifest.rolePreset?.slug ?? null,
    ...(roleFile ? { rolePresetFile: roleFile } : {}),
    soulSlug: manifest.soul?.slug ?? null,
    kbDomain: manifest.kb?.domain ?? manifest.kbDomain ?? "all",
    provider: manifest.provider ?? null,
    model: manifest.model ?? null,
    customInstruction: {
      ref: manifest.customInstruction?.ref ?? null,
      path: manifest.customInstruction?.path ?? null,
      sha256: manifest.customInstruction?.sha256 ?? null,
    },
    skills: manifest.skills ?? [],
    altMode: manifest.altMode,
    resourceDiscovery: manifest.resourceDiscovery.mode,
  };
}

export function appendConfigEvent(
  recordsDir: string,
  args: {
    sessionId: string;
    reason: ConfigEvent["reason"];
    effective: EffectiveSessionConfig;
    changedFields?: string[];
    warnings?: string[];
    branchId?: string;
  }
): ConfigEvent {
  const event: ConfigEvent = {
    schemaVersion: 1,
    recordType: "config-event",
    eventId: randomUUID(),
    sessionId: args.sessionId,
    branchId: args.branchId ?? "main",
    at: new Date().toISOString(),
    reason: args.reason,
    effective: args.effective,
    changedFields: args.changedFields ?? [],
    warnings: args.warnings ?? [],
  };
  appendFileSync(configEventsPath(recordsDir), `${JSON.stringify(event)}\n`, "utf-8");
  return event;
}

export function readConfigEvents(recordsDir: string): ConfigEvent[] {
  const path = configEventsPath(recordsDir);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf-8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ConfigEvent)
    .filter(
      (event) =>
        event.schemaVersion === 1 && event.recordType === "config-event"
    );
}

function configEventsPath(recordsDir: string): string {
  return join(recordsDir, "config-events.jsonl");
}
