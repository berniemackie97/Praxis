import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { collectBotMentions } from "@t3tools/contracts/botMention";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { agentProfileAtoms } from "./agentProfiles";

/** The bots a draft mentions; profiles are read only while it mentions one. */
export function useMentionedBots(
  environmentId: EnvironmentId | undefined,
  text: string,
): ReadonlyArray<AgentProfileSummary> {
  const mentions = collectBotMentions(text);
  const live = useAtomValue(
    agentProfileAtoms.profiles(mentions.length === 0 ? null : (environmentId ?? null)),
  );
  return agentProfileSummariesOf(live).filter((profile) =>
    mentions.some((mention) => mention.profileId === profile.id),
  );
}
