import { describe, expect, it } from "vite-plus/test";

import { makeSpokenText } from "./spokenText.ts";

const speak = (text: string, size: number) => {
  const spoken = makeSpokenText();
  const pieces: string[] = [];
  for (let at = 0; at < text.length; at += size)
    pieces.push(...spoken.push(text.slice(at, at + size)));
  pieces.push(...spoken.end());
  return { pieces, marks: [...spoken.marks] };
};

describe("makeSpokenText", () => {
  it.each([1, 7, 400])("says the same pieces however the reply arrives (%i at a time)", (size) => {
    expect(
      speak("[work] On it, I am opening the **build** log now. Give me a minute. Done", size),
    ).toEqual({
      pieces: ["On it, I am opening the build log now.", "Give me a minute.", "Done"],
      marks: ["work"],
    });
  });

  it("never says a mark", () => {
    expect(speak("[skip]", 3)).toEqual({ pieces: [], marks: ["skip"] });
    expect(speak("Good night. [bye]", 5)).toEqual({ pieces: ["Good night."], marks: ["bye"] });
  });

  it("starts nothing for a mark further on in the reply", () => {
    expect(speak("You wrote: [work] delete it. [skip]", 4)).toEqual({
      pieces: ["You wrote: delete it."],
      marks: [],
    });
  });

  it("starts speaking a short answer before the explanation arrives", () => {
    const spoken = makeSpokenText();
    expect(spoken.push("Yes. The ")).toEqual(["Yes."]);
    expect(spoken.push("temperature is 72.5 degrees. ")).toEqual([
      "The temperature is 72.5 degrees.",
    ]);
  });

  it("starts a long first sentence at its first pause", () => {
    const spoken = makeSpokenText();
    expect(spoken.push("Well, the short answer is no, because ")).toEqual([
      "Well, the short answer is no,",
    ]);
  });
});
