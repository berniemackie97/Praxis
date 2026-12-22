import { BOT_GAZE_REST, botGaze, type BotGaze } from "@t3tools/client-runtime/state/bot-appearance";

const PROPERTIES = ["--bot-eye-x", "--bot-eye-y", "--bot-lean"] as const;

export function setBotGaze(el: HTMLElement, gaze: BotGaze): void {
  el.style.setProperty("--bot-eye-x", `${gaze.x * 100}%`);
  el.style.setProperty("--bot-eye-y", `${gaze.y * 100}%`);
  el.style.setProperty("--bot-lean", `${gaze.lean}deg`);
}

export function clearBotGaze(el: HTMLElement): void {
  for (const property of PROPERTIES) el.style.removeProperty(property);
}

/** Turns a bot toward a point in its window. `reach` is how far away the point counts as far. */
export function lookToward(el: HTMLElement, x: number, y: number, reach: number): void {
  const box = el.getBoundingClientRect();
  const dx = (x - (box.left + box.width / 2)) / reach;
  const dy = (y - (box.top + box.height / 2)) / reach;
  setBotGaze(el, botGaze(dx, dy));
}

const watchers = new WeakMap<Window, Set<HTMLElement>>();
const REACH = 280;

function watchPointer(view: Window): Set<HTMLElement> {
  const bots = new Set<HTMLElement>();
  let frame = 0;
  let point = { x: 0, y: 0 };
  const rest = () => {
    for (const el of bots) setBotGaze(el, BOT_GAZE_REST);
  };
  // One listener for every character in the window, and none of their React trees re-render.
  view.addEventListener(
    "pointermove",
    (event) => {
      if (bots.size === 0) return;
      point = { x: event.clientX, y: event.clientY };
      if (frame !== 0) return;
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        for (const el of bots) lookToward(el, point.x, point.y, REACH);
      });
    },
    { passive: true },
  );
  view.document.documentElement.addEventListener("pointerleave", rest);
  view.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "mouse") rest();
  });
  return bots;
}

/** Has a bot's eyes follow the pointer until the returned function is called. */
export function followPointer(el: HTMLElement): () => void {
  const view = el.ownerDocument.defaultView ?? window;
  let bots = watchers.get(view);
  if (bots === undefined) {
    bots = watchPointer(view);
    watchers.set(view, bots);
  }
  bots.add(el);
  const joined = bots;
  return () => {
    joined.delete(el);
    clearBotGaze(el);
  };
}
