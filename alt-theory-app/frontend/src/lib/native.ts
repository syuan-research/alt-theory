import type { WorkingDirectoryResponse } from "@/api/types";
import type { FileOwner } from "@/api/session-files";
import type { FileRef } from "@/lib/fileContent";

// Native bridge exposed by the Electron preload (window.altElectron). In a
// plain browser (dev) it's absent, so each call falls back to a path
// prompt — the existing behavior — and reveal is simply unavailable.

export interface AppUpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  htmlUrl: string | null;
  newer: boolean;
  releaseNotes?: string | null;
  showReleaseNotes?: boolean;
  showUpdatePrompt?: boolean;
}

export type AppUpdateError = "github-response" | "no-response";
type AppUpdateCheck = AppUpdateStatus | { error: AppUpdateError };

export type TitlebarSurface = "panel" | "canvas" | "modal" | "white";

export interface HardwareAccelerationPreference {
  enabled: boolean;
  autoFallback: boolean;
}

export interface ExternalAgentSkillDestination {
  id: string;
  label: string;
  path: string;
  installed: boolean;
}

export interface OpenConversationTarget {
  sessionId: string;
  row?: string;
}

interface AltElectron {
  platform?: string;
  /** Restore, show and focus the native app window (e.g. notification click). */
  focusMainWindow?(): Promise<void>;
  takeOpenTarget?(): Promise<OpenConversationTarget | null>;
  onOpenTarget?(callback: (target: OpenConversationTarget) => void): () => void;
  conversationLink?(sessionId: string, row?: string): Promise<string>;
  openLabWindow?(expId?: string): Promise<boolean>;
  takeLabTarget?(): Promise<{ surface: "lab"; expId?: string } | null>;
  onLabTarget?(callback: (target: { surface: "lab"; expId?: string }) => void): () => void;
  openProfileSession?(profile: "daily" | "isolated", sessionId: string, row?: string): Promise<boolean>;
  pickDirectory(): Promise<string | null>;
  pickFiles(): Promise<string[]>;
  revealPath(target: string): Promise<void>;
  openPath?(target: string): Promise<void>;
  externalAgentSkill?: {
    list(): Promise<ExternalAgentSkillDestination[]>;
    install(id: string): Promise<ExternalAgentSkillDestination>;
  };
  desktopFiles?: {
    locate(paths: string[]): Promise<string | null>;
    read(path: string, edit?: FileRef & { owner: FileOwner }): Promise<{
      content: string; size: number; updatedAt: string; editable: boolean; folderPath: string | null;
      readOnlyReason?: "encoding" | "too_large";
      agentHidden?: boolean;
    }>;
    write(path: string, content: string, options?: {
      expectedUpdatedAt?: string; force?: boolean; conflictCopy?: boolean;
    }): Promise<
      | { conflict: true; error: string; currentUpdatedAt: string | null }
      | {
          conflict: false; path: string; content: string; size: number; updatedAt: string;
          editable: boolean; folderPath: string | null;
          readOnlyReason?: "encoding" | "too_large";
          agentHidden?: boolean;
        }
    >;
    artifactUrl(path: string, source?: FileRef & { owner: FileOwner }): Promise<string>;
    directory(owner: FileOwner, folderId: string, path: string): Promise<WorkingDirectoryResponse>;
    trash?(owner: FileOwner, root: "working" | "workspace", path: string, expectedPath: string): Promise<void>;
    trashSkill?(skillFilePath: string): Promise<void>;
  };
  /** Electron only — real absolute path for a dropped File. */
  getPathForFile?(file: File): string;
  getUpdateStatus?(): Promise<AppUpdateStatus>;
  checkForUpdates?(): Promise<AppUpdateCheck>;
  acknowledgeReleaseNotes?(): Promise<AppUpdateStatus>;
  snoozeUpdatePrompt?(): Promise<AppUpdateStatus>;
  dismissUpdatePrompt?(version?: string | null): Promise<AppUpdateStatus>;
  openExternal?(url: string): Promise<boolean>;
  onUpdateStatus?(callback: (status: AppUpdateStatus) => void): () => void;
  getViewSize?(): Promise<number>;
  setViewSize?(stop: number): Promise<number>;
  hardwareAcceleration?: {
    get(): Promise<HardwareAccelerationPreference>;
    set(enabled: boolean): Promise<HardwareAccelerationPreference>;
  };
  setTheme?(theme: "light" | "dark", surface?: TitlebarSurface): Promise<void>;
  reportStartupReady?(): Promise<void>;
}

function bridge(): AltElectron | null {
  return typeof window === "undefined" ? null : (window as unknown as { altElectron?: AltElectron }).altElectron ?? null;
}

/** Bring the desktop window to the front. False in a plain browser (no bridge). */
export function focusMainWindow(): boolean {
  const focus = bridge()?.focusMainWindow;
  if (!focus) return false;
  void focus().catch(() => undefined);
  return true;
}

/** A conversation requested at launch via the CLI or a protocol link. */
export function takeOpenTarget(): Promise<OpenConversationTarget | null> {
  return bridge()?.takeOpenTarget?.() ?? Promise.resolve(null);
}

/** Conversations requested while the window is already open. */
export function onOpenTarget(callback: (target: OpenConversationTarget) => void): () => void {
  return bridge()?.onOpenTarget?.(callback) ?? (() => {});
}

/** True when this window can produce a stable conversation link (desktop only). */
export function hasConversationLink(): boolean {
  return typeof bridge()?.conversationLink === "function";
}

/** The environment-aware link that reopens a conversation (and row) here. */
export async function conversationLink(sessionId: string, row?: string): Promise<string | null> {
  const el = bridge();
  if (!el?.conversationLink) return null;
  return el.conversationLink(sessionId, row);
}

/** Open or focus the independent Alt Theory Lab window (falls back to a browser tab in dev). */
export async function openLabWindow(expId?: string): Promise<void> {
  const el = bridge();
  if (el?.openLabWindow) {
    await el.openLabWindow(expId);
    return;
  }
  const params = new URLSearchParams({ surface: "lab" });
  if (expId) params.set("exp", expId);
  window.open(`/?${params.toString()}`, "_blank", "noopener");
}

export function takeLabTarget(): Promise<{ surface: "lab"; expId?: string } | null> {
  return bridge()?.takeLabTarget?.() ?? Promise.resolve(null);
}

export function onLabTarget(callback: (target: { surface: "lab"; expId?: string }) => void): () => void {
  return bridge()?.onLabTarget?.(callback) ?? (() => {});
}

export async function openProfileSession(profile: "daily" | "isolated", sessionId: string, row?: string): Promise<boolean> {
  const el = bridge();
  if (el?.openProfileSession) {
    return el.openProfileSession(profile, sessionId, row);
  }
  return false;
}

export function desktopFiles() {
  return bridge()?.desktopFiles;
}

export function externalAgentSkill() {
  return bridge()?.externalAgentSkill;
}

/** True when running inside the Electron bundle (native dialogs available).
 *  Not a reason to leave an action out of the page (owner 2026-11-25): the
 *  browser shows what the desktop app shows, and an action the bridge lacks
 *  does nothing there. */
export function hasNativeBridge(): boolean {
  return bridge() !== null;
}

/**
 * True in the macOS bundle only: the OS paints the traffic lights over the
 * window's top-left corner, so the left rail has to start below them. A Mac
 * browser is not this — there is no window chrome inside the page there.
 */
export function isMacBundle(): boolean {
  return bridge()?.platform === "darwin";
}

/** View-size stop (0–5) — bundle-only zoom preference, stored by the shell. */
export async function getViewSize(): Promise<number> {
  const el = bridge();
  return el?.getViewSize ? el.getViewSize() : 2;
}

export async function setViewSize(stop: number): Promise<void> {
  const el = bridge();
  if (el?.setViewSize) await el.setViewSize(stop);
}

export function hardwareAccelerationSettings() {
  return bridge()?.hardwareAcceleration;
}

/** Zoom stops (percent) offered by the view-size setting. */
export const ZOOM_STOPS = [80, 90, 100, 110, 125, 150];

/**
 * Keep the OS overlay-button reserve zoom-proof: the buttons are drawn in a
 * fixed ~48px screen-space band, so the CSS reserve must grow as the page
 * zooms out (48px ÷ factor) and shrink as it zooms in.
 */
export function applyTitlebarVar(stop: number): void {
  const factor = ZOOM_STOPS[stop] / 100;
  document.documentElement.style.setProperty(
    "--titlebar-h",
    `${(48 / factor).toFixed(2)}px`,
  );
}

/**
 * Keep the OS overlay-button band in step with the app theme (Electron only;
 * the plain-browser preview has no overlay to recolor).
 */
export function syncTitlebarTheme(
  theme: "light" | "dark",
  surface: TitlebarSurface = "panel",
): void {
  void bridge()?.setTheme?.(theme, surface);
}

/** Pick a working folder — native dialog in Electron, path prompt otherwise. */
export async function pickDirectory(promptLabel: string): Promise<string | null> {
  const el = bridge();
  if (el) return el.pickDirectory();
  const path = window.prompt(promptLabel);
  return path?.trim() || null;
}

/** Pick one or more files — native dialog in Electron, single path prompt otherwise. */
export async function pickFiles(promptLabel: string): Promise<string[]> {
  const el = bridge();
  if (el) return el.pickFiles();
  const path = window.prompt(promptLabel);
  return path?.trim() ? [path.trim()] : [];
}

/** Reveal a path in the OS file manager (Electron only; no-op elsewhere). */
export async function revealPath(target: string): Promise<void> {
  await bridge()?.revealPath(target);
}

/** Open a document or media file in its default app; false when unavailable. */
export async function openPath(target: string): Promise<boolean> {
  const el = bridge();
  if (!el?.openPath) return false;
  await el.openPath(target);
  return true;
}

export async function getUpdateStatus(): Promise<AppUpdateStatus | null> {
  return (await bridge()?.getUpdateStatus?.()) ?? null;
}

export async function checkForUpdates(): Promise<AppUpdateCheck | null> {
  return (await bridge()?.checkForUpdates?.()) ?? null;
}

export async function acknowledgeReleaseNotes(): Promise<AppUpdateStatus | null> {
  return (await bridge()?.acknowledgeReleaseNotes?.()) ?? null;
}

export async function snoozeUpdatePrompt(): Promise<AppUpdateStatus | null> {
  return (await bridge()?.snoozeUpdatePrompt?.()) ?? null;
}

export async function dismissUpdatePrompt(version?: string | null): Promise<AppUpdateStatus | null> {
  return (await bridge()?.dismissUpdatePrompt?.(version)) ?? null;
}

export async function openExternal(url: string): Promise<boolean> {
  return (await bridge()?.openExternal?.(url)) ?? false;
}

export function onUpdateStatus(
  callback: (status: AppUpdateStatus) => void,
): () => void {
  return bridge()?.onUpdateStatus?.(callback) ?? (() => {});
}

/** One-shot milestone signal for Electron's startup timing summary. */
export function reportStartupReady(): void {
  void bridge()?.reportStartupReady?.().catch(() => {});
}

/**
 * Resolve absolute paths for files dropped on the composer.
 * Electron: webUtils.getPathForFile. Plain browser: empty (no real local path).
 */
export function pathsFromDroppedFiles(fileList: FileList | File[]): string[] {
  const el = bridge();
  const files = Array.from(fileList);
  if (!el?.getPathForFile) return [];
  const paths: string[] = [];
  for (const file of files) {
    const path = el.getPathForFile(file)?.trim();
    if (path) paths.push(path);
  }
  return paths;
}
