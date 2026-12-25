import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { View } from "nitro-ui-renderer";

import { useBotProfile } from "../state/agentProfiles.ts";
import { BotPortrait } from "./BotPortrait.tsx";

export function BotChatIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly size: number;
  readonly opacity?: number;
}) {
  const profile = useBotProfile(props.environmentId, props.profileId);
  return (
    <View style={{ opacity: props.opacity ?? 1 }}>
      <BotPortrait id={props.profileId} appearance={profile?.appearance} size={props.size} />
    </View>
  );
}
