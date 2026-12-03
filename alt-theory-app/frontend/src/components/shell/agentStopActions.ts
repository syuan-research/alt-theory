import { stopAgents } from "../../api/sessions";
import { t } from "../../i18n";
import type { ContextMenuItem } from "./ContextMenu";

export function agentStopActions(sessionId: string) {
  const current: ContextMenuItem = {
    label: t("Stop this agent"),
    icon: "ph-stop",
    onSelect: () => stop("current", sessionId),
  };
  const family: ContextMenuItem = {
    label: t("Stop all subagents in this family"),
    icon: "ph-stop",
    onSelect: () => stop("family", sessionId),
  };
  const all: ContextMenuItem = {
    label: t("Stop all agents"),
    icon: "ph-stop",
    separatorAfter: true,
    onSelect: () => stop("all"),
  };
  return { current, family, items: [current, family, all] };
}

function stop(scope: Parameters<typeof stopAgents>[0], sessionId?: string): void {
  void stopAgents(scope, sessionId).catch((error: Error) => {
    window.alert(t("Could not stop agents: {error}", { error: error.message }));
  });
}
