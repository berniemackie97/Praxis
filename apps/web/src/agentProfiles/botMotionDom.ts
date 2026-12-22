import {
  BOT_LIMB_MOTION,
  botMotion,
  type BotLimb,
  type BotPose,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotAppearance } from "@t3tools/contracts";

/** Read from the element's own window, which a popped-out thread does not share. */
export function prefersLessMotion(el: Element): boolean {
  return (el.ownerDocument.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)")
    .matches;
}

export function botKeyframes(poses: ReadonlyArray<BotPose>): Keyframe[] {
  return poses.map((pose) => ({
    transform: `translate(${pose.x}px, ${pose.y}px) rotate(${pose.rotate}deg) scale(${pose.scaleX}, ${pose.scaleY})`,
  }));
}

/** Plays poses once; false when the person asked for less motion. */
export function playBotPoses(
  el: Element | null | undefined,
  poses: ReadonlyArray<BotPose>,
  duration: number,
): boolean {
  if (!el || prefersLessMotion(el)) return false;
  el.getAnimations().forEach((animation) => animation.cancel());
  el.animate(botKeyframes(poses), { duration, easing: "ease-in-out" });
  return true;
}

export function playBotGesture(
  el: Element | null | undefined,
  gesture: BotAppearance["gesture"],
): boolean {
  const { poses, duration } = botMotion(gesture);
  return playBotPoses(el, poses, duration);
}

/** Leaves bend, wings fold and tentacles ripple once, whatever the body is doing. */
export function flutterBot(figure: Element | null | undefined): void {
  for (const limb of figure?.querySelectorAll<HTMLElement>("[data-bot-limb]") ?? []) {
    const motion = BOT_LIMB_MOTION[limb.dataset.botLimb as BotLimb];
    playBotPoses(limb, motion.poses, motion.duration);
  }
}
