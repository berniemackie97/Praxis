import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Custom looks: characters, faces, accessories and reactions that agents draw and any bot in the
 * environment may wear. Art is data, never markup. Clients turn it into images themselves, so
 * nothing an agent writes reaches a renderer as SVG source, and every pattern below also keeps a
 * hostile server from writing markup into a client.
 */

/** Drawings share the built-in portraits' 120 by 120 canvas. */
export const BOT_CANVAS = 120;
export const BOT_PART_ART_MAX_CHARS = 24_000;
export const BOT_LIBRARY_MAX_PARTS = 200;
const BOT_WORN_MAX_ACCESSORIES = 3;

export const BotPartId = Schema.String.check(Schema.isPattern(/^[\w:-]{1,64}$/u)).pipe(
  Schema.brand("BotPartId"),
);
export type BotPartId = typeof BotPartId.Type;

/** What a bot does when tapped, and when its work changes. */
export const BOT_REACTIONS = ["tap", "working", "waiting", "done", "failed"] as const;
export type BotReaction = (typeof BOT_REACTIONS)[number];

/** One part of each kind is worn at a time, except accessories. */
export const BotPartKind = Schema.Literals(["character", "face", "accessory", ...BOT_REACTIONS]);
export type BotPartKind = typeof BotPartKind.Type;

export const BotPartName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));

const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }));

/** A shade of the bot's own color, a gradient of this drawing, or a fixed color. */
export const BotPaint = Schema.String.check(
  Schema.isPattern(/^(?:light|base|shade|cap|grad:\d{1,2}|#[\da-f]{3,8})$/u),
);
export type BotPaint = typeof BotPaint.Type;

const PathData = Schema.String.check(
  Schema.isMaxLength(6_000),
  Schema.isPattern(/^M[MLHVCSQTAZmlhvcsqtaz\d .-]*$/u),
);

export const BotShape = Schema.Struct({
  d: PathData,
  fill: Schema.optional(BotPaint),
  stroke: Schema.optional(BotPaint),
  width: Schema.optional(Coordinate),
  opacity: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  /** An affine transform: a, b, c, d, e, f. */
  matrix: Schema.optional(
    Schema.Array(Coordinate).check(Schema.isMinLength(6), Schema.isMaxLength(6)),
  ),
});
export type BotShape = typeof BotShape.Type;

export const BotGradient = Schema.Struct({
  /** Linear: x1, y1, x2, y2. Radial: cx, cy, r. All are fractions of the painted shape's box. */
  box: Schema.Array(Coordinate).check(Schema.isMinLength(3), Schema.isMaxLength(4)),
  stops: Schema.Array(
    Schema.Struct({
      at: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
      color: BotPaint,
      opacity: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});
export type BotGradient = typeof BotGradient.Type;

/** A point and the width there, so a hat drawn for one head fits another. */
export const BotAnchor = Schema.Struct({ x: Coordinate, y: Coordinate, width: Coordinate });
export type BotAnchor = typeof BotAnchor.Type;

export const BotAnchorName = Schema.Literals(["eyes", "head", "neck"]);
export type BotAnchorName = typeof BotAnchorName.Type;

export const BotDrawingLayer = Schema.Struct({
  /** A part that stirs on its own: it waves like a leaf or folds like a wing. */
  moves: Schema.optional(Schema.Literals(["wave", "fold"])),
  pivot: Schema.optional(Schema.Struct({ x: Coordinate, y: Coordinate })),
  /** Only while its eyes are open, or only while it is delighted. */
  when: Schema.optional(Schema.Literals(["open", "happy"])),
  shapes: Schema.Array(BotShape),
});
export type BotDrawingLayer = typeof BotDrawingLayer.Type;

export const BotDrawing = Schema.Struct({
  type: Schema.Literal("drawing"),
  gradients: Schema.Array(BotGradient).check(Schema.isMaxLength(12)),
  /** Back to front. */
  layers: Schema.Array(BotDrawingLayer).check(Schema.isMaxLength(24)),
  anchors: Schema.Struct({
    eyes: Schema.optional(BotAnchor),
    head: Schema.optional(BotAnchor),
    neck: Schema.optional(BotAnchor),
  }),
});
export type BotDrawing = typeof BotDrawing.Type;

const Turn = Schema.Finite.check(Schema.isBetween({ minimum: -720, maximum: 720 }));
const Shift = Schema.Finite.check(Schema.isBetween({ minimum: -40, maximum: 40 }));
const Stretch = Schema.Finite.check(Schema.isBetween({ minimum: 0.3, maximum: 1.7 }));

export const BotMovePose = Schema.Struct({
  x: Schema.optional(Shift),
  y: Schema.optional(Shift),
  rotate: Schema.optional(Turn),
  scaleX: Schema.optional(Stretch),
  scaleY: Schema.optional(Stretch),
});

/** One pass from rest to rest. It has no repeat, so a reaction cannot keep the screen repainting. */
export const BotMove = Schema.Struct({
  type: Schema.Literal("move"),
  ms: Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 2_000 })),
  poses: Schema.Array(BotMovePose).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});
export type BotMove = typeof BotMove.Type;

/**
 * A whole drawn character as one sheet of 192 by 208 frames, 8 across. The rows are the states of
 * a Codex pet, so one works here unchanged; the two extra rows of an 11-row pet are not shown. The
 * image is read by asset URL. Accessories, faces and colors do not apply to it.
 */
export const BotPicture = Schema.Struct({
  type: Schema.Literal("picture"),
  rows: Schema.Literals([9, 11]),
});
export type BotPicture = typeof BotPicture.Type;
export const BOT_PICTURE_WIDTH = 1536;
export const BOT_PICTURE_FRAME_WIDTH = 192;
export const BOT_PICTURE_FRAME_HEIGHT = 208;
export const BOT_PICTURE_MAX_BYTES = 10 * 1024 * 1024;

export const BotPart = Schema.Struct({
  id: BotPartId,
  /** Changes with the art, so a client may keep what it fetched under this for good. */
  version: Schema.String.check(Schema.isMaxLength(64)),
  kind: BotPartKind,
  name: BotPartName,
  art: Schema.Union([BotDrawing, BotMove, BotPicture]),
});
export type BotPart = typeof BotPart.Type;

/** A part as a bot list names it. The art travels separately, once per version. */
export const BotPartRef = Schema.Struct({
  id: BotPart.fields.id,
  version: BotPart.fields.version,
});
export type BotPartRef = typeof BotPartRef.Type;

/** The parts a bot wears over its built-in look, in the order accessories stack. */
export const BotWornParts = Schema.Array(BotPartId).check(
  Schema.isMaxLength(2 + BOT_REACTIONS.length + BOT_WORN_MAX_ACCESSORIES),
);
export type BotWornParts = typeof BotWornParts.Type;

/** `parts` with `added` put on: one of a kind replaces the last, and the oldest accessory gives way. */
export function wearBotParts<Part extends { readonly id: BotPartId; readonly kind: BotPartKind }>(
  parts: ReadonlyArray<Part>,
  added: ReadonlyArray<Part>,
): ReadonlyArray<Part> {
  let worn = [...parts];
  for (const part of added) {
    worn = worn.filter(
      (other) => other.id !== part.id && (part.kind === "accessory" || other.kind !== part.kind),
    );
    worn.push(part);
    const accessories = worn.filter((other) => other.kind === "accessory");
    if (accessories.length > BOT_WORN_MAX_ACCESSORIES) {
      worn = worn.filter((other) => other !== accessories[0]);
    }
  }
  return worn;
}

export const BotPartsGetInput = Schema.Struct({
  /** Omitted: the whole library. */
  ids: Schema.optional(Schema.Array(BotPartId)),
  /** What the caller is reading for. The server ignores it; it keeps a client's caches apart. */
  version: Schema.String,
});
export type BotPartsGetInput = typeof BotPartsGetInput.Type;

export const BotPartsGetResult = Schema.Struct({ parts: Schema.Array(BotPart) });
export type BotPartsGetResult = typeof BotPartsGetResult.Type;

export const BotPartSetRemovedInput = Schema.Struct({
  partId: BotPartId,
  /** False brings back a part removed a moment ago, on every bot that wore it. */
  removed: Schema.Boolean,
});
export type BotPartSetRemovedInput = typeof BotPartSetRemovedInput.Type;

export class BotPartNotFoundError extends Schema.TaggedError<BotPartNotFoundError>()(
  "BotPartNotFoundError",
  { partId: Schema.String },
) {
  override get message(): string {
    return `Custom look ${this.partId} was not found.`;
  }
}

export class BotPartInvalidError extends Schema.TaggedError<BotPartInvalidError>()(
  "BotPartInvalidError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}
