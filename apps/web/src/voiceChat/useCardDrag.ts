import * as Schema from "effect/Schema";
import { useRef, useState } from "react";

import { useLocalStorage } from "../hooks/useLocalStorage";

const Place = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });
type Place = typeof Place.Type;
const KeptPlace = Schema.NullOr(Place);

/** Moves a fixed card, always whole inside the window, and keeps it there for next time. */
export function useCardDrag() {
  const card = useRef<HTMLElement>(null);
  const [kept, keep] = useLocalStorage<Place | null, Place | null>(
    "praxis.voice.place",
    null,
    KeptPlace,
  );
  const [moving, setMoving] = useState<Place | null>(null);
  const at = moving ?? kept;
  const grabbed = useRef<Place | null>(null);
  const release = () => {
    grabbed.current = null;
    if (moving !== null) keep(moving);
    setMoving(null);
  };
  // The limits are CSS, so they also hold while the window or the card changes size.
  const inside = (place: number, size: "100vw" | "100vh") =>
    `clamp(0.5rem, ${place}px, calc(${size} - 100% - 0.5rem))`;
  return {
    card,
    style:
      at === null
        ? undefined
        : ({
            inset: "0 auto auto 0",
            translate: `${inside(at.x, "100vw")} ${inside(at.y, "100vh")}`,
          } satisfies React.CSSProperties),
    handle: {
      onPointerDown: (event: React.PointerEvent) => {
        const place = card.current?.getBoundingClientRect();
        if (event.button !== 0 || place === undefined) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        grabbed.current = { x: event.clientX - place.left, y: event.clientY - place.top };
      },
      onPointerMove: (event: React.PointerEvent) => {
        const from = grabbed.current;
        if (from !== null) setMoving({ x: event.clientX - from.x, y: event.clientY - from.y });
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
  };
}
