import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { PRAXIS_BOT } from "@t3tools/contracts/praxisBot";

import { agentProfileAtoms } from "../state/agentProfiles";
import type { VoiceChatBotRef } from "./voiceChatStore";

/** The bot being talked with. Praxis is named before he is made. */
export function useVoiceChatProfile(bot: VoiceChatBotRef | null) {
  const profile = agentProfileSummariesOf(
    useAtomValue(agentProfileAtoms.profiles(bot?.environmentId ?? null)),
  ).find(({ id }) => id === bot?.profileId);
  return { profile, name: profile?.name ?? PRAXIS_BOT.name };
}
