import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type Dispatch,
  type ReactNode,
} from "react";
import { syncTitlebarTheme } from "@/lib/native";
import { applyTheme } from "@/lib/theme";
import { useVersions } from "@/lib/versions";
import { draftKey as fileDraftKey, remapFileDraft } from "@/lib/fileDrafts";
import { evictSessions } from "@/lib/sessionEviction";
import { type FileTarget, type OpenFile, type PaneAction, type RailKey, type ViewTarget } from "@/lib/viewTarget";
import { activeDesk, INITIAL_DESKS, reduceDesks, type DeskAction, type DeskState, type PendingRowJump } from "@/lib/workspaces";
import { usePaneLayout } from "@/lib/usePaneLayout";
import type { PreviewMode } from "@/lib/fileContent";

export type { OpenFile, RailKey, ViewTarget };

/** Full-screen surface. `app` is the 3-pane shell; the others take over. */
export type Surface = "app" | "settings" | "files";
export type AssetsCategory = "records" | "conversation-files";
export interface AssetsCounts {
  records: number | null;
  conversationFiles: number | null;
}

/** How wide the right rail should open for a related conversation. */

export interface ShellContextValue {
  versions: ReturnType<typeof useVersions>;
  surface: Surface;
  openApp: () => void;
  openSettings: (panel?: string) => void;
  /** Return from Settings to where it was opened (Assets or app). */
  closeSettings: () => void;
  settingsReturnSurface: "app" | "files";
  /** The Assets center (process & plan records + conversation files). */
  openFiles: (category?: AssetsCategory) => void;
  assetsCategory: AssetsCategory;
  setAssetsCategory: (category: AssetsCategory) => void;
  assetsCounts: AssetsCounts;
  setAssetsCounts: (counts: AssetsCounts) => void;

  settingsPanel: string;
  setSettingsPanel: (panel: string) => void;
  externalAiSetupOpen: boolean;
  openExternalAiSetup: () => void;
  closeExternalAiSetup: () => void;

  leftCollapsed: boolean;
  setLeftCollapsed: (collapsed: boolean) => void;
  layout: ReturnType<typeof usePaneLayout>;

  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;

  /** The side view's navigation — its one owner (lib/viewTarget). */
  rightPanel: RailKey | null;
  toggleRail: (key: RailKey) => void;
  openRail: (key: RailKey) => void;
  closeRight: () => void;
  /** What the open rail shows beyond its list; drawn against its own conversation. */
  target: ViewTarget | null;
  /** Open a target on its rail; the pane keeps its width. A file or a change
   *  becomes an open file. */
  openTarget: (target: ViewTarget, view?: PreviewMode) => void;
  /** The user renamed a file: open copies across all desks follow it. */
  renameFile: (from: FileTarget, to: FileTarget) => void;
  /** Unified Desk + Center + Right-Pane state (lib/workspaces). */
  deskState: DeskState;
  dispatchDesk: Dispatch<DeskAction>;
  /** Pending scroll-to-row jump (Bookmarks / conversation:id#row links). */
  pendingRowJump: PendingRowJump | null;
  clearRowJump: () => void;
  /** Back: to where the user came from, else to the rail's list. */
  closeTarget: () => void;
  /** The open files (owner 2026-11-25), oldest first, and the key of the one on show. */
  openedFiles: OpenFile[];
  activeFile: string | null;
  closeFile: (key: string) => void;
  closeFiles: (keep: string | null) => void;
  activateFile: (key: string) => void;
  setFileView: (key: string, view: PreviewMode) => void;
  /** The side conversation shown, if the view shows one. */
  openConversationId: string | null;
  /** Conversations that are gone (deleted): none of their targets stays or returns. */
  forgetConversations: (sessionIds: string[]) => void;
  /** Open the collapsed pane on the rail open last (drag, keyboard). */
  reopenRight: () => void;

  workspaceRevealPath: string | null;
  revealWorkspacePath: (path: string) => void;
  clearWorkspaceRevealPath: () => void;

  /** Whether thinking blocks start expanded in the transcript (General). */
  thinkingExpanded: boolean;
  setThinkingExpanded: (on: boolean) => void;
  /** Whether finished process runs start expanded in the transcript (General). */
  processExpanded: boolean;
  setProcessExpanded: (on: boolean) => void;

  /** Dark appearance (General). Applied via data-theme on <html>. */
  darkMode: boolean;
  setDarkMode: (on: boolean) => void;

  /** Session-import dialog (triggered from empty state or the list menu). */
  importOpen: boolean;
  setImportOpen: (open: boolean) => void;
}

export interface ShellActionsValue {
  openApp: () => void;
  openTarget: (target: ViewTarget, view?: PreviewMode) => void;
  revealWorkspacePath: (path: string) => void;
  thinkingExpanded: boolean;
  processExpanded: boolean;
}

const ShellContext = createContext<ShellContextValue | null>(null);
const ShellActionsContext = createContext<ShellActionsValue | null>(null);

const THINKING_EXPANDED_KEY = "alt-theory-thinking-expanded";
const PROCESS_EXPANDED_KEY = "alt-theory-process-expanded";
const DARK_MODE_KEY = "alt-theory-dark-mode";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Like readFlag, but an unset key means on (new display preferences start enabled). */
function readFlagDefaultOn(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
}

function writeFlagDefaultOn(key: string, on: boolean): void {
  try {
    if (on) localStorage.removeItem(key);
    else localStorage.setItem(key, "0");
  } catch {
    /* ignore */
  }
}

export function ShellProvider({ children }: { children: ReactNode }) {
  const openModelsFromUrl =
    new URLSearchParams(window.location.search).get("settings") === "models";
  const [surface, setSurface] = useState<Surface>(
    openModelsFromUrl ? "settings" : "app",
  );
  useEffect(() => {
    if (!openModelsFromUrl) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("settings");
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [openModelsFromUrl]);
  const [settingsPanel, setSettingsPanel] = useState("models");
  const [settingsReturnSurface, setSettingsReturnSurface] = useState<"app" | "files">("app");
  const [assetsCategory, setAssetsCategory] = useState<AssetsCategory>("records");
  const [assetsCounts, setAssetsCounts] = useState<AssetsCounts>({
    records: null,
    conversationFiles: null,
  });
  const [externalAiSetupOpen, setExternalAiSetupOpen] = useState(false);
  const versions = useVersions();
  const [searchOpen, setSearchOpen] = useState(false);
  // Unified Desk + Center + Right-Pane state (lib/workspaces + lib/viewTarget).
  const [deskState, dispatchDesk] = useReducer(reduceDesks, INITIAL_DESKS);
  const pane = activeDesk(deskState).pane;
  const dispatchPane = useCallback((action: PaneAction) => dispatchDesk({ type: "pane", action }), []);
  const layout = usePaneLayout(surface, pane.rail !== null);
  const setLeftCollapsed = layout.setLeftCollapsed;
  const [workspaceRevealPath, setWorkspaceRevealPath] = useState<string | null>(null);
  const [thinkingExpanded, setThinkingExpandedState] = useState(() =>
    readFlag(THINKING_EXPANDED_KEY)
  );
  const [processExpanded, setProcessExpandedState] = useState(() =>
    readFlagDefaultOn(PROCESS_EXPANDED_KEY)
  );
  const [darkMode, setDarkModeState] = useState(() => readFlag(DARK_MODE_KEY));
  const [importOpen, setImportOpen] = useState(false);
  const openApp = useCallback(() => {
    setSettingsReturnSurface("app");
    setSurface("app");
  }, []);
  const openSettings = useCallback((panel?: string) => {
    if (panel) setSettingsPanel(panel);
    setSurface((prev) => {
      if (prev === "files") setSettingsReturnSurface("files");
      else if (prev === "app") setSettingsReturnSurface("app");
      return "settings";
    });
  }, []);
  const closeSettings = useCallback(() => {
    setSurface(settingsReturnSurface);
    setSettingsReturnSurface("app");
  }, [settingsReturnSurface]);
  // Second click on the rail entry closes it again (owner 2026-11-26): the
  // files page has no other way back, collapsed or expanded alike.
  const openFiles = useCallback(
    (category?: AssetsCategory) => {
      if (category) {
        setAssetsCategory(category);
        setSurface("files");
      } else {
        setSurface((s) => (s === "files" ? "app" : "files"));
      }
    },
    [],
  );
  const openExternalAiSetup = useCallback(() => setExternalAiSetupOpen(true), []);
  const closeExternalAiSetup = useCallback(() => setExternalAiSetupOpen(false), []);

  const setThinkingExpanded = useCallback((on: boolean) => {
    setThinkingExpandedState(on);
    writeFlag(THINKING_EXPANDED_KEY, on);
  }, []);

  const setProcessExpanded = useCallback((on: boolean) => {
    setProcessExpandedState(on);
    writeFlagDefaultOn(PROCESS_EXPANDED_KEY, on);
  }, []);

  const setDarkMode = useCallback((on: boolean) => {
    setDarkModeState(on);
    writeFlag(DARK_MODE_KEY, on);
  }, []);

  useEffect(() => {
    applyTheme(darkMode);
    syncTitlebarTheme(darkMode ? "dark" : "light");
  }, [darkMode]);

  const toggleRail = useCallback((rail: RailKey) => dispatchPane({ type: "toggle", rail }), [dispatchPane]);
  const openRail = useCallback((rail: RailKey) => dispatchPane({ type: "rail", rail }), [dispatchPane]);
  const closeRight = useCallback(() => dispatchPane({ type: "collapse" }), [dispatchPane]);
  const closeTarget = useCallback(() => dispatchPane({ type: "back" }), [dispatchPane]);
  const forgetConversations = useCallback((sessionIds: string[]) => {
    evictSessions(sessionIds);
    dispatchPane({ type: "forget", sessionIds });
  }, [dispatchPane]);
  const reopenRight = useCallback(() => dispatchPane({ type: "reopen" }), [dispatchPane]);
  const revealWorkspacePath = useCallback((path: string) => {
    setSurface("app");
    dispatchPane({ type: "show", rail: "workspace" });
    setWorkspaceRevealPath(path);
  }, [dispatchPane]);
  const clearWorkspaceRevealPath = useCallback(() => setWorkspaceRevealPath(null), []);

  const openTarget = useCallback((target: ViewTarget, view?: PreviewMode) => dispatchPane({ type: "open", target, view }), [dispatchPane]);
  const renameFile = useCallback((from: FileTarget, to: FileTarget) => {
    if (from.root !== "local" && to.root !== "local") {
      remapFileDraft(
        fileDraftKey(from.sessionId, from.root, from.path),
        fileDraftKey(to.sessionId, to.root, to.path),
      );
    }
    dispatchPane({ type: "renameFile", from, to });
  }, [dispatchPane]);
  const clearRowJump = useCallback(() => dispatchDesk({ type: "clearRowJump" }), []);
  const closeFile = useCallback((key: string) => dispatchPane({ type: "closeFile", key }), [dispatchPane]);
  const closeFiles = useCallback((keep: string | null) => dispatchPane({ type: "closeFiles", keep }), [dispatchPane]);
  const activateFile = useCallback((key: string) => dispatchPane({ type: "activateFile", key }), [dispatchPane]);
  const setFileView = useCallback((key: string, view: PreviewMode) => dispatchPane({ type: "fileView", key, view }), [dispatchPane]);
  const openConversationId = pane.target?.kind === "conversation" ? pane.target.sessionId : null;

  const value = useMemo<ShellContextValue>(
    () => ({
      surface,
      openApp,
      openSettings,
      closeSettings,
      settingsReturnSurface,
      openFiles,
      assetsCategory,
      setAssetsCategory,
      assetsCounts,
      setAssetsCounts,
      settingsPanel,
      setSettingsPanel,
      externalAiSetupOpen,
      versions,
      openExternalAiSetup,
      closeExternalAiSetup,
      // The float shows the full column over the work area.
      leftCollapsed: layout.geometry.leftMini && !layout.geometry.leftFloat,
      setLeftCollapsed,
      layout,
      searchOpen,
      setSearchOpen,
      rightPanel: pane.rail,
      toggleRail,
      openRail,
      closeRight,
      target: pane.target,
      openTarget,
      renameFile,
      deskState,
      dispatchDesk,
      pendingRowJump: deskState.pendingRowJump,
      clearRowJump,
      closeTarget,
      openedFiles: pane.openFiles,
      activeFile: pane.activeFile,
      closeFile,
      closeFiles,
      activateFile,
      setFileView,
      openConversationId,
      forgetConversations,
      reopenRight,
      workspaceRevealPath,
      revealWorkspacePath,
      clearWorkspaceRevealPath,
      thinkingExpanded,
      setThinkingExpanded,
      processExpanded,
      setProcessExpanded,
      darkMode,
      setDarkMode,
      importOpen,
      setImportOpen,
    }),
    [
      surface,
      openApp,
      openSettings,
      closeSettings,
      settingsReturnSurface,
      openFiles,
      assetsCategory,
      setAssetsCategory,
      assetsCounts,
      setAssetsCounts,
      settingsPanel,
      setSettingsPanel,
      externalAiSetupOpen,
      versions,
      openExternalAiSetup,
      closeExternalAiSetup,
      setLeftCollapsed,
      layout,
      searchOpen,
      deskState,
      pane,
      toggleRail,
      openRail,
      closeRight,
      openTarget,
      renameFile,
      dispatchDesk,
      clearRowJump,
      closeTarget,
      closeFile,
      closeFiles,
      activateFile,
      setFileView,
      openConversationId,
      forgetConversations,
      reopenRight,
      workspaceRevealPath,
      revealWorkspacePath,
      clearWorkspaceRevealPath,
      thinkingExpanded,
      setThinkingExpanded,
      processExpanded,
      setProcessExpanded,
      darkMode,
      setDarkMode,
      importOpen,
      setImportOpen,
    ]
  );

  const actionsValue = useMemo<ShellActionsValue>(
    () => ({ openApp, openTarget, revealWorkspacePath, thinkingExpanded, processExpanded }),
    [openApp, openTarget, revealWorkspacePath, thinkingExpanded, processExpanded],
  );

  return (
    <ShellActionsContext.Provider value={actionsValue}>
      <ShellContext.Provider value={value}>{children}</ShellContext.Provider>
    </ShellActionsContext.Provider>
  );
}

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell must be used within ShellProvider");
  return ctx;
}

/** Stable shell navigation callbacks and thinking-fold preference; never changes on pane/window resize. */
export function useShellActions(): ShellActionsValue {
  const ctx = useContext(ShellActionsContext);
  if (!ctx) throw new Error("useShellActions must be used within ShellProvider");
  return ctx;
}
