import { type BotPose, botPoseAt } from "@t3tools/client-runtime/state/bot-appearance";
import type { ViewRef } from "nitro-ui-renderer";

/** Calls `draw` once a frame until `duration` has passed; the result stops it early. */
export function animate(duration: number, draw: (elapsed: number) => void): () => void {
  const start = performance.now();
  let id = 0;
  const tick = () => {
    const elapsed = Math.min(duration, performance.now() - start);
    draw(elapsed);
    if (elapsed < duration) id = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(id);
}

/** One pass of the bot's own gesture. This client cannot read Reduce Motion, so only a tap plays it. */
export function playBot(
  view: ViewRef,
  { poses, duration }: { readonly poses: ReadonlyArray<BotPose>; readonly duration: number },
): () => void {
  return animate(duration, (elapsed) => {
    const pose = botPoseAt(poses, elapsed / duration);
    view.setTranslation(pose.x, pose.y, 0);
    view.setRotation(pose.rotate);
    view.setScale(pose.scaleX, pose.scaleY, 1);
  });
}
