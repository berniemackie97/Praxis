import {
  type BotAnchor,
  type BotAnchorName,
  BOT_CANVAS,
  BotDrawing,
  type BotDrawingLayer,
  type BotGradient,
  BotMove,
  type BotPaint,
  type BotPart,
  BotPartInvalidError,
  type BotPartKind,
  BOT_PICTURE_FRAME_HEIGHT,
  BOT_PICTURE_MAX_BYTES,
  BOT_PICTURE_WIDTH,
  type BotPicture,
  type BotShape,
} from "@t3tools/contracts/botLooks";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * Reads the small part of SVG a bot part may use into plain data. Whatever is not listed here is
 * refused, not skipped: the agent gets a sentence to act on, and no markup of its own is stored.
 */

const MAX_SHAPES = 120;
const MAX_ART_BYTES = 32_000;
const MAX_DEPTH = 8;

type Matrix = readonly [number, number, number, number, number, number];
type Attributes = ReadonlyMap<string, string>;

const invalid = (detail: string) => new BotPartInvalidError({ detail });
const round = (value: number) => Math.round(value * 100) / 100;

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
const PATH_ARGUMENTS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/**
 * The same path, rebuilt from its numbers, or null when it is malformed. Android's SVG view throws
 * on a bad path, so one that only looks right must not reach it.
 */
function readPath(source: string): string | null {
  let at = 0;
  let out = "";
  const skip = () => {
    while (at < source.length && /[\s,]/u.test(source[at]!)) at += 1;
  };
  while (true) {
    skip();
    if (at >= source.length) break;
    const command = source[at]!;
    const count = PATH_ARGUMENTS[command.toUpperCase()];
    if (count === undefined || (out === "" && command.toUpperCase() !== "M")) return null;
    at += 1;
    out += out === "" ? "M" : command;
    if (count === 0) continue;
    let groups = 0;
    while (true) {
      const values: Array<number> = [];
      for (let index = 0; index < count; index += 1) {
        skip();
        const isFlag = count === 7 && (index === 3 || index === 4);
        if (isFlag) {
          const flag = source[at];
          if (flag !== "0" && flag !== "1") return null;
          values.push(Number(flag));
          at += 1;
          continue;
        }
        NUMBER.lastIndex = at;
        const match = NUMBER.exec(source);
        if (match === null) {
          if (index === 0 && groups > 0) break;
          return null;
        }
        const value = Number(match[0]);
        if (!Number.isFinite(value) || Math.abs(value) > 1000) return null;
        values.push(round(value));
        at = NUMBER.lastIndex;
      }
      if (values.length === 0) break;
      out += `${groups === 0 ? "" : " "}${values.join(" ")}`;
      groups += 1;
    }
  }
  return out === "" ? null : out;
}

const numbersOf = (text: string): ReadonlyArray<number> | null => {
  const values = text
    .trim()
    .split(/[\s,]+/u)
    .map(Number);
  return values.every((value) => Number.isFinite(value) && Math.abs(value) <= 1000) ? values : null;
};

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function readTransform(source: string): Matrix | null {
  let matrix = IDENTITY;
  const rest = source.replaceAll(
    /(\w+)\s*\(([^()]*)\)[\s,]*/gu,
    (whole, name: string, args: string) => {
      const values = numbersOf(args);
      if (values === null) return whole;
      const [a = 0, b, c = 0] = values;
      if (name === "translate" && values.length <= 2) {
        matrix = multiply(matrix, [1, 0, 0, 1, a, b ?? 0]);
      } else if (name === "scale" && values.length <= 2) {
        matrix = multiply(matrix, [a, 0, 0, b ?? a, 0, 0]);
      } else if (name === "rotate" && (values.length === 1 || values.length === 3)) {
        const angle = (a * Math.PI) / 180;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const [x, y] = [b ?? 0, c];
        matrix = multiply(matrix, [1, 0, 0, 1, x, y]);
        matrix = multiply(matrix, [cos, sin, -sin, cos, 0, 0]);
        matrix = multiply(matrix, [1, 0, 0, 1, -x, -y]);
      } else if (name === "matrix" && values.length === 6) {
        matrix = multiply(matrix, values as unknown as Matrix);
      } else return whole;
      return "";
    },
  );
  return rest.trim() === "" ? matrix : null;
}

const NAMED_COLORS: Record<string, BotPaint> = { white: "#ffffff", black: "#000000" };

/** A stored paint, "none", or null for a color that is not allowed. */
function readPaint(
  source: string,
  gradients: ReadonlyMap<string, number>,
): BotPaint | "none" | null {
  const value = source.trim();
  if (value === "none" || value === "transparent") return "none";
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu.test(value)) return value.toLowerCase();
  const shade = /^var\(\s*--(light|base|shade|cap)\s*(?:,[^()]*)?\)$/u.exec(value);
  if (shade !== null) return shade[1]!;
  const gradient = /^url\(\s*["']?#([\w-]+)["']?\s*\)$/u.exec(value);
  if (gradient !== null) {
    const index = gradients.get(gradient[1]!);
    return index === undefined ? null : `grad:${index}`;
  }
  return NAMED_COLORS[value.toLowerCase()] ?? null;
}

const PAINT_HELP =
  "Use a hex color, `none`, `var(--light)`, `var(--base)`, `var(--shade)`, `var(--cap)`, or `url(#id)` of a gradient defined above it.";

interface Style {
  readonly fill: BotPaint | "none";
  readonly stroke: BotPaint | "none";
  readonly width: number;
  readonly opacity: number;
  readonly matrix: Matrix;
}

const ANCHORS = ["eyes", "head", "neck"] as const satisfies ReadonlyArray<BotAnchorName>;
const IGNORED = new Set([
  "xmlns",
  "version",
  "id",
  "width",
  "height",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
]);
const STYLE = ["fill", "stroke", "stroke-width", "opacity", "transform"];
const ALLOWED: Record<string, ReadonlyArray<string>> = {
  svg: ["viewBox", ...ANCHORS.map((name) => `data-${name}`), ...STYLE],
  g: ["data-moves", "data-pivot", "data-when", ...STYLE],
  path: ["d", ...STYLE],
  circle: ["cx", "cy", "r", ...STYLE],
  ellipse: ["cx", "cy", "rx", "ry", ...STYLE],
  rect: ["x", "y", "rx", "ry", ...STYLE],
  line: ["x1", "y1", "x2", "y2", ...STYLE],
  polyline: ["points", ...STYLE],
  polygon: ["points", ...STYLE],
  defs: [],
  linearGradient: ["x1", "y1", "x2", "y2", "gradientUnits"],
  radialGradient: ["cx", "cy", "r", "gradientUnits"],
  stop: ["offset", "stop-color", "stop-opacity"],
};

interface Tag {
  readonly name: string;
  readonly attributes: Attributes;
  readonly closes: boolean;
  readonly selfCloses: boolean;
}

const TAG = /<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/gu;

const readTags = Effect.fnUntraced(function* (source: string) {
  const text = source
    .replaceAll(/<!--[^]*?-->/gu, "")
    .replaceAll(/<(title|desc)>[^<]*<\/\1>/gu, "")
    .trim();
  const tags: Array<Tag> = [];
  let at = 0;
  while (at < text.length) {
    if (/\s/u.test(text[at]!)) {
      at += 1;
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(text);
    if (match === null) {
      return yield* invalid(
        `The SVG cannot be read at: ${text.slice(at, at + 60)}. Write only tags with quoted attributes.`,
      );
    }
    const name = match[2]!;
    const allowed = ALLOWED[name];
    if (allowed === undefined) {
      return yield* invalid(`<${name}> is not allowed. Use ${Object.keys(ALLOWED).join(", ")}.`);
    }
    const attributes = new Map<string, string>();
    for (const [, key, double, single] of match[3]!.matchAll(ATTRIBUTE)) {
      const sized = name === "rect" && (key === "width" || key === "height");
      if (IGNORED.has(key!) && !sized && key !== "id") continue;
      if (!sized && key !== "id" && !allowed.includes(key!)) {
        return yield* invalid(`<${name}> may not have \`${key}\`. It takes ${allowed.join(", ")}.`);
      }
      attributes.set(key!, double ?? single ?? "");
    }
    tags.push({ name, attributes, closes: match[1] === "/", selfCloses: match[4] === "/" });
    at = TAG.lastIndex;
  }
  return tags;
});

/** Every shape as path data; null when a size is missing or out of range. */
function shapePath({ name, attributes }: Tag): string | null {
  const read = (key: string, fallback?: number) => {
    const text = attributes.get(key);
    const value = text === undefined ? fallback : Number(text.replace(/px$/u, ""));
    return value === undefined || !Number.isFinite(value) ? Number.NaN : value;
  };
  const oval = (x: number, y: number, rx: number, ry: number) =>
    rx > 0 && ry > 0
      ? `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`
      : "";
  switch (name) {
    case "path":
      return readPath(attributes.get("d") ?? "");
    case "circle":
      return readPath(oval(read("cx", 0), read("cy", 0), read("r"), read("r")));
    case "ellipse":
      return readPath(oval(read("cx", 0), read("cy", 0), read("rx"), read("ry")));
    case "line":
      return readPath(`M${read("x1", 0)} ${read("y1", 0)}L${read("x2", 0)} ${read("y2", 0)}`);
    case "polyline":
    case "polygon": {
      const points = numbersOf(attributes.get("points") ?? "");
      if (points === null || points.length < 4 || points.length % 2 === 1) return null;
      return readPath(`M${points.join(" ")}${name === "polygon" ? "Z" : ""}`);
    }
    case "rect": {
      const [x, y, width, height] = [read("x", 0), read("y", 0), read("width"), read("height")];
      const rx = Math.min(read("rx", read("ry", 0)), width / 2);
      const ry = Math.min(read("ry", read("rx", 0)), height / 2);
      if (!(width > 0 && height > 0)) return null;
      if (!(rx > 0 && ry > 0)) return readPath(`M${x} ${y}h${width}v${height}h${-width}Z`);
      const corner = (dx: number, dy: number) => `a${rx} ${ry} 0 0 1 ${dx} ${dy}`;
      return readPath(
        `M${x + rx} ${y}h${width - rx * 2}${corner(rx, ry)}v${height - ry * 2}${corner(-rx, ry)}h${rx * 2 - width}${corner(-rx, -ry)}v${ry * 2 - height}${corner(rx, -ry)}Z`,
      );
    }
    default:
      return null;
  }
}

const fractionOf = (text: string | undefined, fallback: number): number => {
  if (text === undefined) return fallback;
  return text.trim().endsWith("%") ? Number(text.trim().slice(0, -1)) / 100 : Number(text);
};

const readGradient = Effect.fnUntraced(function* (
  { name, attributes }: Tag,
  stops: ReadonlyArray<Tag>,
) {
  if ((attributes.get("gradientUnits") ?? "objectBoundingBox") !== "objectBoundingBox") {
    return yield* invalid(
      'A gradient uses `gradientUnits="objectBoundingBox"`: coordinates from 0 to 1 across the shape.',
    );
  }
  const read = (key: string, fallback: number) => fractionOf(attributes.get(key), fallback);
  const box =
    name === "linearGradient"
      ? [read("x1", 0), read("y1", 0), read("x2", 1), read("y2", 0)]
      : [read("cx", 0.5), read("cy", 0.5), read("r", 0.5)];
  const read_ = stops.map((stop) => ({
    at: fractionOf(stop.attributes.get("offset"), 0),
    color: readPaint(stop.attributes.get("stop-color") ?? "#000000", new Map()),
    opacity: fractionOf(stop.attributes.get("stop-opacity"), 1),
  }));
  const colored: Array<BotGradient["stops"][number]> = [];
  for (const { at, color, opacity } of read_) {
    if (color === null || color === "none") {
      return yield* invalid(`A gradient stop has a color that is not allowed. ${PAINT_HELP}`);
    }
    colored.push({ at, color, ...(opacity === 1 ? {} : { opacity }) });
  }
  return { box: box.map(round), stops: colored } satisfies BotGradient;
});

const readStyle = Effect.fnUntraced(function* (
  tag: Tag,
  parent: Style,
  gradients: ReadonlyMap<string, number>,
) {
  const paint = Effect.fnUntraced(function* (key: "fill" | "stroke") {
    const source = tag.attributes.get(key);
    if (source === undefined) return parent[key];
    const read = readPaint(source, gradients);
    if (read === null) {
      return yield* invalid(`\`${key}="${source.slice(0, 40)}"\` is not allowed. ${PAINT_HELP}`);
    }
    return read;
  });
  const transform = tag.attributes.get("transform");
  const own = transform === undefined ? IDENTITY : readTransform(transform);
  if (own === null) {
    return yield* invalid(
      `The transform "${transform?.slice(0, 60)}" cannot be read. Use translate, scale, rotate or matrix.`,
    );
  }
  const width = Number(tag.attributes.get("stroke-width") ?? parent.width);
  const opacity = Number(tag.attributes.get("opacity") ?? 1);
  if (!(width >= 0 && width <= BOT_CANVAS) || !(opacity >= 0 && opacity <= 1)) {
    return yield* invalid("`stroke-width` is 0 to 120 and `opacity` is 0 to 1.");
  }
  return {
    fill: yield* paint("fill"),
    stroke: yield* paint("stroke"),
    width,
    opacity: parent.opacity * opacity,
    matrix: multiply(parent.matrix, own),
  } satisfies Style;
});

const decodeDrawing = Schema.decodeUnknownOption(BotDrawing);
const { type: _type, ...moveFields } = BotMove.fields;
const decodeMove = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct(moveFields)));
const encodeDrawing = Schema.encodeSync(Schema.fromJsonString(BotDrawing));

const readDrawing = Effect.fnUntraced(function* (kind: BotPartKind, source: string) {
  const [root, ...tags] = yield* readTags(source);
  if (root?.name !== "svg" || root.closes) {
    return yield* invalid('`art` for this kind is one `<svg viewBox="0 0 120 120">` element.');
  }
  if (
    root.attributes
      .get("viewBox")
      ?.trim()
      .split(/[\s,]+/u)
      .join(" ") !== "0 0 120 120"
  ) {
    return yield* invalid('Draw on `viewBox="0 0 120 120"`.');
  }

  const anchors: Partial<Record<BotAnchorName, BotAnchor>> = {};
  for (const name of ANCHORS) {
    const text = root.attributes.get(`data-${name}`);
    if (text === undefined) continue;
    const [x, y, width, extra] = numbersOf(text) ?? [];
    if (
      x === undefined ||
      y === undefined ||
      !(width !== undefined && width > 0) ||
      extra !== undefined
    ) {
      return yield* invalid(`\`data-${name}\` is three numbers: x, y and a width above 0.`);
    }
    anchors[name] = { x, y, width };
  }

  const gradients: Array<BotGradient> = [];
  const gradientIds = new Map<string, number>();
  const layers: Array<
    { -readonly [K in keyof BotDrawingLayer]: BotDrawingLayer[K] } & {
      shapes: Array<BotShape>;
    }
  > = [];
  const base = yield* readStyle(
    root,
    { fill: "#000000", stroke: "none", width: 1, opacity: 1, matrix: IDENTITY },
    gradientIds,
  );
  const open: Array<{ readonly name: string; readonly style: Style; readonly special: boolean }> = [
    { name: "svg", style: base, special: false },
  ];
  let special: (typeof layers)[number] | null = null;
  let gradient: { readonly tag: Tag; readonly stops: Array<Tag> } | null = null;
  let shapes = 0;

  for (const tag of tags) {
    const parent = open.at(-1);
    if (parent === undefined) return yield* invalid("Nothing may follow `</svg>`.");
    if (tag.closes) {
      if (parent.name !== tag.name) {
        return yield* invalid(`</${tag.name}> closes <${parent.name}>.`);
      }
      open.pop();
      if (parent.special) special = null;
      if (gradient !== null && gradient.tag.name === tag.name) {
        const id = gradient.tag.attributes.get("id");
        if (id === undefined) return yield* invalid("A gradient needs an `id`.");
        gradientIds.set(id, gradients.length);
        gradients.push(yield* readGradient(gradient.tag, gradient.stops));
        gradient = null;
      }
      continue;
    }
    if (tag.name === "svg") return yield* invalid("Only one <svg> is allowed.");
    if (tag.name === "stop") {
      if (gradient === null) return yield* invalid("<stop> belongs inside a gradient.");
      gradient.stops.push(tag);
    } else if (gradient !== null) {
      return yield* invalid("A gradient holds only <stop> elements.");
    } else if (tag.name === "linearGradient" || tag.name === "radialGradient") {
      if (tag.selfCloses) return yield* invalid("A gradient needs <stop> elements.");
      gradient = { tag, stops: [] };
    }

    const drawn = tag.name === "defs" || tag.name.endsWith("Gradient") || tag.name === "stop";
    const style = drawn ? parent.style : yield* readStyle(tag, parent.style, gradientIds);
    let startsLayer = false;
    if (tag.name === "g") {
      const moves = tag.attributes.get("data-moves");
      const when = tag.attributes.get("data-when");
      if (moves !== undefined || when !== undefined) {
        if (special !== null) {
          return yield* invalid("A group with `data-moves` or `data-when` may not hold another.");
        }
        if (moves !== undefined && moves !== "wave" && moves !== "fold") {
          return yield* invalid('`data-moves` is "wave" or "fold".');
        }
        if (when !== undefined && when !== "open" && when !== "happy") {
          return yield* invalid('`data-when` is "open" or "happy".');
        }
        const pivotText = tag.attributes.get("data-pivot");
        const [x, y] = pivotText === undefined ? [] : (numbersOf(pivotText) ?? []);
        if (moves !== undefined && (x === undefined || y === undefined)) {
          return yield* invalid(
            'A group that moves needs `data-pivot="x y"`, where it is attached.',
          );
        }
        startsLayer = true;
        special = {
          ...(moves === undefined ? {} : { moves }),
          ...(when === undefined ? {} : { when }),
          ...(x === undefined || y === undefined ? {} : { pivot: { x, y } }),
          shapes: [],
        };
        layers.push(special);
      }
    } else if (!drawn) {
      const d = shapePath(tag);
      if (d === null) {
        return yield* invalid(
          `A <${tag.name}> cannot be drawn. Check its path data, sizes and points.`,
        );
      }
      shapes += 1;
      if (shapes > MAX_SHAPES) return yield* invalid(`Use at most ${MAX_SHAPES} shapes.`);
      const shape: BotShape = {
        d,
        ...(style.fill === "none" ? {} : { fill: style.fill }),
        ...(style.stroke === "none" ? {} : { stroke: style.stroke, width: round(style.width) }),
        ...(style.opacity === 1 ? {} : { opacity: round(style.opacity) }),
        ...(style.matrix.every((value, index) => value === IDENTITY[index])
          ? {}
          : { matrix: style.matrix.map((value) => Math.round(value * 1e4) / 1e4) }),
      };
      const last = layers.at(-1);
      if (special !== null) special.shapes.push(shape);
      else if (last !== undefined && last.moves === undefined && last.when === undefined) {
        last.shapes.push(shape);
      } else layers.push({ shapes: [shape] });
    }
    if (!tag.selfCloses) {
      if (open.length >= MAX_DEPTH) return yield* invalid("Groups are nested too deeply.");
      open.push({ name: tag.name, style, special: startsLayer });
    } else if (startsLayer) special = null;
  }
  if (open.length > 0) return yield* invalid(`<${open.at(-1)!.name}> is never closed.`);
  if (shapes === 0) return yield* invalid("The drawing is empty.");

  const has = (when: "open" | "happy") => layers.some((layer) => layer.when === when);
  if (kind === "character") {
    const { eyes } = anchors;
    if (eyes === undefined) {
      return yield* invalid(
        'A character needs `data-eyes="x y width"`: the point between its eyes and the distance between them.',
      );
    }
    anchors.head ??= { x: eyes.x, y: Math.max(8, eyes.y - 36), width: 70 };
    anchors.neck ??= { x: eyes.x, y: Math.min(112, eyes.y + 32), width: 62 };
  } else if (kind === "face") {
    if (anchors.eyes === undefined || !has("open") || !has("happy")) {
      return yield* invalid(
        'A face needs `data-eyes="x y width"` and its eyes twice: in `<g data-when="open">` and in `<g data-when="happy">`.',
      );
    }
  } else if (Object.keys(anchors).length !== 1) {
    return yield* invalid(
      "An accessory needs exactly one of `data-head`, `data-eyes` or `data-neck`: where it sits in your drawing.",
    );
  }
  if (has("open") !== has("happy")) {
    return yield* invalid("Draw the eyes for both `open` and `happy`, or for neither.");
  }
  return {
    type: "drawing",
    gradients,
    layers: layers.filter((layer) => layer.shapes.length > 0),
    anchors,
  } satisfies BotDrawing;
});

const MOVE_HELP =
  'A reaction is JSON such as {"ms":700,"poses":[{"y":4,"scaleY":0.9},{"y":-12,"rotate":8}]}: 200 to 2000 ms and 1 to 10 poses. x and y are -40 to 40, rotate -720 to 720, scaleX and scaleY 0.3 to 1.7.';

const readMove = Effect.fnUntraced(function* (source: string) {
  const move = yield* decodeMove(source, { onExcessProperty: "error" }).pipe(
    Effect.mapError(() => invalid(MOVE_HELP)),
  );
  return { type: "move", ...move } satisfies BotMove;
});

/** What an agent wrote for one part, as data that is safe to store and draw. */
export const readBotArt = Effect.fn("BotArt.read")(function* (
  kind: BotPartKind,
  source: string,
): Effect.fn.Return<BotPart["art"], BotPartInvalidError> {
  if (kind !== "character" && kind !== "face" && kind !== "accessory") {
    return yield* readMove(source);
  }
  const drawing = yield* readDrawing(kind, source);
  // The schema is what clients check, so nothing is stored that one of them would refuse.
  if (Option.isNone(decodeDrawing(drawing)) || encodeDrawing(drawing).length > MAX_ART_BYTES) {
    return yield* invalid(
      "The drawing is too large or has a number out of range. Use fewer, simpler shapes.",
    );
  }
  return drawing;
});

const ascii = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

/** Whether a PNG or WebP plays on its own, which would keep every client repainting. */
function isAnimated(bytes: Uint8Array): boolean {
  if (ascii(bytes, 1, 4) !== "PNG") {
    return ascii(bytes, 12, 16) === "VP8X" && (bytes[20]! & 0x02) !== 0;
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const type = ascii(bytes, offset + 4, offset + 8);
    if (type === "acTL") return true;
    if (type === "IDAT") return false;
    offset += 12 + data.getUint32(offset);
  }
  return false;
}

/**
 * A picture character from a sheet on this machine. The server reads the file for the caller, so
 * check first that the caller may read files without asking.
 */
export const readBotPicture = Effect.fn("BotArt.readPicture")(function* (path: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const unreadable = () => invalid(`The picture ${path} cannot be read. Pass an absolute path.`);
  const info = yield* fileSystem.stat(path).pipe(Effect.mapError(unreadable));
  if (info.type !== "File") return yield* unreadable();
  if (Number(info.size) > BOT_PICTURE_MAX_BYTES) {
    return yield* invalid("The picture is over 10 MB. Save it as WebP.");
  }
  const picture = yield* fileSystem.readFile(path).pipe(Effect.mapError(unreadable));
  const size = readImageDimensions(picture);
  const isImage = ascii(picture, 1, 4) === "PNG" || ascii(picture, 8, 12) === "WEBP";
  const rows = ([9, 11] as const).find(
    (count) => size?.height === count * BOT_PICTURE_FRAME_HEIGHT,
  );
  if (!isImage || rows === undefined || size?.width !== BOT_PICTURE_WIDTH || isAnimated(picture)) {
    return yield* invalid(
      "A picture is a still PNG or WebP of 1536 by 1872 pixels: 9 rows of 8 frames, 192 by 208 each. 11 rows (2288 pixels) also work.",
    );
  }
  return { art: { type: "picture", rows } satisfies BotPicture, picture };
});
