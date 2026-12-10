import { useCallback, useSyncExternalStore } from "react";

const WRAP_DATA_KEY = "alt-theory-reader-wrap-data";
const WRAP_TEXT_KEY = "alt-theory-reader-wrap-text";

type WrapKind = "data" | "text";

const listeners = new Set<() => void>();

function storageKey(kind: WrapKind): string {
  return kind === "data" ? WRAP_DATA_KEY : WRAP_TEXT_KEY;
}

export function defaultWordWrap(kind: WrapKind): boolean {
  return kind !== "data";
}

export function readWordWrap(kind: WrapKind): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey(kind));
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    /* per-device preference */
  }
  return defaultWordWrap(kind);
}

export function writeWordWrap(kind: WrapKind, wrap: boolean): void {
  try {
    window.localStorage.setItem(storageKey(kind), wrap ? "1" : "0");
  } catch {
    /* per-device preference */
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Two independent global word-wrap preferences: delimited data files default off, ordinary text defaults on. */
export function useWordWrap(isDataFile: boolean): [boolean, (wrap: boolean) => void] {
  const kind: WrapKind = isDataFile ? "data" : "text";
  const value = useSyncExternalStore(
    subscribe,
    () => readWordWrap(kind),
    () => defaultWordWrap(kind),
  );
  const setValue = useCallback((wrap: boolean) => writeWordWrap(kind, wrap), [kind]);
  return [value, setValue];
}
