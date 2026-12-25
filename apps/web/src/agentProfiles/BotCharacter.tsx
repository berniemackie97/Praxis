import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import {
  BOT_ARRIVAL,
  BOT_JOY_MS,
  BOT_SCENE,
  BOT_SPARKS,
  BOT_WORKING_EVERY_MS,
  BOT_WORKING_GAZE,
  BOT_WORKING_REACTS_EVERY,
  type BotLook,
  botFigure,
  botLookKey,
  botPicture,
  botReaction,
  botTint,
} from "@t3tools/client-runtime/state/bot-appearance";
import { useGT } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type Ref,
} from "react";

import { cn } from "../lib/utils";
import { landBot } from "./botFlights";
import { clearBotGaze, followPointer, lookToward, setBotGaze } from "./botGazeTracking";
import { flutterBot, playBotPoses, prefersLessMotion } from "./botMotionDom";
import { BotPicture, type BotPictureHandle, svgSource } from "./BotPicture";

const SIZES = {
  sm: "size-8",
  md: "size-13",
  lg: "size-16",
  xl: "size-24",
  stage: "size-32",
  hero: "size-32 sm:size-44",
} as const;
const CARRY_FROM = 5;

export interface BotCharacterHandle {
  readonly play: (reaction?: BotReaction) => void;
  readonly element: () => HTMLButtonElement | null;
}

/**
 * A live bot. Its eyes follow the pointer, its leaves, wings or tentacles stir when someone comes
 * near, and it plays its own reaction when touched. A mouse can pick it up; it hops back when let
 * go. None of this affects the bot's work.
 */
export function BotCharacter({
  look,
  name,
  size = "md",
  working = false,
  ending = "done",
  identity = "",
  landing,
  inline = false,
  watchComposer = false,
  companion,
  className,
  ref,
}: {
  readonly look: BotLook;
  readonly name: string;
  readonly size?: keyof typeof SIZES;
  /** Keeps its eyes on the work and stirs now and then; it reacts once when the work ends. */
  readonly working?: boolean;
  /** How the work ended. */
  readonly ending?: "waiting" | "done" | "failed";
  /** Changes when another bot takes this place, even one that looks the same. */
  readonly identity?: string;
  /** Flies in from wherever this bot was last seen, when it just left there. */
  readonly landing?: AgentProfileId | undefined;
  readonly inline?: boolean;
  readonly watchComposer?: boolean;
  readonly companion?: { readonly label: string; readonly allowTap: () => boolean };
  readonly className?: string;
  readonly ref?: Ref<BotCharacterHandle> | undefined;
}) {
  const gt = useGT();
  const root = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const sparks = useRef<HTMLSpanElement>(null);
  const joyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const carry = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [happy, setHappy] = useState(false);
  const picture = botPicture(look);
  const frames = useRef<BotPictureHandle>(null);
  const figure = botFigure(look);

  const celebrate = () => {
    setHappy(true);
    clearTimeout(joyTimer.current);
    joyTimer.current = setTimeout(() => setHappy(false), BOT_JOY_MS);
  };
  /** Plays the bot's own reaction; false when it has none or the person asked for less motion. */
  const react = (reaction: BotReaction): boolean => {
    if (body.current === null || prefersLessMotion(body.current)) return false;
    if (picture !== null) {
      frames.current?.react(reaction);
      return true;
    }
    flutterBot(body.current);
    const motion = botReaction(look, reaction);
    return motion !== null && playBotPoses(body.current, motion.poses, motion.duration);
  };
  const play = (reaction: BotReaction = "tap") => {
    if (reaction !== "tap" && reaction !== "waiting") return void react(reaction);
    celebrate();
    if (!react(reaction)) return;
    const reach = body.current?.clientWidth ?? 0;
    for (const [index, spark] of BOT_SPARKS.entries()) {
      sparks.current?.children[index]?.animate(
        [
          { transform: "translate(0, 0) scale(0)", opacity: 0 },
          { opacity: 1, offset: 0.25 },
          {
            transform: `translate(${spark.x * reach}px, ${spark.y * reach}px) scale(1) rotate(60deg)`,
            opacity: 0,
          },
        ],
        { duration: spark.duration, easing: "ease-out" },
      );
    }
  };
  useImperativeHandle(ref, () => ({
    play,
    element: () => root.current,
  }));

  const arrival = `${identity}:${botLookKey(look)}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays one DOM animation when a character appears here, before it is painted at rest
  useLayoutEffect(() => {
    if (arrival === "" || root.current === null) return;
    if (landing !== undefined && landBot(landing, root.current)) return;
    if (inline) return;
    if (identity !== "") {
      playBotPoses(body.current, BOT_ARRIVAL.poses, BOT_ARRIVAL.duration);
    }
    flutterBot(body.current);
  }, [arrival, landing, inline, identity]);

  const wasWorking = useRef(working);
  const stir = useEffectEvent((reaction: BotReaction) => react(reaction));
  const endWork = useEffectEvent(() => react(ending));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- eyes follow the pointer or the work, and the hop at the end is one DOM animation
  useEffect(() => {
    const el = root.current;
    if (el === null) return;
    if (prefersLessMotion(el)) return;
    if (!working) {
      if (wasWorking.current) endWork();
      wasWorking.current = false;
      const release = followPointer(el);
      const source = watchComposer
        ? (el.form ?? el.closest<HTMLElement>("[data-chat-column]"))
        : null;
      if (!source) return release;
      let frame = 0;
      let reset: ReturnType<typeof setTimeout> | undefined;
      const view = el.ownerDocument.defaultView ?? window;
      const lookAtDraft = (event: Event) => {
        if (frame || !(event.target instanceof HTMLElement) || !event.target.isContentEditable)
          return;
        frame = view.requestAnimationFrame(() => {
          frame = 0;
          const selection = el.ownerDocument.getSelection();
          if (!selection?.rangeCount) return;
          const caret = selection.getRangeAt(0).getBoundingClientRect();
          if (caret.height === 0) return;
          lookToward(el, caret.left, caret.bottom, 220);
          clearTimeout(reset);
          reset = setTimeout(() => clearBotGaze(el), 900);
        });
      };
      source.addEventListener("input", lookAtDraft);
      return () => {
        release();
        view.cancelAnimationFrame(frame);
        clearTimeout(reset);
        source.removeEventListener("input", lookAtDraft);
      };
    }
    wasWorking.current = working;
    setBotGaze(el, BOT_WORKING_GAZE);
    let beat = 0;
    const timer = setInterval(() => {
      if (el.ownerDocument.hidden) return;
      if (beat % BOT_WORKING_REACTS_EVERY === 0) stir("working");
      else flutterBot(body.current);
      beat += 1;
    }, BOT_WORKING_EVERY_MS);
    return () => {
      clearInterval(timer);
      clearBotGaze(el);
    };
  }, [working, watchComposer]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the timer that ends a reaction
  useEffect(() => () => clearTimeout(joyTimer.current), []);

  const drop = (event: PointerEvent<HTMLButtonElement>) => {
    if (carry.current?.moved !== true) return;
    event.currentTarget.style.translate = "";
    react("done");
  };

  return (
    <button
      ref={root}
      type="button"
      data-bot-character={working ? "working" : "idle"}
      aria-label={companion?.label ?? gt`Play with ${{ name }}`}
      className={cn(
        "relative block shrink-0 cursor-pointer rounded-3xl -outline-offset-2 transition-[translate] duration-200 select-none motion-reduce:transition-none",
        SIZES[size],
        className,
      )}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") flutterBot(body.current);
      }}
      onPointerDown={(event) => {
        // Playing with a bot leaves the caret, and a phone's keyboard, where they were.
        event.preventDefault();
        if (companion || event.pointerType !== "mouse" || event.button !== 0) return;
        if (prefersLessMotion(event.currentTarget)) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        carry.current = { x: event.clientX, y: event.clientY, moved: false };
      }}
      onPointerMove={(event) => {
        const start = carry.current;
        if (start === null || event.buttons === 0) return;
        const x = event.clientX - start.x;
        const y = event.clientY - start.y;
        start.moved = start.moved || Math.hypot(x, y) > CARRY_FROM;
        if (!start.moved) return;
        event.currentTarget.style.transitionDuration = "0ms";
        event.currentTarget.style.translate = `${x}px ${y}px`;
      }}
      onPointerUp={(event) => {
        event.currentTarget.style.transitionDuration = "";
        drop(event);
      }}
      onPointerCancel={(event) => {
        event.currentTarget.style.transitionDuration = "";
        drop(event);
        carry.current = null;
      }}
      onClick={() => {
        // The click that ends a carry is not a tap.
        const carried = carry.current?.moved === true;
        carry.current = null;
        if (!carried && (companion?.allowTap() ?? true)) play();
      }}
    >
      <span className="block size-full transition-transform duration-150 active:scale-x-106 active:scale-y-90 motion-reduce:transition-none motion-safe:[transform:rotate(var(--bot-lean,0deg))]">
        <span ref={body} className="relative block size-full">
          {picture !== null ? (
            <BotPicture ref={frames} look={look} picture={picture} working={working} />
          ) : (
            <>
              {figure.layers.map((layer) => (
                <img
                  key={layer.key}
                  alt=""
                  draggable={false}
                  data-bot-limb={layer.limb ?? undefined}
                  className="absolute inset-0 size-full"
                  style={
                    layer.limb === null
                      ? undefined
                      : { transformOrigin: `${layer.origin[0] * 100}% ${layer.origin[1] * 100}%` }
                  }
                  src={svgSource(layer.svg)}
                />
              ))}
              <img
                alt=""
                draggable={false}
                className="absolute inset-0 size-full [transform:translate(var(--bot-eye-x,0),var(--bot-eye-y,0))] motion-safe:transition-transform motion-safe:duration-100"
                src={svgSource(happy ? figure.happyEyes : figure.eyes)}
              />
            </>
          )}
        </span>
      </span>
      <span ref={sparks} aria-hidden className="pointer-events-none absolute inset-0 m-auto size-0">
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
  );
}
