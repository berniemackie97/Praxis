import type { AgentProfileSummary, BotAppearance } from "@t3tools/contracts";
import {
  botAppearance,
  botMotion,
  botPortrait,
  type BotPortraitLayer,
  type BotPose,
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

export function portraitSource(
  look: BotAppearance,
  happy = false,
  layer: BotPortraitLayer = "all",
) {
  return "data:image/svg+xml," + encodeURIComponent(botPortrait(look, happy, layer));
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
/** Read from the element's own window, which a popped-out thread does not share. */
export function prefersLessMotion(el: Element): boolean {
  return (el.ownerDocument.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)")
    .matches;
}

/** Plays poses once; false when the person asked for less motion. */
export function playBotPoses(
  el: Element | null | undefined,
  poses: ReadonlyArray<BotPose>,
  duration: number,
  onFinish?: () => void,
): boolean {
  if (!el || prefersLessMotion(el)) return false;
  el.getAnimations().forEach((animation) => animation.cancel());
  const animation = el.animate(
    poses.map((pose) => ({
      transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg) scale(${pose.scaleX}, ${pose.scaleY})`,
    })),
    { duration, easing: "ease-in-out" },
  );
  if (onFinish) animation.onfinish = onFinish;
  return true;
}

export function playBotGesture(
  el: Element | null | undefined,
  gesture: BotAppearance["gesture"],
  onFinish?: () => void,
): boolean {
  const { poses, duration } = botMotion(gesture);
  return playBotPoses(el, poses, duration, onFinish);
}

export function BotReaction({
  look,
  name,
}: {
  readonly look: BotAppearance;
  readonly name: string;
}) {
  const gt = useGT();
  const [happy, setHappy] = useState(false);
  return (
    <button
      type="button"
      className="grid size-5 shrink-0 place-items-center rounded-2xl -outline-offset-2 motion-safe:transition-transform motion-safe:hover:-translate-y-0.5"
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
