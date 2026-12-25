import { botHelloMessage } from "@t3tools/client-runtime/state/bot-chats";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import type { ChatMessage } from "../types";
import { useOfferedBots } from "./useAgentProfilesList";

/**
 * The server clears the stored hello once a thread has used it, before its copy of the message
 * arrives here, so this hook keeps the words until then. Both copies have the same id.
 */
export function useBotHello(draft: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly profileId: AgentProfileId | undefined;
}): (sending: ChatMessage[]) => ChatMessage[] {
  const { threadId, profileId } = draft;
  const stored = useOfferedBots(profileId ? draft.environmentId : null).find(
    (profile) => profile.id === profileId,
  )?.hello;
  const [held, setHeld] = useState<{ readonly threadId: ThreadId; readonly text: string }>();
  if (stored !== undefined && (held?.threadId !== threadId || held.text !== stored)) {
    setHeld({ threadId, text: stored });
  }
  const text = held?.threadId === threadId ? held.text : undefined;
  return (sending) => {
    const first = sending[0];
    if (text === undefined || first === undefined) return sending;
    return [botHelloMessage(threadId, text, first.createdAt), ...sending];
  };
}
