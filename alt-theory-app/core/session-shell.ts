import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";
import { getPowerShellConfig, getShellConfig } from "@earendil-works/pi-coding-agent";

type SessionShell =
  | { tool: "bash"; shellPath?: string }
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

  if (process.platform === "darwin" && getShellConfig().shell === "sh" && existsSync("/bin/zsh")) {
    return { tool: "bash", shellPath: "/bin/zsh" };
  }
  return { tool: "bash" };
}

export function sessionShellGuidance(shell: SessionShell): string[] {
  if (shell.tool === "powershell" && shell.executable &&
      win32.basename(shell.executable).toLowerCase() === "powershell.exe") {
    return [
      "The command tool uses Windows PowerShell 5.1. Use compatible syntax and specify an encoding when writing text from PowerShell. The edit and write tools are available for ordinary text edits.",
    ];
  }
  if (shell.tool === "bash" && shell.shellPath && /(?:^|[/\\])zsh(?:\.exe)?$/i.test(shell.shellPath)) {
    return ["The bash tool runs zsh for this session. Use zsh syntax."];
  }
  return [];
}
