import {
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_GESTURES,
  BOT_ACCESSORIES,
  BOT_REACTIONS,
  type BotAnchor,
  type BotAnchorName,
  type AssetResource,
  type BotAppearance,
  BotAppearance as BotAppearanceSchema,
  type BotDrawing,
  type BotDrawingLayer,
  type BotPaint,
  type BotPart,
  type BotPartKind,
  type BotReaction,
  type AgentProfileSummary,
  type AgentProfilesUpdateInput,
  type EnvironmentId,
  wearBotParts,
} from "@t3tools/contracts";
import { botGradientMarkup, botShapeMarkup, botShapesTop } from "@t3tools/shared/botArt";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-i18n";
import {
  botColorIndex,
  type BotRoleDraft,
  EMPTY_BOT_ROLE_DRAFT,
  sameBotRoleDraft,
} from "./botConversations.ts";

/** A custom part and where it lives, which is where a picture's image is read from. */
export interface BotLookPart extends BotPart {
  readonly environmentId: EnvironmentId;
}

/** A bot's look with the custom parts it wears. Every built-in look is one without any. */
export interface BotLook extends BotAppearance {
  readonly custom?: ReadonlyArray<BotLookPart> | undefined;
}

/** `appearance` carries the parts a bot wears once they are loaded; see `createAgentProfileAtoms`. */
export function botAppearance(profile: {
  readonly id: AgentProfileSummary["id"];
  readonly appearance?: BotLook | undefined;
}): BotLook {
  return (
    profile.appearance ?? {
      character: BOT_CHARACTERS[botColorIndex(profile.id, BOT_CHARACTERS.length)]!,
      color: BOT_COLORS[botColorIndex(profile.id, BOT_COLORS.length)]!,
      accessory: "None",
      gesture: ["Hop"],
    }
  );
}

const SIGNATURE_COLORS = [
  "Mint",
  "Lilac",
  "Honey",
  "Sky",
  "Coral",
  "Rose",
  "Lagoon",
  "Snow",
  "Honey",
  "Snow",
  "Sky",
  "Lilac",
] as const;
export function botCharacterPreview(look: BotLook, character: BotAppearance["character"]): BotLook {
  return {
    ...look,
    custom: look.custom?.filter((part) => part.kind !== "character"),
    character,
    color:
      character === look.character
        ? look.color
        : (SIGNATURE_COLORS[BOT_CHARACTERS.indexOf(character)] ?? look.color),
  };
}

export const BOT_STARTERS = [
  {
    name: "Fern",
    role: msg("Research"),
    about: msg("Checks assumptions against the source and flags gaps in the evidence."),
    look: { character: "Sprout", color: "Mint", gesture: ["Hop", "Tilt"], accessory: "None" },
  },
  {
    name: "Luma",
    role: msg("Design"),
    about: msg("Walks through the interaction and catches confusing states."),
    look: { character: "Moth", color: "Lilac", gesture: ["Glide"], accessory: "None" },
  },
  {
    name: "Pico",
    role: msg("Review"),
    about: msg("Finds edge cases and suggests a test that would catch each one."),
    look: { character: "Finch", color: "Honey", gesture: ["Wiggle", "Hop"], accessory: "None" },
  },
  {
    name: "Inky",
    role: msg("Writing"),
    about: msg("Turns technical changes into clear, concise release notes."),
    look: { character: "Tide", color: "Sky", gesture: ["Bow", "Twirl"], accessory: "None" },
  },
] as const satisfies ReadonlyArray<{
  name: string;
  role: string | Msg;
  about: string | Msg;
  look: BotLook;
}>;
export type BotStarter = (typeof BOT_STARTERS)[number];

interface BotFormPreset {
  /** Null for a custom bot. */
  readonly starter: BotStarter | null;
  readonly draft: BotRoleDraft;
  readonly look: BotLook;
}

/** A bot being created. `others` keeps the entries of presets the user switched away from. */
export interface BotForm extends BotFormPreset {
  readonly others: ReadonlyArray<BotFormPreset>;
}

type ResolveMessage = (message: string | Msg) => string;

export function newBotForm(
  starter: BotStarter | null,
  resolve: ResolveMessage,
  customName = "",
): BotForm {
  if (starter === null) {
    return {
      starter,
      draft: { ...EMPTY_BOT_ROLE_DRAFT, name: customName },
      look: BOT_STARTERS[0].look,
      others: [],
    };
  }
  const about = resolve(starter.about);
  return {
    starter,
    draft: { name: starter.name, role: resolve(starter.role), about, instructions: about },
    look: starter.look,
    others: [],
  };
}

/** Switches preset. Each keeps what was typed for it, and the chosen model carries over. */
export function switchBotStarter(
  form: BotForm,
  starter: BotStarter | null,
  resolve: ResolveMessage,
  customName?: string,
): BotForm {
  if (starter === form.starter) return form;
  const { others, ...current } = form;
  const next =
    others.find((preset) => preset.starter === starter) ?? newBotForm(starter, resolve, customName);
  return {
    ...next,
    draft: { ...next.draft, modelPreference: form.draft.modelPreference ?? null },
    others: [...others.filter((preset) => preset !== next), current],
  };
}

export function isBotFormChanged(
  form: BotForm,
  resolve: ResolveMessage,
  customName?: string,
): boolean {
  return [form, ...form.others].some((preset) => {
    const initial = newBotForm(preset.starter, resolve, customName);
    return (
      !sameBotRoleDraft(preset.draft, initial.draft) || !sameBotLook(preset.look, initial.look)
    );
  });
}

export interface BotPose {
  readonly x: number;
  readonly y: number;
  readonly rotate: number;
  readonly scaleX: number;
  readonly scaleY: number;
}
const pose = (x = 0, y = 0, rotate = 0, scaleX = 1, scaleY = 1): BotPose => ({
  x,
  y,
  rotate,
  scaleX,
  scaleY,
});
const REST = pose();
const MOVES: Record<BotAppearance["gesture"][number], ReadonlyArray<BotPose>> = {
  Hop: [pose(0, 4, 0, 1.08, 0.88), pose(0, -12), pose(0, 1, 0, 1.04, 0.94)],
  Tilt: [pose(0, 0, -14), pose(0, 0, 9), pose(0, 0, -3)],
  Twirl: [pose(0, -6, 70), pose(0, -9, 280), pose(0, 0, 360)],
  Wiggle: [pose(-5, 0, -9), pose(5, 0, 9), pose(-4, 0, -4)],
  Glide: [pose(-10, -5, -6), pose(7, -10, 4), pose(10, -4)],
  Bow: [pose(0, 3, 0, 1.05, 0.88), pose(0, 7, 0, 1.08, 0.78), pose(0, -2)],
};
const GESTURE_MS = 510;

export interface BotMotion {
  readonly poses: ReadonlyArray<BotPose>;
  readonly duration: number;
}

/** One pass through a bot's gestures, from rest to rest. */
function botMotion(gesture: BotAppearance["gesture"]): BotMotion {
  return {
    poses: gesture.flatMap((name) => [REST, ...MOVES[name], REST]),
    duration: gesture.length * GESTURE_MS,
  };
}

const SLUMP = [
  REST,
  pose(-3),
  pose(3),
  pose(0, 5, -7, 1.06, 0.86),
  pose(0, 5, -7, 1.06, 0.86),
  REST,
];

/** What a bot does once when its work changes or it is tapped, or null when it only stirs. */
export function botReaction(look: BotLook, reaction: BotReaction): BotMotion | null {
  const art = look.custom?.find((part) => part.kind === reaction)?.art;
  if (art?.type === "move") {
    const poses = art.poses.map(({ x, y, rotate, scaleX, scaleY }) =>
      pose(x, y, rotate, scaleX, scaleY),
    );
    // Ending on a whole turn is upright already, so it must not spin back.
    const turns = Math.round((poses.at(-1)?.rotate ?? 0) / 360) * 360;
    return { poses: [REST, ...poses, pose(0, 0, turns)], duration: art.ms };
  }
  if (reaction === "working") return null;
  if (reaction === "done") return BOT_DONE_MOTION;
  if (reaction === "failed") return { poses: SLUMP, duration: 900 };
  return botMotion(look.gesture);
}

export interface BotLookPicture {
  readonly environmentId: EnvironmentId;
  readonly resource: Extract<AssetResource, { readonly _tag: "bot-picture" }>;
  readonly rows: number;
}

/** The sheet of a picture character. Until it loads, the bot is drawn as its built-in one. */
export function botPicture(look: BotLook): BotLookPicture | null {
  const part = look.custom?.find((part) => part.art.type === "picture");
  return part?.art.type !== "picture"
    ? null
    : {
        environmentId: part.environmentId,
        resource: { _tag: "bot-picture", partId: part.id, version: part.version },
        rows: part.art.rows,
      };
}

export interface BotPictureCell {
  readonly row: number;
  readonly column: number;
  /** When it shows, as a fraction of the whole reaction. */
  readonly at: number;
}
export interface BotPictureMotion {
  readonly cells: ReadonlyArray<BotPictureCell>;
  readonly duration: number;
}

const pictureRow = (row: number, count: number, ms: number, last: number): BotPictureMotion => {
  const duration = ms * (count - 1) + last;
  return {
    duration,
    cells: Array.from({ length: count }, (_, column) => ({
      row,
      column,
      at: (column * ms) / duration,
    })),
  };
};
/** One pass of each state, at the speed Codex plays it. */
export const BOT_PICTURE_REACTION: Record<BotReaction, BotPictureMotion> = {
  tap: pictureRow(3, 4, 140, 280),
  working: pictureRow(7, 6, 120, 220),
  waiting: pictureRow(6, 6, 150, 260),
  done: pictureRow(4, 5, 140, 280),
  failed: pictureRow(5, 8, 140, 240),
};
/** The frame a picture holds between reactions. */
export const botPictureRest = (working: boolean): BotPictureCell => ({
  row: working ? 7 : 0,
  column: 0,
  at: 0,
});

/** The pose at `progress` (0 to 1) of a motion, for clients without keyframe animations. */
export function botPoseAt(poses: ReadonlyArray<BotPose>, progress: number): BotPose {
  "worklet";
  const at = Math.max(0, Math.min(1, progress)) * (poses.length - 1);
  const from = poses[Math.floor(at)]!;
  const to = poses[Math.ceil(at)]!;
  const t = at - Math.floor(at);
  // A full turn ends upright, so leaving it must not spin back.
  const turn = from.rotate === 360 && to.rotate === 0 ? 0 : from.rotate;
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    rotate: turn + (to.rotate - turn) * t,
    scaleX: from.scaleX + (to.scaleX - from.scaleX) * t,
    scaleY: from.scaleY + (to.scaleY - from.scaleY) * t,
  };
}

const palette = {
  Mint: ["#96ecc1", "#55d9a6", "#168573", "#d0ffb1"],
  Lilac: ["#e5bcff", "#be90ff", "#7152cb", "#fff0d6"],
  Honey: ["#ffd990", "#ffae4f", "#d6632c", "#fff0ae"],
  Sky: ["#a1e6ff", "#6ca6ff", "#4954c7", "#c2fff3"],
  Coral: ["#ffbd91", "#ff8e65", "#cb5145", "#fff2ce"],
  Rose: ["#ffbecd", "#ef7d9e", "#bd476f", "#ffe8ca"],
  Lagoon: ["#82f0e6", "#46baca", "#237894", "#97eee8"],
  Snow: ["#fafbff", "#c7d2e6", "#838da7", "#ffc2d2"],
} as const;
export function botTint(color: BotAppearance["color"]) {
  return palette[color][1];
}
/** The parts of a character that move on their own: a sprout or ears, wings, tentacles. */
export type BotLimb = "tuft" | "wing" | "tentacle";

/** Where each character's limbs turn, in the portrait's 120 by 120 units. */
const LIMB_ORIGINS: ReadonlyArray<Partial<Record<BotLimb, readonly [number, number]>>> = [
  { tuft: [60, 47] },
  { wing: [60, 60], tuft: [60, 45] },
  { tuft: [54, 37], wing: [60, 74] },
  { tentacle: [58, 88] },
  { tuft: [60, 58] },
  { tuft: [60, 80] },
  { wing: [60, 52] },
  { tuft: [60, 60] },
  { wing: [60, 64], tuft: [60, 39] },
  { tentacle: [90, 90] },
  { tuft: [60, 34], wing: [60, 66] },
  { wing: [60, 60], tuft: [60, 47] },
];
const STAR_ORIGIN = [90, 51] as const;

const LIMB_START = "\u0001";
const LIMB_NAME_END = "\u0002";
const LIMB_END = "\u0003";

export interface BotLayer {
  readonly key: string;
  /** Null for the parts that move with the body. */
  readonly limb: BotLimb | null;
  /** Where the limb turns, as fractions of the portrait's size. */
  readonly origin: readonly [number, number];
  /** An SVG the size of the whole portrait, so layers stack without any placement. */
  readonly svg: string;
}

export interface BotFigure {
  /** Back to front. */
  readonly layers: ReadonlyArray<BotLayer>;
  readonly eyes: string;
  readonly happyEyes: string;
}

/** One part of a drawn bot: its markup, the gradients that needs, and how it moves. */
interface Piece {
  readonly name: string;
  readonly limb: BotLimb | null;
  readonly origin: readonly [number, number];
  readonly markup: string;
  readonly defs: string;
}

/** A character in the pieces that move apart: limbs, body and eyes. */
export function botFigure(look: BotLook): BotFigure {
  const { pieces, eyes, frame, spot } = drawBot(look);
  const [open, happy] = [eyes(false), eyes(true)];
  return {
    layers: pieces.map(({ name, limb, origin, markup, defs }, index) => ({
      key: `${index}:${name}`,
      limb,
      origin: spot(origin),
      svg: frame(markup, defs),
    })),
    eyes: frame(open.markup, open.defs),
    happyEyes: frame(happy.markup, happy.defs),
  };
}

export function botPortrait(look: BotLook, happy = false): string {
  const { pieces, eyes, frame } = drawBot(look);
  const face = eyes(happy);
  return frame(
    pieces.map(({ limb, markup }) => (limb === null ? markup : `<g>${markup}</g>`)).join("") +
      face.markup,
    pieces.map(({ defs }) => defs).join("") + face.defs,
  );
}

/** The built-in drawings as pieces: `move` marks the limbs in their markup. */
function builtInPieces(markup: string, character: number): ReadonlyArray<Piece> {
  return markup.split(LIMB_START).flatMap((part): Piece[] => {
    const [limbPart, rest] = part.includes(LIMB_END) ? part.split(LIMB_END) : ["", part];
    const [name, drawn] = limbPart!.split(LIMB_NAME_END);
    const result: Piece[] = [];
    if (drawn !== undefined) {
      const star = name === "star";
      const limb = star ? "tuft" : (name as BotLimb);
      result.push({
        name: name!,
        limb,
        origin: star ? STAR_ORIGIN : (LIMB_ORIGINS[character]?.[limb] ?? [60, 60]),
        markup: drawn,
        defs: "",
      });
    }
    if (rest !== undefined && rest !== "") {
      result.push({ name: "body", limb: null, origin: [60, 60], markup: rest, defs: "" });
    }
    return result;
  });
}

type Anchors = Record<BotAnchorName, BotAnchor>;

/** The top of each built-in character's head, and how wide it is there. */
const HEADS: ReadonlyArray<readonly [x: number, y: number, width: number]> = [
  [59, 37, 64],
  [60, 38, 50],
  [60, 28, 70],
  [60, 17, 80],
  [60, 29, 70],
  [61, 17, 84],
  [60, 28, 68],
  [60, 38, 64],
  [60, 31, 52],
  [62, 33, 50],
  [60, 34, 78],
  [60, 33, 56],
];
const MAX_RISE = 40;
const NECK: BotAnchor = { x: 60, y: 92, width: 62 };
/** The built-in star and scarf are drawn for this head and neck. */
const DRAWN_FOR = { head: { x: 59, y: 37, width: 64 }, neck: NECK };

/** How to move and size what was drawn around `from` so that it sits at `to`. */
function fit(from: BotAnchor, to: BotAnchor) {
  const scale = Math.max(0.4, Math.min(2.5, to.width / from.width));
  const [x, y] = [to.x - from.x * scale, to.y - from.y * scale];
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    place: (markup: string) =>
      markup === "" || (scale === 1 && x === 0 && y === 0)
        ? markup
        : `<g transform="translate(${round(x)} ${round(y)}) scale(${round(scale)})">${markup}</g>`,
    point: (at: readonly [number, number]) =>
      [at[0] * scale + x, at[1] * scale + y] as readonly [number, number],
  };
}

/** A custom drawing's pieces, in a bot's colors and placed on it. */
function customPieces(
  part: BotPart,
  { gradients }: BotDrawing,
  layers: ReadonlyArray<BotDrawingLayer>,
  colors: Record<string, string>,
  placed: ReturnType<typeof fit>,
): ReadonlyArray<Piece> {
  // Several drawings share one image, so each keeps its gradients apart by its own id.
  const gradientId = (index: string) => `${part.id.replaceAll(/[^\w-]/gu, "-")}-${index}`;
  const paint = (value: BotPaint) =>
    value.startsWith("grad:") ? `url(#${gradientId(value.slice(5))})` : (colors[value] ?? value);
  return layers.map(({ shapes, moves, pivot }) => ({
    name: part.id,
    limb: moves === undefined ? null : moves === "wave" ? "tuft" : "wing",
    origin: placed.point([pivot?.x ?? 60, pivot?.y ?? 60]),
    markup: placed.place(botShapeMarkup(shapes, paint)),
    defs: gradients
      .map((gradient, index) => ({ gradient, index: String(index) }))
      .filter(({ index }) =>
        shapes.some(({ fill, stroke }) => fill === `grad:${index}` || stroke === `grad:${index}`),
      )
      .map(({ gradient, index }) => botGradientMarkup(gradient, gradientId(index), paint))
      .join(""),
  }));
}

const isResting = (layer: BotDrawingLayer) => layer.when === undefined;

/** Gradient ids repeat when two layers of one portrait share a gradient; one definition is enough. */
const uniqueDefs = (defs: string) =>
  [...new Set(defs.match(/<(linear|radial)Gradient[^]*?<\/\1Gradient>/gu) ?? [])].join("");

function drawBot(look: BotLook): {
  readonly pieces: ReadonlyArray<Piece>;
  readonly eyes: (happy: boolean) => Pick<Piece, "markup" | "defs">;
  readonly frame: (markup: string, defs: string) => string;
  /** A point of the drawing as fractions of the portrait. */
  readonly spot: (at: readonly [number, number]) => readonly [number, number];
} {
  const worn = (look.custom ?? []).flatMap((part) =>
    part.art.type === "drawing" ? [{ part, art: part.art }] : [],
  );
  const own = worn.find(({ part }) => part.kind === "character");
  const face = worn.find(({ part }) => part.kind === "face");
  const k = BOT_CHARACTERS.indexOf(look.character);
  const [light, base, shade, cap] = palette[look.color];
  const paint = "url(#body)",
    ink = "#121c2a";
  let parts = "",
    front = "",
    eyes: [number, number, number] = [47, 73, 65];
  const oval = (x: number, y: number, r: number, h: number, c: string) =>
    `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${h}" fill="${c}"/>`;
  const path = (d: string, c: string, a = "") => `<path d="${d}" fill="${c}" ${a}/>`;
  const stroke = (d: string, c: string, w: number) =>
    path(d, "none", `stroke="${c}" stroke-width="${w}" stroke-linecap="round"`);
  const mirror = (x: string) => x + `<g transform="translate(120 0) scale(-1 1)">${x}</g>`;
  const move = (limb: BotLimb | "star", x: string) =>
    `${LIMB_START}${limb}${LIMB_NAME_END}${x}${LIMB_END}`;
  if (k === 0) {
    parts =
      mirror(oval(41, 102, 12, 8, shade)) +
      move(
        "tuft",
        stroke("M60 47Q58 24 44 19", base, 5) +
          path("M58 34Q29 37 25 10Q52 5 58 34", paint) +
          path("M58 34Q61 4 95 6Q94 33 58 34", cap) +
          stroke("M60 32Q70 22 83 15", "#63c891", 2.8),
      ) +
      path(
        "M59 34C90 33 106 60 106 81C106 101 85 105 57 104C29 104 13 99 14 81C15 56 32 34 59 34",
        paint,
      ) +
      path("M33 47C40 40 50 38 59 38Q61 42 51 45Q35 51 33 47", "#ffffff4a");
    front =
      mirror(path("M25 76Q9 75 9 87Q12 95 25 89Q34 86 25 76", light)) +
      mirror(oval(34, 76, 5, 2.6, "#ffab8c"));
  }
  if (k === 1) {
    parts =
      move(
        "wing",
        mirror(
          path("M53 51C32 24 2 17 3 38Q5 64 25 71C-1 94 28 110 49 88L57 71Z", paint) +
            path("M35 51Q9 27 14 45Q21 61 35 51", cap) +
            oval(29, 82, 7, 6, light),
        ),
      ) +
      move("tuft", mirror(stroke("M53 45Q46 21 36 17", light, 3) + oval(36, 16, 4, 4, cap))) +
      oval(60, 85, 15, 20, shade) +
      path("M34 65Q30 38 60 35Q91 37 86 66Q83 85 60 87Q36 83 34 65", cap);
    eyes = [50, 70, 61];
    front = stroke("M49 89Q60 94 71 89", light, 4);
  }
  if (k === 2) {
    parts =
      move("tuft", path("M45 37Q32 19 40 19L54 25Q54 4 62 12Q71 18 71 36", base)) +
      mirror(oval(44, 102, 10, 6, "#ff9955")) +
      path("M17 72Q17 26 60 25C96 25 104 51 104 78C104 102 92 104 60 104Q15 104 17 72", paint) +
      path("M25 60C26 33 55 34 60 48C69 29 100 39 95 66L86 96Q59 106 34 95Z", cap) +
      move("wing", mirror(path("M28 58Q2 60 5 90Q16 88 25 78Q32 69 28 58", base)));
    eyes = [44, 76, 60];
    front = path("M53 70Q59 65 67 70L60 78Z", "#ec762a");
  }
  if (k === 3) {
    parts =
      move(
        "tentacle",
        path(
          "M30 66C20 82 18 97 29 100Q38 103 45 89C42 118 62 119 66 94Q74 118 85 103Q89 98 85 87Q106 101 98 77L84 61Z",
          paint,
        ),
      ) +
      path(
        "M9 69C8 38 28 15 58 15C90 15 110 39 111 68Q112 85 90 79Q80 88 62 80Q48 88 34 79Q9 86 9 69",
        paint,
      ) +
      path("M24 42Q37 19 60 21Q64 30 49 32Q38 34 24 42", "#ffffff73") +
      oval(85, 37, 4, 4, cap) +
      oval(94, 44, 2, 2, cap);
    eyes = [48, 73, 57];
    front = mirror(oval(34, 67, 5, 2.5, "#cebfff"));
  }
  if (k === 4) {
    parts =
      move(
        "tuft",
        mirror(path("M19 59Q7 16 17 11Q24 7 51 33Z", paint) + path("M24 43L21 20L40 34Z", cap)),
      ) +
      path(
        "M60 26Q104 26 105 73L113 84Q110 88 101 89Q101 106 60 105Q23 106 18 92L7 87L16 73Q17 26 60 26",
        paint,
      );
    front =
      mirror(path("M16 68Q44 61 60 84L60 102Q30 104 18 87L10 83Z", cap)) +
      path("M53 80Q60 77 67 80Q61 90 58 86Z", ink) +
      mirror(oval(38, 102, 11, 6, shade));
    eyes = [41, 79, 65];
  }
  if (k === 5) {
    parts =
      move(
        "tuft",
        path("M6 64C9 39 32 14 61 14C92 14 114 38 116 61Q110 82 60 81Q11 80 6 64Z", paint) +
          oval(38, 36, 12, 9, cap) +
          oval(78, 28, 9, 6, cap) +
          oval(92, 50, 11, 7, cap) +
          oval(22, 56, 6, 5, cap),
      ) +
      oval(60, 65, 52, 12, shade) +
      path("M33 64Q60 58 87 64L92 92Q90 108 60 108Q27 108 28 92Z", cap);
    front = mirror(oval(34, 90, 5, 3, base)) + mirror(oval(42, 105, 9, 5, shade));
    eyes = [48, 72, 82];
  }
  if (k === 6) {
    parts =
      move(
        "wing",
        mirror(path("M32 64Q0 58 4 28Q26 29 32 42Q17 21 28 14Q55 24 49 56L31 78Q5 91 3 65Z", base)),
      ) + path("M17 72Q27 25 60 26Q97 26 104 73C115 118 7 117 17 72Z", paint);
    front =
      oval(60, 81, 36, 20, cap) +
      mirror(oval(38, 103, 12, 6, base)) +
      mirror(oval(52, 78, 2, 3, shade));
    eyes = [39, 81, 57];
  }
  if (k === 7) {
    parts =
      move(
        "tuft",
        mirror(path("M29 60C14 33 20 6 30 6C43 6 46 33 46 51Z", paint) + oval(33, 29, 5, 15, cap)),
      ) +
      mirror(oval(39, 102, 13, 7, shade)) +
      path("M60 36C93 36 106 62 102 83Q100 104 60 105Q16 104 17 82Q13 36 60 36", paint);
    front =
      mirror(oval(34, 79, 7, 4, "#f89392")) +
      mirror(oval(48, 95, 9, 7, light)) +
      path("M56 78Q60 75 64 78L60 82Z", ink);
    eyes = [44, 76, 68];
  }
  if (k === 8) {
    parts =
      move("wing", mirror(path("M42 54Q14 28 2 47Q0 63 22 68Q-1 70 7 83Q30 102 42 67Z", cap))) +
      move("tuft", mirror(stroke("M47 39Q45 25 31 22", base, 4) + oval(30, 21, 6, 6, light))) +
      oval(60, 68, 33, 39, paint);
    front =
      path("M27 70Q60 83 93 70L90 81Q60 93 30 81Z", ink) +
      path("M34 92Q60 100 86 92L80 100Q60 109 40 100Z", ink);
    eyes = [47, 73, 55];
  }
  if (k === 9) {
    parts =
      move("tentacle", path("M88 70Q100 72 103 59Q115 74 99 90L84 96Z", shade)) +
      mirror(oval(35, 102, 12, 6, shade)) +
      path(
        "M13 69L27 36L32 11Q50 16 55 31Q60 30 69 33L94 14L96 42Q115 64 101 91Q91 105 56 102Q9 102 13 69Z",
        paint,
      );
    front =
      mirror(stroke("M26 75L6 72M26 82L10 86", cap, 3)) +
      path(
        "M50 79Q55 85 60 79Q65 85 70 79",
        "none",
        `stroke="${ink}" stroke-width="2.8" stroke-linecap="round"`,
      );
    eyes = [44, 76, 64];
  }
  if (k === 10) {
    parts =
      move("tuft", oval(60, 20, 8, 8, cap) + stroke("M60 27L60 34", light, 4)) +
      mirror(oval(40, 101, 10, 6, shade)) +
      move("wing", mirror(path("M20 51L6 58V77L20 82Z", shade))) +
      path("M16 54Q16 33 35 33H85Q104 33 104 54V80Q104 99 82 99H38Q16 99 16 80Z", paint);
    front =
      path("M26 64Q26 51 39 51H81Q94 51 94 64V73Q94 83 81 83H39Q26 83 26 73Z", cap) +
      stroke("M52 90H68", shade, 3);
    eyes = [45, 75, 67];
  }
  if (k === 11) {
    parts =
      move("wing", mirror(path("M39 47Q15 26 3 43Q10 48 4 66L20 67L26 85L42 76Z", shade))) +
      move("tuft", mirror(path("M32 47Q20 14 22 10Q46 14 53 38Z", base))) +
      path("M27 65Q27 32 60 32Q93 32 93 65Q93 101 60 105Q27 101 27 65Z", paint);
    front = path("M47 79L54 89L56 79M64 79L67 89L73 79", cap) + mirror(oval(39, 71, 5, 3, light));
    eyes = [47, 73, 60];
  }
  if (own?.art.anchors.eyes !== undefined) {
    const { x, y, width } = own.art.anchors.eyes;
    eyes = [x - width / 2, x + width / 2, y];
    parts = "";
    front = "";
  }
  const [xl, xr, yy] = eyes;
  const [headX, headY, headWidth] = HEADS[k]!;
  const anchors: Anchors = {
    eyes: { x: (xl + xr) / 2, y: yy, width: xr - xl },
    head: own?.art.anchors.head ?? { x: headX, y: headY, width: headWidth },
    neck: own?.art.anchors.neck ?? NECK,
  };
  // The built-in characters wear these where they were drawn.
  const place = (on: "head" | "neck", x: string) =>
    own === undefined ? x : fit(DRAWN_FOR[on], anchors[on]).place(x);
  if (look.accessory === "Glasses") {
    const rim = Math.min(13, (xr - xl) / 2 - 1);
    const lens = (x: number) =>
      `<circle cx="${x}" cy="${yy}" r="${rim}" fill="#ffffff2b" stroke="${ink}" stroke-width="2.7"/>`;
    front +=
      (own === undefined ? mirror(lens(xl)) : lens(xl) + lens(xr)) +
      stroke(`M${xl + rim} ${yy}H${xr - rim}`, ink, 3);
  }
  if (look.accessory === "Star")
    front += move(
      "star",
      place(
        "head",
        path(
          "M90 22L94 32L105 33L97 41L99 51L90 46L80 51L82 41L74 33L85 32Z",
          "#ffdf73",
          'stroke="#fff2b8" stroke-width="1.7"',
        ),
      ),
    );
  if (look.accessory === "Scarf")
    front += place(
      "neck",
      path("M32 88Q57 100 89 88L108 104L90 102L82 111L75 101Q55 106 32 97Z", "#ff7657") +
        stroke("M42 94Q56 99 74 95", "#ffbb81", 3),
    );

  const eye = (x: number, happy: boolean) =>
    happy
      ? stroke(`M${x - 5} ${yy + 2}q5 -11 10 0`, ink, 4)
      : oval(x, yy, 4.5, 8.1, ink) + oval(x - 1, yy - 3.6, 1.2, 1.5, "#ffffffce");
  const colors: Record<string, string> = { light, base, shade, cap };
  const still = fit(NECK, NECK);
  // Whose eyes it has: a face it wears, then the ones its character was drawn with.
  const seer = [face, own].find((worn) => worn?.art.layers.some((layer) => !isResting(layer)));
  const seen =
    face?.art.anchors.eyes === undefined ? still : fit(face.art.anchors.eyes, anchors.eyes);
  const wornAt = worn.flatMap(({ part, art }) => {
    const on = part.kind === "accessory" ? (Object.keys(art.anchors)[0] as BotAnchorName) : null;
    const from = on === null ? undefined : art.anchors[on];
    return on === null || from === undefined ? [] : [{ part, art, placed: fit(from, anchors[on]) }];
  });
  // A tall hat makes the whole bot a little smaller, so its tip is not cut off.
  const rise = Math.max(
    0,
    ...wornAt.map(({ art, placed }) =>
      Math.min(
        MAX_RISE,
        Math.ceil(-placed.point([0, botShapesTop(art.layers.flatMap(({ shapes }) => shapes))])[1]),
      ),
    ),
  );
  const size = 120 + rise;
  const pieces = [
    ...(own === undefined
      ? []
      : customPieces(own.part, own.art, own.art.layers.filter(isResting), colors, still)),
    ...builtInPieces(parts + front, own === undefined ? k : -1),
    ...(face === undefined
      ? []
      : customPieces(face.part, face.art, face.art.layers.filter(isResting), colors, seen)),
    ...wornAt.flatMap(({ part, art, placed }) =>
      customPieces(part, art, art.layers, colors, placed),
    ),
  ];
  return {
    pieces,
    eyes: (happy) => {
      if (seer === undefined) return { markup: eye(xl, happy) + eye(xr, happy), defs: "" };
      const drawn = customPieces(
        seer.part,
        seer.art,
        seer.art.layers.filter((layer) => layer.when === (happy ? "happy" : "open")),
        colors,
        seer === face ? seen : still,
      );
      return {
        markup: drawn.map(({ markup }) => markup).join(""),
        defs: drawn.map(({ defs }) => defs).join(""),
      };
    },
    spot: ([x, y]) => [(x + rise / 2) / size, (y + rise) / size],
    frame: (markup, defs) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-rise / 2} ${-rise} ${size} ${size}" width="120" height="120"><defs><radialGradient id="body" gradientUnits="objectBoundingBox" cx="37%" cy="17%" r="87%"><stop stop-color="${light}"/><stop offset=".7" stop-color="${base}"/><stop offset="1" stop-color="${shade}"/></radialGradient>${uniqueDefs(defs)}</defs>${markup}</svg>`,
  };
}

/** How long a tapped bot stays delighted when its motion is off or shorter. */
export const BOT_JOY_MS = 720;

/** A bot settling onto its stage, played once when it is chosen or its look changes. */
export const BOT_ARRIVAL: BotMotion = {
  poses: [pose(0, 14, 0, 0.72, 0.72), pose(0, -7, 0, 1.07, 1.07), pose(0, 1, 0, 1.02, 0.97), REST],
  duration: 380,
};

const WAVE = [REST, pose(0, 0, -21), pose(0, 0, 15), pose(0, 0, -6), REST];
const FOLD = [REST, pose(0, 0, 0, 0.52), pose(0, 0, 0, 1.05), pose(0, 0, 0, 0.62), REST];
/** One flutter of each limb: on hover, when touched, on arrival, and now and then at work. */
export const BOT_LIMB_MOTION: Record<BotLimb, BotMotion> = {
  tuft: { poses: WAVE, duration: 580 },
  tentacle: { poses: WAVE, duration: 560 },
  wing: { poses: FOLD, duration: 620 },
};
/** How often a working bot flutters. Between flutters it holds still, so nothing repaints. */
export const BOT_WORKING_EVERY_MS = 3200;
/** A bot with its own working reaction plays it at every one of these flutters. */
export const BOT_WORKING_REACTS_EVERY = 3;
/** Eyes on the work: down and to the side. */
export const BOT_WORKING_GAZE = { x: -3 / 120, y: 4 / 120, lean: 0 } as const;

/** The hop a bot does when its work is finished. */
const BOT_DONE_MOTION: BotMotion = {
  poses: [
    REST,
    pose(0, 6, 0, 1.12, 0.83),
    pose(0, -12, -7, 0.92, 1.07),
    pose(0, 4, 0, 1.08, 0.93),
    REST,
  ],
  duration: 540,
};

export const BOT_FLIGHT_MS = 420;
/**
 * A bot moving from one place in the app to another: the picker to the composer, the composer to
 * its reply. `from` is where it starts, seen from where it lands.
 */
export function botFlight(from: {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}): ReadonlyArray<BotPose> {
  return [
    pose(from.x, from.y, 0, from.scale, from.scale),
    pose(from.x * 0.43, from.y * 0.54 - 23, -8, 1.25, 1.25),
    pose(0, 2, 0, 1.06, 0.92),
    REST,
  ];
}

export interface BotSpark {
  /** Where the spark ends, as a fraction of the portrait's size from its centre. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly duration: number;
}
export const BOT_SPARKS: ReadonlyArray<BotSpark> = Array.from({ length: 8 }, (_, index) => {
  const angle = (index / 8) * Math.PI * 2 - Math.PI / 2;
  return {
    x: Math.cos(angle) * 0.62,
    y: Math.sin(angle) * 0.5,
    size: index % 2 === 0 ? 9 : 6,
    duration: 490 + index * 18,
  };
});

export interface BotGaze {
  /** Eye offset as a fraction of the portrait's size. */
  readonly x: number;
  readonly y: number;
  /** Degrees the whole bot leans. */
  readonly lean: number;
}
export const BOT_GAZE_REST: BotGaze = { x: 0, y: 0, lean: 0 };

/** Where a bot looks for a pointer at (`dx`, `dy`), each -1 to 1 across the stage. */
export function botGaze(dx: number, dy: number): BotGaze {
  "worklet";
  const x = Math.max(-1, Math.min(1, dx));
  const y = Math.max(-1, Math.min(1, dy));
  return { x: (x * 6) / 120, y: (y * 4) / 120, lean: x * 5 };
}

const SPARKLE = "M0 -7Q1 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -1 0 -7";
/** The night the stage is set in: drawn as components on web, as one image on native. */
export const BOT_SCENE = {
  width: 340,
  height: 145,
  sparkle: SPARKLE,
  far: "M0 89L19 84L43 91L83 72L107 84L120 81L180 108L257 86L281 91L319 71L340 82V145H0Z",
  near: "M0 77Q24 75 54 100T127 112L232 116L289 91L300 94L340 76V145H0Z",
  ground: "M0 86Q41 91 69 109T195 126Q224 115 271 114T340 93V145H0Z",
  stars: Array.from({ length: 36 }, (_, index) => ({
    x: 5 + ((index * 79) % 332),
    y: 8 + ((index * 47) % 109),
    radius: (index % 3) * 0.33 + 0.48,
    opacity: 0.3 + (index % 5) * 0.12,
    sparkle: index % 6 === 0,
  })),
} as const;

/** The whole stage as one image; `ground` is the surface colour the hills fade into. */
export function botScene(color: BotAppearance["color"], ground: string): string {
  const tint = botTint(color);
  const stars = BOT_SCENE.stars
    .map((star) =>
      star.sparkle
        ? `<path d="${SPARKLE}" transform="translate(${star.x} ${star.y}) scale(.66)" opacity="${star.opacity}"/>`
        : `<circle cx="${star.x}" cy="${star.y}" r="${star.radius}" opacity="${star.opacity}"/>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOT_SCENE.width} ${BOT_SCENE.height}" width="${BOT_SCENE.width}" height="${BOT_SCENE.height}" preserveAspectRatio="xMidYMax slice"><defs><radialGradient id="glow" cx="50%" cy="104%" r="86%"><stop stop-color="${tint}" stop-opacity=".46"/><stop offset="1" stop-color="${tint}" stop-opacity="0"/></radialGradient></defs><path d="M0 0H340V145H0Z" fill="url(#glow)"/><g fill="${tint}">${stars}<path d="${BOT_SCENE.far}" opacity=".13"/><path d="${BOT_SCENE.near}" opacity=".17"/></g><path d="${BOT_SCENE.ground}" fill="${ground}" opacity=".55"/><ellipse cx="170" cy="131" rx="46" ry="4" opacity=".2"/></svg>`;
}

/** One of the sparks that fly off a delighted bot, for clients that draw images. */
export function botSpark(color: BotAppearance["color"]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-7 -7 14 14" width="14" height="14"><path d="${SPARKLE}" fill="${botTint(color)}"/></svg>`;
}

const GESTURES_MAX = 3;
/** Adds a gesture to the end of a bot's routine, or takes it out; one always remains. */
function toggleBotGesture(
  gestures: BotAppearance["gesture"],
  gesture: BotAppearance["gesture"][number],
): BotAppearance["gesture"] {
  if (gestures.includes(gesture)) {
    return gestures.length === 1 ? gestures : gestures.filter((name) => name !== gesture);
  }
  return [...gestures, gesture].slice(-GESTURES_MAX);
}

const decodeLook = Schema.decodeUnknownOption(BotAppearanceSchema);

/** A look a model wrote, or null unless it uses only the listed names. */
export function parseBotLook(text: string): BotAppearance | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  return Option.getOrNull(decodeLook(value, { onExcessProperty: "error" }));
}

/** Tells two looks apart, custom parts and their versions included. */
export function botLookKey(look: BotLook): string {
  return [
    look.character,
    look.color,
    look.accessory,
    look.gesture.join("+"),
    ...(look.custom ?? []).map((part) => `${part.id}@${part.version}`),
  ].join();
}

export function sameBotLook(left: BotLook, right: BotLook): boolean {
  return botLookKey(left) === botLookKey(right);
}

/** What saves a look, or puts back the default one. */
export function botLookInput(
  look: BotLook | null,
): Required<Pick<AgentProfilesUpdateInput, "appearance" | "customLook">> {
  if (look === null) return { appearance: null, customLook: null };
  const { character, color, accessory, gesture } = look;
  return {
    appearance: { character, color, accessory, gesture },
    customLook: (look.custom ?? []).map((part) => part.id),
  };
}

/** Adds a built-in move to a bot's reaction or takes it out, in place of any custom one. */
export function toggleBotLookGesture(
  look: BotLook,
  gesture: BotAppearance["gesture"][number],
): BotLook {
  return {
    ...look,
    custom: look.custom?.filter((part) => part.kind !== "tap"),
    gesture: toggleBotGesture(look.gesture, gesture),
  };
}

/** Puts a custom part on, or takes off the one a bot already wears. */
export function toggleBotPart(look: BotLook, part: BotLookPart): BotLook {
  const custom = look.custom ?? [];
  const rest = custom.filter((worn) => worn.id !== part.id);
  return { ...look, custom: rest.length < custom.length ? rest : wearBotParts(custom, [part]) };
}

/** Puts back a part that `before` wore, where it was, and keeps what was chosen since. */
export function restoreBotPart(look: BotLook, before: BotLook, part: BotLookPart): BotLook {
  const now = look.custom ?? [];
  const then = before.custom ?? [];
  const has = (parts: ReadonlyArray<BotLookPart>, { id }: BotLookPart) =>
    parts.some((other) => other.id === id);
  if (!has(then, part)) return look;
  const kept = then.filter((worn) => worn.id === part.id || has(now, worn));
  return {
    ...look,
    custom: wearBotParts(
      kept,
      now.filter((worn) => !has(then, worn)),
    ),
  };
}

/** How a custom part looks on this bot, for the button that picks it. */
export function botPartPreview(look: BotLook, part: BotLookPart): BotLook {
  const plain: BotLook = { ...look, custom: wearBotParts(look.custom ?? [], [part]) };
  return part.kind === "character" ? { ...plain, accessory: "None", custom: [part] } : plain;
}

export const botWears = (look: BotLook, kind: BotPartKind): boolean =>
  look.custom?.some((part) => part.kind === kind) === true;

/** The moment a custom part plays at, or null for one that is drawn. */
export const botPartReaction = (part: BotLookPart): BotReaction | null =>
  BOT_REACTIONS.find((reaction) => reaction === part.kind) ?? null;

const PART_GROUPS: ReadonlyArray<{
  readonly kinds: ReadonlyArray<BotPartKind>;
  readonly label: string | Msg;
}> = [
  { kinds: ["character"], label: msg("Custom characters") },
  { kinds: ["face"], label: msg("Custom faces") },
  { kinds: ["accessory"], label: msg("Custom accessories") },
  { kinds: BOT_REACTIONS, label: msg("Custom reactions") },
];

export interface BotPartGroup {
  readonly label: string | Msg;
  readonly parts: ReadonlyArray<BotLookPart>;
}

/** The custom parts to offer for a look. A picture is drawn whole, so nothing goes on top of it. */
export function botPartGroups(
  library: ReadonlyArray<BotLookPart>,
  look: BotLook,
): ReadonlyArray<BotPartGroup> {
  const whole = botPicture(look) !== null;
  return PART_GROUPS.flatMap(({ kinds, label }) => {
    if (whole && !kinds.includes("character")) return [];
    const parts = library.filter((part) => kinds.includes(part.kind));
    return parts.length === 0 ? [] : [{ label, parts }];
  });
}

export const BOT_REACTION_LABEL = {
  tap: msg("When tapped"),
  working: msg("While working"),
  waiting: msg("When it needs you"),
  done: msg("When it finishes"),
  failed: msg("When something fails"),
} as const satisfies Record<BotReaction, string>;

/** What to ask a bot for, from a person's own words. */
export function botLookRequest(wish: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent
  return `Change your look: ${wish.trim()}. Draw it yourself if the built-in looks don't match, then put it on.`;
}

/** One line naming everything a look is made of. */
export function botLookSummary(look: BotLook): string {
  const custom = look.custom ?? [];
  const named = (kind: BotPartKind) =>
    custom.filter((part) => part.kind === kind).map((part) => part.name);
  return [
    look.color,
    named("character")[0] ?? look.character,
    ...named("face"),
    ...(look.accessory === "None" ? [] : [look.accessory]),
    ...named("accessory"),
    named("tap")[0] ?? look.gesture.join(" + "),
  ].join(" · ");
}

/** Asks a model for a look in the one shape `parseBotLook` reads. Model-facing, so not translated. */
export function botLookBrief(profile: Pick<AgentProfileSummary, "name" | "description">): string {
  const job = profile.description === undefined ? "" : `, whose role is: ${profile.description}`;
  return [
    `Design a look for a bot named ${profile.name}${job}.`,
    "Reply with one JSON object only, using these exact names:",
    `"character": ${BOT_CHARACTERS.join(", ")}`,
    `"color": ${BOT_COLORS.join(", ")}`,
    `"accessory": ${BOT_ACCESSORIES.join(", ")}`,
    `"gesture": an array of one to three of ${BOT_GESTURES.join(", ")}`,
  ].join("\n");
}

export interface BotLookIdea {
  readonly name: string | Msg;
  readonly look: BotAppearance;
}
const IDEAS = [
  {
    name: msg({ context: "name of a bot look" })`Trail guide`,
    character: 4,
    color: 2,
    accessory: "Scarf",
    gesture: ["Bow", "Wiggle"],
  },
  {
    name: msg({ context: "name of a bot look" })`Night shift`,
    character: 11,
    color: 1,
    accessory: "Star",
    gesture: ["Glide", "Twirl"],
  },
  {
    name: msg({ context: "name of a bot look" })`Daydream`,
    character: 6,
    color: 6,
    accessory: "Glasses",
    gesture: ["Hop", "Tilt"],
  },
] as const;

/** Three ready-made looks, different on every `round`, none of them the one it has. */
export function botLookIdeas(current: BotLook, round = 0): ReadonlyArray<BotLookIdea> {
  return IDEAS.map((idea) => {
    const at = (offset: number): BotAppearance => ({
      character: BOT_CHARACTERS[(idea.character + offset * 5) % BOT_CHARACTERS.length]!,
      color: BOT_COLORS[(idea.color + offset * 3) % BOT_COLORS.length]!,
      accessory: idea.accessory,
      gesture: [...idea.gesture],
    });
    const look = at(round);
    return { name: idea.name, look: sameBotLook(look, current) ? at(round + 1) : look };
  });
}
