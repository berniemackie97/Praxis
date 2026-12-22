import type { AgentProfileSummary, BotAppearance } from "@t3tools/contracts";
import { botAppearance, botPortrait, botTint } from "@t3tools/client-runtime/state/bot-appearance";
import type { BotActivity } from "@t3tools/client-runtime/state/bot-conversations";
import { useGT } from "gt-react";
import { useState } from "react";
import { cn } from "../lib/utils";

const SIZES = { xs: "size-4", sm: "size-5", md: "size-6", lg: "size-7", xl: "size-9" } as const;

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
            "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-sidebar",
            activity === "working" ? "bg-info-foreground" : "bg-warning-foreground",
          )}
        />
      )}
    </span>
  );
}
const moves = {
  Hop: ["translateY(4px) scale(1.08,.88)", "translateY(-12px)", "translateY(1px) scale(1.04,.94)"],
  Tilt: ["rotate(-14deg)", "rotate(9deg)", "rotate(-3deg)"],
  Twirl: ["translateY(-6px) rotate(70deg)", "translateY(-9px) rotate(280deg)", "rotate(360deg)"],
  Wiggle: [
    "translateX(-5px) rotate(-9deg)",
    "translateX(5px) rotate(9deg)",
    "translateX(-4px) rotate(-4deg)",
  ],
  Glide: [
    "translate(-10px,-5px) rotate(-6deg)",
    "translate(7px,-10px) rotate(4deg)",
    "translate(10px,-4px)",
  ],
  Bow: ["translateY(3px) scale(1.05,.88)", "translateY(7px) scale(1.08,.78)", "translateY(-2px)"],
};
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
        const el = event.currentTarget.firstElementChild;
        if (!el) return;
        el.getAnimations().forEach((a) => a.cancel());
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          setHappy(!happy);
          return;
        }
        setHappy(true);
        const frames = look.gesture
          .flatMap((g) => ["none", ...moves[g], "none"])
          .map((transform) => ({ transform }));
        const animation = el.animate(frames, {
          duration: look.gesture.length * 510,
          easing: "ease-in-out",
        });
        animation.onfinish = () => setHappy(false);
      }}
    >
      <img draggable={false} className="size-full" src={portraitSource(look, happy)} alt="" />
    </button>
  );
}
