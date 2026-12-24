/**
 * Shared WP 3 & WP 4 desktop lifecycle policy (pure helpers for Electron main).
 *
 * Keeps close-window, tray residence, idle-sleep prevention, and explicit-quit
 * confirmation deterministic and unit-testable without requiring a GUI window.
 */

function normalizeSummary(summary) {
  return {
    activeCommands: Math.max(0, Number(summary?.activeCommands) || 0),
    pendingSchedules: Math.max(0, Number(summary?.pendingSchedules) || 0),
    preventSleep: Boolean(summary?.preventSleep),
  };
}

function hasPendingWork(summary) {
  const s = normalizeSummary(summary);
  return s.activeCommands > 0 || s.pendingSchedules > 0;
}

/**
 * Whether closing the last window should keep the backend process alive.
 * - macOS: always stays resident (standard macOS close-window behavior).
 * - Windows/Linux: stays resident in tray only when active background commands
 *   or pending scheduled messages exist; otherwise follows platform default exit.
 */
function shouldKeepAliveOnLastWindowClosed({ isMac, summary }) {
  if (isMac) return true;
  return hasPendingWork(summary);
}

function buildPendingWorkSummaryLines(summary) {
  const s = normalizeSummary(summary);
  return [
    `Background commands running: ${s.activeCommands}`,
    `Scheduled messages pending: ${s.pendingSchedules}`,
  ];
}

function buildTrayTooltip(summary) {
  const s = normalizeSummary(summary);
  if (!hasPendingWork(s)) return "Alt Theory";
  const parts = [];
  if (s.activeCommands > 0) parts.push(`${s.activeCommands} background command${s.activeCommands === 1 ? "" : "s"}`);
  if (s.pendingSchedules > 0) parts.push(`${s.pendingSchedules} scheduled message${s.pendingSchedules === 1 ? "" : "s"}`);
  return `Alt Theory — ${parts.join(", ")}`;
}

function buildQuitConfirmationCopy(summary) {
  const s = normalizeSummary(summary);
  const parts = [];
  if (s.activeCommands > 0) {
    parts.push(`${s.activeCommands} active background command${s.activeCommands === 1 ? "" : "s"}`);
  }
  if (s.pendingSchedules > 0) {
    parts.push(`${s.pendingSchedules} pending scheduled message${s.pendingSchedules === 1 ? "" : "s"}`);
  }
  const detailParts = [];
  if (s.activeCommands > 0) {
    detailParts.push("Quitting will stop managed background commands.");
  }
  if (s.pendingSchedules > 0) {
    detailParts.push("Scheduled messages will be saved and caught up after you reopen Alt Theory.");
  }
  return {
    title: "Quit Alt Theory?",
    message: `There ${s.activeCommands + s.pendingSchedules === 1 ? "is" : "are"} still ${parts.join(" and ")}.`,
    detail: detailParts.join(" "),
    cancelLabel: "Cancel",
    confirmLabel: "Quit completely",
  };
}

/**
 * Manages Electron's powerSaveBlocker('prevent-app-suspension') so the system
 * avoids automatic idle sleep while allowing the display to turn off, and
 * automatically releases the blocker as soon as no task/schedule requires it.
 */
function createSleepBlockerController(powerSaveBlocker) {
  let blockerId = null;

  function sync(preventSleep) {
    const want = Boolean(preventSleep);
    if (want && blockerId === null) {
      blockerId = powerSaveBlocker.start("prevent-app-suspension");
      return true;
    }
    if (!want && blockerId !== null) {
      const id = blockerId;
      blockerId = null;
      if (!powerSaveBlocker.isStarted || powerSaveBlocker.isStarted(id)) {
        powerSaveBlocker.stop(id);
      }
      return false;
    }
    return blockerId !== null;
  }

  function release() {
    return sync(false);
  }

  function isActive() {
    return blockerId !== null;
  }

  return { sync, release, isActive };
}

module.exports = {
  normalizeSummary,
  hasPendingWork,
  shouldKeepAliveOnLastWindowClosed,
  buildPendingWorkSummaryLines,
  buildTrayTooltip,
  buildQuitConfirmationCopy,
  createSleepBlockerController,
};
