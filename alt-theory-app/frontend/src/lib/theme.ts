import { useSyncExternalStore } from "react";

export type AppTheme = "dark" | "light";

const listeners = new Set<() => void>();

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
