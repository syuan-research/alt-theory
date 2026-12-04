const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const CRASH_REASONS = new Set(["crashed", "abnormal-exit", "launch-failed"]);
const STARTUP_HANG_MS = 15_000;

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function configureHardwareAcceleration({ app, stateFile, log }) {
  function readState() {
    try {
      return JSON.parse(fs.readFileSync(stateFile, "utf8")) ?? {};
    } catch (error) {
      if (error.code !== "ENOENT") log(`[gpu] Cannot read preference: ${error.message}`);
      return {};
    }
  }

  function writeState(state) {
    const temp = `${stateFile}.${randomUUID()}.tmp`;
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    try {
      fs.writeFileSync(temp, `${JSON.stringify(state)}\n`);
      fs.renameSync(temp, stateFile);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw error;
    }
  }

  function persist(state) {
    try {
      writeState(state);
    } catch (error) {
      log(`[gpu] Cannot save state: ${error.message}`);
    }
  }

  const initial = readState();
  const override = app.commandLine.hasSwitch("disable-gpu");
  const previousPid = initial.startingPid;
  const hasPreviousStartup = Number.isSafeInteger(previousPid) && previousPid > 0;
  const interruptedStartup = hasPreviousStartup && !processIsAlive(previousPid);
  let fallback = initial.fallback;
  if (initial.mode !== "disabled" && !override && !fallback && interruptedStartup) {
    fallback = { reason: "previous startup ended before the desktop was ready", at: new Date().toISOString() };
    persist({ mode: "auto", fallback });
  }
  const tryHardware = initial.mode !== "disabled" && !fallback && !override;
  if (tryHardware && !hasPreviousStartup) {
    persist({ mode: "auto", startingPid: process.pid });
  }
  if (!tryHardware) app.disableHardwareAcceleration();
  const reason = override ? "--disable-gpu" : fallback ? `${fallback.reason} at ${fallback.at}` : "manual";
  log(`[gpu] ${tryHardware ? "auto, hardware acceleration allowed" : `software rendering (${reason})`}`);

  let startupFinished = false;
  function finishStartup() {
    if (startupFinished) return;
    startupFinished = true;
    if (!tryHardware) return;
    const state = readState();
    if (state.startingPid === process.pid) persist({ mode: "auto" });
  }

  function scheduleFallback(reason) {
    if (!tryHardware || fallback) return;
    const state = readState();
    if (state.mode === "disabled" || state.fallback) return;
    try {
      const record = { reason, at: new Date().toISOString() };
      writeState({ mode: "auto", fallback: record });
      fallback = record;
      log(`[gpu] Software rendering on next launch: ${reason}`);
    } catch (error) {
      log(`[gpu] Cannot save automatic fallback: ${error.message}`);
    }
  }

  function processGone(processType, { reason, exitCode }) {
    const detail = `${processType} ${reason} (exit ${exitCode})`;
    log(`[gpu] ${detail}`);
    if (CRASH_REASONS.has(reason)) scheduleFallback(detail);
  }

  app.on("before-quit", finishStartup);
  app.on("child-process-gone", (_event, details) => {
    if (details.type === "GPU") processGone("GPU", details);
  });
  app.once("gpu-info-update", () => {
    log(`[gpu] Electron reports hardware acceleration ${app.isHardwareAccelerationEnabled() ? "enabled" : "disabled"}`);
  });

  function getPreference() {
    const state = readState();
    return {
      enabled: state.mode !== "disabled" && !state.fallback,
      autoFallback: state.mode !== "disabled" && Boolean(state.fallback),
    };
  }

  return {
    finishStartup,
    watchWindow(window) {
      let hangTimer;
      const clearHang = () => {
        clearTimeout(hangTimer);
        hangTimer = undefined;
      };
      window.webContents.on("render-process-gone", (_event, details) => {
        clearHang();
        processGone("Renderer", details);
      });
      window.on("unresponsive", () => {
        log("[gpu] Desktop window unresponsive");
        if (!tryHardware || startupFinished || hangTimer) return;
        hangTimer = setTimeout(() => {
          hangTimer = undefined;
          if (!startupFinished) scheduleFallback("desktop window stopped responding during startup");
        }, STARTUP_HANG_MS);
      });
      window.on("responsive", clearHang);
      window.on("session-end", finishStartup);
      window.on("closed", () => {
        clearHang();
        finishStartup();
      });
    },
    getPreference,
    setPreference(enabled) {
      if (typeof enabled !== "boolean") throw new TypeError("Expected a hardware acceleration preference");
      writeState({ mode: enabled ? "auto" : "disabled" });
      log(`[gpu] Preferred mode for next launch: ${enabled ? "auto" : "disabled"}`);
      return getPreference();
    },
  };
}

module.exports = { configureHardwareAcceleration };
