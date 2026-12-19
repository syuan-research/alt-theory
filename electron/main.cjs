const { app } = require("electron");

const [mode, ...args] = process.argv.slice(process.defaultApp ? 2 : 1);
if (mode === "--cli") {
  // Keep CLI launches outside the desktop single-instance lock and window lifecycle.
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  const { configureResourcePaths, importBundle } = require("./bundle-paths.cjs");
  const codeRoot = app.getAppPath();
  configureResourcePaths(codeRoot, app.isPackaged ? process.resourcesPath : codeRoot);
  process.env.ALT_THEORY_APP_VERSION = app.getVersion();
  run().then(exit, (error) => {
    console.error(error instanceof Error ? error.message : error);
    return exit(1);
  });

  async function run() {
    const { main } = await importBundle(codeRoot, "cli", "main.js");
    return main(args);
  }

  async function exit(code) {
    await Promise.all([process.stdout, process.stderr].map((stream) =>
      new Promise((resolve) => stream.write("", resolve))));
    app.exit(code);
  }
} else {
  require("./desktop.cjs");
}
