import type { AgentProfileSummary, BotAppearance } from "@t3tools/contracts";
import {
  botAppearance,
  botMotion,
  botPortrait,
  botTint,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotActivity } from "@t3tools/client-runtime/state/bot-conversations";
import { useGT } from "gt-react";
import { useState } from "react";
import { cn } from "../lib/utils";

const SIZES = {
  xs: "size-4",
  sm: "size-5",
  md: "size-6",
  lg: "size-7",
  xl: "size-9",
  "2xl": "size-14",
} as const;

export function portraitSource(look: BotAppearance, happy = false) {
  return "data:image/svg+xml," + encodeURIComponent(botPortrait(look, happy));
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
            props.size === "2xl"
              ? "right-0.5 bottom-0.5 size-2.5"
              : "-right-0.5 -bottom-0.5 size-2",
            activity === "working" ? "bg-info-foreground" : "bg-warning-foreground",
          )}
        />
      )}
    </span>
  );
}
/** Plays a bot's gestures once; false when the person asked for less motion. */
export function playBotGesture(
  el: Element | null | undefined,
  gesture: BotAppearance["gesture"],
  onFinish?: () => void,
): boolean {
  if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  el.getAnimations().forEach((animation) => animation.cancel());
  const { poses, duration } = botMotion(gesture);
  const animation = el.animate(
    poses.map((pose) => ({
      transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg) scale(${pose.scaleX}, ${pose.scaleY})`,
    })),
    { duration, easing: "ease-in-out" },
  );
  if (onFinish) animation.onfinish = onFinish;
  return true;
}
export function BotPortrait({
  look,
  name,
}: {
  readonly look: BotAppearance;
  readonly name: string;
}) {
  return (
    <div
      className="relative isolate grid place-items-center overflow-hidden rounded-xl bg-muted py-3"
      style={{
        backgroundImage: `radial-gradient(ellipse at 50% 105%, ${botTint(look.color)}77, transparent 80%)`,
      }}
    >
      <svg
        viewBox="0 0 340 130"
        preserveAspectRatio="none"
        aria-hidden
        className="absolute inset-0 -z-10 size-full"
        fill={botTint(look.color)}
      >
        <path opacity=".13" d="M0 74L30 65L78 87L135 58L226 92L261 63L287 76L340 46V130H0Z" />
        <path opacity=".18" d="M0 84L47 66L123 99L226 110L279 82L340 98V130H0Z" />
        <path fill="var(--color-background)" opacity=".62" d="M0 91Q68 113 149 107T340 80V130H0Z" />
        <ellipse cx="170" cy="112" rx="36" ry="4" fill="var(--color-foreground)" opacity=".15" />
        {Array.from({ length: 26 }, (_, i) => (
          <circle
            key={i}
            cx={8 + ((i * 79) % 325)}
            cy={9 + ((i * 47) % 82)}
            r={(i % 3) * 0.4 + 0.6}
            opacity={0.42 + (i % 5) * 0.12}
          />
        ))}
      </svg>
      <BotReaction look={look} name={name} large />
    </div>
  );
}
export function BotReaction({
  look,
  name,
  large = false,
}: {
  readonly look: BotAppearance;
  readonly name: string;
  readonly large?: boolean;
}) {
  const gt = useGT();
  const [happy, setHappy] = useState(false);
  return (
    <button
      type="button"
      className={cn(
        "grid shrink-0 place-items-center rounded-2xl -outline-offset-2 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5",
        large ? "mx-auto size-24" : "size-5",
      )}
      aria-label={gt`Play with ${{ name }}`}
      onClick={(event) => {
        const played = playBotGesture(event.currentTarget.firstElementChild, look.gesture, () =>
          setHappy(false),
        );
        setHappy(played || !happy);
      }}
    >
      <img draggable={false} className="size-full" src={portraitSource(look, happy)} alt="" />
    </button>
  );
}
