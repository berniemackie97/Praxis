import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_COMPANION_MOOD_LABEL,
  clampCompanion,
  type BotCompanionMood,
  type CompanionPosition,
} from "@t3tools/client-runtime/state/bot-reviews";
import type { AgentProfileSummary } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState, type RefObject } from "react";

import { BotAvatar, playBotGesture } from "./BotAvatar";
import { useCompanionPosition } from "./botPreferences";

const SIZE = 64;
const EDGE = 8;
const DRAG_THRESHOLD = 4;
const KEY_STEP = 0.05;

/** An optional bot that sits over the conversation; drag it anywhere, tap it to play. */
export function BotCompanion(props: {
  readonly profile: AgentProfileSummary;
  readonly mood: BotCompanionMood;
  /** The composer's height, which the companion stays above. */
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const layer = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  const [saved, setSaved] = useCompanionPosition();
  const [dragging, setDragging] = useState<CompanionPosition | null>(null);
  const drag = useRef<{ x: number; y: number; from: CompanionPosition; moved: boolean } | null>(
    null,
  );
  const look = botAppearance(props.profile);
  const position = clampCompanion(dragging ?? saved);
  usePlayOnMood(face, props.mood, look.gesture);

  const at = (event: { clientX: number; clientY: number }): CompanionPosition => {
    const start = drag.current!;
    const box = layer.current!.getBoundingClientRect();
    return clampCompanion({
      x: start.from.x + (event.clientX - start.x) / Math.max(1, box.width - SIZE),
      y: start.from.y + (event.clientY - start.y) / Math.max(1, box.height - SIZE),
    });
  };
  return (
    <div
      ref={layer}
      className="pointer-events-none absolute z-10"
      style={{ top: EDGE, left: EDGE, right: EDGE, bottom: props.bottomInset + EDGE }}
    >
      <button
        type="button"
        data-bot-companion={props.mood}
        aria-label={gt`${{ name: props.profile.name }}, ${{ mood: m(BOT_COMPANION_MOOD_LABEL[props.mood]) }}. Drag or use the arrow keys to move.`}
        className="pointer-events-auto absolute grid cursor-grab touch-none place-items-center rounded-2xl select-none active:cursor-grabbing"
        style={{
          width: SIZE,
          height: SIZE,
          left: `calc((100% - ${SIZE}px) * ${position.x})`,
          top: `calc((100% - ${SIZE}px) * ${position.y})`,
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, from: position, moved: false };
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (start === null) return;
          start.moved =
            start.moved ||
            Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_THRESHOLD;
          if (start.moved) setDragging(at(event));
        }}
        onPointerUp={(event) => {
          if (drag.current?.moved) setSaved(at(event));
          setDragging(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(null);
        }}
        onClick={() => {
          // The click that ends a drag is not a tap.
          const moved = drag.current?.moved === true;
          drag.current = null;
          if (!moved) playBotGesture(face.current, look.gesture);
        }}
        onKeyDown={(event) => {
          const step = {
            ArrowLeft: [-KEY_STEP, 0],
            ArrowRight: [KEY_STEP, 0],
            ArrowUp: [0, -KEY_STEP],
            ArrowDown: [0, KEY_STEP],
          }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          setSaved(clampCompanion({ x: position.x + step[0]!, y: position.y + step[1]! }));
        }}
      >
        <span ref={face} className="grid place-items-center">
          <BotAvatar
            profile={props.profile}
            size="2xl"
            activity={
              props.mood === "needs-you" ? "needs" : props.mood === "working" ? "working" : "idle"
            }
          />
        </span>
      </button>
    </div>
  );
}

function usePlayOnMood(
  face: RefObject<HTMLElement | null>,
  mood: BotCompanionMood,
  gesture: Parameters<typeof playBotGesture>[1],
) {
  const seen = useRef(mood);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays one DOM animation when the server moves the bot to another state
  useEffect(() => {
    if (seen.current === mood) return;
    seen.current = mood;
    if (mood !== "idle") playBotGesture(face.current, gesture);
  }, [face, gesture, mood]);
}
