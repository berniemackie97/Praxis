import { botAppearance, botPortrait } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileSummary } from "@t3tools/contracts";
import { SvgXml } from "react-native-svg";

export function BotPortrait(props: {
  readonly id: AgentProfileSummary["id"];
  readonly appearance?: AgentProfileSummary["appearance"];
  readonly size: number;
  readonly happy?: boolean;
}) {
  const look = botAppearance({
    id: props.id,
    ...(props.appearance === undefined ? {} : { appearance: props.appearance }),
  });
  return <SvgXml xml={botPortrait(look, props.happy)} width={props.size} height={props.size} />;
}
