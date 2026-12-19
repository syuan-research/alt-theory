import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LocalAgentFacade } from "../web-server/local-agent-facade.js";

export interface Instance {
  pid: number;
  port: number;
  mode: "desktop" | "headless";
  token: string;
  startedAt: string;
  piDir?: string;
}

export type Reading = ReturnType<LocalAgentFacade["reading"]>;
export type Run = NonNullable<ReturnType<LocalAgentFacade["run"]>>;
export type SessionState = Pick<ReturnType<LocalAgentFacade["current"]>, "run" | "pending" | "snapshot">;
export interface Project { projectId: string; name: string; primaryDir: string; secondaryDirs: string[] }
interface Model { provider: string; id: string; label: string; thinkingLevels: string[] }
export interface Description {
  projects: Project[];
  models: Model[];
  defaults: { model: { provider: string; modelId: string } | null };
  [section: string]: unknown;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

export function readInstance(dataDir: string): Instance | undefined {
  let contents: string;
  try {
    contents = readFileSync(join(dataDir, "instance.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const instance = JSON.parse(contents);
  if (instance?.version !== 1 || instance.host !== "127.0.0.1" || !Number.isInteger(instance.port) ||
    instance.port < 1 || instance.port > 65535 || !Number.isInteger(instance.pid) || instance.pid < 1 ||
    !["desktop", "headless"].includes(instance.mode) || typeof instance.token !== "string") {
    throw new Error("The Alt Theory instance record is invalid.");
  }
  return instance;
}

export const sessionPath = (id: string) => "/sessions/" + encodeURIComponent(id);

export class Client {
  constructor(readonly instance: Instance) {}

  async request<T>(path: string, method = "GET", body?: object, signal = AbortSignal.timeout(10_000)): Promise<T> {
    const headers = new Headers({ Authorization: "Bearer " + this.instance.token });
    if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetch("http://127.0.0.1:" + this.instance.port + "/api/external/v1" + path, {
      method, headers, signal, redirect: "error",
      body: body instanceof FormData ? body : body && JSON.stringify(body),
    });
    if (response.status === 204) return undefined as T;
    const data = await response.json();
    if (!response.ok) throw new ApiError(response.status, data.error ?? response.statusText, data.code);
    return data as T;
  }

  describe(query = "include=minimal") {
    return this.request<Description>("/describe?" + query);
  }

  state(id: string, signal?: AbortSignal) {
    return this.request<SessionState>(sessionPath(id) + "?tail=1&includeSkills=false&includeLive=false", "GET", undefined, signal);
  }

  run(id: string, runId: string, signal?: AbortSignal) {
    return this.request<Run>(sessionPath(id) + "/runs/" + encodeURIComponent(runId) + "?include=result", "GET", undefined, signal);
  }
}

export function optionalClient(dataDir: string) {
  const instance = readInstance(dataDir);
  if (!instance) return undefined;
  try {
    process.kill(instance.pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return undefined;
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
  }
  return new Client(instance);
}

export function requireClient(dataDir: string) {
  const client = optionalClient(dataDir);
  if (!client) throw new Error("Alt Theory is offline for " + dataDir + ". Open the app or use alt-theory headless start --data-dir.");
  return client;
}

export function selectProject(projects: Project[], query: string) {
  const idMatch = projects.find((project) => project.projectId === query);
  if (idMatch) return idMatch;
  const needle = query.trim().toLocaleLowerCase();
  const exact = projects.filter((p) => p.name.toLocaleLowerCase() === needle);
  const matches = exact.length ? exact : projects.filter((p) => [p.projectId, p.name].some((item) => item.toLocaleLowerCase().includes(needle)));
  if (matches.length === 1) return matches[0];
  const candidates = matches.length ? matches : projects;
  throw new Error((matches.length ? "Ambiguous project " : "Unknown project ") + query + ". Projects: " +
    (candidates.map((p) => p.name + " [" + p.projectId + "]").join(", ") || "(none)"));
}
