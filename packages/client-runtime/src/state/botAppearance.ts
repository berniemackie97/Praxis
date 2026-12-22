import {
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_GESTURES,
  BOT_ACCESSORIES,
  type BotAppearance,
  BotAppearance as BotAppearanceSchema,
  type AgentProfileSummary,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-i18n";
import {
  botColorIndex,
  type BotRoleDraft,
  EMPTY_BOT_ROLE_DRAFT,
  sameBotRoleDraft,
} from "./botConversations.ts";

export function botAppearance(
  profile: Pick<AgentProfileSummary, "id" | "appearance">,
): BotAppearance {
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
export function botCharacterPreview(
  look: BotAppearance,
  character: BotAppearance["character"],
): BotAppearance {
  return {
    ...look,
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
  look: BotAppearance;
}>;
export type BotStarter = (typeof BOT_STARTERS)[number];

interface BotFormPreset {
  /** Null for a custom bot. */
  readonly starter: BotStarter | null;
  readonly draft: BotRoleDraft;
  readonly look: BotAppearance;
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

/** One pass through a bot's gestures, from rest to rest. */
export function botMotion(gesture: BotAppearance["gesture"]): {
  readonly poses: ReadonlyArray<BotPose>;
  readonly duration: number;
} {
  return {
    poses: gesture.flatMap((name) => [REST, ...MOVES[name], REST]),
    duration: gesture.length * GESTURE_MS,
  };
}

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

/** A character in the pieces that move apart: limbs, body and eyes. */
export function botFigure(look: BotAppearance): BotFigure {
  const { body, eyes, frame } = drawBot(look);
  const character = BOT_CHARACTERS.indexOf(look.character);
  const layers = body.split(LIMB_START).flatMap((piece, index): BotLayer[] => {
    const [limbPart, rest] = piece.includes(LIMB_END) ? piece.split(LIMB_END) : ["", piece];
    const [name, markup] = limbPart!.split(LIMB_NAME_END);
    const result: BotLayer[] = [];
    if (markup !== undefined) {
      const star = name === "star";
      const limb = star ? "tuft" : (name as BotLimb);
      const [x, y] = star ? STAR_ORIGIN : (LIMB_ORIGINS[character]?.[limb] ?? [60, 60]);
      result.push({
        key: `${index}:${name}`,
        limb,
        origin: [x / 120, y / 120],
        svg: frame(markup),
      });
    }
    if (rest !== undefined && rest !== "") {
      result.push({ key: `${index}:body`, limb: null, origin: [0.5, 0.5], svg: frame(rest) });
    }
    return result;
  });
  return { layers, eyes: frame(eyes(false)), happyEyes: frame(eyes(true)) };
}

export function botPortrait(look: BotAppearance, happy = false): string {
  const { body, eyes, frame } = drawBot(look);
  return frame(
    body
      .replaceAll(LIMB_END, "</g>")
      .replace(new RegExp(`${LIMB_START}[a-z]+${LIMB_NAME_END}`, "gu"), "<g>") + eyes(happy),
  );
}

function drawBot(look: BotAppearance): {
  readonly body: string;
  readonly eyes: (happy: boolean) => string;
  readonly frame: (markup: string) => string;
} {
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
  const [xl, xr, yy] = eyes;
  if (look.accessory === "Glasses") {
    const rim = Math.min(13, (xr - xl) / 2 - 1);
    front +=
      mirror(
        `<circle cx="${xl}" cy="${yy}" r="${rim}" fill="#ffffff2b" stroke="${ink}" stroke-width="2.7"/>`,
      ) + stroke(`M${xl + rim} ${yy}H${xr - rim}`, ink, 3);
  }
  if (look.accessory === "Star")
    front += move(
      "star",
      path(
        "M90 22L94 32L105 33L97 41L99 51L90 46L80 51L82 41L74 33L85 32Z",
        "#ffdf73",
        'stroke="#fff2b8" stroke-width="1.7"',
      ),
    );
  if (look.accessory === "Scarf")
    front +=
      path("M32 88Q57 100 89 88L108 104L90 102L82 111L75 101Q55 106 32 97Z", "#ff7657") +
      stroke("M42 94Q56 99 74 95", "#ffbb81", 3);

  const eye = (x: number, happy: boolean) =>
    happy
      ? stroke(`M${x - 5} ${yy + 2}q5 -11 10 0`, ink, 4)
      : oval(x, yy, 4.5, 8.1, ink) + oval(x - 1, yy - 3.6, 1.2, 1.5, "#ffffffce");
  return {
    body: parts + front,
    eyes: (happy) => eye(xl, happy) + eye(xr, happy),
    frame: (markup) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120"><defs><radialGradient id="body" gradientUnits="objectBoundingBox" cx="37%" cy="17%" r="87%"><stop stop-color="${light}"/><stop offset=".7" stop-color="${base}"/><stop offset="1" stop-color="${shade}"/></radialGradient></defs>${markup}</svg>`,
  };
}

/** How long a tapped bot stays delighted when its motion is off or shorter. */
export const BOT_JOY_MS = 720;

/** A bot settling onto its stage, played once when it is chosen or its look changes. */
export const BOT_ARRIVAL: { readonly poses: ReadonlyArray<BotPose>; readonly duration: number } = {
  poses: [pose(0, 14, 0, 0.72, 0.72), pose(0, -7, 0, 1.07, 1.07), pose(0, 1, 0, 1.02, 0.97), REST],
  duration: 380,
};

const WAVE = [REST, pose(0, 0, -21), pose(0, 0, 15), pose(0, 0, -6), REST];
const FOLD = [REST, pose(0, 0, 0, 0.52), pose(0, 0, 0, 1.05), pose(0, 0, 0, 0.62), REST];
/** One flutter of each limb: on hover, when touched, on arrival, and now and then at work. */
export const BOT_LIMB_MOTION: Record<
  BotLimb,
  { readonly poses: ReadonlyArray<BotPose>; readonly duration: number }
> = {
  tuft: { poses: WAVE, duration: 580 },
  tentacle: { poses: WAVE, duration: 560 },
  wing: { poses: FOLD, duration: 620 },
};
/** How often a working bot flutters. Between flutters it holds still, so nothing repaints. */
export const BOT_WORKING_EVERY_MS = 3200;
/** Eyes on the work: down and to the side. */
export const BOT_WORKING_GAZE = { x: -3 / 120, y: 4 / 120, lean: 0 } as const;

/** The hop a bot does when its work is finished. */
export const BOT_DONE_MOTION: {
  readonly poses: ReadonlyArray<BotPose>;
  readonly duration: number;
} = {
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
export function toggleBotGesture(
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

export function sameBotLook(left: BotAppearance, right: BotAppearance): boolean {
  return (
    left.character === right.character &&
    left.color === right.color &&
    left.accessory === right.accessory &&
    left.gesture.join() === right.gesture.join()
  );
}

/** One line naming everything a look is made of. */
export function botLookSummary(look: BotAppearance): string {
  return [
    look.color,
    look.character,
    ...(look.accessory === "None" ? [] : [look.accessory]),
    look.gesture.join(" + "),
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
export function botLookIdeas(current: BotAppearance, round = 0): ReadonlyArray<BotLookIdea> {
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
