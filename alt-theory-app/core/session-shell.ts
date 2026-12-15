import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import {
  createBashToolDefinition,
  createPowerShellToolDefinition,
  getPowerShellConfig,
  getShellConfig,
} from "@earendil-works/pi-coding-agent";

type SessionShell =
  | { tool: "bash"; shellPath?: string; shellName?: string }
  | { tool: "powershell"; executable?: string };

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

export function createSessionShellTool(cwd: string, shell: SessionShell, commandPrefix?: string) {
  const tool = shell.tool === "powershell"
    ? createPowerShellToolDefinition(cwd)
    : createBashToolDefinition(cwd, { commandPrefix, shellPath: shell.shellPath });
  const name = shell.tool === "powershell"
    ? win32.basename(shell.executable ?? "").toLowerCase() === "powershell.exe"
      ? "Windows PowerShell 5.1"
      : "PowerShell"
    : shell.shellName ?? win32.basename(shell.shellPath ?? "Bash").replace(/\.exe$/i, "");
  return {
    ...tool,
    description: "Run a command using " + name + ".",
    promptSnippet: "Run shell commands",
    promptGuidelines: undefined,
  };
}
