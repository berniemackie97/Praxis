import type { AgentProfileId, BotAppearance } from "@t3tools/contracts/agentProfile";
import { BOT_SCENE, type BotLook, botTint } from "@t3tools/client-runtime/state/bot-appearance";
import type { Ref } from "react";

import { cn } from "../lib/utils";
import { BotCharacter, type BotCharacterHandle } from "./BotCharacter";

/**
 * A bot on its stage. The stage itself stays mounted, so switching bots changes the character and
 * never flashes the scene.
 */
export function BotStage({
  look,
  name,
  identity = "",
  tall = false,
  compact = false,
  landing,
  ref,
}: {
  readonly look: BotLook;
  readonly name: string;
  readonly identity?: string;
  readonly tall?: boolean;
  readonly compact?: boolean;
  readonly landing?: AgentProfileId;
  readonly ref?: Ref<BotCharacterHandle>;
}) {
  return (
    <div
      data-bot-stage=""
      className={cn(
        "relative isolate grid place-items-center overflow-hidden rounded-xl bg-muted",
        tall ? "h-44 sm:h-72" : compact ? "h-32 sm:h-40" : "h-40",
      )}
      style={{
        backgroundImage: `radial-gradient(ellipse at 50% 104%, ${botTint(look.color)}77, transparent 86%)`,
      }}
    >
      <Scene color={look.color} />
      <BotCharacter
        ref={ref}
        look={look}
        name={name}
        identity={identity || name}
        landing={landing}
        size={tall ? "hero" : "stage"}
        className={tall ? "sm:mt-10" : compact ? "max-sm:size-24 -mt-3" : "mt-2"}
      />
    </div>
  );
}

function Scene({ color }: { readonly color: BotAppearance["color"] }) {
  const tint = botTint(color);
  return (
    <svg
      viewBox={`0 0 ${BOT_SCENE.width} ${BOT_SCENE.height}`}
      preserveAspectRatio="xMidYMax slice"
      aria-hidden
      className="absolute inset-0 -z-10 size-full"
      fill={tint}
    >
      {BOT_SCENE.stars.map((star) =>
        star.sparkle ? (
          <path
            key={`${star.x}:${star.y}`}
            d={BOT_SCENE.sparkle}
            transform={`translate(${star.x} ${star.y}) scale(.66)`}
            opacity={star.opacity}
          />
        ) : (
          <circle
            key={`${star.x}:${star.y}`}
            cx={star.x}
            cy={star.y}
            r={star.radius}
            opacity={star.opacity}
          />
        ),
      )}
      <path d={BOT_SCENE.far} opacity=".13" />
      <path d={BOT_SCENE.near} opacity=".17" />
      <path d={BOT_SCENE.ground} fill="var(--color-background)" opacity=".55" />
      <ellipse cx="170" cy="131" rx="46" ry="4" fill="var(--color-foreground)" opacity=".16" />
    </svg>
  );
}
