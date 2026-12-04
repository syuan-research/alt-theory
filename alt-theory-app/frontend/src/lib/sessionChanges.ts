import { fetchSessionChanges } from "@/api/session-files";
import type { ChangeGroup } from "@/api/types";
import { CHANGES_KEPT_MAX } from "./limits";
import { paneMemory } from "./paneMemory";
import { onEvictSessions } from "./sessionEviction";

/**
 * Shared loader + LRU cache for per-conversation file changes.
 * Coalesces concurrent fetches (ChangesPanel + N mounted OpenFileReader tabs +
 * CenterFile) into one HTTP request per session, publishes into reactive
 * `paneMemory`, and prunes deleted conversations via `onEvictSessions`.
 */
const changesKept: string[] = [];
const inflight = new Map<string, Promise<ChangeGroup[]>>();

export function changesMemoryKey(sessionId: string | null): string {
  return `${sessionId}:changes:groups`;
}

function touchLru(sessionId: string): void {
  const at = changesKept.indexOf(sessionId);
  if (at >= 0) changesKept.splice(at, 1);
  changesKept.push(sessionId);
  while (changesKept.length > CHANGES_KEPT_MAX) {
    const evicted = changesKept.shift();
    if (evicted) paneMemory.delete(changesMemoryKey(evicted));
  }
}

export function refreshSessionChanges(sessionId: string): Promise<ChangeGroup[]> {
  const pending = inflight.get(sessionId);
  if (pending) return pending;
  const request = fetchSessionChanges(sessionId)
    .then((res) => {
      paneMemory.set(changesMemoryKey(sessionId), res.groups);
      touchLru(sessionId);
      return res.groups;
    })
    .finally(() => {
      if (inflight.get(sessionId) === request) inflight.delete(sessionId);
    });
  inflight.set(sessionId, request);
  return request;
}

onEvictSessions((sessionIds) => {
  for (const id of sessionIds) {
    const at = changesKept.indexOf(id);
    if (at >= 0) changesKept.splice(at, 1);
    inflight.delete(id);
  }
});
