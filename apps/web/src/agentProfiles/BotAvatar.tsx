import type { AgentProfile } from "@t3tools/contracts";

import {
  botColorIndex,
  botMonogram,
  type BotActivity,
} from "@t3tools/client-runtime/state/bot-conversations";
import { PROJECT_ICON_COLORS } from "../projectIconColors";
import { cn } from "../lib/utils";

const SIZES = {
  xs: "size-4 text-[9px]",
  sm: "size-5 text-[10px]",
  md: "size-6 text-xs",
  lg: "size-7 text-[13px]",
  xl: "size-9 text-base",
} as const;

type BotAvatarSize = keyof typeof SIZES;

/**
 * A bot's face: its initial in a colour derived from its profile id, and a ring for what it is
 * doing. Round where projects are square; no image, field or palette is stored for it.
 */
export function BotAvatar(props: {
  readonly profile: Pick<AgentProfile, "id" | "name">;
  readonly activity?: BotActivity;
  readonly size?: BotAvatarSize;
  readonly className?: string;
}) {
  const color =
    PROJECT_ICON_COLORS[botColorIndex(props.profile.id, PROJECT_ICON_COLORS.length)] ??
    PROJECT_ICON_COLORS[0]!;
  const activity = props.activity ?? "idle";
  return (
    <span
      aria-hidden
      data-bot-avatar={activity}
      className={cn(
        "relative inline-grid shrink-0 place-items-center rounded-full font-semibold leading-none",
        SIZES[props.size ?? "md"],
        color.className,
        props.className,
      )}
    >
      <span
        aria-hidden
        className={cn("absolute inset-0 rounded-full opacity-15", color.swatchClassName)}
      />
      <span className="relative">{botMonogram(props.profile.name)}</span>
      {activity === "idle" ? null : (
        <span
          aria-hidden
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar",
            activity === "working" ? "bg-info-foreground" : "bg-warning-foreground",
          )}
        />
      )}
    </span>
  );
}
