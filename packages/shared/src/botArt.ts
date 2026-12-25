import type { BotDrawing, BotGradient, BotPaint, BotShape } from "@t3tools/contracts/botLooks";

/** Turns stored art into SVG source. Everything in it is a checked number, name or color. */

type Paint = (paint: BotPaint) => string;

export function botShapeMarkup(shapes: ReadonlyArray<BotShape>, paint: Paint): string {
  return shapes
    .map(({ d, fill, stroke, width, opacity, matrix }) => {
      const line =
        stroke === undefined
          ? ""
          : ` stroke="${paint(stroke)}" stroke-width="${width ?? 1}" stroke-linecap="round" stroke-linejoin="round"`;
      return `<path d="${d}" fill="${fill === undefined ? "none" : paint(fill)}"${line}${
        opacity === undefined ? "" : ` opacity="${opacity}"`
      }${matrix === undefined ? "" : ` transform="matrix(${matrix.join(" ")})"`}/>`;
    })
    .join("");
}

export function botGradientMarkup({ box, stops }: BotGradient, id: string, paint: Paint): string {
  const [name, keys] =
    box.length === 4
      ? (["linearGradient", ["x1", "y1", "x2", "y2"]] as const)
      : (["radialGradient", ["cx", "cy", "r"]] as const);
  const at = keys.map((key, index) => `${key}="${box[index]}"`).join(" ");
  const colors = stops
    .map(
      (stop) =>
        `<stop offset="${stop.at}" stop-color="${paint(stop.color)}"${
          stop.opacity === undefined ? "" : ` stop-opacity="${stop.opacity}"`
        }/>`,
    )
    .join("");
  return `<${name} id="${id}" gradientUnits="objectBoundingBox" ${at}>${colors}</${name}>`;
}

const PATH_STEP: Record<string, number> = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 };

/** The highest point shapes may reach. Curves count by their handles, so it is never too low. */
export function botShapesTop(shapes: ReadonlyArray<BotShape>): number {
  let top = Number.POSITIVE_INFINITY;
  for (const { d, stroke, width = 1, matrix: [, b, , e, , f] = [1, 0, 0, 1, 0, 0] } of shapes) {
    const edge = stroke === undefined ? 0 : (width / 2) * Math.hypot(b!, e!);
    const reach = (x: number, y: number) => {
      top = Math.min(top, b! * x + e! * y + f! - edge);
    };
    let [x, y, startX, startY] = [0, 0, 0, 0];
    for (const [, letter, text] of d.matchAll(/([a-z])([^a-z]*)/giu)) {
      const command = letter!.toUpperCase();
      if (command === "Z") {
        [x, y] = [startX, startY];
        continue;
      }
      const values = text!.trim().split(" ").map(Number);
      const step = PATH_STEP[command]!;
      for (let index = 0; index < values.length; index += step) {
        const part = values.slice(index, index + step);
        const [fromX, fromY] = letter === command ? [0, 0] : [x, y];
        if (command === "H") x = fromX + part[0]!;
        else if (command === "V") y = fromY + part[0]!;
        else {
          const first = command === "A" ? 5 : 0;
          const startedAt = y;
          for (let at = first; at < step; at += 2) {
            [x, y] = [fromX + part[at]!, fromY + part[at + 1]!];
            reach(x, y);
          }
          if (command === "A") reach(x, (startedAt + y) / 2 - part[1]!);
        }
        reach(x, y);
        if (command === "M" && index === 0) [startX, startY] = [x, y];
      }
    }
  }
  return top;
}

/** A drawing as the SVG an agent would write for it, so it can be edited and saved again. */
export function botDrawingSource({ gradients, layers, anchors }: BotDrawing): string {
  const paint: Paint = (value) =>
    value.startsWith("#")
      ? value
      : value.startsWith("grad:")
        ? `url(#g${value.slice(5)})`
        : `var(--${value})`;
  const anchor = (["eyes", "head", "neck"] as const)
    .flatMap((name) => {
      const point = anchors[name];
      return point === undefined ? [] : [` data-${name}="${point.x} ${point.y} ${point.width}"`];
    })
    .join("");
  const defs = gradients
    .map((gradient, index) => botGradientMarkup(gradient, `g${index}`, paint))
    .join("");
  const body = layers
    .map(({ moves, when, pivot, shapes }) => {
      const markup = botShapeMarkup(shapes, paint);
      if (moves === undefined && when === undefined) return markup;
      return `<g${moves === undefined ? "" : ` data-moves="${moves}"`}${
        pivot === undefined ? "" : ` data-pivot="${pivot.x} ${pivot.y}"`
      }${when === undefined ? "" : ` data-when="${when}"`}>${markup}</g>`;
    })
    .join("");
  return `<svg viewBox="0 0 120 120"${anchor}>${defs === "" ? "" : `<defs>${defs}</defs>`}${body}</svg>`;
}
