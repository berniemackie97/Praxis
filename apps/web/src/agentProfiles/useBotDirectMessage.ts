import type { AgentProfileSummary, ScopedProjectRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { toastManager } from "../components/ui/toast";
import { useOpenBotChat } from "../hooks/useOpenBotChat";

export function useBotDirectMessage() {
  const open = useOpenBotChat();
  const gt = useGT();
  return async (bot: AgentProfileSummary, project: ScopedProjectRef) => {
    const result = await open(bot, project);
    if (result.status === "unavailable") {
      toastManager.add({ type: "error", title: gt`Couldn’t open the direct chat. Try again.` });
    }
  };
}
