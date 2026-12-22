import { useAtomValue } from "@effect/atom-react";
import { botAppearance, botMotion, botPoseAt } from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_COMPANION_MOOD_LABEL,
  botCompanion,
  botReviews,
  clampCompanion,
  type BotCompanionMood,
  type CompanionPosition,
} from "@t3tools/client-runtime/state/bot-reviews";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type {
  AgentProfileId,
  AgentProfileSummary,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { BotPortrait } from "../../components/BotPortrait";
import { cn } from "../../lib/cn";
import { useProjectBots } from "../../state/agentProfiles";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { childThreadApprovalsAtom } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

const SIZE = 64;
const EDGE = 8;
const STEP = 0.2;
const CORNER: CompanionPosition = { x: 1, y: 1 };

interface ThreadCompanionProps {
  readonly projection: Pick<ThreadStructure, "runs" | "subagents"> | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly threadProfileId: AgentProfileId | null;
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly top: number;
  /** The composer's height, which the companion stays above. */
  readonly bottomInset: number;
}

/** An optional bot that sits over the conversation; drag it anywhere, tap it to play. */
export function ThreadBotCompanion(props: ThreadCompanionProps) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.botCompanionEnabled !== true) {
    return null;
  }
  return <Companion {...props} saved={preferences.value.botCompanionPosition ?? CORNER} />;
}

function Companion(props: ThreadCompanionProps & { readonly saved: CompanionPosition }) {
  const profiles = useProjectBots(props.threadRef.environmentId, props.projectId);
  const childApprovals = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const companion = botCompanion({
    profiles,
    threadProfileId: props.threadProfileId,
    reviews: botReviews(props.projection),
    needsYou: props.needsYou || childApprovals.length > 0,
    working: props.working,
  });
  return companion === null ? null : (
    <BotCompanion
      key={companion.profile.id}
      {...companion}
      saved={props.saved}
      top={props.top}
      bottomInset={props.bottomInset}
    />
  );
}

function BotCompanion(props: {
  readonly profile: AgentProfileSummary;
  readonly mood: BotCompanionMood;
  readonly saved: CompanionPosition;
  readonly top: number;
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const reduceMotion = useReducedMotion();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { poses, duration } = botMotion(botAppearance(props.profile).gesture);
  const free = useSharedValue({ width: 0, height: 0 });
  const position = useSharedValue(clampCompanion(props.saved));
  const start = useSharedValue(position.get());
  const progress = useSharedValue(1);

  const play = () => {
    if (reduceMotion) return;
    progress.set(0);
    progress.set(withTiming(1, { duration, easing: Easing.linear }));
  };
  const save = (next: CompanionPosition) => void savePreferences({ botCompanionPosition: next });
  const move = (x: number, y: number) => {
    const from = position.get();
    const next = clampCompanion({ x: from.x + x, y: from.y + y });
    position.set(next);
    save(next);
  };
  const seen = useRef(props.mood);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays one native animation when the server moves the bot to another state
  useEffect(() => {
    if (seen.current === props.mood) return;
    seen.current = props.mood;
    if (props.mood !== "idle") play();
  });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture factories are not React components.
  const pan = Gesture.Pan()
    .minDistance(4)
    .onStart(() => {
      start.set(position.get());
    })
    .onUpdate((event) => {
      const room = free.get();
      const from = start.get();
      position.set(
        clampCompanion({
          x: from.x + event.translationX / Math.max(1, room.width),
          y: from.y + event.translationY / Math.max(1, room.height),
        }),
      );
    })
    .onEnd(() => {
      runOnJS(save)(position.get());
    });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture factories are not React components.
  const tap = Gesture.Tap().onEnd(() => {
    runOnJS(play)();
  });
  // oxlint-disable-next-line react/capitalized-calls -- Gesture factories are not React components.
  const gesture = Gesture.Exclusive(pan, tap);
  const placed = useAnimatedStyle(() => ({
    transform: [
      { translateX: position.get().x * free.get().width },
      { translateY: position.get().y * free.get().height },
    ],
  }));
  const posed = useAnimatedStyle(() => {
    const pose = botPoseAt(poses, progress.get());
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
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: props.top + EDGE,
        left: EDGE,
        right: EDGE,
        bottom: props.bottomInset + EDGE,
      }}
      onLayout={({ nativeEvent: { layout } }) =>
        free.set({
          width: Math.max(0, layout.width - SIZE),
          height: Math.max(0, layout.height - SIZE),
        })
      }
    >
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${props.profile.name}, ${m(BOT_COMPANION_MOOD_LABEL[props.mood])}`}
          accessibilityActions={[
            { name: "activate" },
            { name: "left", label: gt`Move left` },
            { name: "right", label: gt`Move right` },
            { name: "up", label: gt`Move up` },
            { name: "down", label: gt`Move down` },
          ]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "activate") play();
            else if (nativeEvent.actionName === "left") move(-STEP, 0);
            else if (nativeEvent.actionName === "right") move(STEP, 0);
            else if (nativeEvent.actionName === "up") move(0, -STEP);
            else if (nativeEvent.actionName === "down") move(0, STEP);
          }}
          className="items-center justify-center"
          style={[{ width: SIZE, height: SIZE }, placed]}
        >
          <Animated.View style={posed}>
            <BotPortrait
              id={props.profile.id}
              appearance={props.profile.appearance}
              happy={props.mood === "done"}
              size={56}
            />
            {props.mood === "needs-you" || props.mood === "working" ? (
              <View
                className={cn(
                  "absolute right-0 bottom-0 size-3 rounded-full border-2 border-screen",
                  props.mood === "needs-you" ? "bg-warning-foreground" : "bg-primary",
                )}
              />
            ) : null}
          </Animated.View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}
