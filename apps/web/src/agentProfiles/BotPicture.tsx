import {
  BOT_PICTURE_REACTION,
  type BotLook,
  type BotLookPicture,
  botPicture,
  type BotPictureCell,
  botPictureRest,
  botPortrait,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import { type Ref, useImperativeHandle, useRef } from "react";

import { useAssetUrlState, useShownImageAssetUrlState } from "../assets/assetUrls";
import { cn } from "../lib/utils";
import { prefersLessMotion } from "./botMotionDom";

export function svgSource(svg: string): string {
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

/** A still bot in its built-in, drawn or picture look. */
export function BotPortrait({
  look,
  className,
}: {
  readonly look: BotLook;
  readonly className?: string;
}) {
  const picture = botPicture(look);
  return picture === null ? (
    <img alt="" draggable={false} className={className} src={svgSource(botPortrait(look))} />
  ) : (
    <span className={cn("block aspect-square", className)}>
      <BotPicture look={look} picture={picture} />
    </span>
  );
}

export interface BotPictureHandle {
  readonly react: (reaction: BotReaction) => void;
}

const cellPosition = ({ row, column }: BotPictureCell, rows: number) =>
  `${(column / 7) * 100}% ${(row / (rows - 1)) * 100}%`;

/** One frame of a picture character's sheet. Reactions step through others once, then stop. */
export function BotPicture({
  look,
  picture,
  working = false,
  ref,
}: {
  readonly look: BotLook;
  readonly picture: BotLookPicture;
  readonly working?: boolean;
  readonly ref?: Ref<BotPictureHandle>;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const { environmentId, resource } = picture;
  const url = useShownImageAssetUrlState(
    environmentId,
    resource,
    useAssetUrlState(environmentId, resource),
  );
  useImperativeHandle(ref, () => ({
    react: (reaction) => {
      const el = frame.current;
      if (el === null || prefersLessMotion(el)) return;
      const { cells, duration } = BOT_PICTURE_REACTION[reaction];
      el.getAnimations().forEach((animation) => animation.cancel());
      el.animate(
        [...cells, { ...cells.at(-1)!, at: 1 }].map((cell) => ({
          backgroundPosition: cellPosition(cell, picture.rows),
          offset: cell.at,
          easing: "step-end",
        })),
        { duration },
      );
    },
  }));
  if (url._tag !== "Success") {
    return <img alt="" className="size-full" src={svgSource(botPortrait(look))} />;
  }
  return (
    <span
      ref={frame}
      className="mx-auto block aspect-[192/208] h-full"
      style={{
        backgroundImage: `url(${JSON.stringify(url.url)})`,
        backgroundSize: `800% ${picture.rows * 100}%`,
        backgroundPosition: cellPosition(botPictureRest(working), picture.rows),
      }}
    />
  );
}
