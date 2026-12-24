import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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
