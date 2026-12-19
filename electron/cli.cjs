// The Windows console launcher uses Electron's embedded Node with inherited pipes.
const { dirname, resolve } = require("node:path");
const { configureResourcePaths, importBundle } = require("./bundle-paths.cjs");

const codeRoot = resolve(__dirname, "..");
configureResourcePaths(codeRoot, dirname(codeRoot));
process.env.ALT_THEORY_APP_VERSION = require("../package.json").version;
importBundle(codeRoot, "cli", "main.js")
  .then(({ main }) => main(process.argv.slice(2)))
  .then((code) => { process.exitCode = code; }, (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
