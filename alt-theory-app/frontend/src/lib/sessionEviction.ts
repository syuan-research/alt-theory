/**
 * Single delete-eviction fan-out for ephemeral session-scoped frontend stores
 * (paneMemory, fileDrafts, sessionChanges, listLocate, and future annotations).
 * Stores register themselves once at module load; deleting conversations calls
 * `evictSessions(ids)` at one seam instead of listing every cache manually.
 */
type Evictor = (sessionIds: string[]) => void;

const evictors = new Set<Evictor>();

export function onEvictSessions(evictor: Evictor): () => void {
  evictors.add(evictor);
  return () => { evictors.delete(evictor); };
}

export function evictSessions(sessionIds: string[]): void {
  if (sessionIds.length === 0) return;
  for (const evictor of evictors) {
    evictor(sessionIds);
  }
}
