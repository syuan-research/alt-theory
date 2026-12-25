import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { win32 } from "node:path";
import { Type } from "typebox";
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
import {
  DEFAULT_YIELD_MS,
  type BackgroundCommandManager,
} from "./background-command-manager.js";

type SessionShell =
  | { tool: "bash"; shellPath?: string; shellName?: string }
  | { tool: "powershell"; executable?: string };

export interface SessionShellToolOptions {
  outputLifecycle?: CommandOutputLifecycle;
  outputBounds?: BoundedShellOperationsOptions;
  /** Managed background command coordinator (WP 3). */
  backgroundCommands?: BackgroundCommandManager;
  /** Owning conversation ID for managed background commands. */
  sessionId?: string;
  /** Default wait window before yielding control back to the caller (ms). */
  defaultYieldMs?: number;
}

const managedShellParameters = Type.Object({
  command: Type.String({ description: "Command to execute." }),
  timeout: Type.Optional(
    Type.Number({
      description: "Optional hard timeout in seconds after which the command is terminated.",
    }),
  ),
  yieldMs: Type.Optional(
    Type.Number({
      description:
        "Optional wait window in milliseconds before yielding control while the command continues in the background (default 10000; 0 yields immediately).",
    }),
  ),
});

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

const WIN_POWERSHELL_UTF8_PREFIX =
  "try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n";

function killWindowsProcessTreeWithFallback(child: ReturnType<typeof spawn>): void {
  const pid = child.pid;
  if (!pid) {
    try { child.kill(); } catch { /* already exited */ }
    return;
  }
  const fallbackKill = () => {
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill(); } catch { /* already exited */ }
    }
  };
  const fallbackTimer = setTimeout(fallbackKill, 400);
  fallbackTimer.unref?.();
  try {
    const killer = spawn(
      join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
      ["/F", "/T", "/PID", String(pid)],
      { stdio: "ignore", windowsHide: true },
    );
    killer.once("error", () => {
      clearTimeout(fallbackTimer);
      fallbackKill();
    });
    killer.once("exit", (code) => {
      clearTimeout(fallbackTimer);
      if (code !== 0) fallbackKill();
    });
  } catch {
    clearTimeout(fallbackTimer);
    fallbackKill();
  }
}

/**
 * Windows shell operations for managed background commands: tries `taskkill /F /T`
 * first to terminate the entire child process tree, and falls back to direct
 * `child.kill()` if `taskkill` fails or is restricted, resolving cleanly on exit.
 */
function createWindowsManagedShellOperations(shell: SessionShell) {
  return {
    exec: async (
      command: string,
      cwd: string,
      execOptions: { onData: (data: Buffer) => void; signal?: AbortSignal; timeout?: number; env?: NodeJS.ProcessEnv },
    ): Promise<{ exitCode: number | null }> => {
      if (execOptions.signal?.aborted) throw new Error("aborted");
      const shellConfig = shell.tool === "powershell"
        ? getPowerShellConfig()
        : getShellConfig(shell.shellPath);
      const effectiveCmd = shell.tool === "powershell"
        ? `${WIN_POWERSHELL_UTF8_PREFIX}${command}`
        : command;
      const commandFromStdin = shellConfig.commandTransport === "stdin";
      const child = spawn(
        shellConfig.shell,
        commandFromStdin ? shellConfig.args : [...shellConfig.args, effectiveCmd],
        {
          cwd,
          env: execOptions.env ?? process.env,
          stdio: [commandFromStdin ? "pipe" : "ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
      if (commandFromStdin) {
        child.stdin?.on("error", () => {});
        child.stdin?.end(effectiveCmd);
      }
      child.stdout?.on("data", execOptions.onData);
      child.stderr?.on("data", execOptions.onData);

      let timedOut = false;
      let timeoutHandle: NodeJS.Timeout | undefined;
      const onAbort = () => killWindowsProcessTreeWithFallback(child);
      if (execOptions.timeout !== undefined && Number.isFinite(execOptions.timeout) && execOptions.timeout > 0) {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          killWindowsProcessTreeWithFallback(child);
        }, execOptions.timeout * 1000);
        timeoutHandle.unref?.();
      }
      if (execOptions.signal) {
        if (execOptions.signal.aborted) onAbort();
        else execOptions.signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
          let settled = false;
          const finish = (code: number | null) => {
            if (settled) return;
            settled = true;
            // Brief drain for final buffered stdout/stderr chunks.
            setTimeout(() => resolveExit(code), 30).unref?.();
          };
          child.once("error", (err) => {
            if (settled) return;
            settled = true;
            rejectExit(err);
          });
          child.once("exit", (code) => finish(code));
        });
        if (execOptions.signal?.aborted) throw new Error("aborted");
        if (timedOut) throw new Error(`timeout:${execOptions.timeout}`);
        return { exitCode };
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        execOptions.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}

export function createSessionShellTool(
  cwd: string,
  shell: SessionShell,
  commandPrefix?: string,
  options: SessionShellToolOptions = {},
) {
  const baseOperations = process.platform === "win32" && options.backgroundCommands
    ? createWindowsManagedShellOperations(shell)
    : shell.tool === "powershell"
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

  if (options.backgroundCommands) {
    const manager = options.backgroundCommands;
    const sessionId = options.sessionId ?? "default";
    const defaultYieldMs = options.defaultYieldMs ?? DEFAULT_YIELD_MS;
    const execute = async (
      toolCallId: string,
      params: { command: string; timeout?: number; yieldMs?: number },
      signal: AbortSignal | undefined,
      onUpdate: ((partial: any) => void) | undefined,
    ) => {
      const effectiveCommand =
        shell.tool === "bash" && commandPrefix
          ? `${commandPrefix}\n${params.command}`
          : params.command;
      let streamedText = "";
      const res = await manager.startCommand({
        sessionId,
        toolCallId,
        shell: shell.tool,
        command: params.command,
        effectiveCommand,
        cwd,
        operations,
        yieldMs: params.yieldMs ?? defaultYieldMs,
        timeout: params.timeout,
        signal,
        onData: (chunk) => {
          streamedText += chunk;
          if (streamedText.length > 8192) {
            streamedText = streamedText.slice(-8192);
          }
          onUpdate?.({
            content: [{ type: "text", text: streamedText }],
            details: { fullOutputPath: undefined },
          });
        },
      });

      const snap = res.snapshot;
      if (res.yielded) {
        const lines = [
          `Command is still running in the background.`,
          `command_id: ${snap.id}`,
          `status: running`,
          `Use command_manage (action: "status", "output", "wait", or "stop", commandId: "${snap.id}") to follow up or stop it.`,
        ];
        if (snap.fullOutputPath) {
          lines.push(`Full output: ${snap.fullOutputPath}`);
        }
        if (res.output.trim()) {
          lines.push("", "Output so far:", res.output.trimEnd());
        }
        return {
          content: [{ type: "text" as const, text: lines.join("\n") }],
          details: {
            backgroundCommandId: snap.id,
            backgroundStatus: snap.status,
            fullOutputPath: snap.fullOutputPath,
          },
        };
      }

      const outputText = res.output || "(no output)";
      const suffix = res.truncated && snap.fullOutputPath
        ? `\n\n[Showing tail of output. Full output: ${snap.fullOutputPath}]`
        : "";
      if (snap.status !== "completed") {
        const reason = snap.error
          ? snap.error
          : `Command exited with code ${snap.exitCode ?? "unknown"}`;
        throw new Error(`${outputText}${suffix}\n\n${reason}`);
      }
      return {
        content: [{ type: "text" as const, text: `${outputText}${suffix}` }],
        details: {
          backgroundCommandId: snap.id,
          backgroundStatus: snap.status,
          fullOutputPath: snap.fullOutputPath,
        },
      };
    };

    const { outputSchema: _omitOutputSchema, ...toolWithoutSchema } = tool as typeof tool & {
      outputSchema?: unknown;
    };
    return {
      ...toolWithoutSchema,
      parameters: managedShellParameters,
      execute: execute as unknown as typeof tool.execute,
      description:
        `Run a command using ${name}. Long-running commands yield control after a wait window and keep running in the background with a command_id you can inspect or stop via command_manage.`,
      promptSnippet: "Run shell commands (long commands yield to background)",
      promptGuidelines: undefined,
    };
  }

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
