import {
  BOT_PICTURE_REACTION,
  type BotLook,
  type BotLookPicture,
  botAppearance,
  botPicture,
  botPictureRest,
  botPortrait,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_PICTURE_FRAME_HEIGHT,
  BOT_PICTURE_FRAME_WIDTH,
  type BotReaction,
} from "@t3tools/contracts/botLooks";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { Image, View, type ViewRef } from "nitro-ui-renderer";
import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";

import { useImageAssetUrlState } from "../state/assets.ts";
import { animate } from "./animate.ts";
import { useAssetImageLoader } from "./assetImages.ts";
import { svgImageLoaderFor } from "./RemoteImage.tsx";

const FRAME_ASPECT = BOT_PICTURE_FRAME_WIDTH / BOT_PICTURE_FRAME_HEIGHT;

/** One SVG drawn by shared code, at `size` points. */
export function BotImage(props: { readonly svg: string; readonly size: number }) {
  return (
    <Image
      image={svgImageLoaderFor(
        `data:image/svg+xml,${encodeURIComponent(props.svg)}`,
        props.size * 3,
      )}
      layout={{ width: props.size, height: props.size }}
    />
  );
}

export function BotPortrait(props: {
  readonly id: AgentProfileSummary["id"];
  readonly appearance?: AgentProfileSummary["appearance"];
  readonly size: number;
}) {
  const look = botAppearance({
    id: props.id,
    ...(props.appearance === undefined ? {} : { appearance: props.appearance }),
  });
  return <BotLookPortrait look={look} size={props.size} />;
}

export interface BotPictureHandle {
  /** Plays one pass of a reaction; the result stops it early. */
  readonly react: (reaction: BotReaction) => () => void;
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
    <BotImage svg={botPortrait(look, happy)} size={props.size} />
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
  const loader = useAssetImageLoader(environmentId, resource, url);
  const sheet = useRef<ViewRef>(null);
  const stop = useRef<(() => void) | null>(null);
  const rest = botPictureRest(working);
  const width = size * FRAME_ASPECT;
  useLayoutEffect(() => () => stop.current?.(), []);
  useImperativeHandle(ref, () => ({
    react: (reaction) => {
      const { cells, duration } = BOT_PICTURE_REACTION[reaction];
      stop.current?.();
      stop.current = animate(duration, (elapsed) => {
        const at = elapsed / duration;
        const cell = at >= 1 ? rest : (cells.findLast((candidate) => candidate.at <= at) ?? rest);
        sheet.current?.setTranslation(
          (rest.column - cell.column) * width,
          (rest.row - cell.row) * size,
          0,
        );
      });
      return stop.current;
    },
  }));
  if (loader === null) return <BotImage svg={botPortrait(look)} size={size} />;
  return (
    <View layout={{ width: size, height: size, alignItems: "center" }}>
      <View layout={{ width, height: size, overflow: "hidden" }}>
        <View
          ref={sheet}
          layout={{
            position: "absolute",
            left: -rest.column * width,
            top: -rest.row * size,
            width: width * 8,
            height: size * picture.rows,
          }}
        >
          <Image
            image={loader}
            resizeMode="stretch"
            layout={{ width: width * 8, height: size * picture.rows }}
          />
        </View>
      </View>
    </View>
  );
}
