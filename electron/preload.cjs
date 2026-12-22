/**
 * Alt Theory — Electron preload.
 *
 * Exposes a tiny, safe native bridge to the renderer (contextIsolation is on):
 * native file/folder pickers and "reveal in file manager". The web frontend
 * feature-detects `window.altElectron` and falls back to a path prompt when
 * running in a plain browser (dev).
 */
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("altElectron", {
  /** Where the OS paints the window buttons differs per platform (macOS: the
      traffic lights sit in the window's top-left, over the app's left rail). */
  platform: process.platform,
  /** Restore, show and focus the app window (e.g. after clicking a notification). */
  focusMainWindow: () => ipcRenderer.invoke("alt:focusMainWindow"),
  /** A conversation to open from the launch command line or a protocol link. */
  takeOpenTarget: () => ipcRenderer.invoke("alt:takeOpenTarget"),
  onOpenTarget: (callback) => {
    const listener = (_event, target) => callback(target);
    ipcRenderer.on("alt:openTarget", listener);
    return () => ipcRenderer.removeListener("alt:openTarget", listener);
  },
  /** Stable link (alttheory-lab://session/... ) for a conversation or row. */
  conversationLink: (sessionId, row) => ipcRenderer.invoke("alt:conversationLink", sessionId, row),
  /** Open or focus the independent Alt Theory Lab window (hosted by Daily). */
  openLabWindow: (expId) => ipcRenderer.invoke("alt:openLabWindow", expId),
  takeLabTarget: () => ipcRenderer.invoke("alt:takeLabTarget"),
  onLabTarget: (callback) => {
    const listener = (_event, target) => callback(target);
    ipcRenderer.on("alt:labTarget", listener);
    return () => ipcRenderer.removeListener("alt:labTarget", listener);
  },
  openProfileSession: (profile, sessionId, row) =>
    ipcRenderer.invoke("alt:openProfileSession", profile, sessionId, row),
  pickDirectory: () => ipcRenderer.invoke("alt:pickDirectory"),
  pickFiles: () => ipcRenderer.invoke("alt:pickFiles"),
  revealPath: (target) => ipcRenderer.invoke("alt:revealPath", target),
  openPath: (target) => ipcRenderer.invoke("alt:openPath", target),
  externalAgentSkill: {
    list: () => ipcRenderer.invoke("alt:externalAgentSkill:list"),
    install: (id) => ipcRenderer.invoke("alt:externalAgentSkill:install", id),
  },
  desktopFiles: {
    locate: (paths) => ipcRenderer.invoke("alt:desktopFiles:locate", paths),
    read: (path, edit) => ipcRenderer.invoke("alt:desktopFiles:read", path, edit),
    write: (path, content, options) => ipcRenderer.invoke("alt:desktopFiles:write", path, content, options),
    artifactUrl: (path, source) => ipcRenderer.invoke("alt:desktopFiles:artifactUrl", path, source),
    directory: (owner, folderId, path) => ipcRenderer.invoke("alt:desktopFiles:directory", owner, folderId, path),
    trash: (owner, root, path, expectedPath) => ipcRenderer.invoke("alt:desktopFiles:trashTarget", owner, root, path, expectedPath),
    trashSkill: (skillFilePath) => ipcRenderer.invoke("alt:desktopFiles:trashSkillTarget", skillFilePath),
  },
  /** Absolute path for a File from a desktop drag-drop (not available in plain browsers). */
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  getUpdateStatus: () => ipcRenderer.invoke("alt:getUpdateStatus"),
  checkForUpdates: () => ipcRenderer.invoke("alt:checkForUpdates"),
  acknowledgeReleaseNotes: () => ipcRenderer.invoke("alt:acknowledgeReleaseNotes"),
  snoozeUpdatePrompt: () => ipcRenderer.invoke("alt:snoozeUpdatePrompt"),
  dismissUpdatePrompt: (version) => ipcRenderer.invoke("alt:dismissUpdatePrompt", version),
  openExternal: (url) => ipcRenderer.invoke("alt:openExternal", url),
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("alt:updateStatus", listener);
    return () => ipcRenderer.removeListener("alt:updateStatus", listener);
  },
  getViewSize: () => ipcRenderer.invoke("alt:getViewSize"),
  setViewSize: (stop) => ipcRenderer.invoke("alt:setViewSize", stop),
  hardwareAcceleration: {
    get: () => ipcRenderer.invoke("alt:getHardwareAcceleration"),
    set: (enabled) => ipcRenderer.invoke("alt:setHardwareAcceleration", enabled),
  },
  setTheme: (theme, surface) => ipcRenderer.invoke("alt:setTheme", theme, surface),
  reportStartupReady: () => ipcRenderer.invoke("alt:reportStartupReady"),
});
