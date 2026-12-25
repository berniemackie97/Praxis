import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_COMPANION_MOOD_LABEL,
  clampCompanion,
  type BotCompanionMood,
  type CompanionPosition,
} from "@t3tools/client-runtime/state/bot-reviews";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { BotCharacter, type BotCharacterHandle } from "./BotCharacter";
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
  const face = useRef<BotCharacterHandle>(null);
  const [saved, setSaved] = useCompanionPosition();
  const [dragging, setDragging] = useState<CompanionPosition | null>(null);
  const drag = useRef<{ x: number; y: number; from: CompanionPosition; moved: boolean } | null>(
    null,
  );
  const look = botAppearance(props.profile);
  const position = clampCompanion(dragging ?? saved);
  const last = useRef(props.mood);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a change in the bot's work plays one gesture
  useEffect(() => {
    if (last.current !== props.mood && last.current !== "working") {
      if (props.mood === "needs-you") face.current?.play("waiting");
      if (props.mood === "failed") face.current?.play("failed");
    }
    last.current = props.mood;
  }, [props.mood]);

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
      <div
        data-bot-companion={props.mood}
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
        <BotCharacter
          ref={face}
          watchComposer
          name={props.profile.name}
          size="lg"
          look={look}
          working={props.mood === "working"}
          ending={
            props.mood === "needs-you" ? "waiting" : props.mood === "failed" ? "failed" : "done"
          }
          className="cursor-grab active:cursor-grabbing"
          companion={{
            label: gt`${{ name: props.profile.name }}, ${{ mood: m(BOT_COMPANION_MOOD_LABEL[props.mood]) }}. Drag or use the arrow keys to move.`,
            allowTap: () => {
              const tap = drag.current?.moved !== true;
              drag.current = null;
              return tap;
            },
          }}
        />
        {props.mood === "needs-you" ? (
          <span className="pointer-events-none absolute top-0 right-0 size-2.5 rounded-full bg-warning-foreground" />
        ) : null}
      </div>
    </div>
  );
}
