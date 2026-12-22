import { botAppearance, botPortrait } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileSummary } from "@t3tools/contracts";
import { Image } from "nitro-ui-renderer";

import { svgImageLoaderFor } from "./RemoteImage.tsx";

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
  return (
    <Image
      image={svgImageLoaderFor(
        `data:image/svg+xml,${encodeURIComponent(botPortrait(look, props.happy))}`,
        props.size * 3,
      )}
      layout={{ width: props.size, height: props.size }}
    />
  );
}
