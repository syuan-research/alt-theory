const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

function configureResourcePaths(codeRoot, resourceRoot) {
  process.env.ALT_THEORY_RESOURCE_ROOT = resourceRoot;
  process.env.ALT_THEORY_AGENT_ASSETS_DIR ??= join(resourceRoot, "agent-assets");
  process.env.ALT_THEORY_PUBLIC_DIR ??= join(codeRoot, "alt-theory-app", "web-server", "public-v6");
}

function importBundle(codeRoot, ...segments) {
  const path = join(codeRoot, "dist-bundle", "alt-theory-app", ...segments);
  return import(pathToFileURL(path).href);
}

module.exports = { configureResourcePaths, importBundle };
