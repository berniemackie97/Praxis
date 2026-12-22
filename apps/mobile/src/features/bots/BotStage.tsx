import {
  BOT_ARRIVAL,
  BOT_GAZE_REST,
  BOT_JOY_MS,
  BOT_SPARKS,
  botGaze,
  botMotion,
  botPortrait,
  botScene,
  botSpark,
  type BotSpark,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotAppearance } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Pressable, View, type GestureResponderEvent } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SvgXml } from "react-native-svg";
import { withUniwind } from "uniwind";

import { useBotMotion } from "./useBotMotion";

const SceneSvg = withUniwind(SvgXml, {
  color: { fromClassName: "colorClassName", styleProperty: "accentColor" },
});
const SIZE = 132;
const SPARKS_MS = Math.max(...BOT_SPARKS.map((spark) => spark.duration));

export interface BotStageHandle {
  readonly play: () => void;
}

/**
 * A bot on its stage. It looks where a finger rests, plays its own gesture when tapped, and pops in
 * when another bot or look takes the stage. The scene stays mounted while they change.
 */
export function BotStage({
  look,
  name,
  identity = "",
  ref,
}: {
  readonly look: BotAppearance;
  readonly name: string;
  /** Changes when another bot takes the stage, even one that looks the same. */
  readonly identity?: string;
  readonly ref?: Ref<BotStageHandle>;
}) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const motion = useBotMotion();
  const gaze = useSharedValue({ ...BOT_GAZE_REST });
  const burst = useSharedValue(1);
  const box = useRef({ width: 1, height: 1 });
  const joyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [happy, setHappy] = useState(false);

  const watch = ({ nativeEvent }: GestureResponderEvent) => {
    const next = botGaze(
      (nativeEvent.locationX / box.current.width) * 2 - 1,
      (nativeEvent.locationY / box.current.height) * 2 - 1,
    );
    if (reduceMotion) gaze.set({ ...next, lean: 0 });
    else gaze.set(withTiming({ ...next }, { duration: 90 }));
  };
  const lookAhead = () => {
    if (reduceMotion) gaze.set({ ...BOT_GAZE_REST });
    else gaze.set(withTiming({ ...BOT_GAZE_REST }, { duration: 180 }));
  };
  const play = () => {
    setHappy(true);
    clearTimeout(joyTimer.current);
    joyTimer.current = setTimeout(() => setHappy(false), BOT_JOY_MS);
    if (!motion.play(botMotion(look.gesture))) return;
    burst.set(0);
    burst.set(withTiming(1, { duration: SPARKS_MS, easing: Easing.out(Easing.quad) }));
  };
  useImperativeHandle(ref, () => ({ play }));

  const arrival = `${identity}:${JSON.stringify(look)}`;
  const seen = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays one native animation when another character takes the stage
  useEffect(() => {
    if (seen.current === arrival) return;
    seen.current = arrival;
    motion.play(BOT_ARRIVAL);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the timer that ends a reaction
  useEffect(() => () => clearTimeout(joyTimer.current), []);

  const lean = useAnimatedStyle(() => ({ transform: [{ rotate: `${gaze.get().lean}deg` }] }));
  const eyes = useAnimatedStyle(() => ({
    transform: [{ translateX: gaze.get().x * SIZE }, { translateY: gaze.get().y * SIZE }],
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Play with ${{ name }}`}
      className="h-48 items-center justify-center overflow-hidden rounded-2xl bg-subtle"
      onLayout={({ nativeEvent: { layout } }) => {
        box.current = { width: Math.max(1, layout.width), height: Math.max(1, layout.height) };
      }}
      onTouchStart={watch}
      onTouchMove={watch}
      onTouchEnd={lookAhead}
      onTouchCancel={lookAhead}
      onPress={play}
    >
      <View pointerEvents="none" className="absolute inset-0">
        <SceneSvg
          xml={botScene(look.color, "currentColor")}
          colorClassName="accent-sheet"
          width="100%"
          height="100%"
          preserveAspectRatio="xMidYMax slice"
        />
      </View>
      <Animated.View pointerEvents="none" style={[{ width: SIZE, height: SIZE }, lean]}>
        <Animated.View style={motion.style}>
          <SvgXml xml={botPortrait(look, happy, "body")} width={SIZE} height={SIZE} />
          <Animated.View className="absolute inset-0" style={eyes}>
            <SvgXml xml={botPortrait(look, happy, "eyes")} width={SIZE} height={SIZE} />
          </Animated.View>
        </Animated.View>
        {BOT_SPARKS.map((spark) => (
          <Spark key={spark.duration} spark={spark} burst={burst} xml={botSpark(look.color)} />
        ))}
      </Animated.View>
    </Pressable>
  );
}

function Spark(props: {
  readonly spark: BotSpark;
  readonly burst: SharedValue<number>;
  readonly xml: string;
}) {
  const { spark, burst } = props;
  const size = spark.size * 2;
  const style = useAnimatedStyle(() => {
    const at = Math.min(1, (burst.get() * SPARKS_MS) / spark.duration);
    return {
      opacity: at < 0.25 ? at * 4 : (1 - at) / 0.75,
      transform: [
        { translateX: spark.x * SIZE * at },
        { translateY: spark.y * SIZE * at },
        { scale: at },
        { rotate: `${60 * at}deg` },
      ],
    };
  });
  return (
    <Animated.View
      className="absolute"
      style={[
        { width: size, height: size, left: (SIZE - size) / 2, top: (SIZE - size) / 2 },
        style,
      ]}
    >
      <SvgXml xml={props.xml} width={size} height={size} />
    </Animated.View>
  );
}
