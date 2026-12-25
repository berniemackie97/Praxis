import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useBotProfile } from "../state/agentProfiles";
import { BotPortrait } from "./BotPortrait";

export function BotChatIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly size: number;
}) {
  const appearance = useBotProfile(props.environmentId, props.profileId)?.appearance;
  return (
    <BotPortrait
      id={props.profileId}
      size={props.size}
      {...(appearance === undefined ? {} : { appearance })}
    />
  );
}
