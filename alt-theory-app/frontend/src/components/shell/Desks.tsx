import { useMemo, useState, useSyncExternalStore, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { t } from "@/i18n";
import { useApp } from "@/context/AppProvider";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { useDraftProjectDir } from "@/lib/draft";
import { folderLabel, sessionTitle } from "@/lib/sessionList";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { useSessionActions } from "@/components/shell/sessionActions";
import { NameForm } from "@/components/inspector/FolderList";
import { openFileName } from "@/lib/fileMenu";
import { Grab } from "@/components/ui/Grab";
import { draggableSession, draggedSession, hasDraggedSession } from "@/lib/sessionDrag";
import { useListHover } from "@/lib/listLocate";

/**
 * Desks (工作位, owner 2026-11-26): shown in the left list, as a card on the
 * composer's deck, or both — never neither, so they can always be found
 * again. The left block folds upward into a row of dots, one per desk.
 */

export const DESK_ICON = "ph-browsers";

type Place = "left" | "deck";
const PLACES_KEY = "alt-desk-places";
const FOLD_KEY = "alt-desks-folded";

function readPlaces(): Place[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(PLACES_KEY) ?? "null");
    if (Array.isArray(value) && value.length && value.every((p) => p === "left" || p === "deck")) return value as Place[];
  } catch { /* fall back */ }
  return ["left"];
}
let places = readPlaces();
const placeListeners = new Set<() => void>();
const subscribePlaces = (listener: () => void) => { placeListeners.add(listener); return () => { placeListeners.delete(listener); }; };

export function useDeskPlaces(): Place[] {
  return useSyncExternalStore(subscribePlaces, () => places);
}

function togglePlace(place: Place) {
  const next = places.includes(place) ? places.filter((p) => p !== place) : [...places, place];
  if (!next.length) return;
  places = next;
  try { window.localStorage.setItem(PLACES_KEY, JSON.stringify(next)); } catch { /* per-device convenience */ }
  placeListeners.forEach((listener) => listener());
}

/** The desks with what each shows: its conversation's title and where it lives. */
export function useDeskRows() {
  const app = useApp();
  const main = useMainView();
  const draftProject = useDraftProjectDir();
  return useMemo(() => {
    const byId = app.sessionIndex.byId;
    const projectByDir = app.projectsByDir;
    return main.workspaces.map((desk) => {
      const summary = desk.sessionId ? byId.get(desk.sessionId) : undefined;
      const dir = desk.sessionId ? summary?.workspacePrimaryDir : draftProject;
      const conversationTitle = summary ? sessionTitle(summary, app.sessionDisplayNames, app.sessions) : undefined;
      // A file sent to the center names the desk while it is there (owner 2026-11-27).
      const file = desk.file ? openFileName(desk.file) : null;
      return {
        id: desk.id,
        sessionId: desk.sessionId,
        familyId: summary ? app.sessionIndex.familyKeyOf(summary) : undefined,
        active: desk.active,
        file: Boolean(file),
        title: file || conversationTitle || t("New conversation"),
        drag: draggableSession(desk.sessionId ?? undefined, conversationTitle),
        place: dir ? projectByDir.get(dir)?.name ?? folderLabel(dir) : t("Standalone"),
      };
    });
  }, [app.sessions, app.sessionIndex, app.projectsByDir, app.sessionDisplayNames, main.workspaces, draftProject]);
}

type DeskRow = ReturnType<typeof useDeskRows>[number];
type RenameTarget = { deskId: number; sessionId: string; name: string };

/** Right-click on desks anywhere: where they show, and (in the left list) fold. */
function useDeskMenu(fold?: { folded: boolean; toggle: () => void }) {
  const menu = useContextMenu();
  const shown = useDeskPlaces();
  const item = (place: Place, label: string): ContextMenuItem => {
    const on = shown.includes(place);
    return { label, icon: on ? "ph-check" : "menu-blank", disabled: on && shown.length === 1, onSelect: () => togglePlace(place) };
  };
  const open = (event: ReactMouseEvent) => menu.open(event, [
    item("left", t("Show in the list")),
    item("deck", t("Show on the composer")),
    ...(fold ? [{ label: fold.folded ? t("Unfold") : t("Fold"), icon: fold.folded ? "ph-caret-down" : "ph-caret-up", separator: true, onSelect: fold.toggle }] : []),
  ]);
  return { open, element: menu.element };
}

/** One desk that holds a conversation: the full conversation menu on its row. */
function DeskConversationRow({
  row,
  open,
  renaming,
  onStartRename,
  onEndRename,
}: {
  row: DeskRow;
  open: (id: number) => void;
  renaming: RenameTarget | null;
  onStartRename: (name: string) => void;
  onEndRename: () => void;
}) {
  const main = useMainView();
  const menu = useContextMenu();
  const sessionActions = useSessionActions();
  const listHover = useListHover();
  const sessionId = row.sessionId;
  const contextItems = () => sessionId ? sessionActions.buildMenu(sessionId, {
    surface: "list",
    onRename: (_target, currentName) => onStartRename(currentName),
  }) : [];
  return (
    <>
      <div className="session-row workspace-row">
        {renaming ? (
          <div className="session-rename-wrap" onContextMenu={(event) => event.stopPropagation()}>
            <NameForm
              initial={renaming.name}
              label={t("Conversation name")}
              onSubmit={async (name) => {
                const saved = await main.renameSession(renaming.sessionId, name);
                if (saved) onEndRename();
                return saved;
              }}
              onCancel={onEndRename}
            />
          </div>
        ) : (
          <>
            <button type="button" className={`sess${row.active ? " active" : ""}`} data-tip={`${row.title} · ${row.place}`} {...row.drag} {...listHover(row.sessionId, row.familyId)} onClick={() => open(row.id)} {...(sessionId ? menu.bind(contextItems) : {})}>
              {row.file ? <i className="ph ph-file-text desk-file" aria-hidden="true" /> : null}
              <span className="s-title">{row.title}</span>
              <span className="workspace-place">{row.place}</span>
            </button>
            <button type="button" className="workspace-close" aria-label={t("Close desk")} data-tip={t("Close desk")} onClick={() => main.closeWorkspace(row.id)}>
              <i className="ph ph-x" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {sessionId ? menu.element : null}
    </>
  );
}

/** A folded desk dot still offers the conversation menu on right-click. */
function DeskDot({
  row,
  open,
  onStartRename,
}: {
  row: DeskRow;
  open: (id: number) => void;
  onStartRename: (name: string) => void;
}) {
  const menu = useContextMenu();
  const sessionActions = useSessionActions();
  const listHover = useListHover();
  const sessionId = row.sessionId;
  const contextItems = () => sessionId ? sessionActions.buildMenu(sessionId, {
    surface: "list",
    onRename: (_target, currentName) => onStartRename(currentName),
  }) : [];
  return (
    <>
      <button
        type="button"
        className={`desk-dot${row.active ? " on" : ""}`}
        aria-label={row.title}
        aria-current={row.active || undefined}
        data-tip={`${row.title} · ${row.place}`}
        {...row.drag}
        {...listHover(row.sessionId, row.familyId)}
        onClick={() => open(row.id)}
        {...(sessionId ? menu.bind(contextItems) : {})}
      />
      {sessionId ? menu.element : null}
    </>
  );
}

/** One chip on the composer deck: its conversation menu on right-click. */
function DeskChip({
  row,
  open,
  renaming,
  onStartRename,
  onEndRename,
}: {
  row: DeskRow;
  open: (id: number) => void;
  renaming: RenameTarget | null;
  onStartRename: (name: string) => void;
  onEndRename: () => void;
}) {
  const main = useMainView();
  const menu = useContextMenu();
  const sessionActions = useSessionActions();
  const listHover = useListHover();
  const sessionId = row.sessionId;
  const contextItems = () => sessionId ? sessionActions.buildMenu(sessionId, {
    surface: "list",
    onRename: (_target, currentName) => onStartRename(currentName),
  }) : [];
  return (
    <>
      {renaming ? (
        <div className="desk-chip-rename" onContextMenu={(event) => event.stopPropagation()}>
          <NameForm
            initial={renaming.name}
            label={t("Conversation name")}
            onSubmit={async (name) => {
              const saved = await main.renameSession(renaming.sessionId, name);
              if (saved) onEndRename();
              return saved;
            }}
            onCancel={onEndRename}
          />
        </div>
      ) : (
        <button
          type="button"
          className={`steer-chip desk-chip${row.active ? " on" : ""}`}
          aria-current={row.active || undefined}
          data-tip={`${row.title} · ${row.place}`}
          {...row.drag}
          {...listHover(row.sessionId, row.familyId)}
          onClick={() => open(row.id)}
          {...(sessionId ? menu.bind(contextItems) : {})}
        >
          {row.file ? <i className="ph ph-file-text" aria-hidden="true" /> : null}
          <span className="steer-label">{row.title}</span>
        </button>
      )}
      {sessionId ? menu.element : null}
    </>
  );
}

export function useDeskDrop() {
  const { addConversationDesk } = useMainView();
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!hasDraggedSession(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop(event: DragEvent<HTMLElement>) {
      const sessionId = draggedSession(event);
      if (!sessionId) return;
      event.preventDefault();
      event.stopPropagation();
      addConversationDesk(sessionId);
    },
  };
}

/** The left list's desks block. */
export function DesksBlock() {
  const main = useMainView();
  const shell = useShell();
  const rows = useDeskRows();
  const [folded, setFoldedState] = useState(() => { try { return window.localStorage.getItem(FOLD_KEY) === "1"; } catch { return false; } });
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const setFolded = (next: boolean) => {
    setFoldedState(next);
    try { window.localStorage.setItem(FOLD_KEY, next ? "1" : "0"); } catch { /* per-device convenience */ }
  };
  const toggle = () => setFolded(!folded);
  const menu = useDeskMenu({ folded, toggle });
  const deskDrop = useDeskDrop();
  const open = (id: number) => { shell.openApp(); main.switchWorkspace(id); };

  return (
    <div className="workspaces-pinned" onContextMenu={menu.open}>
      <div className={`workspaces-box${folded ? " folded" : ""}`} {...deskDrop}>
        {folded ? (
          <div className="desk-strip" onClick={(event) => { if (event.target === event.currentTarget) setFolded(false); }}>
            <i className={`ph ${DESK_ICON} section-icon`} aria-hidden="true" />
            {rows.map((row) => (
              <DeskDot
                key={row.id}
                row={row}
                open={open}
                onStartRename={(name) => {
                  if (!row.sessionId) return;
                  setFolded(false);
                  setRenameTarget({ deskId: row.id, sessionId: row.sessionId, name });
                }}
              />
            ))}
            <span className="ws-count">{rows.length}</span>
          </div>
        ) : (
          <>
            <div className="workspace-list-head"><span className="workspace-list-title"><i className={`ph ${DESK_ICON} section-icon`} aria-hidden="true" /><span className="lbl">{t("Desks")}</span></span><span className="ws-count">{rows.length}</span></div>
            {rows.map((row) => (
              <DeskConversationRow
                key={row.id}
                row={row}
                open={open}
                renaming={renameTarget?.deskId === row.id ? renameTarget : null}
                onStartRename={(name) => {
                  if (!row.sessionId) return;
                  setRenameTarget({ deskId: row.id, sessionId: row.sessionId, name });
                }}
                onEndRename={() => setRenameTarget(null)}
              />
            ))}
          </>
        )}
        {/* The grabber: the composer deck's handle turned on its side. */}
        <Grab className="desk-grab" folded={folded} onFold={setFolded} toward="up" />
      </div>
      {menu.element}
    </div>
  );
}

/** The desks card's contents on the composer deck: one chip per desk. */
export function DeskChips({ chipsRef }: { chipsRef?: React.Ref<HTMLDivElement> }) {
  const main = useMainView();
  const shell = useShell();
  const rows = useDeskRows();
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const menu = useDeskMenu();
  const open = (id: number) => { shell.openApp(); main.switchWorkspace(id); };
  return (
    <>
      <div className="steer-chips desk-chips" ref={chipsRef} onContextMenu={menu.open}>
        {rows.map((row) => (
          <DeskChip
            key={row.id}
            row={row}
            open={open}
            renaming={renameTarget?.deskId === row.id ? renameTarget : null}
            onStartRename={(name) => {
              if (!row.sessionId) return;
              setRenameTarget({ deskId: row.id, sessionId: row.sessionId, name });
            }}
            onEndRename={() => setRenameTarget(null)}
          />
        ))}
      </div>
      {menu.element}
    </>
  );
}
