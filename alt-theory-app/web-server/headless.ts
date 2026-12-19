import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureLocalModeDefaults } from "./local-mode-paths.js";

function resolvePackageRoot(): string {
  for (const rel of ["../../", "../../../"]) {
    const candidate = fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(resolve(candidate, "package.json"))) return candidate;
  }
  return fileURLToPath(new URL("../../", import.meta.url));
}

export async function startHeadless(appVersion: string): Promise<number> {
  process.env.ALT_THEORY_MODE = "local";
  process.env.ALT_THEORY_RESOURCE_ROOT ??= resolvePackageRoot();
  ensureLocalModeDefaults();
  const port = Number(process.env.ALT_THEORY_PORT ?? process.env.PORT ?? 0);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid listen port.");
  const { createAltTheoryServer } = await import("./server.js");
  const { httpServer, shutdown } = createAltTheoryServer({ localAgentMode: "headless", appVersion });
  let exitCode = 0;
  const close = () => {
    void shutdown().catch((error) => {
      exitCode = 1;
      console.error(error);
    });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  const closed = new Promise<void>((done) => httpServer.once("close", done));
  httpServer.once("error", (error) => {
    exitCode = 1;
    console.error(error);
    close();
  });
  httpServer.listen(port, "127.0.0.1", () => {
    const address = httpServer.address();
    if (address && typeof address !== "string") console.log(`Alt Theory is serving http://127.0.0.1:${address.port}`);
  });
  await closed;
  process.off("SIGINT", close);
  process.off("SIGTERM", close);
  return exitCode;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const logPath = process.env.ALT_THEORY_HEADLESS_LOG;
  if (logPath) {
    console.log = console.error = (...args: unknown[]) => appendFileSync(logPath, args.map(String).join(" ") + "\n");
  }
  try {
    const version = process.env.ALT_THEORY_APP_VERSION ??
      JSON.parse(readFileSync(resolve(resolvePackageRoot(), "package.json"), "utf8")).version;
    process.exitCode = await startHeadless(version);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
