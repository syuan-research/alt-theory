import { useSyncExternalStore } from "react";

// Dark-appearance flag, shared with ShellContext (same localStorage key) so the
// preference is consistent between the main app and the standalone /config route
// — which lives outside ShellProvider and would otherwise never apply a theme.

export const DARK_MODE_KEY = "alt-theory-dark-mode";

export type AppTheme = "dark" | "light";

const listeners = new Set<() => void>();

export function isDarkStored(): boolean {
  try {
    return localStorage.getItem(DARK_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function currentTheme(): AppTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyTheme(dark: boolean): void {
  const next: AppTheme = dark ? "dark" : "light";
  if (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") !== next) {
    document.documentElement.setAttribute("data-theme", next);
  }
  for (const listener of listeners) listener();
}

export function setDarkStored(dark: boolean): void {
  try {
    if (dark) localStorage.setItem(DARK_MODE_KEY, "1");
    else localStorage.removeItem(DARK_MODE_KEY);
  } catch {
    /* ignore */
  }
  applyTheme(dark);
}

const noopSubscribe = () => () => {};

/**
 * Subscribe to the active light/dark theme without per-component MutationObservers.
 * Pass `enabled = false` when the caller has no theme-dependent work (e.g. a
 * MarkdownBody with no Mermaid diagrams) so theme toggles skip re-rendering it.
 */
export function useTheme(enabled = true): AppTheme {
  return useSyncExternalStore(
    enabled ? subscribeTheme : noopSubscribe,
    currentTheme,
    () => "light",
  );
}
