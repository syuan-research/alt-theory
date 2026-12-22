import { statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, resolve } from "node:path";

type Targets = { dirs?: string[]; files?: string[] };

/** Events are hints. The scheduler still does a low-frequency reconciliation. */
export class HistoryWatch {
  private readonly roots = new Map<string, {
    tree: boolean;
    files: Set<string>;
    watcher?: FSWatcher;
    available?: boolean;
    identity?: string;
  }>();

  constructor(targets: Targets, private readonly changed: () => void) {
    for (const dir of targets.dirs ?? []) this.roots.set(resolve(dir), { tree: true, files: new Set() });
    for (const file of targets.files ?? []) {
      const path = resolve(file);
      const root = dirname(path);
      const entry = this.roots.get(root) ?? { tree: false, files: new Set<string>() };
      entry.files.add(basename(path));
      entry.files.add(basename(path) + "-wal");
      this.roots.set(root, entry);
    }
  }

  connect() {
    for (const [root, entry] of this.roots) {
      try {
        const stat = statSync(root, { throwIfNoEntry: false });
        const identity = stat?.isDirectory() ? stat.dev + ":" + stat.ino : undefined;
        if (entry.watcher && identity === entry.identity) continue;
        entry.watcher?.close();
        entry.watcher = undefined;
        entry.identity = identity;
        if (!identity) {
          if (entry.available) this.changed();
          entry.available = false;
          continue;
        }
        if (entry.available === false) this.changed();
        entry.available = true;
        entry.watcher = watch(root, { recursive: entry.tree, persistent: false }, (event, path) => {
          if (!path || entry.files.has(basename(path)) || entry.tree &&
            (/\.(?:jsonl(?:\.zst|\.zstd)?|json|db|sqlite|pb)(?:-wal)?$/i.test(path) ||
              event === "rename" && !/[-.](?:shm|journal|tmp)$/i.test(path))) {
            this.changed();
          }
        });
        entry.watcher.on("error", () => {
          entry.watcher?.close();
          entry.watcher = undefined;
          this.changed();
        });
      } catch {
        // Some drives cannot provide a watcher; use the scheduler's fallback.
      }
    }
  }

  get unreliable() {
    return [...this.roots.values()].some((entry) => entry.available && !entry.watcher);
  }

  close() {
    for (const entry of this.roots.values()) entry.watcher?.close();
  }
}
