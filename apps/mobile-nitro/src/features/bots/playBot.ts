import { type BotMotion, botPoseAt } from "@t3tools/client-runtime/state/bot-appearance";
import type { ViewRef } from "nitro-ui-renderer";

import { animate } from "../../ui/animate.ts";

/** One pass of a bot's reaction. This client cannot read Reduce Motion, so only a tap plays it. */
export function playBot(view: ViewRef, { poses, duration }: BotMotion): () => void {
  return animate(duration, (elapsed) => {
    const pose = botPoseAt(poses, elapsed / duration);
    view.setTranslation(pose.x, pose.y, 0);
    view.setRotation(pose.rotate);
    view.setScale(pose.scaleX, pose.scaleY, 1);
  });
}
