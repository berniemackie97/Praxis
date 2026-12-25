import { BOT_FLIGHT_MS, botFlight } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";

import { botKeyframes, prefersLessMotion } from "./botMotionDom";

/** A reply takes a moment to reach the thread after its request leaves the composer. */
const DEPARTURE_MS = 6000;

const departures = new Map<AgentProfileId, { readonly from: DOMRect; readonly at: number }>();

/** Notes where a bot was last seen, so the next place it appears can fly it in from there. */
export function departBot(profileId: AgentProfileId, el: Element | null): void {
  if (el === null) return;
  departures.set(profileId, { from: el.getBoundingClientRect(), at: performance.now() });
}

/** Flies a copy of the bot in from where it left; false when it did not come from anywhere. */
export function landBot(profileId: AgentProfileId, el: HTMLElement): boolean {
  const departure = departures.get(profileId);
  if (departure === undefined) return false;
  departures.delete(profileId);
  if (performance.now() - departure.at > DEPARTURE_MS || prefersLessMotion(el)) return false;
  const { from } = departure;
  const to = el.getBoundingClientRect();
  if (from.width === 0 || to.width === 0) return false;
  // The copy flies over the page, where no scroll container or composer edge can clip it.
  const copy = el.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  Object.assign(copy.style, {
    position: "fixed",
    left: `${to.left}px`,
    top: `${to.top}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
    margin: "0",
    zIndex: "140",
    pointerEvents: "none",
  });
  el.ownerDocument.body.append(copy);
  el.style.visibility = "hidden";
  const flight = copy.animate(
    botKeyframes(
      botFlight({
        x: from.left - to.left + (from.width - to.width) / 2,
        y: from.top - to.top + (from.height - to.height) / 2,
        scale: from.width / to.width,
      }),
    ),
    { duration: BOT_FLIGHT_MS, easing: "cubic-bezier(.16,.62,.36,1)" },
  );
  const land = () => {
    el.style.visibility = "";
    copy.remove();
  };
  flight.onfinish = land;
  flight.oncancel = land;
  return true;
}

const perches = new Map<string, HTMLElement>();
export function registerPerch(target: string, element: HTMLElement) {
  perches.set(target, element);
  return () => {
    if (perches.get(target) === element) perches.delete(target);
  };
}
export function departInvitedBots(target: string, ids: ReadonlyArray<AgentProfileId>) {
  const root = perches.get(target);
  for (const el of root?.querySelectorAll<HTMLElement>("[data-bot-invited]") ?? []) {
    const id = ids.find((id) => el.dataset.botInvited === id);
    if (id) departBot(id, el.querySelector("[data-bot-character]"));
  }
}
