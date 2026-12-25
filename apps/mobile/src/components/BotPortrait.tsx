import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";

import { BotLookPortrait } from "./BotPicture";

export function BotPortrait(props: {
  readonly id: AgentProfileSummary["id"];
  readonly appearance?: AgentProfileSummary["appearance"];
  readonly size: number;
}) {
  const look = botAppearance({
    id: props.id,
    ...(props.appearance === undefined ? {} : { appearance: props.appearance }),
  });
  return <BotLookPortrait look={look} size={props.size} />;
}
