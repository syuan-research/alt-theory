import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { t } from "@/i18n";
import { fetchDiscovery } from "@/api/discovery";
import type { NavigationSettings, ProjectFolder } from "@/api/config";
import {
  fetchAppInfo,
  getNavigationSettings,
  getSteerSettings,
  getWorkingFolders,
  type GlobalFolderEntry,
  saveNavigationSettings,
  saveSteerSettings,
} from "@/api/config";
import { fetchSessionList } from "@/api/sessions";
import type {
  DiscoveryLists,
  ActiveSubagentDispatch,
  SubagentDispatchOutcome,
  SessionSummary,
  ConfigStatus,
  RuntimeMode,
} from "@/api/types";
import {
  addWorkspace as addWorkspaceRequest,
  removeWorkspace as removeWorkspaceRequest,
  setProjectMainFolder as setProjectMainFolderRequest,
  setSessionWorkspace as setSessionWorkspaceRequest,
} from "@/api/workspaces";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { pruneDrafts, setDraftScope } from "@/lib/draft";
import { stepActivity, type ActivityChange, type ActivityMap, type ActivityMessage } from "@/lib/listActivity";
import { reportStartupReady } from "@/lib/native";
import { buildSessionIndex, type SessionIndex } from "@/lib/sessionList";

/** Why a conversation in the list is asking for attention (alpha.3). */
export type SessionAlert = "done" | "failed" | "approval";


export interface ConfirmRequest {
  message: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: (result?: { checkboxChecked: boolean }) => void;
  /** Optional opt-in checkbox (e.g. whole-folder migration, item 4). */
  checkbox?: { label: string; defaultChecked?: boolean; danger?: boolean };
}

/** A Steer press waiting to ride the next message of its conversation. */
export interface PendingPreset {
  invoke: string | null;
  texts: string[];
}

export interface PresetState {
  name: string;
  ordinal: number;
  turnsLeft: number;
  locked: boolean;
}

/** High-churn live state split out of AppContext so Steer presses and subagent
 *  dispatch ticks do not re-render LeftNav, Desks, Shell, or MainView. */
export interface TurnRun {
  /** When the current run was first seen (null once it ended). */
  startedAt: number | null;
  /** How long the last finished run took (null while running or unknown). */
  durationMs: number | null;
}

export interface AppLiveValue {
  subagentDispatches: Record<string, ActiveSubagentDispatch>;
  subagentOutcomes: Record<string, SubagentDispatchOutcome>;
  /** How long an ended dispatch ran, by dispatch id (bounded: only this app run). */
  subagentDurations: Record<string, number>;
  /** Start/end of the current or last run per session (this app run only). */
  turnRuns: Record<string, TurnRun>;
  /** First observation of a running session (snapshot already active, no transition). */
  noteTurnStarted: (sessionId: string) => void;
  presetStates: Record<string, PresetState | undefined>;
}

/**
 * App-level state only: what exists (assets, conversations,
 * folders), app dialogs, the view mode, and the Steer preset experiment.
 * A conversation's own state lives in its conversation module
 * (hooks/useConversation); what the main view shows lives in MainView.
 */
export interface AppContextValue {
  runtimeMode: RuntimeMode;
  loading: boolean;


  discovery: DiscoveryLists | null;
  /** Re-fetch role/KB/skill lists after the user adds assets in Settings. */
  refreshDiscovery: () => Promise<void>;
  /** Local-mode model config status; carries the active default model. */
  localConfig: ConfigStatus | null;
  /** Re-fetch local provider/default status after Settings changes. */
  refreshLocalConfig: () => Promise<void>;

  /** The conversation list; each row's runStatus is the pushed activity (WP-4). */
  sessions: SessionSummary[];
  /** Precomputed O(1) lookup index over `sessions` (byId, families, heads, mainline). */
  sessionIndex: SessionIndex;
  /**
   * Take a pushed activity picture or change; returns what moved (none for
   * the first picture, which is the baseline). A list change, or activity
   * for a conversation the list lacks, re-reads the list.
   */
  applyActivity: (message: ActivityMessage) => ActivityChange[];
  resetSubagentDispatches: () => void;
  sessionDisplayNames: Record<string, { alias: string; snippet: string }>;
  setSessionDisplayName: (sessionId: string, alias: string) => void;
  sessionsLoading: boolean;
  sessionsError: string | null;
  refreshSessions: () => Promise<void>;

  /** Explicitly added working folders (may be empty of sessions). */
  knownWorkspaces: string[];
  /** Projects (v1.5.1): id, name, main folder, companions. */
  projects: ProjectFolder[];
  /** O(1) project lookup by primaryDir. */
  projectsByDir: Map<string, ProjectFolder>;
  /** Global working folders (settings): index-only, read, or read-write. */
  globalFolders: GlobalFolderEntry[];
  /** True once a working-folders fetch answered (even with an empty list). */
  workingFoldersLoaded: boolean;
  /** Fetch projects + the derived workspace list again. */
  refreshWorkingFolders: () => Promise<void>;
  addKnownWorkspace: (path: string) => Promise<void>;
  removeKnownWorkspace: (path: string) => Promise<void>;
  /** Re-point any existing session's working folder (drag & drop, M4). The
   *  open conversation hears its new folder in its snapshot. */
  repointSession: (sessionId: string, primaryDir: string | null) => Promise<void>;
  /** Change a project's main folder; every conversation of it moves. */
  repointProject: (projectId: string, primaryDir: string) => Promise<number>;

  /** Conversations pinned above the list, in pin order (owner 2026-11-26). */
  pinnedSessions: string[];
  togglePin: (sessionId: string) => void;
  /** When a list click opens another workspace. */
  autoWorkspace: NavigationSettings["autoWorkspace"];
  setAutoWorkspace: (mode: NavigationSettings["autoWorkspace"]) => void;

  /** Steer buttons (skills + `prompt:<name>`, stored in app-settings.json). */
  presetButtons: string[];
  setPresetButtons: (names: string[]) => void;
  steerLayout: "single" | "two-row";
  setSteerLayout: (layout: "single" | "two-row") => void;
  refreshSteerSettings: () => Promise<void>;
  /** Click state machine: inactive → press, active → lock, locked → unlock. */
  pressPreset: (sessionId: string, name: string) => void;
  /** Carry an armed/locked draft Steer preset over when a new conversation materializes. */
  transferPreset: (fromKey: string, toKey: string) => void;
  /** What an armed preset adds to the next message of this conversation. */
  pendingPreset: (sessionId: string | null) => PendingPreset | null;
  /** The next message carried the pending preset: consume it, spend a turn. */
  presetSent: (sessionId: string | null) => void;

  requestConfirm: (request: ConfirmRequest) => void;
}

const AppContext = createContext<AppContextValue | null>(null);
const AppLiveContext = createContext<AppLiveValue | null>(null);

/** Situational preset buttons (v1.4 round 1): turns a press stays active. */
export const PRESET_TURNS = 5;
const DEFAULT_PRESET_BUTTONS = [
  "at-adaptive-aligning",
  "at-show-working-understanding",
  "at-clear-misunderstanding",
  "at-guided-next-steps",
];

export function AppProvider({ children }: { children: ReactNode }) {
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>("alt-theory");
  const [loading, setLoading] = useState(true);
  const [discovery, setDiscovery] = useState<DiscoveryLists | null>(null);
  const [localConfig, setLocalConfig] = useState<ConfigStatus | null>(null);

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionDisplayNames, setSessionDisplayNames] = useState<
    Record<string, { alias: string; snippet: string }>
  >({});
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsSettled, setSessionsSettled] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const [knownWorkspaces, setKnownWorkspaces] = useState<string[]>([]);
  const [projects, setProjects] = useState<ProjectFolder[]>([]);
  const [globalFolders, setGlobalFolders] = useState<GlobalFolderEntry[]>([]);
  /** True once a working-folders fetch answered (even with an empty list). */
  const [workingFoldersLoaded, setWorkingFoldersLoaded] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(
    null,
  );
  const sessionListRequestRef = useRef(0);
  const startupReportedRef = useRef(false);

  const requestConfirm = useCallback((request: ConfirmRequest) => {
    setConfirmRequest(request);
  }, []);

  const loadApp = useCallback(async () => {
    setLoading(true);
    // Drafts on this device: one scope, the editors open once it is set.
    setDraftScope("local");
    try {
      const [info, discovered] = await Promise.all([
        fetchAppInfo(),
        fetchDiscovery().catch(() => null),
      ]);
      setRuntimeMode(info.app?.runtimeMode ?? "alt-theory");
      setLocalConfig(info.localConfig ?? null);
      setDiscovery(discovered);
    } catch {
      setDiscovery(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshLocalConfig = useCallback(async () => {
    const info = await fetchAppInfo();
    setLocalConfig(info.localConfig ?? null);
  }, []);

  useEffect(() => {
    void loadApp();
  }, [loadApp]);

  const refreshSteerSettings = useCallback(async () => {
    try {
      const saved = await getSteerSettings();
      if (saved.buttons !== null) {
        setPresetButtonsState(saved.buttons);
      }
      setSteerLayoutState(saved.layout);
    } catch {
      /* keep current in-memory state */
    }
  }, []);

  const refreshDiscovery = useCallback(async () => {
    try {
      setDiscovery(await fetchDiscovery());
      void refreshSteerSettings();
    } catch {
      /* keep the current lists */
    }
  }, [refreshSteerSettings]);

  const refreshSessions = useCallback(async () => {
    const requestId = ++sessionListRequestRef.current;
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const list = await fetchSessionList();
      if (requestId !== sessionListRequestRef.current) return;
      setSessions(list);
      // Drafts of conversations that are gone go too (never one open this run).
      pruneDrafts(new Set(list.map((session) => session.sessionId)));
      setSessionDisplayNames(
        Object.fromEntries(
          list.map((session) => [
            session.sessionId,
            { alias: session.alias ?? "", snippet: session.snippet ?? "" },
          ]),
        ),
      );
    } catch (err) {
      if (requestId === sessionListRequestRef.current) {
        setSessionsError(
          err instanceof Error ? err.message : t("Could not load conversations"),
        );
      }
    } finally {
      if (requestId === sessionListRequestRef.current) {
        setSessionsLoading(false);
        setSessionsSettled(true);
      }
    }
  }, []);

  const setSessionDisplayName = useCallback((sessionId: string, alias: string) => {
    setSessionDisplayNames((prev) => ({
      ...prev,
      [sessionId]: { ...(prev[sessionId] ?? { snippet: "" }), alias },
    }));
  }, []);

  // Kick off the session list on mount in parallel with loadApp() (setDraftScope
  // runs synchronously at the top of loadApp before any await).
  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  useEffect(() => {
    if (startupReportedRef.current || loading || !sessionsSettled) return;
    startupReportedRef.current = true;
    const raf = window.requestAnimationFrame(() => reportStartupReady());
    return () => window.cancelAnimationFrame(raf);
  }, [loading, sessionsSettled]);

  // List activity is pushed (WP-4): the socket brings the whole picture on
  // (re)connect and every change after it; nothing polls.
  const [activity, setActivity] = useState<ActivityMap>(null);
  const activityRef = useRef(activity);
  const [subagentDispatches, setSubagentDispatches] = useState<Record<string, ActiveSubagentDispatch>>({});
  const subagentDispatchesRef = useRef<Record<string, ActiveSubagentDispatch>>({});
  const [subagentOutcomes, setSubagentOutcomes] = useState<Record<string, SubagentDispatchOutcome>>({});
  const [subagentDurations, setSubagentDurations] = useState<Record<string, number>>({});
  const resetSubagentDispatches = useCallback(() => {
    subagentDispatchesRef.current = {};
    setSubagentDispatches({});
  }, []);
  const [turnRuns, setTurnRuns] = useState<Record<string, TurnRun>>({});
  const turnRunsRef = useRef<Record<string, TurnRun>>({});
  const setTurnRun = useCallback((sessionId: string, run: TurnRun) => {
    const next = { ...turnRunsRef.current, [sessionId]: run };
    turnRunsRef.current = next;
    setTurnRuns(next);
  }, []);
  const noteTurnStarted = useCallback((sessionId: string) => {
    if (turnRunsRef.current[sessionId]?.startedAt != null) return;
    setTurnRun(sessionId, { startedAt: Date.now(), durationMs: null });
  }, [setTurnRun]);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const refreshTimer = useRef<number | null>(null);
  const refreshSoon = useCallback(() => {
    if (refreshTimer.current !== null) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      void refreshSessions();
    }, 150);
  }, [refreshSessions]);
  const applyActivity = useCallback(
    (message: ActivityMessage): ActivityChange[] => {
      const { next, changes } = stepActivity(activityRef.current, message);
      for (const { sessionId, before, now } of changes) {
        const activeBefore = before === "running" || before === "awaiting-approval";
        const activeNow = now === "running" || now === "awaiting-approval";
        if (!activeBefore && activeNow) noteTurnStarted(sessionId);
        else if (activeBefore && !activeNow) {
          const startedAt = turnRunsRef.current[sessionId]?.startedAt;
          setTurnRun(sessionId, { startedAt: null, durationMs: startedAt != null ? Date.now() - startedAt : null });
        }
      }
      if (message.type === "activity_snapshot") {
        const snapshot = message.payload.subagentDispatches ?? {};
        subagentDispatchesRef.current = snapshot;
        setSubagentDispatches(snapshot);
      } else {
        const { sessionId, subagentDispatch, endedSubagentDispatch } = message.payload;
        if (endedSubagentDispatch) {
          const { id, outcome } = endedSubagentDispatch;
          const startedAt = Object.values(subagentDispatchesRef.current).find((item) => item.id === id)?.startedAt;
          if (startedAt != null) {
            const duration = Date.now() - startedAt;
            setSubagentDurations((current) => ({ ...current, [id]: duration }));
          }
          setSubagentOutcomes((current) => ({ ...current, [id]: outcome }));
        }
        if (subagentDispatch !== undefined) {
          const next = { ...subagentDispatchesRef.current };
          if (subagentDispatch) next[sessionId] = subagentDispatch;
          else delete next[sessionId];
          subagentDispatchesRef.current = next;
          setSubagentDispatches(next);
        }
      }
      activityRef.current = next;
      setActivity(next);
      // The rows' other facts (order, snippet, message count, openable) move
      // with the activity and with the list itself: re-read the list then,
      // once for a burst. The run state itself never comes from that read.
      const listMoved =
        message.type === "session_activity" &&
        (message.payload.listChanged ||
          !sessionsRef.current.some((row) => row.sessionId === message.payload.sessionId));
      // Entering or leaving an approval during the same turn only changes
      // the badge. A turn starting or settling also moves durable row data.
      const turnMoved = changes.some(({ before, now }) =>
        before === "idle" || before === "failed" || now === "idle" || now === "failed",
      );
      if (listMoved || turnMoved) refreshSoon();
      return changes;
    },
    [refreshSoon, noteTurnStarted, setTurnRun],
  );
  const listed = useMemo(() => {
    if (!activity) return sessions;
    let changed = false;
    const next = sessions.map((row) => {
      const status = activity[row.sessionId] ?? "idle";
      if (row.runStatus === status) return row;
      changed = true;
      return { ...row, runStatus: status };
    });
    return changed ? next : sessions;
  }, [activity, sessions]);
  const sessionIndex = useMemo(() => buildSessionIndex(listed), [listed]);
  const projectsByDir = useMemo(
    () => new Map(projects.map((project) => [project.primaryDir, project])),
    [projects],
  );

  const refreshWorkingFolders = useCallback(async () => {
    try {
      const folders = await getWorkingFolders();
      setProjects(folders.projects);
      setKnownWorkspaces(folders.knownWorkspaces);
      setGlobalFolders(folders.global);
      setWorkingFoldersLoaded(true);
    } catch {
      /* endpoint unavailable */
    }
  }, []);

  const addKnownWorkspace = useCallback(
    async (path: string) => {
      await addWorkspaceRequest(path);
      await refreshWorkingFolders();
    },
    [refreshWorkingFolders],
  );

  const removeKnownWorkspace = useCallback(
    async (path: string) => {
      await removeWorkspaceRequest(path);
      await refreshWorkingFolders();
    },
    [refreshWorkingFolders],
  );

  const repointSession = useCallback(
    async (targetSessionId: string, primaryDir: string | null) => {
      await setSessionWorkspaceRequest(targetSessionId, primaryDir);
      void refreshSessions();
    },
    [refreshSessions],
  );

  /** Change a project's main folder (v1.5.1); returns how many conversations moved. */
  const repointProject = useCallback(
    async (projectId: string, primaryDir: string) => {
      const result = await setProjectMainFolderRequest(projectId, primaryDir);
      await refreshWorkingFolders();
      void refreshSessions();
      return result.movedCount;
    },
    [refreshSessions, refreshWorkingFolders],
  );

  useEffect(() => {
    void refreshWorkingFolders();
  }, [refreshWorkingFolders]);

  // --- Pins and workspaces (owner 2026-11-26), kept in app settings ---
  const [navigation, setNavigation] = useState<NavigationSettings>({ pinnedSessions: [], autoWorkspace: "always" });
  const navRef = useRef(navigation);
  navRef.current = navigation;
  const navQueueRef = useRef(Promise.resolve());
  useEffect(() => {
    void getNavigationSettings().then((loaded) => {
      navRef.current = loaded;
      setNavigation(loaded);
    }).catch(() => undefined);
  }, []);
  const commitNavigation = useCallback((compute: (current: NavigationSettings) => Partial<NavigationSettings>) => {
    const previous = navRef.current;
    const patch = compute(previous);
    const optimistic = { ...previous, ...patch };
    navRef.current = optimistic;
    setNavigation(optimistic);
    navQueueRef.current = navQueueRef.current
      .then(() => saveNavigationSettings(patch))
      .then((saved) => {
        navRef.current = saved;
        setNavigation(saved);
      })
      .catch((error) => {
        navRef.current = previous;
        setNavigation(previous);
        window.alert(error instanceof Error ? error.message : String(error));
      });
  }, []);
  const togglePin = useCallback((sessionId: string) => {
    commitNavigation((current) => ({
      pinnedSessions: current.pinnedSessions.includes(sessionId)
        ? current.pinnedSessions.filter((id) => id !== sessionId)
        : [...current.pinnedSessions, sessionId],
    }));
  }, [commitNavigation]);
  const setAutoWorkspace = useCallback((autoWorkspace: NavigationSettings["autoWorkspace"]) => {
    commitNavigation(() => ({ autoWorkspace }));
  }, [commitNavigation]);

  // --- Steer buttons & layout (persisted in app-settings.json; migrates legacy localStorage once) ---
  const readLegacyPresetButtons = (): string[] => {
    try {
      const stored = JSON.parse(
        window.localStorage.getItem("alt-preset-buttons") ?? "null",
      );
      if (!Array.isArray(stored) || !stored.length) return DEFAULT_PRESET_BUTTONS;
      const names = stored
        .filter((name: string) => !["disagree-well", "uncertainty-report"].includes(name))
        .map((name: string) => name === "confirm-why" ? "show-working-understanding" : name);
      return names.join("|") ===
        "adaptive-aligning|show-working-understanding|guided-next-steps|clear-misunderstanding"
        ? DEFAULT_PRESET_BUTTONS
        : names.map((name: string) => name.startsWith("at-") || name.startsWith("prompt:") ? name : `at-${name}`);
    } catch {
      return DEFAULT_PRESET_BUTTONS;
    }
  };
  const [presetButtons, setPresetButtonsState] = useState<string[]>(readLegacyPresetButtons);
  const [steerLayout, setSteerLayoutState] = useState<"single" | "two-row">("single");
  useEffect(() => {
    let alive = true;
    void getSteerSettings()
      .then((saved) => {
        if (!alive) return;
        setSteerLayoutState(saved.layout);
        if (saved.buttons !== null) {
          setPresetButtonsState(saved.buttons);
        } else {
          const initial = readLegacyPresetButtons();
          setPresetButtonsState(initial);
          void saveSteerSettings({ buttons: initial, layout: saved.layout }).catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const setPresetButtons = useCallback((names: string[]) => {
    const next = [...new Set(names.filter(Boolean))];
    setPresetButtonsState(next);
    void saveSteerSettings({ buttons: next }).catch(() => undefined);
  }, []);
  const setSteerLayout = useCallback((layout: "single" | "two-row") => {
    setSteerLayoutState(layout);
    void saveSteerSettings({ layout }).catch(() => undefined);
  }, []);
  const [presetStates, setPresetStates] = useState<AppLiveValue["presetStates"]>({});
  const presetStatesRef = useRef(presetStates);
  presetStatesRef.current = presetStates;
  // Stage semantics (owner 2026-08-04): press/lock/release NEVER spend a
  // turn of their own — announcements ride the user's next message, and the
  // press rides it as the actual /skill: invoke. Keyed by session so an
  // armed preset never leaks into another conversation (opus B2).
  const pendingPresets = useRef(new Map<string, PendingPreset>());

  const pendingPreset = useCallback((sessionId: string | null) => {
    const pending = sessionId ? pendingPresets.current.get(sessionId) : undefined;
    return pending && (pending.invoke || pending.texts.length)
      ? { invoke: pending.invoke, texts: [...pending.texts] }
      : null;
  }, []);

  const presetSent = useCallback((forSessionId: string | null) => {
    if (!forSessionId) return;
    pendingPresets.current.delete(forSessionId);
    setPresetStates((states) => {
      const current = states[forSessionId];
      if (!current || current.locked) return states;
      const next = { ...states };
      if (current.turnsLeft > 1) next[forSessionId] = { ...current, turnsLeft: current.turnsLeft - 1 };
      else delete next[forSessionId];
      return next;
    });
  }, []);

  const pressPreset = useCallback(
    (sessionId: string, name: string) => {
      const ordinal = presetButtons.indexOf(name) + 1;
      if (ordinal === 0) return;
      const prior = presetStatesRef.current[sessionId];
      const active = prior?.name === name ? prior : undefined;
      const pending = pendingPresets.current.get(sessionId) ?? { invoke: null, texts: [] };
      pendingPresets.current.set(sessionId, pending);
      if (!active) {
        // Switching from a different, already-announced preset: release it
        // in the same ride-along.
        const priorAnnounced = prior && pending.invoke !== prior.name;
        pending.invoke = name;
        pending.texts = priorAnnounced
          ? [
              `Preset command #${prior.ordinal} (${prior.name}) is released; stop applying it.`,
            ]
          : [];
        pending.texts.push(
          `[IMPORTANT] The user pressed preset command #${ordinal} (${name}) — a manual trigger that signals what they expect right now. It normally applies for the next 3-5 turns. Fit its requirements into the current situation rather than restarting from scratch.`,
        );
        setPresetStates((states) => ({
          ...states,
          [sessionId]: { name, ordinal, turnsLeft: PRESET_TURNS, locked: false },
        }));
        return;
      }
      if (!active.locked) {
        pending.texts.push(
          `[IMPORTANT] The user locked preset command #${ordinal} (${name}): it now applies to every turn until you are told it is released.`,
        );
        setPresetStates((states) => ({ ...states, [sessionId]: { ...active, locked: true } }));
        return;
      }
      // Unlock. Nothing announced yet (armed + locked without a message in
      // between) → just clear; otherwise the release rides the next message.
      if (pending.invoke === name) {
        pendingPresets.current.delete(sessionId);
      } else {
        pending.texts.push(
          `Preset command #${ordinal} (${name}) is released; stop applying it.`,
        );
      }
      setPresetStates((states) => {
        const next = { ...states };
        delete next[sessionId];
        return next;
      });
    },
    [presetButtons],
  );

  const transferPreset = useCallback((fromKey: string, toKey: string) => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    const pending = pendingPresets.current.get(fromKey);
    if (pending) {
      pendingPresets.current.set(toKey, pending);
      pendingPresets.current.delete(fromKey);
    }
    setPresetStates((states) => {
      const current = states[fromKey];
      if (!current) return states;
      const next = { ...states, [toKey]: current };
      delete next[fromKey];
      return next;
    });
  }, []);

  const liveValue = useMemo<AppLiveValue>(
    () => ({ subagentDispatches, subagentOutcomes, subagentDurations, turnRuns, noteTurnStarted, presetStates }),
    [subagentDispatches, subagentOutcomes, subagentDurations, turnRuns, noteTurnStarted, presetStates],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      runtimeMode,
      loading,
      discovery,
      refreshDiscovery,
      localConfig,
      refreshLocalConfig,
      sessions: sessionIndex.sessions,
      sessionIndex,
      applyActivity,
      resetSubagentDispatches,
      sessionDisplayNames,
      setSessionDisplayName,
      sessionsLoading,
      sessionsError,
      refreshSessions,
      knownWorkspaces,
      projects,
      projectsByDir,
      globalFolders,
      workingFoldersLoaded,
      refreshWorkingFolders,
      addKnownWorkspace,
      removeKnownWorkspace,
      repointSession,
      repointProject,
      pinnedSessions: navigation.pinnedSessions,
      togglePin,
      autoWorkspace: navigation.autoWorkspace,
      setAutoWorkspace,
      presetButtons,
      setPresetButtons,
      steerLayout,
      setSteerLayout,
      refreshSteerSettings,
      pressPreset,
      transferPreset,
      pendingPreset,
      presetSent,
      requestConfirm,
    }),
    [
      runtimeMode,
      loading,
      discovery,
      refreshDiscovery,
      localConfig,
      refreshLocalConfig,
      sessionIndex,
      applyActivity,
      resetSubagentDispatches,
      sessionDisplayNames,
      setSessionDisplayName,
      sessionsLoading,
      sessionsError,
      refreshSessions,
      knownWorkspaces,
      projects,
      projectsByDir,
      globalFolders,
      workingFoldersLoaded,
      refreshWorkingFolders,
      addKnownWorkspace,
      removeKnownWorkspace,
      repointSession,
      repointProject,
      navigation,
      togglePin,
      setAutoWorkspace,
      presetButtons,
      setPresetButtons,
      steerLayout,
      setSteerLayout,
      refreshSteerSettings,
      pressPreset,
      transferPreset,
      pendingPreset,
      presetSent,
      requestConfirm,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      <AppLiveContext.Provider value={liveValue}>
        {children}
      </AppLiveContext.Provider>
      <ConfirmDialog
        open={Boolean(confirmRequest)}
        message={confirmRequest?.message ?? ""}
        details={confirmRequest?.details}
        confirmLabel={confirmRequest?.confirmLabel}
        cancelLabel={confirmRequest?.cancelLabel}
        checkbox={confirmRequest?.checkbox}
        onConfirm={(result) => {
          confirmRequest?.onConfirm(result);
          setConfirmRequest(null);
        }}
        onCancel={() => setConfirmRequest(null)}
      />
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used within AppProvider");
  }
  return ctx;
}

export function useAppLive(): AppLiveValue {
  const ctx = useContext(AppLiveContext);
  if (!ctx) {
    throw new Error("useAppLive must be used within AppProvider");
  }
  return ctx;
}
