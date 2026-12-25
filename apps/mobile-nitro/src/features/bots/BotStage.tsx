import {
  BOT_GAZE_REST,
  BOT_JOY_MS,
  BOT_SPARKS,
  botGaze,
  botFigure,
  BOT_LIMB_MOTION,
  type BotLook,
  botPicture,
  botPoseAt,
  botReaction,
  botScene,
  botSpark,
  type BotGaze,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import {
  GestureRecognizerState,
  Image,
  PanGestureRecognizer,
  TapGestureRecognizer,
  View,
  type ViewRef,
} from "nitro-ui-renderer";
import { type Ref, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";

import { animate } from "../../ui/animate.ts";
import { BotImage, BotPicture, type BotPictureHandle } from "../../ui/BotPortrait.tsx";
import { svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { playBot } from "./playBot.ts";

const HEIGHT = 192;

const SPARKS_MS = Math.max(...BOT_SPARKS.map((spark) => spark.duration));
const FILL = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

export interface BotStageHandle {
  readonly play: (reaction?: BotReaction) => void;
}

/**
 * A bot on its stage. It looks along a sideways drag and plays its own gesture when tapped. The
 * scene stays mounted while bots and looks change.
 */
export function BotStage(props: {
  readonly look: BotLook;
  readonly inline?: boolean;
  readonly ref?: Ref<BotStageHandle>;
}) {
  const { look } = props;
  const SIZE = props.inline ? 56 : 132;
  const figure = botFigure(look);
  const picture = botPicture(look);
  const frames = useRef<BotPictureHandle>(null);
  const layers = useRef<Array<ViewRef | null>>([]);
  const theme = useTheme();
  const [happy, setHappy] = useState(false);
  const lean = useRef<ViewRef>(null);
  const face = useRef<ViewRef>(null);
  const eyes = useRef<Array<ViewRef | null>>([]);
  const sparks = useRef<Array<ViewRef | null>>([]);
  const gaze = useRef<BotGaze>(BOT_GAZE_REST);
  const running = useRef<Partial<Record<"gesture" | "sparks" | "gaze", () => void>>>({});
  const joyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef(look);
  useLayoutEffect(() => {
    latest.current = look;
  });
  useLayoutEffect(
    () => () => {
      clearTimeout(joyTimer.current);
      for (const stop of Object.values(running.current)) stop();
    },
    [],
  );

  const [actions] = useState(() => {
    const lookAt = (next: BotGaze) => {
      gaze.current = next;
      lean.current?.setRotation(next.lean);
      for (const view of eyes.current) view?.setTranslation(next.x * SIZE, next.y * SIZE, 0);
    };
    const lookAhead = () => {
      const from = gaze.current;
      running.current.gaze = animate(180, (elapsed) => {
        const left = 1 - elapsed / 180;
        lookAt({ x: from.x * left, y: from.y * left, lean: from.lean * left });
      });
    };
    const play = (reaction: BotReaction = "tap") => {
      running.current.gesture?.();
      if (botPicture(latest.current) !== null) {
        running.current.gesture = frames.current?.react(reaction);
        return;
      }
      const motion = botReaction(latest.current, reaction);
      if (face.current !== null && motion !== null) {
        running.current.gesture = playBot(face.current, motion);
      }
      if (reaction === "failed" || reaction === "working") return;
      setHappy(true);
      clearTimeout(joyTimer.current);
      joyTimer.current = setTimeout(() => setHappy(false), BOT_JOY_MS);
      running.current.sparks?.();
      const parts = botFigure(latest.current);
      running.current.sparks = animate(SPARKS_MS, (elapsed) => {
        parts.layers.forEach((layer, index) => {
          const view = layers.current[index];
          if (!view || !layer.limb) return;
          const movement = BOT_LIMB_MOTION[layer.limb];
          const pose = botPoseAt(movement.poses, Math.min(1, elapsed / movement.duration));
          view.setRotation(pose.rotate);
          view.setScale(pose.scaleX, pose.scaleY, 1);
          view.setTranslation(pose.x, pose.y, 0);
        });
        BOT_SPARKS.forEach((spark, index) => {
          const view = sparks.current[index];
          if (view == null) return;
          const at = Math.min(1, elapsed / spark.duration);
          view.opacity = at < 0.25 ? at * 4 : (1 - at) / 0.75;
          view.setTranslation(spark.x * SIZE * at, spark.y * SIZE * at, 0);
          view.setScale(at, at, 1);
        });
      });
    };
    return { lookAt, lookAhead, play };
  });
  useImperativeHandle(props.ref, () => ({ play: actions.play }), [actions]);

  const gestureRecognizers = useMemo(() => {
    const tap = new TapGestureRecognizer();
    tap.onTap = () => actions.play();
    const pan = new PanGestureRecognizer();
    // An up or down drag still scrolls the page.
    pan.gestureRecognizerShouldBegin = (recognizer, view) => {
      const { x, y } = recognizer.velocity(view);
      return Math.abs(x) > Math.abs(y);
    };
    pan.onPan = (recognizer, view) => {
      if (
        recognizer.state === GestureRecognizerState.Began ||
        recognizer.state === GestureRecognizerState.Changed
      ) {
        running.current.gaze?.();
        const { x, y } = recognizer.translation(view);
        actions.lookAt(botGaze(x / SIZE, y / SIZE));
      } else actions.lookAhead();
    };
    return [tap, pan];
  }, [actions, SIZE]);

  return (
    <View
      gestureRecognizers={gestureRecognizers}
      layout={{
        height: props.inline ? SIZE : HEIGHT,
        ...(props.inline ? { width: SIZE } : {}),
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
      style={props.inline ? {} : { background: theme.subtle, cornerRadius: 24 }}
    >
      {!props.inline && (
        <Image
          image={svgImageLoaderFor(
            `data:image/svg+xml,${encodeURIComponent(botScene(look.color, theme.sheetSolid))}`,
            1200,
          )}
          resizeMode="cover"
          layout={FILL}
        />
      )}
      <View ref={lean} layout={{ width: SIZE, height: SIZE }}>
        <View ref={face} layout={{ width: SIZE, height: SIZE }}>
          {picture !== null ? (
            <BotPicture ref={frames} look={look} picture={picture} size={SIZE} />
          ) : (
            <>
              {figure.layers.map((layer, index) => (
                <View
                  key={layer.key}
                  ref={(view) => {
                    layers.current[index] = view;
                  }}
                  layout={FILL}
                >
                  <BotImage svg={layer.svg} size={SIZE} />
                </View>
              ))}
              {/* Both faces stay drawn, so a reaction never waits for an image. */}
              {[false, true].map((glad, index) => (
                <View key={String(glad)} layout={FILL} style={{ opacity: glad === happy ? 1 : 0 }}>
                  <View
                    ref={(view) => {
                      eyes.current[index] = view;
                    }}
                    layout={FILL}
                  >
                    <BotImage svg={glad ? figure.happyEyes : figure.eyes} size={SIZE} />
                  </View>
                </View>
              ))}
            </>
          )}
        </View>
        {BOT_SPARKS.map((spark, index) => {
          const size = spark.size * 2;
          return (
            <View
              key={spark.duration}
              ref={(view) => {
                sparks.current[index] = view;
              }}
              layout={{
                position: "absolute",
                width: size,
                height: size,
                left: (SIZE - size) / 2,
                top: (SIZE - size) / 2,
              }}
              style={{ opacity: 0 }}
            >
              <BotImage svg={botSpark(look.color)} size={size} />
            </View>
          );
        })}
      </View>
    </View>
  );
}
