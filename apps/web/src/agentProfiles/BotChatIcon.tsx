import type { AgentProfileId, AgentProfileSummary, EnvironmentId } from "@t3tools/contracts";

import { BotAvatar } from "./BotAvatar";
import { useAgentProfilesList } from "./useAgentProfilesList";

export function useBotSummary(
  environmentId: EnvironmentId,
  profileId: AgentProfileId | null,
): AgentProfileSummary | null {
  const profiles = useAgentProfilesList(profileId === null ? null : environmentId);
  return profiles.find((profile) => profile.id === profileId) ?? null;
}

export function BotChatIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: { readonly profileId: AgentProfileId; readonly name: string };
  readonly className?: string;
}) {
  const { profileId, name } = props.bot;
  const profile = useBotSummary(props.environmentId, profileId) ?? { id: profileId, name };
  return (
    <BotAvatar
      profile={profile}
      size="xs"
      {...(props.className === undefined ? {} : { className: props.className })}
    />
  );
}
