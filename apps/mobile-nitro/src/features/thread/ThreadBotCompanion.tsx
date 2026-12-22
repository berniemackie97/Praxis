import { useAtomValue } from "@effect/atom-react";
import {
  botAppearance,
  botMotion,
  type BotPose,
  botPoseAt,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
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
import {
  GestureRecognizerState,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  type ViewRef,
} from "nitro-ui-renderer";
import { useLayoutEffect, useMemo, useRef } from "react";

import { useProjectBots } from "../../state/agentProfiles.ts";
import { preferencesAtom, savePreferences } from "../../state/preferences.ts";
import { childThreadApprovalsAtom } from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { useScreenSize } from "./embedWidth.ts";

const SIZE = 64;
const EDGE = 8;
const HEADER_HEIGHT = 52;
/** Clears the collapsed composer; an open one covers the companion. */
const COMPOSER_HEIGHT = 112;

interface ThreadCompanionProps {
  readonly projection: Pick<ThreadStructure, "runs" | "subagents"> | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly threadProfileId: AgentProfileId | null;
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly left: number;
  readonly width: number;
  readonly bottomInset: number;
}

/** An optional bot that sits over the conversation; drag it anywhere, tap it to play. */
export function ThreadBotCompanion(props: ThreadCompanionProps) {
  const preferences = useAtomValue(preferencesAtom);
  return preferences.botCompanionEnabled ? (
    <Companion {...props} saved={preferences.botCompanionPosition} />
  ) : null;
}

function Companion(props: ThreadCompanionProps & { readonly saved: CompanionPosition }) {
  const profiles = useProjectBots(props.threadRef.environmentId, props.projectId);
  const childApprovals = useAtomValue(childThreadApprovalsAtom(props.threadRef));
  const top = useSafeArea("top").top + HEADER_HEIGHT;
  const { height } = useScreenSize();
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
      left={props.left + EDGE}
      top={top + EDGE}
      freeWidth={Math.max(0, props.width - SIZE - EDGE * 2)}
      freeHeight={Math.max(0, height - top - props.bottomInset - COMPOSER_HEIGHT - SIZE - EDGE * 2)}
    />
  );
}

/** One pass of the bot's own gesture. This client cannot read Reduce Motion, so only a tap plays it. */
function play(view: ViewRef, poses: ReadonlyArray<BotPose>, duration: number): () => void {
  const start = performance.now();
  let id = 0;
  const tick = () => {
    const progress = Math.min(1, (performance.now() - start) / duration);
    const pose = botPoseAt(poses, progress);
    view.setTranslation(pose.x, pose.y, 0);
    view.setRotation(pose.rotate);
    view.setScale(pose.scaleX, pose.scaleY, 1);
    if (progress < 1) id = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(id);
}

function BotCompanion(props: {
  readonly profile: AgentProfileSummary;
  readonly mood: BotCompanionMood;
  readonly saved: CompanionPosition;
  readonly left: number;
  readonly top: number;
  readonly freeWidth: number;
  readonly freeHeight: number;
}) {
  const theme = useTheme();
  const anchor = useRef<ViewRef>(null);
  const body = useRef<ViewRef>(null);
  const face = useRef<ViewRef>(null);
  const position = useRef(clampCompanion(props.saved));
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
    body.current?.setTranslation(
      position.current.x * props.freeWidth,
      position.current.y * props.freeHeight,
      0,
    );
  });
  useLayoutEffect(() => () => stop.current?.(), []);
  const gestureRecognizers = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = () => {
      if (face.current === null) return;
      stop.current?.();
      const { poses, duration } = botMotion(botAppearance(latest.current.profile).gesture);
      stop.current = play(face.current, poses, duration);
    };
    const pan = new PanGestureRecognizer();
    pan.minimumNumberOfTouches = 1;
    pan.maximumNumberOfTouches = 1;
    let from = position.current;
    pan.onPan = (recognizer, view) => {
      const { freeWidth, freeHeight } = latest.current;
      if (recognizer.state === GestureRecognizerState.Began) from = position.current;
      // Measured against a still view: this one moves under the finger.
      const moved = recognizer.translation(anchor.current ?? view);
      position.current = clampCompanion({
        x: from.x + moved.x / Math.max(1, freeWidth),
        y: from.y + moved.y / Math.max(1, freeHeight),
      });
      body.current?.setTranslation(
        position.current.x * freeWidth,
        position.current.y * freeHeight,
        0,
      );
      if (recognizer.state === GestureRecognizerState.Ended) {
        void savePreferences({ botCompanionPosition: position.current });
      }
    };
    return [tap, pan];
  }, []);
  return (
    <>
      <View
        ref={anchor}
        layout={{ position: "absolute", left: props.left, top: props.top, width: 1, height: 1 }}
      />
      <View
        ref={body}
        gestureRecognizers={gestureRecognizers}
        layout={{
          position: "absolute",
          left: props.left,
          top: props.top,
          width: SIZE,
          height: SIZE,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View ref={face} layout={{ width: 56, height: 56 }}>
          <BotPortrait
            id={props.profile.id}
            appearance={props.profile.appearance}
            happy={props.mood === "done"}
            size={56}
          />
          {props.mood === "needs-you" || props.mood === "working" ? (
            <View
              layout={{ position: "absolute", right: 0, bottom: 0, width: 12, height: 12 }}
              style={{
                background: props.mood === "needs-you" ? theme.warningForeground : theme.primary,
                cornerRadius: 6,
              }}
            />
          ) : null}
        </View>
      </View>
    </>
  );
}
