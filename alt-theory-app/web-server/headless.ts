import { readFileSync } from "node:fs";
import { ensureLocalModeDefaults } from "./local-mode-paths.js";
import { createAltTheoryServer } from "./server.js";

process.env.ALT_THEORY_MODE ??= "local";
ensureLocalModeDefaults();
const port = Number(process.env.ALT_THEORY_PORT ?? process.env.PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid listen port.");

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const { httpServer, shutdown } = createAltTheoryServer({ localAgentMode: "headless", appVersion: version });
httpServer.once("error", (error) => {
  process.exitCode = 1;
  console.error(error);
  close();
});
httpServer.listen(port, "127.0.0.1", () => {
  const address = httpServer.address();
  if (address && typeof address !== "string") {
    console.log(`Alt Theory is serving http://127.0.0.1:${address.port}`);
  }
});

function close() {
  void shutdown().catch((error) => {
    process.exitCode = 1;
    console.error(error);
  });
}

process.once("SIGINT", close);
process.once("SIGTERM", close);
