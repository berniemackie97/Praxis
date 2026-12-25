import {
  BOT_PICTURE_REACTION,
  type BotLook,
  type BotLookPicture,
  botPicture,
  type BotPictureCell,
  botPictureRest,
  botPortrait,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_PICTURE_FRAME_HEIGHT,
  BOT_PICTURE_FRAME_WIDTH,
  type BotReaction,
} from "@t3tools/contracts/botLooks";
import { Image } from "expo-image";
import { useImperativeHandle, type Ref } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SvgXml } from "react-native-svg";

import { assetImageSource } from "../lib/assetImageSource";
import { useImageAssetUrlState } from "../state/assets";

const FRAME_ASPECT = BOT_PICTURE_FRAME_WIDTH / BOT_PICTURE_FRAME_HEIGHT;

export interface BotPictureHandle {
  readonly react: (reaction: BotReaction) => void;
}

interface BotPictureProps {
  readonly look: BotLook;
  readonly size: number;
  readonly working?: boolean;
  readonly ref?: Ref<BotPictureHandle> | undefined;
}

/** A still bot in its built-in, drawn or picture look; a picture can be told to react. */
export function BotLookPortrait({
  look,
  happy = false,
  ...props
}: BotPictureProps & { readonly happy?: boolean }) {
  const picture = botPicture(look);
  return picture === null ? (
    <SvgXml xml={botPortrait(look, happy)} width={props.size} height={props.size} />
  ) : (
    <BotPicture {...props} look={look} picture={picture} />
  );
}

/** One frame of a picture character's sheet. Reactions step through others once, then stop. */
export function BotPicture({
  look,
  picture,
  size,
  working = false,
  ref,
}: BotPictureProps & { readonly picture: BotLookPicture }) {
  const { environmentId, resource } = picture;
  const url = useImageAssetUrlState(environmentId, resource);
  const reduceMotion = useReducedMotion();
  const cells = useSharedValue<ReadonlyArray<BotPictureCell>>([]);
  const progress = useSharedValue(1);
  const rest = botPictureRest(working);
  const width = size * FRAME_ASPECT;
  const frame = useAnimatedStyle(() => {
    const at = progress.get();
    let shown = rest;
    if (at < 1) for (const cell of cells.get()) if (cell.at <= at) shown = cell;
    return {
      transform: [{ translateX: -shown.column * width }, { translateY: -shown.row * size }],
    };
  });
  useImperativeHandle(ref, () => ({
    react: (reaction) => {
      if (reduceMotion) return;
      const motion = BOT_PICTURE_REACTION[reaction];
      cells.set(motion.cells);
      progress.set(0);
      progress.set(withTiming(1, { duration: motion.duration, easing: Easing.linear }));
    },
  }));
  if (url._tag !== "Success") {
    return <SvgXml xml={botPortrait(look)} width={size} height={size} />;
  }
  return (
    <View className="items-center" style={{ width: size, height: size }}>
      <View className="overflow-hidden" style={{ width, height: size }}>
        <Animated.View style={frame}>
          <Image
            source={assetImageSource(environmentId, resource, url.url)}
            contentFit="fill"
            style={{ width: width * 8, height: size * picture.rows }}
          />
        </Animated.View>
      </View>
    </View>
  );
}
