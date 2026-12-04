import {
  fileIdentity,
  INITIAL_PANE,
  navigate,
  type OpenFile,
  type PaneAction,
  type PaneState,
  type ViewTarget,
} from "./viewTarget";

/**
 * Workspaces / Desks (owner 2026-11-26): places the user stays in and switches
 * between, listed at the top of the left list. Every desk owns its center
 * conversation, center override (file or one-step back), and right PaneState
 * directly. Only the active desk is live on screen, so switching reopens its
 * conversation and renders its pane without snapshotting or restoring.
 *
 * A list click stays in the current workspace unless the setting says this
 * click crosses into another place: then it goes to the workspace already
 * holding that place (a project, by default), else a new one. A conversation
 * already open in a workspace always reuses that workspace.
 */
export type AutoWorkspace = "always" | "family" | "project" | "never";

/**
 * Sent to the center (owner 2026-11-27): a file shown over the desk's
 * conversation, or the conversation the center showed before another one was
 * sent there. Either way the center offers one step back; nothing new is
 * added to the desks.
 */
export interface CenterState {
  file: OpenFile | null;
  back: { from: string; to: string } | null;
}
export const EMPTY_CENTER: CenterState = { file: null, back: null };

export interface Desk {
  id: number;
  /** The conversation shown on this desk; null = a new conversation's draft. */
  sessionId: string | null;
  /** This desk's right pane state. */
  pane: PaneState;
  /** What was sent to the center from the right pane on this desk. */
  center: CenterState;
}

/** Compatibility alias for slot-selection callers and tests. */
export type Slot = Pick<Desk, "id" | "sessionId">;

export interface PendingRowJump {
  sessionId: string;
  row: string;
}

export interface DeskState {
  desks: Desk[];
  activeId: number;
  nextId: number;
  /** Pending scroll-to-row jump (Bookmarks / conversation:id#row links). */
  pendingRowJump: PendingRowJump | null;
}

export const INITIAL_DESKS: DeskState = {
  desks: [{ id: 1, sessionId: null, pane: INITIAL_PANE, center: EMPTY_CENTER }],
  activeId: 1,
  nextId: 2,
  pendingRowJump: null,
};

/** Where a conversation sits: its project (main folder, "" = standalone) and family. */
export interface Place {
  project: string;
  family: string;
}

export type SlotChoice = { kind: "here" } | { kind: "switch"; id: number } | { kind: "new" };

export function opensNewDeskForDraft(mode: AutoWorkspace, currentProject: string, targetProject: string): boolean {
  return mode === "always" || mode === "family" || (mode === "project" && currentProject !== targetProject);
}

export function chooseSlot(
  slots: Slot[],
  activeId: number,
  activeSessionId: string | null,
  target: string,
  placeOf: (sessionId: string) => Place | null,
  mode: AutoWorkspace,
  forceNew: boolean,
): SlotChoice {
  if (target === activeSessionId) return { kind: "here" };
  const others = slots.filter((slot) => slot.id !== activeId);
  const showing = others.find((slot) => slot.sessionId === target);
  if (showing) return { kind: "switch", id: showing.id };
  if (forceNew) return { kind: "new" };
  if (mode === "never" || activeSessionId === null) return { kind: "here" };
  if (mode === "always") return { kind: "new" };
  const here = placeOf(activeSessionId);
  const there = placeOf(target);
  if (!here || !there || here[mode] === there[mode]) return { kind: "here" };
  const holder = others.find((slot) => slot.sessionId !== null && placeOf(slot.sessionId)?.[mode] === there[mode]);
  return holder ? { kind: "switch", id: holder.id } : { kind: "new" };
}

export function activeDesk(state: DeskState): Desk {
  return state.desks.find((desk) => desk.id === state.activeId) ?? state.desks[0];
}

export type DeskAction =
  | { type: "pane"; action: PaneAction }
  | { type: "syncActiveSession"; sessionId: string | null }
  | { type: "openSession"; target: string; choice: SlotChoice; row?: string }
  | { type: "addDesk"; sessionId: string }
  | { type: "switchDesk"; id: number }
  | { type: "closeDesk"; id: number }
  | { type: "startNew"; openNewDesk: boolean }
  | { type: "clearCenter" }
  | { type: "toCenter"; target: { kind: "file"; file: OpenFile } | { kind: "conversation"; sessionId: string } }
  | { type: "backFromCenter" }
  | { type: "requestRowJump"; sessionId: string; row: string }
  | { type: "clearRowJump" };

function freshPane(from: PaneState): PaneState {
  return { ...INITIAL_PANE, rail: from.rail, lastRail: from.lastRail };
}

function updateActive(state: DeskState, change: (desk: Desk) => Desk, pendingRowJump = state.pendingRowJump): DeskState {
  let changed = false;
  const desks = state.desks.map((desk) => {
    if (desk.id !== state.activeId) return desk;
    const next = change(desk);
    if (next !== desk) changed = true;
    return next;
  });
  if (!changed && pendingRowJump === state.pendingRowJump) return state;
  return { ...state, desks: changed ? desks : state.desks, pendingRowJump };
}

function targetDeleted(target: ViewTarget | null | undefined, sessionIds: string[]): boolean {
  return Boolean(target?.sessionId && sessionIds.includes(target.sessionId));
}

function scrubCenter(center: CenterState, sessionIds: string[]): CenterState {
  const fileGone = center.file !== null && (targetDeleted(center.file.file, sessionIds) || targetDeleted(center.file.change, sessionIds));
  const backGone = center.back !== null && (sessionIds.includes(center.back.from) || sessionIds.includes(center.back.to));
  if (!fileGone && !backGone) return center;
  const file = fileGone ? null : center.file;
  const back = backGone ? null : center.back;
  return file === null && back === null ? EMPTY_CENTER : { file, back };
}

/** One pure transition across all desks, center overrides, right panes, and row jumps. */
export function reduceDesks(state: DeskState, action: DeskAction): DeskState {
  switch (action.type) {
    case "pane": {
      const sub = action.action;
      if (sub.type === "forget") {
        const ids = sub.sessionIds;
        if (ids.length === 0) return state;
        const desks: Desk[] = [];
        for (const desk of state.desks) {
          const isActive = desk.id === state.activeId;
          const ownDeleted = desk.sessionId !== null && ids.includes(desk.sessionId);
          // Inactive desks whose conversation was deleted go with it.
          if (!isActive && ownDeleted) continue;
          const pane = navigate(desk.pane, sub);
          const center = ownDeleted ? EMPTY_CENTER : scrubCenter(desk.center, ids);
          const sessionId = ownDeleted ? null : desk.sessionId;
          desks.push(
            pane === desk.pane && center === desk.center && sessionId === desk.sessionId
              ? desk
              : { ...desk, sessionId, pane, center },
          );
        }
        const pendingRowJump = state.pendingRowJump && ids.includes(state.pendingRowJump.sessionId)
          ? null
          : state.pendingRowJump;
        return { ...state, desks, pendingRowJump };
      }

      if (sub.type === "renameFile") {
        const fromKey = fileIdentity(sub.from);
        const toKey = fileIdentity(sub.to);
        let changed = false;
        const desks = state.desks.map((desk) => {
          const pane = navigate(desk.pane, sub);
          const center = desk.center.file && desk.center.file.key === fromKey
            ? { ...desk.center, file: { ...desk.center.file, key: toKey, file: sub.to } }
            : desk.center;
          if (pane === desk.pane && center === desk.center) return desk;
          changed = true;
          return { ...desk, pane, center };
        });
        return changed ? { ...state, desks } : state;
      }

      if (sub.type === "closeFile") {
        return updateActive(state, (desk) => {
          const pane = navigate(desk.pane, sub);
          const center = desk.center.file?.key === sub.key
            ? (desk.center.back ? { ...desk.center, file: null } : EMPTY_CENTER)
            : desk.center;
          return pane === desk.pane && center === desk.center ? desk : { ...desk, pane, center };
        });
      }

      if (sub.type === "closeFiles") {
        return updateActive(state, (desk) => {
          const pane = navigate(desk.pane, sub);
          const center = desk.center.file && desk.center.file.key !== sub.keep
            ? (desk.center.back ? { ...desk.center, file: null } : EMPTY_CENTER)
            : desk.center;
          return pane === desk.pane && center === desk.center ? desk : { ...desk, pane, center };
        });
      }

      if (sub.type === "fileView") {
        return updateActive(state, (desk) => {
          const pane = navigate(desk.pane, sub);
          const center = desk.center.file?.key === sub.key && desk.center.file.view !== sub.view
            ? { ...desk.center, file: { ...desk.center.file, view: sub.view } }
            : desk.center;
          return pane === desk.pane && center === desk.center ? desk : { ...desk, pane, center };
        });
      }

      return updateActive(state, (desk) => {
        const pane = navigate(desk.pane, sub);
        return pane === desk.pane ? desk : { ...desk, pane };
      });
    }

    case "syncActiveSession":
      return updateActive(state, (desk) =>
        desk.sessionId === action.sessionId ? desk : { ...desk, sessionId: action.sessionId },
      );

    case "openSession": {
      const pendingRowJump = action.row ? { sessionId: action.target, row: action.row } : null;
      if (action.choice.kind === "here") {
        return updateActive(
          state,
          (desk) => ({ ...desk, sessionId: action.target, center: EMPTY_CENTER }),
          pendingRowJump,
        );
      }
      if (action.choice.kind === "switch") {
        const targetId = action.choice.id;
        if (!state.desks.some((desk) => desk.id === targetId)) return state;
        const desks = state.desks.map((desk) => {
          if (desk.id !== targetId) return desk;
          const keepCenter = desk.sessionId === action.target && !action.row;
          return {
            ...desk,
            sessionId: action.target,
            center: keepCenter ? desk.center : EMPTY_CENTER,
          };
        });
        return { ...state, desks, activeId: targetId, pendingRowJump };
      }
      const active = activeDesk(state);
      const next: Desk = {
        id: state.nextId,
        sessionId: action.target,
        pane: freshPane(active.pane),
        center: EMPTY_CENTER,
      };
      return {
        desks: [...state.desks, next],
        activeId: next.id,
        nextId: state.nextId + 1,
        pendingRowJump,
      };
    }

    case "addDesk": {
      if (state.desks.some((desk) => desk.sessionId === action.sessionId)) return state;
      const next: Desk = {
        id: state.nextId,
        sessionId: action.sessionId,
        pane: INITIAL_PANE,
        center: EMPTY_CENTER,
      };
      return { ...state, desks: [...state.desks, next], nextId: state.nextId + 1 };
    }

    case "switchDesk": {
      if (action.id === state.activeId) return state;
      const target = state.desks.find((desk) => desk.id === action.id);
      if (!target) return state;
      const pendingRowJump = state.pendingRowJump && state.pendingRowJump.sessionId === target.sessionId
        ? state.pendingRowJump
        : null;
      return { ...state, activeId: target.id, pendingRowJump };
    }

    case "closeDesk": {
      if (state.desks.length < 2) return state;
      const at = state.desks.findIndex((desk) => desk.id === action.id);
      if (at < 0) return state;
      const desks = state.desks.filter((desk) => desk.id !== action.id);
      if (action.id !== state.activeId) return { ...state, desks };
      const next = state.desks[at + 1] ?? state.desks[at - 1];
      const pendingRowJump = state.pendingRowJump && state.pendingRowJump.sessionId === next.sessionId
        ? state.pendingRowJump
        : null;
      return { ...state, desks, activeId: next.id, pendingRowJump };
    }

    case "startNew": {
      if (action.openNewDesk) {
        const active = activeDesk(state);
        const next: Desk = {
          id: state.nextId,
          sessionId: null,
          pane: freshPane(active.pane),
          center: EMPTY_CENTER,
        };
        return {
          desks: [...state.desks, next],
          activeId: next.id,
          nextId: state.nextId + 1,
          pendingRowJump: null,
        };
      }
      return updateActive(
        state,
        (desk) => (desk.sessionId === null && desk.center.file === null && desk.center.back === null
          ? desk
          : { ...desk, sessionId: null, center: EMPTY_CENTER }),
        null,
      );
    }

    case "clearCenter":
      return updateActive(state, (desk) =>
        desk.center.file === null && desk.center.back === null ? desk : { ...desk, center: EMPTY_CENTER },
      );

    case "toCenter": {
      if (action.target.kind === "file") {
        const file = action.target.file;
        return updateActive(state, (desk) => ({ ...desk, center: { ...desk.center, file } }));
      }
      const targetId = action.target.sessionId;
      const active = activeDesk(state);
      if (targetId === active.sessionId) {
        return updateActive(state, (desk) => ({
          ...desk,
          center: desk.center.back ? { ...desk.center, file: null } : EMPTY_CENTER,
          pane: navigate(desk.pane, { type: "back" }),
        }));
      }
      const existing = state.desks.find((desk) => desk.id !== state.activeId && desk.sessionId === targetId);
      if (existing) {
        return {
          ...state,
          activeId: existing.id,
          pendingRowJump: state.pendingRowJump?.sessionId === targetId ? state.pendingRowJump : null,
        };
      }
      const from = active.sessionId;
      return updateActive(
        state,
        (desk) => ({
          ...desk,
          sessionId: targetId,
          center: { file: null, back: from ? { from, to: targetId } : null },
          pane: navigate(desk.pane, { type: "back" }),
        }),
        null,
      );
    }

    case "backFromCenter": {
      const active = activeDesk(state);
      if (active.center.file) {
        return updateActive(state, (desk) => ({
          ...desk,
          center: desk.center.back ? { ...desk.center, file: null } : EMPTY_CENTER,
        }));
      }
      const back = active.center.back;
      if (!back || back.to !== active.sessionId) {
        return updateActive(state, (desk) =>
          desk.center.back === null ? desk : { ...desk, center: EMPTY_CENTER },
        );
      }
      const existing = state.desks.find((desk) => desk.id !== state.activeId && desk.sessionId === back.from);
      if (existing) {
        const desks = state.desks.map((desk) =>
          desk.id === state.activeId ? { ...desk, center: EMPTY_CENTER } : desk,
        );
        return { ...state, desks, activeId: existing.id, pendingRowJump: null };
      }
      return updateActive(
        state,
        (desk) => ({ ...desk, sessionId: back.from, center: EMPTY_CENTER }),
        null,
      );
    }

    case "requestRowJump": {
      const nextJump = { sessionId: action.sessionId, row: action.row };
      const active = activeDesk(state);
      if (active.sessionId === action.sessionId && active.center.file) {
        return updateActive(
          state,
          (desk) => ({ ...desk, center: desk.center.back ? { ...desk.center, file: null } : EMPTY_CENTER }),
          nextJump,
        );
      }
      return { ...state, pendingRowJump: nextJump };
    }

    case "clearRowJump":
      return state.pendingRowJump === null ? state : { ...state, pendingRowJump: null };

    default: {
      const unhandled: never = action;
      return unhandled;
    }
  }
}
