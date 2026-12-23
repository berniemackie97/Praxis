import { describe, expect, it } from "@effect/vitest";
import { botDrawingSource } from "@t3tools/shared/botArt";
import * as Effect from "effect/Effect";

import { readBotArt } from "./botArt.ts";
import { BOT_DRAWING_GUIDE } from "./botDrawingGuide.ts";

const svg = (body: string, attributes = 'data-head="60 30 60"') =>
  `<svg viewBox="0 0 120 120" ${attributes}>${body}</svg>`;

describe("reading a bot part", () => {
  it.effect("reads what the guide shows, and gives it back in a form that reads the same", () =>
    Effect.gen(function* () {
      const [character, accessory] = BOT_DRAWING_GUIDE.match(/^<svg .*<\/svg>$/gmu) ?? [];
      const drawings = [
        yield* readBotArt("character", character!),
        yield* readBotArt("accessory", accessory!),
        // Nested transforms and every shape survive the trip too.
        yield* readBotArt(
          "accessory",
          svg(
            '<g transform="translate(4 5) rotate(10 60 60)" opacity=".5"><rect x="1" y="2" width="30" height="20" rx="4" fill="#fff"/><ellipse cx="9" cy="9" rx="3" ry="4" transform="scale(2)"/></g><line x1="1" y1="1" x2="9" y2="9" stroke="var(--cap, #f00)" stroke-width="2"/>',
          ),
        ),
      ];
      expect(drawings[0]).toMatchObject({
        type: "drawing",
        anchors: { eyes: { x: 60, y: 66, width: 29 } },
        layers: [{ moves: "wave" }, {}, { when: "open" }, { when: "happy" }],
      });
      for (const [index, drawing] of drawings.entries()) {
        if (drawing.type !== "drawing") throw new Error("Expected a drawing.");
        const again = yield* readBotArt(
          index === 0 ? "character" : "accessory",
          botDrawingSource(drawing),
        );
        expect(again).toEqual(drawing);
      }
      const move = /\{"ms":.*?\]\}/u.exec(BOT_DRAWING_GUIDE)![0];
      expect(yield* readBotArt("tap", move)).toMatchObject({ type: "move", ms: 700 });
    }),
  );

  it.effect("refuses anything that could run, load or keep moving", () =>
    Effect.gen(function* () {
      const path = '<path d="M1 1L9 9Z"/>';
      const refused = [
        svg("<script>alert(1)</script>"),
        svg('<image href="https://example.com/a.png"/>'),
        svg('<use href="#a"/>'),
        svg("<foreignObject><p>hi</p></foreignObject>"),
        svg('<animate attributeName="x" repeatCount="indefinite"/>'),
        svg('<path d="M1 1L9 9Z" onclick="alert(1)"/>'),
        svg('<path d="M1 1L9 9Z" style="fill:url(https://example.com)"/>'),
        svg('<path d="M1 1L9 9Z" fill="url(https://example.com/a#b)"/>'),
        svg('<path d="M1 1L9 9Z" fill="#fff&quot; onload=&quot;alert(1)"/>'),
        svg('<path d="M1 1L9 9Z&quot;/><script/>"/>'),
        `<!DOCTYPE svg [<!ENTITY a "b">]>${svg(path)}`,
        `${svg(path)}<script/>`,
        // Malformed art that a native SVG view would throw on.
        svg('<path d="M1 1L9"/>'),
        svg('<path d="L9 9"/>'),
        svg('<path d="M1 1e999"/>'),
        svg('<circle cx="1" cy="1" r="NaN"/>'),
        svg("<g>".repeat(50) + path + "</g>".repeat(50)),
        svg(path.repeat(200)),
        svg(path, 'data-head="60 30 0"'),
        svg(path, ""),
        "",
      ];
      for (const source of refused) {
        const error = yield* readBotArt("accessory", source).pipe(Effect.flip);
        expect(error._tag, source).toBe("BotPartInvalidError");
      }
      for (const source of ['{"ms":60000,"poses":[{}]}', '{"ms":700,"poses":[]}', "[]", "{"]) {
        expect((yield* readBotArt("tap", source).pipe(Effect.flip))._tag).toBe(
          "BotPartInvalidError",
        );
      }
    }),
  );
});
