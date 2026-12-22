import type { BotAppearance } from "@t3tools/contracts";
import {
  BOT_ARRIVAL,
  BOT_JOY_MS,
  BOT_SCENE,
  BOT_SPARKS,
  botGaze,
  botTint,
} from "@t3tools/client-runtime/state/bot-appearance";
import { useGT } from "gt-react";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from "react";

import { cn } from "../lib/utils";
import { playBotGesture, playBotPoses, portraitSource, prefersLessMotion } from "./BotAvatar";

export interface BotStageHandle {
  readonly play: () => void;
}

/**
 * A bot on its stage. It looks toward the pointer, plays its own gesture when touched, and pops in
 * when another bot or look takes the stage. The stage itself stays mounted, so switching bots
 * changes the character and never flashes the scene.
 */
export function BotStage({
  look,
  name,
  identity = "",
  tall = false,
  ref,
}: {
  readonly look: BotAppearance;
  readonly name: string;
  /** Changes when another bot takes the stage, even one that looks the same. */
  readonly identity?: string;
  readonly tall?: boolean;
  readonly ref?: Ref<BotStageHandle>;
}) {
  const gt = useGT();
  const stage = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const sparks = useRef<HTMLSpanElement>(null);
  const joyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [happy, setHappy] = useState(false);

  const watch = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const gaze = botGaze(
      ((event.clientX - box.left) / Math.max(1, box.width)) * 2 - 1,
      ((event.clientY - box.top) / Math.max(1, box.height)) * 2 - 1,
    );
    const { style } = event.currentTarget;
    style.setProperty("--bot-eye-x", `${gaze.x * 100}%`);
    style.setProperty("--bot-eye-y", `${gaze.y * 100}%`);
    if (!prefersLessMotion(event.currentTarget)) {
      style.setProperty("--bot-lean", `${gaze.lean}deg`);
    }
  };
  const lookAhead = () => {
    for (const property of ["--bot-eye-x", "--bot-eye-y", "--bot-lean"]) {
      stage.current?.style.removeProperty(property);
    }
  };
  const play = () => {
    setHappy(true);
    clearTimeout(joyTimer.current);
    joyTimer.current = setTimeout(() => setHappy(false), BOT_JOY_MS);
    if (!playBotGesture(body.current, look.gesture)) return;
    for (const [index, spark] of BOT_SPARKS.entries()) {
      const size = body.current?.clientWidth ?? 0;
      sparks.current?.children[index]?.animate(
        [
          { transform: "translate(0, 0) scale(0)", opacity: 0 },
          { opacity: 1, offset: 0.25 },
          {
            transform: `translate(${spark.x * size}px, ${spark.y * size}px) scale(1) rotate(60deg)`,
            opacity: 0,
          },
        ],
        { duration: spark.duration, easing: "ease-out" },
      );
    }
  };
  useImperativeHandle(ref, () => ({ play }));

  const arrival = `${identity}:${JSON.stringify(look)}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays one DOM animation when another character takes the stage
  useEffect(() => {
    if (arrival !== "") playBotPoses(body.current, BOT_ARRIVAL.poses, BOT_ARRIVAL.duration);
  }, [arrival]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the timer that ends a reaction
  useEffect(() => () => clearTimeout(joyTimer.current), []);

  return (
    <div
      ref={stage}
      data-bot-stage=""
      className={cn(
        "relative isolate grid place-items-center overflow-hidden rounded-xl bg-muted",
        tall ? "h-44 sm:h-72" : "h-44",
      )}
      style={{
        backgroundImage: `radial-gradient(ellipse at 50% 104%, ${botTint(look.color)}77, transparent 86%)`,
      }}
      onPointerMove={watch}
      onPointerLeave={lookAhead}
      onPointerCancel={lookAhead}
    >
      <Scene color={look.color} />
      <button
        type="button"
        aria-label={gt`Play with ${{ name }}`}
        className={cn(
          "relative grid cursor-pointer place-items-center rounded-3xl -outline-offset-2 select-none",
          tall ? "size-32 sm:mt-10 sm:size-44" : "mt-2 size-32",
        )}
        onClick={play}
      >
        <span className="size-full motion-safe:transition-transform motion-safe:duration-150 [transform:rotate(var(--bot-lean,0deg))]">
          <span ref={body} className="relative block size-full">
            <img
              alt=""
              draggable={false}
              className="absolute inset-0 size-full"
              src={portraitSource(look, happy, "body")}
            />
            <img
              alt=""
              draggable={false}
              className="absolute inset-0 size-full [transform:translate(var(--bot-eye-x,0),var(--bot-eye-y,0))] motion-safe:transition-transform motion-safe:duration-100"
              src={portraitSource(look, happy, "eyes")}
            />
          </span>
        </span>
        <span
          ref={sparks}
          aria-hidden
          className="pointer-events-none absolute inset-0 m-auto size-0"
        >
          {BOT_SPARKS.map((spark) => (
            <svg
              key={spark.duration}
              viewBox="-7 -7 14 14"
              className="absolute opacity-0"
              style={{ width: spark.size * 2, height: spark.size * 2, margin: -spark.size }}
              fill={botTint(look.color)}
            >
              <path d={BOT_SCENE.sparkle} />
            </svg>
          ))}
        </span>
      </button>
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
