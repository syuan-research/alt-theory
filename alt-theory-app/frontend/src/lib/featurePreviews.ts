/**
 * Opt-in preview features shared between Settings and the app shell:
 * defaults to off until loaded, and updates all readers immediately on toggle.
 */
import { useSyncExternalStore } from "react";
import { getFeaturePreviews, saveFeaturePreviews, type FeaturePreviews } from "@/api/config";

const DEFAULT_PREVIEWS: FeaturePreviews = { lab: false };

let current: FeaturePreviews = DEFAULT_PREVIEWS;
let loaded = false;
let loading = false;
const listeners = new Set<() => void>();

function publish(next: FeaturePreviews) {
  current = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!loaded && !loading) {
    loading = true;
    getFeaturePreviews()
      .then((next) => {
        loaded = true;
        publish(next);
      })
      .catch(() => {})
      .finally(() => {
        loading = false;
      });
  }
  return () => listeners.delete(listener);
}

export function useFeaturePreviews(): FeaturePreviews {
  return useSyncExternalStore(subscribe, () => current);
}

export function setFeaturePreview<K extends keyof FeaturePreviews>(
  key: K,
  enabled: FeaturePreviews[K],
): Promise<void> {
  const prev = current;
  publish({ ...current, [key]: enabled });
  return saveFeaturePreviews({ [key]: enabled })
    .then((saved) => {
      loaded = true;
      publish(saved);
    })
    .catch(() => {
      publish(prev);
    });
}
