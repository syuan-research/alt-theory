import type { ToolDetail } from "@/api/types";
import { t } from "@/i18n";
import { isShellToolName, type ShellFailureKind } from "../../../shared/shell-outcome";

export function isKbPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  return normalized.includes("/kb/") || normalized.startsWith("kb/");
}

/** Last path segment — the only part of a path worth a line in the flow. */
export function fileName(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

/** The result text a tool row carries (bounded head and tail, WP 1.5). */
export { toolResultOf as toolResultText } from "./sessionView";

type ToolState = "running" | "finished" | "failed" | "pending";

/**
 * One line describing what the agent is doing, in the user's terms.
 *
 * This is the single choke point for tool display: the live stream
 * (MessageList ToolLine), replayed history and the Markdown export all
 * render through it, so a branch added here shows up everywhere. Every
 * tool speaks in the row's state: running, finished, failed, or pending —
 * a call that never got a result, which must not read as done.
 */
export function toolLabel(
  name: string,
  path?: string | null,
  detail?: ToolDetail | null,
  state: ToolState = "finished",
  skillDisplayName?: string,
  agentName?: string,
  shellFailure?: ShellFailureKind,
): string {
  if (detail?.kind === "skill" && detail.skillName) {
    return t("Using the {skillName} skill", { skillName: skillDisplayName ?? detail.skillName });
  }
  const lines = (byState: Record<ToolState, string>) => byState[state];
  if (isShellToolName(name)) {
    const command = detail?.kind === "command" ? detail.body.split("\n")[0] : null;
    if (state === "failed") {
      if (shellFailure === "blocked") {
        return command ? t("Did not run {command}", { command }) : t("Command did not run");
      }
      if (shellFailure === "timeout") {
        return command ? t("Timed out: {command}", { command }) : t("Command timed out");
      }
      if (shellFailure === "aborted") {
        return command ? t("Aborted {command}", { command }) : t("Command aborted");
      }
      return command ? t("Command failed: {command}", { command }) : t("Command failed");
    }
    return lines({
      running: t("Running a command…"),
      finished: command ? t("Ran {command}", { command }) : t("Command finished"),
      failed: command ? t("Command failed: {command}", { command }) : t("Command failed"),
      pending: command ? t("{command} did not complete", { command }) : t("Command did not complete"),
    });
  }

  if (name === "codemode") {
    return lines({
      running: t("Running script…"),
      finished: t("Ran script"),
      failed: t("Script failed"),
      pending: t("Script did not complete"),
    });
  }

  if (name === "command_manage") {
    return lines({
      running: t("Checking background command…"),
      finished: t("Checked background command"),
      failed: t("Background command check failed"),
      pending: t("Background command check did not complete"),
    });
  }

  const kbPath = isKbPath(path);
  const named = fileName(path);

  if (name === "read") {
    return lines({
      running: kbPath ? t("Reading knowledge base…") : named ? t("Reading {name}…", { name: named }) : t("Reading file…"),
      finished: kbPath ? t("Read the knowledge base") : named ? t("Read {name}", { name: named }) : t("Read a file"),
      failed: named ? t("Did not read {name}", { name: named }) : t("File was not read"),
      pending: named ? t("Reading did not complete for {name}", { name: named }) : t("Reading did not complete"),
    });
  }
  if (name === "grep") {
    return lines({
      running: kbPath ? t("Searching for relevant theories…") : t("Searching files…"),
      finished: kbPath ? t("Searched for relevant theories") : t("Searched files"),
      failed: t("Search failed"),
      pending: t("Search did not complete"),
    });
  }
  if (name === "find") {
    return lines({
      running: kbPath ? t("Locating knowledge base files…") : t("Locating files…"),
      finished: kbPath ? t("Located knowledge base files") : t("Located files"),
      failed: t("Could not locate files"),
      pending: t("Locating files did not complete"),
    });
  }
  if (name === "ls") {
    return lines({
      running: kbPath ? t("Listing knowledge base…") : named ? t("Listing {name}…", { name: named }) : t("Listing resources…"),
      finished: kbPath ? t("Listed the knowledge base") : named ? t("Listed {name}", { name: named }) : t("Listed resources"),
      failed: named ? t("Did not list {name}", { name: named }) : t("Listing failed"),
      pending: named ? t("Listing did not complete for {name}", { name: named }) : t("Listing did not complete"),
    });
  }
  if (name === "write" || name === "imagegen") {
    return lines({
      running: named ? t("Writing {name}…", { name: named }) : t("Writing notes…"),
      finished: named ? t("Wrote {name}", { name: named }) : t("Wrote notes"),
      failed: named ? t("Did not write {name}", { name: named }) : t("File was not written"),
      pending: named ? t("Writing did not complete for {name}", { name: named }) : t("Writing did not complete"),
    });
  }
  if (name === "edit" || name === "multi_edit" || name === "str_replace") {
    return lines({
      running: named ? t("Editing {name}…", { name: named }) : t("Editing a file…"),
      finished: named ? t("Edited {name}", { name: named }) : t("Edited a file"),
      failed: named ? t("Did not edit {name}", { name: named }) : t("File was not edited"),
      pending: named ? t("Editing did not complete for {name}", { name: named }) : t("Editing did not complete"),
    });
  }
  if (name === "move_to_trash") {
    return lines({
      running: named ? t("Moving {name} to Trash…", { name: named }) : t("Moving to Trash…"),
      finished: named ? t("Moved {name} to Trash", { name: named }) : t("Moved to Trash"),
      failed: named ? t("Could not move {name} to Trash", { name: named }) : t("Could not move to Trash"),
      pending: named ? t("Moving {name} to Trash did not complete", { name: named }) : t("Moving to Trash did not complete"),
    });
  }
  if (name === "web_search" || name === "websearch") {
    return lines({
      running: t("Searching online…"),
      finished: t("Searched online"),
      failed: t("Online search failed"),
      pending: t("Online search did not complete"),
    });
  }
  if (name === "fetch" || name === "page_fetch") {
    return lines({
      running: t("Reading a web page…"),
      finished: t("Read a web page"),
      failed: t("Did not read the web page"),
      pending: t("Reading the web page did not complete"),
    });
  }
  if (name === "read_conversation") {
    return lines({
      running: t("Reading conversation history…"),
      finished: t("Read conversation history"),
      failed: t("Conversation history was not read"),
      pending: t("Reading conversation history did not complete"),
    });
  }
  if (name === "find_conversations") {
    return lines({
      running: t("Searching conversations…"),
      finished: t("Searched conversations"),
      failed: t("Conversation search failed"),
      pending: t("Conversation search did not complete"),
    });
  }
  if (name === "spawn_agent") {
    return lines({
      running: t("Creating a subagent…"),
      finished: t("Created a subagent"),
      failed: t("Subagent was not created"),
      pending: t("Subagent creation did not complete"),
    });
  }
  if (name === "send_to_agent" || name === "message_parent") {
    const recipient = agentName ?? t("the agent");
    return lines({
      running: t("Sending a message to {name}…", { name: recipient }),
      finished: t("Sent a message to {name}", { name: recipient }),
      failed: t("Could not send a message to {name}", { name: recipient }),
      pending: t("Message to {name} did not go through", { name: recipient }),
    });
  }
  if (name === "check_agent") {
    const target = agentName ?? t("the agent");
    return lines({
      running: t("Checking {name}’s progress…", { name: target }),
      finished: t("Checked {name}’s progress", { name: target }),
      failed: t("Could not check {name}’s progress", { name: target }),
      pending: t("Checking {name}’s progress did not complete", { name: target }),
    });
  }
  if (name === "interrupt_agent") {
    const target = agentName ?? t("the agent");
    return lines({
      running: t("Stopping {name}…", { name: target }),
      finished: t("Asked {name} to stop", { name: target }),
      failed: t("Could not stop {name}", { name: target }),
      pending: t("Stop request for {name} did not complete", { name: target }),
    });
  }
  if (name === "wait_for_agents") {
    return lines({
      running: t("Waiting for agents…"),
      finished: t("Waited for agents"),
      failed: t("Could not wait for agents"),
      pending: t("Waiting for agents did not complete"),
    });
  }
  if (name === "list_agents") {
    return lines({
      running: t("Listing subagents…"),
      finished: t("Listed subagents"),
      failed: t("Could not list subagents"),
      pending: t("Listing subagents did not complete"),
    });
  }
  if (name === "ask_questions") {
    return lines({
      running: t("Waiting for your answers…"),
      finished: t("Asked you questions"),
      failed: t("Questions were not answered"),
      pending: t("Questions did not complete"),
    });
  }
  return lines({
    running: t("{name}…", { name }),
    finished: name,
    failed: t("{name} failed", { name }),
    pending: t("{name} did not complete", { name }),
  });
}
