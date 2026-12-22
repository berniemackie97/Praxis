import type { BotPose } from "@t3tools/client-runtime/state/bot-appearance";
import { botPoseAt } from "@t3tools/client-runtime/state/bot-appearance";
import {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const REST: ReadonlyArray<BotPose> = [{ x: 0, y: 0, rotate: 0, scaleX: 1, scaleY: 1 }];

/** Plays a bot's poses once on the UI thread, and not at all when the device asks for less motion. */
export function useBotMotion() {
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
  return { style, play } as const;
}
