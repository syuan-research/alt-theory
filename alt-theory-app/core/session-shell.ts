import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import {
  createBashToolDefinition,
  createLocalBashOperations,
  createLocalPowerShellOperations,
  createPowerShellToolDefinition,
  getPowerShellConfig,
  getShellConfig,
} from "@earendil-works/pi-coding-agent";
import {
  createBoundedShellOperations,
  extractCommandOutputPath,
  type BoundedShellOperationsOptions,
  type CommandOutputLifecycle,
} from "./command-output-lifecycle.js";

type SessionShell =
  | { tool: "bash"; shellPath?: string; shellName?: string }
  | { tool: "powershell"; executable?: string };

export interface SessionShellToolOptions {
  outputLifecycle?: CommandOutputLifecycle;
  outputBounds?: BoundedShellOperationsOptions;
}

function isNativeWindowsBash(config: ReturnType<typeof getShellConfig>): boolean {
  return config.commandTransport !== "stdin" &&
    !win32.dirname(config.shell).toLowerCase().endsWith("\\microsoft\\windowsapps");
}

/** Select the native command tool using Pi's executable discovery. */
export function selectSessionShell(shellPath?: string): SessionShell {
  if (shellPath) return { tool: "bash", shellPath };

  if (process.platform === "win32") {
    try {
      if (isNativeWindowsBash(getShellConfig())) return { tool: "bash" };
      // A WSL launcher can appear before a portable Bash on PATH.
      const matches = spawnSync("where.exe", ["bash.exe"], {
        encoding: "utf8", timeout: 5000, windowsHide: true,
      });
      for (const path of (matches.stdout ?? "").trim().split(/\r?\n/)) {
        if (path && existsSync(path) && isNativeWindowsBash(getShellConfig(path))) {
          return { tool: "bash", shellPath: path };
        }
      }
    } catch {
      // No Bash installed. Use the same PowerShell resolver as the Pi tool.
    }
    try {
      return { tool: "powershell", executable: getPowerShellConfig().shell };
    } catch {
      return { tool: "powershell" };
    }
  }

  if (getShellConfig().shell === "sh") {
    if (process.platform === "darwin" && existsSync("/bin/zsh")) {
      return { tool: "bash", shellPath: "/bin/zsh" };
    }
    return { tool: "bash", shellName: "sh" };
  }
  return { tool: "bash" };
}

export function createSessionShellTool(
  cwd: string,
  shell: SessionShell,
  commandPrefix?: string,
  options: SessionShellToolOptions = {},
) {
  const baseOperations = shell.tool === "powershell"
    ? createLocalPowerShellOperations()
    : createLocalBashOperations({ shellPath: shell.shellPath });
  const operations = createBoundedShellOperations(baseOperations, options.outputBounds);
  const tool = shell.tool === "powershell"
    ? createPowerShellToolDefinition(cwd, { operations })
    : createBashToolDefinition(cwd, { commandPrefix, shellPath: shell.shellPath, operations });
  const name = shell.tool === "powershell"
    ? win32.basename(shell.executable ?? "").toLowerCase() === "powershell.exe"
      ? "Windows PowerShell 5.1"
      : "PowerShell"
    : shell.shellName ?? win32.basename(shell.shellPath ?? "Bash").replace(/\.exe$/i, "");
  const lifecycle = options.outputLifecycle;
  const execute: typeof tool.execute = lifecycle
    ? async (toolCallId, params, signal, onUpdate, ctx) => {
        let trackedPath: string | null = null;
        const noteActive = (candidate: string | null) => {
          if (!candidate || candidate === trackedPath) return;
          trackedPath = candidate;
          lifecycle.markActive(candidate);
        };
        const wrappedUpdate: typeof onUpdate = (partial) => {
          noteActive(extractCommandOutputPath(partial?.details));
          onUpdate?.(partial);
        };
        try {
          const result = await tool.execute(toolCallId, params, signal, wrappedUpdate, ctx);
          noteActive(extractCommandOutputPath(result?.details));
          return result;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          noteActive(extractCommandOutputPath(undefined, message));
          throw error;
        } finally {
          if (trackedPath) lifecycle.markFinished(trackedPath);
        }
      }
    : tool.execute;
  return {
    ...tool,
    execute,
    description: "Run a command using " + name + ".",
    promptSnippet: "Run shell commands",
    promptGuidelines: undefined,
  };
}
