import type { AgentProfileSummary, BotAppearance } from "@t3tools/contracts";
import { botAppearance, botPortrait } from "@t3tools/client-runtime/state/bot-appearance";
import type { BotActivity } from "@t3tools/client-runtime/state/bot-conversations";
import { cn } from "../lib/utils";

const SIZES = {
  xs: "size-4",
  sm: "size-5",
  md: "size-6",
  lg: "size-7",
  xl: "size-9",
} as const;

export function svgSource(svg: string): string {
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function portraitSource(look: BotAppearance): string {
  return svgSource(botPortrait(look));
}

export function BotAvatar(props: {
  readonly profile: Pick<AgentProfileSummary, "id" | "name" | "appearance">;
  readonly activity?: BotActivity;
  readonly size?: keyof typeof SIZES;
  readonly className?: string;
}) {
  const activity = props.activity ?? "idle";
  return (
    <span
      aria-hidden
      data-bot-avatar={activity}
      className={cn(
        "relative inline-grid shrink-0 place-items-center",
        SIZES[props.size ?? "md"],
        props.className,
      )}
    >
      <img
        src={portraitSource(botAppearance(props.profile))}
        alt=""
        draggable={false}
        className="size-full"
      />
      {activity === "idle" ? null : (
        <span
          className={cn(
            "absolute rounded-full ring-2 ring-sidebar",
            "-right-0.5 -bottom-0.5 size-2",
            activity === "working" ? "bg-info-foreground" : "bg-warning-foreground",
          )}
        />
      )}
    </span>
  );
}
