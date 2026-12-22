/** Bundle the desktop backend. TypeScript diagnostics still use the shared baseline. */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { buildSync } = require("esbuild");

const root = path.resolve(__dirname, "..");
const checked = spawnSync(process.execPath, ["scripts/check-tsc-baseline.cjs"], {
  cwd: root,
  stdio: "inherit",
});
if (checked.error) throw checked.error;
if (checked.status !== 0) process.exit(checked.status ?? 1);

const bundleDir = path.join(root, "dist-bundle");
const serverDir = path.join("alt-theory-app", "web-server");
const { outputFiles } = buildSync({
  absWorkingDir: root,
  entryPoints: [
    path.join(serverDir, "server.ts"),
    path.join(serverDir, "headless.ts"),
    path.join(serverDir, "workspace-extract-worker.ts"),
    path.join(serverDir, "local-history-worker.ts"),
    "alt-theory-app/cli/main.ts",
  ],
  outbase: "alt-theory-app",
  outdir: path.join(bundleDir, "alt-theory-app"),
  bundle: true,
  platform: "node",
  target: "es2022",
  format: "esm",
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  // Keep package layouts, conditional exports, and the shared Pi instance intact.
  packages: "external",
  tsconfig: "tsconfig.bundle.json",
  sourcemap: "linked",
  minifyWhitespace: true,
  write: false,
});

// Replace earlier tsc output and stale hashed chunks only after esbuild succeeds.
if (fs.existsSync(bundleDir)) {
  const expected = path.join(fs.realpathSync(root), "dist-bundle");
  if (fs.realpathSync(bundleDir) !== expected) {
    throw new Error(`[compile-bundle] Refusing to replace redirected output: ${bundleDir}`);
  }
  fs.rmSync(bundleDir, { recursive: true });
}
for (const file of outputFiles) {
  fs.mkdirSync(path.dirname(file.path), { recursive: true });
  fs.writeFileSync(file.path, file.contents);
}
console.log("[compile-bundle] Built server, headless server, CLI and document worker.");
