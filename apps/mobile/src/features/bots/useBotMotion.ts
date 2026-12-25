import {
  type BotLook,
  type BotPose,
  botPicture,
  botPoseAt,
  botReaction,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import { useRef } from "react";
import {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import type { BotPictureHandle } from "../../components/BotPicture";

const REST: ReadonlyArray<BotPose> = [{ x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 }];

/** Plays a bot's reactions once on the UI thread, and not at all when the device asks for less motion. */
export function useBotMotion(look: BotLook) {
  const pictureRef = useRef<BotPictureHandle>(null);
  const reduceMotion = useReducedMotion();
  const poses = useSharedValue(REST);
  const progress = useSharedValue(1);
  const style = useAnimatedStyle(() => {
    const pose = botPoseAt(poses.get(), progress.get());
    return {
      transform: [
        { translateX: pose.x },
        { translateY: pose.y },
        { rotate: `${pose.rotate}deg` },
        { scaleX: pose.scaleX },
        { scaleY: pose.scaleY },
      ],
    };
  });
  const play = (motion: {
    readonly poses: ReadonlyArray<BotPose>;
    readonly duration: number;
  }): boolean => {
    if (reduceMotion) return false;
    poses.set(motion.poses);
    progress.set(0);
    progress.set(withTiming(1, { duration: motion.duration, easing: Easing.linear }));
    return true;
  };
  /** False when nothing plays. */
  const react = (reaction: BotReaction): boolean => {
    if (botPicture(look) !== null) {
      pictureRef.current?.react(reaction);
      return !reduceMotion;
    }
    const motion = botReaction(look, reaction);
    return motion !== null && play(motion);
  };
  return { style, play, react, pictureRef } as const;
}
