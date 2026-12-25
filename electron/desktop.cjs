const { isLoopbackWebUrl } = require("./loopback-url.cjs");
/**
 * Alt Theory — Electron desktop bundle entry.
 *
 * Starts the bundled backend IN-PROCESS (compiled JS, not tsx; no child spawn)
 * and loads the shell in a desktop window.
 *
 * The desktop backend ships as ESM (dist-bundle/) and loads through
 * electron/bundle-server.cjs.
 *
 * No-login posture: loads http://127.0.0.1:PORT/ (the local app has no
 * accounts).
 *
 * Model config: does NOT set ALT_THEORY_MODEL_* env. The config GUI writes
 * Pi-native models.json/auth.json/settings.json; Pi resolves them at launch when
 * no env override is present. Setting env here would override the GUI's choice.
 */

const { app, BrowserWindow, dialog, ipcMain, shell, Menu, Tray, powerSaveBlocker } = require("electron");
const {
  normalizeSummary,
  hasPendingWork,
  shouldKeepAliveOnLastWindowClosed,
  buildPendingWorkSummaryLines,
  buildTrayTooltip,
  buildQuitConfirmationCopy,
  createSleepBlockerController,
} = require("./desktop-lifecycle.cjs");
const path = require("path");
const fs = require("fs");
const os = require("os");
const https = require("https");
const { performance } = require("perf_hooks");
const appUpdate = require("./app-update.cjs");
const { configureHardwareAcceleration } = require("./hardware-acceleration.cjs");
const { configureResourcePaths } = require("./bundle-paths.cjs");
const { cliInvocation, listDestinations, installSkill } = require("./external-agent-skill.cjs");
const {
  cleanRow,
  isSessionId,
  parseArgvLabTarget,
  parseArgvTarget,
  parseLabUrl,
  parseSessionUrl,
  resolveProfile,
  seedProfileConfig,
  sessionLink,
} = require("./profile.cjs");

// Existing workaround for Win11 25H2 Chromium sandbox startup crashes.
app.commandLine.appendSwitch("no-sandbox");

const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";

// One desktop profile per data directory. The daily app keeps its usual
// ~/.alt-theory directories; an isolated experiment profile passes
// --data-dir (or ALT_THEORY_DATA_DIR) and gets its own data, Pi model config,
// Chromium user data, port preference and single-instance lock.
const HOME = os.homedir();
const profile = resolveProfile({ argv: process.argv.slice(1), env: process.env, home: HOME });
if (!process.env.ALT_THEORY_DATA_DIR) process.env.ALT_THEORY_DATA_DIR = profile.dataDir;
if (!process.env.PI_CODING_AGENT_DIR) process.env.PI_CODING_AGENT_DIR = profile.piDir;
fs.mkdirSync(profile.dataDir, { recursive: true });
fs.mkdirSync(profile.piDir, { recursive: true });
if (profile.userDataDir) {
  fs.mkdirSync(profile.userDataDir, { recursive: true });
  app.setPath("userData", profile.userDataDir);
}
let seededProfileConfig = [];
const LOCAL_STATE_ROOT = profile.isDefault ? path.join(HOME, ".alt-theory") : profile.profileRoot;
const LOCAL_DATA_DIR = profile.dataDir;
const LOCAL_PI_AGENT_DIR = profile.piDir;
const LOCAL_LOG_DIR = path.join(LOCAL_STATE_ROOT, "logs");
const LOCAL_LOG_PATH = path.join(LOCAL_LOG_DIR, "bundle-debug.log");
fs.mkdirSync(LOCAL_LOG_DIR, { recursive: true });

// A second launch of the same profile (shortcut click, CLI open or protocol
// link) wakes the running window instead of starting another server.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  // Exit synchronously before touching electron-gpu.json or booting backend.
  app.exit(0);
} else {
  // Refresh the isolated profile's model config only in the instance that owns
  // the profile: a second launch (shortcut click / protocol link) must not
  // overwrite files underneath the running Lab backend.
  try {
    seededProfileConfig = seedProfileConfig({ profile, home: HOME });
  } catch (error) {
    log("Could not sync profile model config from daily: " + (error instanceof Error ? error.message : String(error)));
  }
  app.on("second-instance", (_event, argv) => {
    const labTarget = parseArgvLabTarget(argv);
    if (labTarget) {
      openOrFocusLabWindow(labTarget.expId);
      return;
    }
    const target = parseArgvTarget(argv);
    if (target) deliverOpenTarget(target);
    else bringMainWindowToFront();
  });
}
if (isMac) {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    const labTarget = parseLabUrl(url);
    if (labTarget) {
      openOrFocusLabWindow(labTarget.expId);
      return;
    }
    const target = parseSessionUrl(url);
    if (target) deliverOpenTarget(target);
  });
}

// A conversation target received at launch (protocol URL / CLI flags) stays
// pending until the renderer asks for it, so nothing is lost during startup.
let pendingOpenTarget = parseArgvTarget(process.argv.slice(1));
let pendingLabTarget = parseArgvLabTarget(process.argv.slice(1));

/** Bring the existing app window back to the user: notification clicks,
 *  a second launch, and the macOS dock all need the native window restored,
 *  shown, and focused (the renderer's window.focus() cannot do this). */
function bringMainWindowToFront() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (isMac && app.isHidden()) app.show();
  mainWindow.show();
  mainWindow.focus();
  if (isMac) app.focus({ steal: true });
  if (isWindows) mainWindow.moveTop();
}

function deliverOpenTarget(target) {
  if (!target || !isSessionId(target.sessionId)) return;
  bringMainWindowToFront();
  if (mainWindow && !mainWindow.isDestroyed() && shellLoaded) {
    mainWindow.webContents.send("alt:openTarget", target);
  } else {
    pendingOpenTarget = target;
  }
}

// No window chrome. Windows/Linux: hidden title bar with OS-drawn overlay
// buttons and no application menu at all (20260907 bundle-chrome issue).
// macOS: the menu lives in the screen bar, not in the window, so removing it
// costs the user every standard shortcut it carries (copy/paste/undo, ⌘Q, ⌘W)
// and leaves a dead app name in the menu bar. Mac keeps a trimmed menu — the
// four menus whose shortcuts users actually press — built after app.whenReady
// (see buildMacMenu), since the labels follow the app language setting.
if (!isMac) Menu.setApplicationMenu(null);

// Port: honor an explicit override (ALT_THEORY_PORT / PORT) when present;
// otherwise prefer a STABLE default port (daily 43117, an isolated profile
// 43118). The renderer's localStorage is keyed on the origin, so a fresh
// random port every launch silently wiped settings. If the preferred port is
// busy the backend still falls back to a free one (bundle-server.cjs).
const DEFAULT_LOCAL_PORT = 43117;
const PORT_OVERRIDE = parseInt(process.env.ALT_THEORY_PORT || process.env.PORT || "", 10);
process.env.PORT = String(Number.isInteger(PORT_OVERRIDE) ? PORT_OVERRIDE : profile.defaultPort);
let activePort = null;
const codeRoot = app.getAppPath();
const resourceRoot = app.isPackaged ? process.resourcesPath : codeRoot;
let backendInstance = null;
let mainWindow = null;
let labWindow = null;
let labLoaded = false;
let loadedUrl = false;
let shellLoaded = false;
let backendStartError = null;
const startup = {
  startedAt: performance.now(),
  importMs: null,
  initMs: null,
  listenMs: null,
  loadStartedAt: null,
  pageLoadMs: null,
  pageLoadedAt: null,
  logged: false,
};

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(LOCAL_LOG_DIR, { recursive: true });
    fs.appendFileSync(LOCAL_LOG_PATH, line + "\n");
  } catch {
    // ignore
  }
}

const hardwareAcceleration = configureHardwareAcceleration({
  app,
  // The backend will change cwd to resourceRoot after the GPU check.
  stateFile: path.resolve(resourceRoot, process.env.ALT_THEORY_DATA_DIR || LOCAL_DATA_DIR, "electron-gpu.json"),
  log,
});

function isMainShell(event) {
  const frame = event.senderFrame;
  const contents = mainWindow?.webContents;
  return Boolean(frame && event.sender === contents && frame === contents.mainFrame &&
    frame.url.startsWith(`http://127.0.0.1:${activePort}/`));
}

function isTrustedAppWindow(event) {
  const frame = event.senderFrame;
  if (!frame || activePort === null || !frame.url.startsWith(`http://127.0.0.1:${activePort}/`)) {
    return false;
  }
  const mainContents = mainWindow?.webContents;
  if (mainContents && event.sender === mainContents && frame === mainContents.mainFrame) return true;
  const labContents = labWindow?.webContents;
  if (labContents && event.sender === labContents && frame === labContents.mainFrame) return true;
  return false;
}

async function startBackend(codeRoot, resourceRoot) {
  log("Starting Alt Theory backend (in-process, compiled JS)...");
  const serverJs = path.join(
    codeRoot,
    "dist-bundle",
    "alt-theory-app",
    "web-server",
    "server.js"
  );
  log(`Code root: ${codeRoot}`);
  log(`Resource root: ${resourceRoot}`);
  log(`Server entry: ${serverJs} (exists: ${fs.existsSync(serverJs)})`);
  try {
    const { startBackend: doStart } = require(path.join(
      __dirname,
      "bundle-server.cjs"
    ));
    const started = await doStart(codeRoot, resourceRoot, {
      onPendingWorkChange: syncDesktopPendingWork,
    });
    backendInstance = started.instance;
    activePort = started.port;
    if (backendInstance && typeof backendInstance.getPendingWorkSummary === "function") {
      syncDesktopPendingWork(backendInstance.getPendingWorkSummary());
    }
    if (started.timings) {
      startup.importMs = started.timings.importMs;
      startup.initMs = started.timings.initMs;
      startup.listenMs = started.timings.listenMs;
      log(
        `Backend started on port ${activePort} ` +
        `(import=${startup.importMs}ms init=${startup.initMs}ms listen=${startup.listenMs}ms).`
      );
    } else {
      log(`Backend started on port ${activePort}.`);
    }
  } catch (err) {
    backendStartError = err;
    log(`Backend start FAILED: ${err && err.stack ? err.stack : err}`);
    throw err;
  }
}

let loadRetries = 0;
let renderCrashCount = 0;

function loadingSplashUrl() {
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(
      `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f8f8f9;color:#55575c;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;user-select:none;-webkit-app-region:drag"><div style="text-align:center"><div style="font-weight:500;color:#1f1e1a">Alt Theory</div><div style="margin-top:6px;font-size:13px">Starting… / 正在启动…</div></div></body>`
    )
  );
}

function recoveryPageUrl(title, detail, reloadHref) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(
      `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:48px 36px;background:#f8f8f9;color:#1f1e1a;font:14px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif">` +
      `<h2 style="margin:0 0 10px;font-size:18px">${esc(title)}</h2>` +
      `<p style="color:#55575c;margin:0 0 16px">${esc(detail)}</p>` +
      (reloadHref ? `<p style="margin:0 0 18px"><a href="${esc(reloadHref)}" style="display:inline-block;padding:7px 14px;border-radius:8px;background:#2f6feb;color:#fff;text-decoration:none;font-weight:500">Reload / 重新加载</a></p>` : "") +
      `<p style="font-size:12px;color:#8a8d94">Log: ${esc(LOCAL_LOG_PATH)}</p></body>`
    )
  );
}

function loadShell() {
  if (!mainWindow || activePort === null) return;
  const url = `http://127.0.0.1:${activePort}/`;
  if (startup.loadStartedAt === null) startup.loadStartedAt = performance.now();
  log(`Loading ${url}`);
  mainWindow.loadURL(url).catch((err) => log(`loadURL failed: ${err.message}`));
}

let pendingWork = { activeCommands: 0, pendingSchedules: 0, preventSleep: false };
let tray = null;
let quitConfirmed = false;
let quitPromptOpen = false;
const sleepBlocker = createSleepBlockerController(powerSaveBlocker);

function refreshPendingWorkSnapshot() {
  if (backendInstance && typeof backendInstance.getPendingWorkSummary === "function") {
    try {
      pendingWork = normalizeSummary(backendInstance.getPendingWorkSummary());
    } catch {
      // keep last known summary
    }
  }
  return pendingWork;
}

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const statusLines = buildPendingWorkSummaryLines(pendingWork);
  tray.setToolTip(buildTrayTooltip(pendingWork));
  const template = [
    {
      label: "Open Alt Theory",
      click: () => reopenMainWindow(),
    },
    { type: "separator" },
    ...statusLines.map((label) => ({ label, enabled: false })),
    { type: "separator" },
    {
      label: "Quit Alt Theory",
      click: () => {
        void requestExplicitQuit();
      },
    },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function destroyTray() {
  if (tray && !tray.isDestroyed()) {
    tray.destroy();
  }
  tray = null;
}

function ensureWindowsTray() {
  if (!isWindows) return;
  if (tray && !tray.isDestroyed()) {
    updateTrayMenu();
    return;
  }
  try {
    const iconPath = path.join(__dirname, "assets", "icon.ico");
    tray = new Tray(iconPath);
    tray.on("click", () => reopenMainWindow());
    tray.on("double-click", () => reopenMainWindow());
    updateTrayMenu();
  } catch (err) {
    log(`Tray creation failed: ${err && err.message ? err.message : err}`);
  }
}

function reopenMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    bringMainWindowToFront();
    destroyTray();
    return;
  }
  createWindow();
  if (loadedUrl) loadShell();
  destroyTray();
}

function syncDesktopPendingWork(summary) {
  pendingWork = normalizeSummary(summary);
  sleepBlocker.sync(pendingWork.preventSleep);
  updateTrayMenu();
}

async function requestExplicitQuit() {
  const summary = refreshPendingWorkSnapshot();
  if (!hasPendingWork(summary)) {
    quitConfirmed = true;
    app.quit();
    return;
  }
  if (quitPromptOpen) return;
  quitPromptOpen = true;
  try {
    const copy = buildQuitConfirmationCopy(summary);
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const result = await dialog.showMessageBox(parent, {
      type: "warning",
      title: copy.title,
      message: copy.message,
      detail: copy.detail,
      buttons: [copy.cancelLabel, copy.confirmLabel],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (result.response === 1) {
      quitConfirmed = true;
      app.quit();
    } else if (isWindows && BrowserWindow.getAllWindows().length === 0) {
      ensureWindowsTray();
    }
  } finally {
    quitPromptOpen = false;
  }
}

function createWindow() {
  destroyTray();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    // Below this the settings column cannot keep its widest control row
    // (model + thinking + remove ≈ 342px) inside the card, and the left rail
    // is already collapsed, so the layout would push controls out of bounds.
    minWidth: 600,
    title: "Alt Theory",
    backgroundColor: "#ebebec",
    // Both platforms hide the title bar; only Windows/Linux draw window
    // buttons into the page (titleBarOverlay). On macOS the OS keeps painting
    // the traffic lights at the window's top-left — measured at 14px buttons
    // centred on y 23.5, i.e. already centred in the app's 48px top band, so
    // no trafficLightPosition override is needed.
    titleBarStyle: "hidden",
    ...(isMac
      ? {}
      : {
          titleBarOverlay: {
            color: isWindows ? "#00000000" : "#ebebec",
            symbolColor: "#1f1e1a",
            height: 48,
          },
        }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  hardwareAcceleration.watchWindow(mainWindow);
  mainWindow.loadURL(loadingSplashUrl()).catch(() => {});
  mainWindow.on("focus", () => {
    if (loadedUrl) void checkForUpdatesInBackground();
  });
  mainWindow.webContents.on("did-finish-load", () => {
    const currentUrl = mainWindow?.webContents.getURL() ?? "";
    if (activePort !== null && currentUrl.startsWith(`http://127.0.0.1:${activePort}/`)) {
      loadRetries = 0;
      shellLoaded = true;
      if (startup.pageLoadedAt === null && startup.loadStartedAt !== null) {
        startup.pageLoadedAt = performance.now();
        startup.pageLoadMs = Math.round(startup.pageLoadedAt - startup.loadStartedAt);
      }
    }
    applyViewStop();
  });
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // -3 = ERR_ABORTED (normal navigation cancel)
    if (activePort === null || !validatedURL?.startsWith(`http://127.0.0.1:${activePort}/`)) return;
    log(`did-fail-load (${errorCode} ${errorDescription}) on ${validatedURL} (attempt ${loadRetries + 1})`);
    const delays = [400, 900, 1500];
    if (loadRetries < delays.length) {
      const wait = delays[loadRetries++];
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) loadShell();
      }, wait);
      return;
    }
    const href = `http://127.0.0.1:${activePort}/`;
    mainWindow?.loadURL(
      recoveryPageUrl(
        "Alt Theory could not load / 界面加载失败",
        `${errorDescription || "Load error"} (${errorCode})`,
        href,
      ),
    ).catch(() => {});
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    log(`render-process-gone: ${details.reason} (exit ${details.exitCode})`);
    if (!mainWindow || mainWindow.isDestroyed() || activePort === null) return;
    renderCrashCount += 1;
    if (renderCrashCount <= 1) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) loadShell();
      }, 300);
      return;
    }
    const href = `http://127.0.0.1:${activePort}/`;
    mainWindow.loadURL(
      recoveryPageUrl(
        "The window stopped unexpectedly / 界面意外中断",
        "Click Reload, or restart Alt Theory (the next launch will automatically switch to software rendering).",
        href,
      ),
    ).catch(() => {});
  });
  // Zoom keys by physical code: the default menu roles are gone, and zoomIn's
  // "Plus" accelerator never matched Ctrl+= anyway (Electron treats Plus as the
  // shifted key — electron#6731). Numpad variants included.
  const zoomKeySteps = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 };
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !input.control) return;
    if (input.code === "Digit0") {
      event.preventDefault();
      setViewStop(DEFAULT_VIEW_STOP);
      return;
    }
    const step = zoomKeySteps[input.code];
    if (step) {
      event.preventDefault();
      setViewStop(viewStop + step);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLoopbackWebUrl(url)) {
      return { action: "allow" };
    }
    // Only web, mail and Alt Theory profile links leave the app; file: URLs would run executables.
    if (/^(https?:\/\/|mailto:|alttheory(?:-[a-z0-9-]+)?:\/\/)/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // Links leaving an embedded local page use the user's normal browser.
  mainWindow.webContents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame) return;
    if (/^alttheory(?:-[a-z0-9-]+)?:\/\//i.test(event.url)) {
      event.preventDefault();
      void shell.openExternal(event.url);
      return;
    }
    if (!/^https?:\/\//i.test(event.url)) return;
    if (isLoopbackWebUrl(event.url)) return;
    event.preventDefault();
    void shell.openExternal(event.url);
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function bringLabWindowToFront() {
  if (!labWindow || labWindow.isDestroyed()) return;
  if (labWindow.isMinimized()) labWindow.restore();
  if (isMac && app.isHidden()) app.show();
  labWindow.show();
  labWindow.focus();
  if (isMac) app.focus({ steal: true });
  if (isWindows) labWindow.moveTop();
}

function labSurfaceUrl(expId) {
  const params = new URLSearchParams({ surface: "lab" });
  if (expId && isSessionId(expId)) params.set("exp", expId);
  return `http://127.0.0.1:${activePort}/?${params.toString()}`;
}

function openOrFocusLabWindow(expId) {
  // Single Lab window hosted by the Daily process. From an isolated profile,
  // delegate to alttheory://lab so Daily opens or focuses it.
  if (!profile.isDefault) {
    const url = expId && isSessionId(expId)
      ? `alttheory://lab/${encodeURIComponent(expId)}`
      : "alttheory://lab";
    void shell.openExternal(url);
    return;
  }
  const target = { surface: "lab", ...(expId && isSessionId(expId) ? { expId } : {}) };
  if (labWindow && !labWindow.isDestroyed()) {
    bringLabWindowToFront();
    if (labLoaded) {
      labWindow.webContents.send("alt:labTarget", target);
    } else {
      pendingLabTarget = target;
    }
    return;
  }
  pendingLabTarget = target;
  labLoaded = false;
  labWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    title: "Alt Theory Lab",
    backgroundColor: "#f6f6f7",
    titleBarStyle: "hidden",
    ...(isMac
      ? {}
      : {
          titleBarOverlay: {
            color: isWindows ? "#00000000" : "#f6f6f7",
            symbolColor: "#1f1e1a",
            height: 48,
          },
        }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  hardwareAcceleration.watchWindow(labWindow);
  labWindow.webContents.on("did-finish-load", () => {
    const currentUrl = labWindow?.webContents.getURL() ?? "";
    if (activePort !== null && currentUrl.startsWith(`http://127.0.0.1:${activePort}/`)) {
      labLoaded = true;
      labWindow.webContents.setZoomFactor(ZOOM_STOPS[viewStop]);
    }
  });
  labWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLoopbackWebUrl(url)) return { action: "allow" };
    if (/^(https?:\/\/|mailto:|alttheory(?:-[a-z0-9-]+)?:\/\/)/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  labWindow.on("closed", () => {
    labWindow = null;
    labLoaded = false;
  });
  if (activePort !== null) {
    labWindow.loadURL(labSurfaceUrl(expId)).catch((err) => log(`lab loadURL failed: ${err.message}`));
  } else {
    labWindow.loadURL(loadingSplashUrl()).catch(() => {});
  }
}

// Native bridge (renderer → main) for file/folder pickers and reveal. The
// renderer only ever receives paths the user explicitly picked.
ipcMain.handle("alt:pickDirectory", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
});
ipcMain.handle("alt:pickFiles", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openFile", "multiSelections"],
  });
  return result.canceled ? [] : result.filePaths;
});
ipcMain.handle("alt:revealPath", (_event, target) => {
  if (typeof target === "string" && target) shell.showItemInFolder(path.normalize(target));
});
// Explicit user action: use the operating system's normal file association.
// Agent-written files are untrusted, so types that run on open are revealed
// instead. (Links to network hosts are refused in the renderer.)
const RUNS_ON_OPEN = new Set([
  ".app", ".command", ".sh", ".tool", ".terminal", ".workflow", ".scpt", ".pkg", ".jar",
  ".exe", ".bat", ".cmd", ".com", ".ps1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh",
  ".hta", ".lnk", ".url", ".msi", ".scr", ".reg", ".cpl", ".py", ".pyw",
]);
function runsOnOpen(target) {
  const ext = path.extname(target.replace(/[\\/]+$/, "")).toLowerCase();
  if (RUNS_ON_OPEN.has(ext)) return true;
  // macOS/Linux run an executable file without an extension in a terminal.
  // Documents often carry a stray execute bit (exFAT, zips), so only those.
  if (ext || process.platform === "win32") return false;
  try {
    const stat = fs.statSync(target);
    return stat.isFile() && (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}
ipcMain.handle("alt:openPath", async (_event, target) => {
  if (typeof target !== "string" || !target) return;
  if (runsOnOpen(target)) {
    shell.showItemInFolder(target);
    void dialog.showMessageBox(mainWindow, { type: "info", message: menuLabels().runsAsProgram });
    return;
  }
  const file = path.normalize(target);
  const error = await shell.openPath(file);
  if (!error) return;
  // A stale Office association can survive an uninstall. Let Windows offer
  // installed handlers (including WPS) for an existing local document.
  if (process.platform === "win32" && /^[a-z]:\\/i.test(file) &&
      /\.(docx?|docm|xlsx?|xlsm|xlsb|pptx?|pptm|ppsx?|wps|wpt|et|ett|dps|dpt)$/i.test(file) &&
      (await fs.promises.stat(file).catch(() => null))?.isFile()) {
    const { execFile } = require("node:child_process");
    const picker = path.join(process.env.SystemRoot, "System32", "OpenWith.exe");
    await require("node:util").promisify(execFile)(picker, [file], { windowsHide: false });
    return;
  }
  throw new Error(error);
});

function requireMainWorkspace(event) {
  if (!backendInstance || !isTrustedAppWindow(event)) {
    throw new Error("This action is available only in the desktop workspace.");
  }
}

ipcMain.handle("alt:externalAgentSkill:list", (event) => {
  requireMainWorkspace(event);
  return listDestinations(os.homedir());
});
ipcMain.handle("alt:externalAgentSkill:install", (event, id) => {
  requireMainWorkspace(event);
  const invocation = cliInvocation({ packaged: app.isPackaged, codeRoot, executable: process.execPath, platform: process.platform });
  return installSkill({ home: os.homedir(), resourceRoot, invocation }, id);
});

for (const method of ["locate", "read", "write", "artifactUrl", "directory", "trashTarget", "trashSkillTarget"]) {
  ipcMain.handle(`alt:desktopFiles:${method}`, (event, ...args) => {
    requireMainWorkspace(event);
    const result = backendInstance.desktopFiles[method](...args);
    return method === "trashTarget" || method === "trashSkillTarget" ? shell.trashItem(result) : result;
  });
}

// Windows lets the page paint behind the controls; the palette still sets
// icon contrast and supplies the overlay background on Linux.
const TITLEBAR_OVERLAY = {
  light: {
    panel: { color: "#ebebec", symbolColor: "#1f1e1a" },
    canvas: { color: "#f8f8f9", symbolColor: "#1f1e1a" },
    modal: { color: "#b0b0b1", symbolColor: "#1f1e1a" },
    white: { color: "#ffffff", symbolColor: "#1f1e1a" },
  },
  dark: {
    panel: { color: "#1e1e22", symbolColor: "#ececeb" },
    canvas: { color: "#161619", symbolColor: "#ececeb" },
    modal: { color: "#17171a", symbolColor: "#ececeb" },
    white: { color: "#ffffff", symbolColor: "#1f1e1a" },
  },
};
ipcMain.handle("alt:focusMainWindow", () => {
  bringMainWindowToFront();
});

ipcMain.handle("alt:takeOpenTarget", (event) => {
  if (!isMainShell(event)) throw new Error("This action is available only in the desktop workspace.");
  const target = pendingOpenTarget;
  pendingOpenTarget = null;
  return target;
});

// The stable link for a conversation in this profile (protocol carries the
// environment; optional row opens at that message).
ipcMain.handle("alt:conversationLink", (event, sessionId, row) => {
  if (!isTrustedAppWindow(event)) throw new Error("This action is available only in the desktop workspace.");
  if (typeof sessionId !== "string" || !isSessionId(sessionId)) throw new Error("Invalid session ID.");
  let clean;
  if (row !== undefined && row !== null && row !== "") {
    clean = cleanRow(row);
    if (!clean) throw new Error("Invalid row ID.");
  }
  return sessionLink(profile.protocol, sessionId, clean);
});

ipcMain.handle("alt:openLabWindow", (event, expId) => {
  if (!isTrustedAppWindow(event)) throw new Error("This action is available only in the desktop workspace.");
  openOrFocusLabWindow(typeof expId === "string" ? expId : undefined);
  return true;
});

ipcMain.handle("alt:takeLabTarget", (event) => {
  if (!isTrustedAppWindow(event)) throw new Error("This action is available only in the desktop workspace.");
  const target = pendingLabTarget;
  pendingLabTarget = null;
  return target;
});

ipcMain.handle("alt:openProfileSession", async (event, targetProfile, sessionId, row) => {
  if (!isTrustedAppWindow(event)) throw new Error("This action is available only in the desktop workspace.");
  if (typeof sessionId !== "string" || !isSessionId(sessionId)) throw new Error("Invalid session ID.");
  const clean = row ? cleanRow(row) : undefined;
  if (targetProfile === "daily" && profile.isDefault) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      if (loadedUrl) loadShell();
    }
    deliverOpenTarget(clean ? { sessionId, row: clean } : { sessionId });
    return true;
  }
  const scheme = targetProfile === "isolated" ? "alttheory-lab" : "alttheory";
  await shell.openExternal(sessionLink(scheme, sessionId, clean));
  return true;
});

ipcMain.handle("alt:setTheme", (event, theme, surface) => {
  // macOS draws its own traffic lights: no overlay band exists to recolor,
  // and setTitleBarOverlay throws there.
  if (isMac) return;
  const palette = TITLEBAR_OVERLAY[theme === "dark" ? "dark" : "light"];
  const overlay = palette[surface] ?? palette.panel;
  const targetWin = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
  try {
    targetWin?.setTitleBarOverlay(isWindows ? { ...overlay, color: "#00000000" } : overlay);
  } catch (err) {
    log(`setTitleBarOverlay failed: ${err.message}`);
  }
});

const UPDATE_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;
let updateStatus = {
  currentVersion: "",
  latestVersion: null,
  htmlUrl: null,
  releaseNotes: null,
};
let showReleaseNotes = false;
let backgroundUpdateCheck = null;
let lastPushedUpdateStatusJson = "";

function appSettingsPath() {
  return path.join(process.env.ALT_THEORY_DATA_DIR || LOCAL_DATA_DIR, "app-settings.json");
}

function readAppSettingsFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(appSettingsPath(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function patchAppSettings(patch) {
  const settingsFile = appSettingsPath();
  let current = {};
  if (fs.existsSync(settingsFile)) {
    // The backend refuses to overwrite an unreadable settings file (it may
    // still be recoverable); no writer here may destroy it with defaults.
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      if (!parsed || parsed.schemaVersion !== 1) return;
      current = parsed;
    } catch {
      return;
    }
  }
  const next = {
    schemaVersion: 1,
    skills: current.skills ?? {
      understand: { enabledPaths: null },
      work: { enabledPaths: null },
    },
    ...current,
    ...patch,
  };
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(settingsFile, `${JSON.stringify(next, null, 2)}\n`);
}

function patchUpdateCheck(patch) {
  patchAppSettings({
    updateCheck: { ...(readAppSettingsFile().updateCheck ?? {}), ...patch },
  });
}

// --- View size (bundle-only zoom preference). Six stops, stored in
// app-settings.json alongside the other shell preferences. ---
const ZOOM_STOPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const DEFAULT_VIEW_STOP = 2; // 100%
let viewStop = readViewStop();

function readViewStop() {
  const stored = readAppSettingsFile().viewSize?.stop;
  return Number.isInteger(stored) && stored >= 0 && stored < ZOOM_STOPS.length
    ? stored
    : DEFAULT_VIEW_STOP;
}

function applyViewStop() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(ZOOM_STOPS[viewStop]);
  }
}

function setViewStop(stop) {
  if (!Number.isInteger(stop)) return;
  const clamped = Math.min(ZOOM_STOPS.length - 1, Math.max(0, stop));
  if (clamped === viewStop) return;
  viewStop = clamped;
  applyViewStop();
  try {
    patchAppSettings({ viewSize: { stop: clamped } });
  } catch {
    // keep the in-memory value if the settings file is unwritable
  }
}

ipcMain.handle("alt:getViewSize", () => viewStop);
ipcMain.handle("alt:setViewSize", (_event, stop) => {
  setViewStop(stop);
  return viewStop;
});
ipcMain.handle("alt:getHardwareAcceleration", (event) => {
  if (!isMainShell(event)) throw new Error("Hardware acceleration settings require the desktop workspace.");
  return hardwareAcceleration.getPreference();
});
ipcMain.handle("alt:setHardwareAcceleration", (event, enabled) => {
  if (!isMainShell(event)) throw new Error("Hardware acceleration settings require the desktop workspace.");
  return hardwareAcceleration.setPreference(enabled);
});

// --- macOS screen menu (trimmed). Four menus, no File: everything a desktop
// user reaches for by keyboard and nothing else. Without them macOS has no
// route for copy/paste/undo, ⌘Q or ⌘W at all — the menu bar is where the OS
// keeps those, unlike Windows where they are window-local. Labels follow the
// app language setting (same resolution the frontend uses). ---
const MENU_LABELS = {
  en: {
    about: "About Alt Theory", hide: "Hide Alt Theory", quit: "Quit Alt Theory",
    edit: "Edit", undo: "Undo", redo: "Redo", cut: "Cut", copy: "Copy",
    paste: "Paste", selectAll: "Select All",
    view: "View", zoomIn: "Zoom In", zoomOut: "Zoom Out",
    actualSize: "Actual Size", fullScreen: "Toggle Full Screen",
    window: "Window", minimize: "Minimize", zoom: "Zoom", close: "Close Window",
    runsAsProgram: "This file can run as a program, so Alt Theory showed it in the file manager instead of opening it.",
  },
  "zh-Hans": {
    about: "关于 Alt Theory", hide: "隐藏 Alt Theory", quit: "退出 Alt Theory",
    edit: "编辑", undo: "撤销", redo: "重做", cut: "剪切", copy: "拷贝",
    paste: "粘贴", selectAll: "全选",
    view: "显示", zoomIn: "放大", zoomOut: "缩小",
    actualSize: "实际大小", fullScreen: "进入/退出全屏幕",
    window: "窗口", minimize: "最小化", zoom: "缩放", close: "关闭窗口",
    runsAsProgram: "这个文件可以作为程序运行，Alt Theory 没有直接打开，已在文件管理器中显示。",
  },
  "zh-Hant-HK": {
    about: "關於 Alt Theory", hide: "隱藏 Alt Theory", quit: "結束 Alt Theory",
    edit: "編輯", undo: "還原", redo: "重做", cut: "剪下", copy: "拷貝",
    paste: "貼上", selectAll: "全選",
    view: "顯示", zoomIn: "放大", zoomOut: "縮小",
    actualSize: "實際大小", fullScreen: "進入/退出全螢幕",
    window: "視窗", minimize: "縮到最小", zoom: "縮放", close: "關閉視窗",
    runsAsProgram: "這個檔案可以作為程式執行，Alt Theory 沒有直接開啟，已在檔案管理器中顯示。",
  },
};

function menuLabels() {
  const stored = readAppSettingsFile().lang;
  const lang =
    stored && stored !== "auto" ? stored : app.getLocale().toLowerCase();
  if (MENU_LABELS[lang]) return MENU_LABELS[lang];
  if (!lang.startsWith("zh")) return MENU_LABELS.en;
  return lang.includes("hant") || lang.startsWith("zh-hk") || lang.startsWith("zh-tw")
    ? MENU_LABELS["zh-Hant-HK"]
    : MENU_LABELS["zh-Hans"];
}

function buildMacMenu() {
  const L = menuLabels();
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about", label: L.about },
          { type: "separator" },
          { role: "hide", label: L.hide },
          { type: "separator" },
          { role: "quit", label: L.quit },
        ],
      },
      {
        label: L.edit,
        submenu: [
          { role: "undo", label: L.undo },
          { role: "redo", label: L.redo },
          { type: "separator" },
          { role: "cut", label: L.cut },
          { role: "copy", label: L.copy },
          { role: "paste", label: L.paste },
          { role: "selectAll", label: L.selectAll },
        ],
      },
      {
        label: L.view,
        submenu: [
          // The app's own six view-size stops, not Chromium's zoom roles, so
          // the menu and the Settings slider stay one setting.
          { label: L.zoomIn, accelerator: "Command+=", click: () => setViewStop(viewStop + 1) },
          { label: L.zoomOut, accelerator: "Command+-", click: () => setViewStop(viewStop - 1) },
          { label: L.actualSize, accelerator: "Command+0", click: () => setViewStop(DEFAULT_VIEW_STOP) },
          { type: "separator" },
          { role: "togglefullscreen", label: L.fullScreen },
        ],
      },
      {
        label: L.window,
        submenu: [
          { role: "minimize", label: L.minimize },
          { role: "zoom", label: L.zoom },
          { role: "close", label: L.close },
        ],
      },
    ])
  );
}

function publicUpdateStatus() {
  const latest = updateStatus.latestVersion;
  const newer = Boolean(
    latest &&
      appUpdate.compareSemver(latest, updateStatus.currentVersion) > 0,
  );
  const stored = readAppSettingsFile().updateCheck ?? {};
  const showUpdatePrompt = appUpdate.shouldAutoNotifyUpdate({
    newer,
    latestVersion: latest,
    lastNotifiedVersion: stored.lastNotifiedVersion,
    snoozeUntil: stored.snoozeUntil,
  });
  return { ...updateStatus, newer, showReleaseNotes, showUpdatePrompt };
}

function checkForUpdatesInBackground() {
  if (backgroundUpdateCheck) return backgroundUpdateCheck;
  backgroundUpdateCheck = runUpdateCheck({ force: false })
    .then(() => {
      pushUpdateStatus(true);
    })
    .finally(() => {
      backgroundUpdateCheck = null;
    });
  return backgroundUpdateCheck;
}

function pushUpdateStatus(onlyIfChanged = false) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const status = publicUpdateStatus();
  const serialized = JSON.stringify(status);
  if (onlyIfChanged && serialized === lastPushedUpdateStatusJson) return;
  lastPushedUpdateStatusJson = serialized;
  mainWindow.webContents.send("alt:updateStatus", status);
}

function fetchGithubJson(url, onResponse) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "AltTheory",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
      (res) => {
        onResponse();
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          res.resume();
          reject(new Error(`GitHub ${status}`));
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("error", reject);
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () => {
      req.destroy(new Error("timeout"));
    });
  });
}

async function runUpdateCheck({ force }) {
  updateStatus.currentVersion = app.getVersion();
  let pkg = {};
  try {
    pkg = JSON.parse(
      fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"),
    );
  } catch {
    return publicUpdateStatus();
  }
  const repo = appUpdate.parseRepo(pkg);
  if (!repo) return publicUpdateStatus();
  const stored = readAppSettingsFile().updateCheck ?? {};
  const last = Date.parse(stored.lastCheckedAt ?? "") || 0;
  if (!force && last && Date.now() - last < UPDATE_CHECK_INTERVAL_MS) {
    updateStatus.latestVersion = stored.latestVersion ?? null;
    updateStatus.htmlUrl = stored.htmlUrl ?? null;
    updateStatus.releaseNotes = stored.releaseNotes ?? null;
    return publicUpdateStatus();
  }
  let receivedResponse = false;
  try {
    const found = await appUpdate.findUpdate({
      currentVersion: updateStatus.currentVersion,
      owner: repo.owner,
      repo: repo.repo,
      getJson: (url) => fetchGithubJson(url, () => { receivedResponse = true; }),
    });
    updateStatus.latestVersion = found?.version ?? null;
    updateStatus.htmlUrl = found?.htmlUrl ?? null;
    updateStatus.releaseNotes = found?.releaseNotes ?? null;
    patchUpdateCheck({
      lastCheckedAt: new Date().toISOString(),
      latestVersion: updateStatus.latestVersion,
      htmlUrl: updateStatus.htmlUrl,
      releaseNotes: updateStatus.releaseNotes,
    });
  } catch {
    // Background checks stay quiet; a manual check must not claim success.
    if (force) return { error: receivedResponse ? "github-response" : "no-response" };
  }
  return publicUpdateStatus();
}

ipcMain.handle("alt:getUpdateStatus", () => {
  if (!updateStatus.currentVersion) {
    updateStatus.currentVersion = app.getVersion();
  }
  const stored = readAppSettingsFile().updateCheck ?? {};
  if (!updateStatus.latestVersion && stored.latestVersion) {
    updateStatus.latestVersion = stored.latestVersion;
    updateStatus.htmlUrl = stored.htmlUrl ?? null;
    updateStatus.releaseNotes = stored.releaseNotes ?? null;
  }
  return publicUpdateStatus();
});
ipcMain.handle("alt:checkForUpdates", async () => {
  const status = await runUpdateCheck({ force: true });
  if (!("error" in status)) pushUpdateStatus();
  return status;
});
ipcMain.handle("alt:acknowledgeReleaseNotes", () => {
  patchUpdateCheck({ lastSeenVersion: app.getVersion() });
  showReleaseNotes = false;
  const status = publicUpdateStatus();
  pushUpdateStatus();
  return status;
});
ipcMain.handle("alt:snoozeUpdatePrompt", () => {
  patchUpdateCheck({ snoozeUntil: new Date(Date.now() + UPDATE_SNOOZE_MS).toISOString() });
  const status = publicUpdateStatus();
  pushUpdateStatus();
  return status;
});
ipcMain.handle("alt:dismissUpdatePrompt", (_event, version) => {
  const target = typeof version === "string" && version.trim()
    ? version.trim()
    : updateStatus.latestVersion;
  if (target) {
    patchUpdateCheck({ lastNotifiedVersion: target, snoozeUntil: null });
  }
  const status = publicUpdateStatus();
  pushUpdateStatus();
  return status;
});
ipcMain.handle("alt:openExternal", async (_event, url) => {
  if (typeof url !== "string" || !/^(https?:\/\/|mailto:|alttheory(?:-[a-z0-9-]+)?:\/\/)/i.test(url)) {
    return false;
  }
  await shell.openExternal(url);
  return true;
});
ipcMain.handle("alt:reportStartupReady", (event) => {
  if (!isMainShell(event) || startup.logged) return;
  hardwareAcceleration.finishStartup();
  startup.logged = true;
  const now = performance.now();
  const firstReadyMs = startup.pageLoadedAt !== null ? Math.round(now - startup.pageLoadedAt) : null;
  const totalMs = Math.round(now - startup.startedAt);
  const stats = backendInstance && typeof backendInstance.getCatalogStats === "function"
    ? backendInstance.getCatalogStats()
    : null;
  const suffix = stats
    ? ` (sessions=${stats.sessions}, cacheHit=${stats.cacheHit})`
    : "";
  log(
    `[startup] import=${startup.importMs ?? "?"}ms init=${startup.initMs ?? "?"}ms ` +
    `listen=${startup.listenMs ?? "?"}ms pageLoad=${startup.pageLoadMs ?? "?"}ms ` +
    `firstReady=${firstReadyMs ?? "?"}ms total=${totalMs}ms${suffix}`
  );
});

function registerProtocolHandler() {
  if (!app.isPackaged) return;
  try {
    const extra = profile.isDefault ? [] : ["--data-dir", profile.dataDir];
    const registered = extra.length
      ? app.setAsDefaultProtocolClient(profile.protocol, process.execPath, extra)
      : app.setAsDefaultProtocolClient(profile.protocol);
    if (!registered) log(`Could not register the ${profile.protocol}:// link handler.`);
    else log(`Link handler ${profile.protocol}:// -> ${process.execPath}`);
  } catch (err) {
    log(`Protocol handler registration failed: ${err.message}`);
  }
}

app.whenReady().then(async () => {
  if (isMac) buildMacMenu();
  createWindow();

  // Local bundle mode is one codebase with an explicit runtime/distribution
  // mode. Keep all local state under a normal agent-tool root instead of
  // splitting data, Pi config, and logs across Windows app-data conventions.
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.mkdirSync(LOCAL_PI_AGENT_DIR, { recursive: true });
  fs.mkdirSync(LOCAL_LOG_DIR, { recursive: true });
  process.env.ALT_THEORY_MODE = "local";
  if (!process.env.ALT_THEORY_DATA_DIR) {
    process.env.ALT_THEORY_DATA_DIR = LOCAL_DATA_DIR;
  }
  // Establish the first-install baseline before the backend creates settings.
  showReleaseNotes = appUpdate.shouldShowReleaseNotes(app.getVersion(),
    readAppSettingsFile().updateCheck?.lastSeenVersion, fs.existsSync(appSettingsPath()));
  if (!showReleaseNotes) patchUpdateCheck({ lastSeenVersion: app.getVersion() });
  if (!process.env.PI_CODING_AGENT_DIR) {
    process.env.PI_CODING_AGENT_DIR = LOCAL_PI_AGENT_DIR;
  }
  log(`Local state root: ${LOCAL_STATE_ROOT}`);
  log(`Local data dir: ${process.env.ALT_THEORY_DATA_DIR}`);
  log(`Local Pi config dir: ${process.env.PI_CODING_AGENT_DIR}`);
  log(`Local log: ${LOCAL_LOG_PATH}`);
  if (seededProfileConfig.length) {
    log(`Synced profile model config from daily: ${seededProfileConfig.join(", ")}`);
  }
  registerProtocolHandler();

  configureResourcePaths(codeRoot, resourceRoot);
  log(`Public dir: ${process.env.ALT_THEORY_PUBLIC_DIR}`);
  try {
    await startBackend(codeRoot, resourceRoot);
    loadedUrl = true;
    loadShell();
    if (pendingLabTarget && profile.isDefault) {
      openOrFocusLabWindow(pendingLabTarget.expId);
    }
    void checkForUpdatesInBackground();
    const updateTimer = setInterval(() => {
      void checkForUpdatesInBackground();
    }, UPDATE_CHECK_INTERVAL_MS);
    updateTimer.unref();
  } catch (err) {
    hardwareAcceleration.finishStartup();
    // Backend failed; show an error page so the user is not stuck on a blank
    // window. The bundle-debug.log has the stack.
    if (mainWindow) {
      const msg =
        err && err.message ? err.message : String(err);
      mainWindow.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            `<body style="font-family:sans-serif;padding:32px;color:#9a3a3a">` +
              `<h2>Alt Theory failed to start</h2><pre>${msg}</pre>` +
              `<p>A support log was saved locally. If this keeps happening, contact Shuai.</p></body>`
          )
      );
    }
  }
});

app.on("window-all-closed", () => {
  const summary = refreshPendingWorkSnapshot();
  if (shouldKeepAliveOnLastWindowClosed({ isMac, summary })) {
    if (isWindows) {
      ensureWindowsTray();
    }
    return;
  }
  quitConfirmed = true;
  app.quit();
});

// macOS convention: ⌘W closes the window but the app stays in the dock, so
// clicking the dock icon (or ⌘Tab + reopen) must bring the window back.
app.on("activate", () => {
  reopenMainWindow();
});

let shutdownCompleted = false;
let shutdownInFlight = false;

app.on("before-quit", (event) => {
  if (shutdownCompleted) return;
  const summary = refreshPendingWorkSnapshot();
  if (!quitConfirmed && hasPendingWork(summary)) {
    event.preventDefault();
    void requestExplicitQuit();
    return;
  }
  sleepBlocker.release();
  destroyTray();
  if (backendInstance) {
    event.preventDefault();
    if (shutdownInFlight) return;
    shutdownInFlight = true;
    void (async () => {
      try {
        backendInstance.flushPendingAgentMailOnExit?.();
        if (typeof backendInstance.shutdown === "function") {
          await Promise.race([
            backendInstance.shutdown(),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        } else if (backendInstance.httpServer) {
          const server = backendInstance.httpServer;
          await new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections?.();
          });
        }
      } catch {
        // ignore
      } finally {
        shutdownCompleted = true;
        app.quit();
      }
    })();
  }
});
