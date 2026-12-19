import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type LocalAgentMode = "desktop" | "headless";

/** The discovery file advertises a ready endpoint. The OS releases ownership on process exit. */
export function ownLocalAgentInstance(dataDir: string, mode: LocalAgentMode, appVersion?: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(join(dataDir, "instance-owner.sqlite"));
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    lock.close();
    if ((error as { errcode?: number }).errcode === 5) {
      throw new Error(`Alt Theory already serves this data directory. Connect using ${join(dataDir, "instance.json")}.`);
    }
    throw error;
  }

  const path = join(dataDir, "instance.json");
  const token = randomBytes(32).toString("hex");
  const startedAt = new Date().toISOString();
  let closed = false;
  let published = false;
  let origin: string | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    process.off("exit", close);
    try {
      if (published) rmSync(path, { force: true });
    } finally {
      lock.close();
    }
  };
  process.once("exit", close);

  return {
    bind(server: Server) {
      server.once("close", close);
      server.once("listening", () => {
        const address = server.address();
        if (!address || typeof address === "string" || address.address !== "127.0.0.1") {
          server.close();
          throw new Error("The local Agent interface requires a 127.0.0.1 listener.");
        }
        origin = `http://127.0.0.1:${address.port}`;
        const temp = `${path}.${randomUUID()}.tmp`;
        try {
          writeFileSync(temp, JSON.stringify({
            version: 1,
            pid: process.pid,
            host: address.address,
            port: address.port,
            mode,
            ...(mode === "headless" && process.env.PI_CODING_AGENT_DIR
              ? { piDir: process.env.PI_CODING_AGENT_DIR } : {}),
            startedAt,
            appVersion,
            token,
          }) + "\n", { mode: 0o600, flag: "wx" });
          renameSync(temp, path);
          published = true;
        } catch (error) {
          server.close();
          throw error;
        } finally {
          rmSync(temp, { force: true });
        }
      });
    },
    isLocal(req: IncomingMessage, rendererOrigins: readonly string[] = []) {
      return origin === `http://${req.headers.host}` &&
        req.socket.remoteAddress === "127.0.0.1" &&
        (!req.headers.origin || req.headers.origin === origin || rendererOrigins.includes(req.headers.origin));
    },
    authenticate(req: IncomingMessage) {
      const supplied = Buffer.from(req.headers.authorization ?? "");
      const expected = Buffer.from(`Bearer ${token}`);
      return supplied.length === expected.length && timingSafeEqual(supplied, expected);
    },
    close,
  };
}
