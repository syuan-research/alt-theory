/**
 * In-process backend launcher for the packaged Alt Theory Electron app.
 *
 * Why this exists: the original approach (spawn tsx with ELECTRON_RUN_AS_NODE
 * against the packaged AltTheory.exe) fails with ENOENT inside a packaged exe.
 * Instead, the backend is bundled as ESM at build time (dist-bundle/)
 * and started IN-PROCESS from Electron's main process. No child process, no
 * ELECTRON_RUN_AS_NODE, no tsx at runtime.
 *
 * This CJS module is loaded by main.cjs. It:
 *   1. chdir()s to the physical resource root (never app.asar);
 *   2. dynamically imports the server bundle (ESM);
 *   3. calls createAltTheoryServer() and listens on PORT.
 *
 * The server's `isMain` block (which keys off process.argv[1]) does NOT run
 * here, so we replicate its listen step.
 */

const path = require("path");
const { performance } = require("perf_hooks");
const { setSourceMapsSupport } = require("node:module");

async function startBackend(codeRoot, resourceRoot, callbacks = {}) {
  // Keep cwd usable by libraries and tools that require a real filesystem
  // directory. Application code is imported separately from codeRoot, which is
  // app.asar in a packaged build and the checkout root in repository mode.
  process.chdir(resourceRoot);

  // Port selection: a non-technical user must never have to pick a port. If an
  // explicit override is set (ALT_THEORY_PORT / PORT) we try it first; otherwise
  // we bind to port 0 and let the OS hand us a free ephemeral port. If a
  // requested port is busy (e.g. 3000 taken by another local tool), we fall back
  // to an auto-selected free port instead of failing the launch.
  const preferred = parseInt(process.env.PORT || "0", 10);

  // Dynamically import the compiled ESM server entry. Use a file:// URL so the
  // asar path is importable under Node ESM.
  const serverJsPath = path.join(
    codeRoot,
    "dist-bundle",
    "alt-theory-app",
    "web-server",
    "server.js"
  );
  const { pathToFileURL } = require("url");
  const serverUrl = pathToFileURL(serverJsPath).href;
  setSourceMapsSupport(true);
  const importStart = performance.now();
  const serverMod = await import(serverUrl);
  const importMs = Math.round(performance.now() - importStart);

  const initStart = performance.now();
  const instance = serverMod.createAltTheoryServer({
    localAgentMode: "desktop",
    appVersion: require("electron").app.getVersion(),
    trashItem: (target) => require("electron").shell.trashItem(target),
    onPendingWorkChange: callbacks.onPendingWorkChange,
  });
  const initMs = Math.round(performance.now() - initStart);

  const listenOn = (p) =>
    new Promise((resolve, reject) => {
      const onErr = (err) => {
        instance.httpServer.removeListener("error", onErr);
        reject(err);
      };
      instance.httpServer.once("error", onErr);
      instance.httpServer.listen(p, "127.0.0.1", () => {
        instance.httpServer.removeListener("error", onErr);
        resolve(instance.httpServer.address().port);
      });
    });

  const listenStart = performance.now();
  let port;
  try {
    port = await listenOn(preferred); // preferred === 0 => OS picks a free port
  } catch (err) {
    if (preferred !== 0 && err && err.code === "EADDRINUSE") {
      console.log(
        "Port " + preferred + " is in use; selecting a free port automatically."
      );
      port = await listenOn(0);
    } else {
      throw err;
    }
  }
  const listenMs = Math.round(performance.now() - listenStart);
  const { powerMonitor } = require("electron");
  const handleResume = () => {
    try {
      instance.refreshLocalHistory();
    } catch {
      // ignore
    }
    if (typeof instance.onSystemWake === "function") {
      void Promise.resolve(instance.onSystemWake()).catch(() => {});
    }
  };
  powerMonitor.on("resume", handleResume);
  instance.httpServer.once("close", () => powerMonitor.off("resume", handleResume));

  // Match the ready string main.cjs watches for.
  console.log("Alt Theory server running on http://127.0.0.1:" + port);
  return { instance, port, timings: { importMs, initMs, listenMs } };
}

module.exports = { startBackend };
