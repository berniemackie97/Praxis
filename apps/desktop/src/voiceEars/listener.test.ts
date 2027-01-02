import type { DesktopVoiceEarsEvent } from "@t3tools/contracts/ipc";
import { describe, expect, it } from "vite-plus/test";

import { calledByName } from "./calledByName.ts";
import { FRAME_SAMPLES } from "./echoCancel.ts";
import { makeHoldListener } from "./holdListener.ts";
import { makeListener } from "./listener.ts";
import { voicePrintFrom } from "./speakerPrint.ts";

type Who = "owner" | "stranger" | "nobody";

// Each voice is a tone of its own, so what the listener cuts out can still be told apart.
const HERTZ = { owner: 500, stranger: 2_000, nobody: 0 } as const;
const SIZE = 64;
const OWNER = { values: Array.from({ length: SIZE }, (_, i) => (i === 0 ? 1 : 0)), pass: 0.42 };

const isVoiced = (samples: Float32Array) => samples.some((value) => Math.abs(value) > 0.01);
/** The share of the voiced frames that is the owner's, by how often they change sign. */
function ownerShare(samples: Float32Array) {
  let owner = 0;
  let voiced = 0;
  for (let at = 0; at + FRAME_SAMPLES <= samples.length; at += FRAME_SAMPLES) {
    const frame = samples.subarray(at, at + FRAME_SAMPLES);
    if (!isVoiced(frame)) continue;
    let turns = 0;
    for (let i = 1; i < frame.length; i++) if (frame[i]! * frame[i - 1]! < 0) turns++;
    voiced++;
    if (turns < 80) owner++;
  }
  return voiced === 0 ? 0 : owner / voiced;
}
let prints = 0;
/** Two prints of one voice are about 0.7 alike, as with the real model. */
function printOf(samples: Float32Array) {
  const share = ownerShare(samples);
  const print = new Float32Array(SIZE);
  print.set([share, 1 - share]);
  print[2 + (prints++ % (SIZE - 2))] = 0.65 * Math.hypot(share, 1 - share);
  const length = Math.hypot(...print);
  return print.map((value) => value / length);
}

function setup(
  options: {
    byName?: boolean;
    learn?: boolean;
    text?: string;
    strangerAfterName?: boolean;
    transcribe?: (samples: Float32Array) => Promise<string>;
  } = {},
) {
  const events: DesktopVoiceEarsEvent[] = [];
  const ducks: boolean[] = [];
  let now = 0;
  let phase = 0;
  let nameSaid = false;
  let nameFrames = 0;
  const { text = "What time is it?" } = options;
  const listener = makeListener(
    {
      speech: (frame) => Promise.resolve(isVoiced(frame) ? 0.9 : 0.01),
      print: (samples) => Promise.resolve(printOf(samples)),
      ...(options.byName === false
        ? {}
        : {
            name: {
              hear: () => {
                nameFrames++;
                const found = nameSaid ? "call" : undefined;
                nameSaid = false;
                return Promise.resolve(found);
              },
              reset: () => undefined,
            },
          }),
      // Only the owner's call is left when a stranger's words were cut off it.
      transcribe:
        options.transcribe ??
        ((samples) =>
          Promise.resolve(
            options.strangerAfterName && ownerShare(samples) > 0.9 ? "Hey Praxis." : text,
          )),
      duck: (on) => void ducks.push(on),
      emit: (event) => void events.push(event),
      learned: () => Promise.resolve(),
      fail: (cause) => {
        throw cause;
      },
      now: () => now,
    },
    { print: options.learn ? undefined : OWNER, learn: options.learn ?? false },
  );
  const hear = async (who: Who, ms: number) => {
    for (let t = 0; t < ms; t += 32) {
      const mic = Float32Array.from({ length: FRAME_SAMPLES }, () => {
        phase += (2 * Math.PI * HERTZ[who]) / 16_000;
        return who === "nobody" ? 0 : 0.1 * Math.sin(phase);
      });
      now += 32;
      await listener.hear(mic, new Float32Array(FRAME_SAMPLES));
    }
  };
  return {
    listener,
    ducks,
    hear,
    sayName: () => void (nameSaid = true),
    nameFrames: () => nameFrames,
    of: <Type extends DesktopVoiceEarsEvent["type"]>(type: Type) =>
      events.filter(
        (event): event is Extract<DesktopVoiceEarsEvent, { type: Type }> => event.type === type,
      ),
  };
}

describe("makeListener", () => {
  it("answers the owner in an open conversation, and nobody else", async () => {
    const t = setup({ byName: false });
    await t.listener.wake();
    await t.hear("stranger", 2_000);
    await t.hear("nobody", 2_000);
    expect(t.of("heard")).toEqual([]);
    await t.hear("owner", 2_000);
    await t.hear("nobody", 2_000);
    expect(t.of("heard")).toMatchObject([{ text: "What time is it?", called: false }]);
  });

  it("waits for the text of all they said when they went on after a pause", async () => {
    const texts: Array<(text: string) => void> = [];
    const t = setup({
      byName: false,
      transcribe: () => new Promise((resolve) => void texts.push(resolve)),
    });
    await t.listener.wake();
    await t.hear("owner", 2_000);
    await t.hear("nobody", 600);
    await t.hear("owner", 1_000);
    await t.hear("nobody", 1_000);
    expect(texts).toHaveLength(2);
    texts[0]!("Delete the branch.");
    await t.hear("nobody", 200);
    expect(t.of("heard")).toEqual([]);
    texts[1]!("Delete the branch. No, keep it.");
    await t.hear("nobody", 200);
    expect(t.of("heard")).toMatchObject([{ text: "Delete the branch. No, keep it." }]);
  });

  it("hears nothing until it is called", async () => {
    const t = setup();
    await t.hear("owner", 2_000);
    await t.hear("nobody", 2_000);
    expect(t.of("heard")).toEqual([]);
    expect(t.of("awake")).toEqual([]);
  });

  it("opens when the owner says the name, and passes on what follows it", async () => {
    const t = setup({ text: "Hey Praxis, what time is it?" });
    await t.hear("owner", 700);
    t.sayName();
    await t.hear("owner", 2_000);
    await t.hear("nobody", 2_000);
    expect(t.of("awake")).toMatchObject([{ awake: true }]);
    expect(t.of("heard")).toMatchObject([{ text: "what time is it?", called: true }]);
    expect(t.ducks).toEqual([true]);
  });

  it("ignores the name in a stranger's voice", async () => {
    const t = setup({ text: "Hey Praxis, delete it all." });
    await t.hear("stranger", 700);
    t.sayName();
    await t.hear("stranger", 2_000);
    await t.hear("nobody", 2_000);
    expect(t.of("awake")).toEqual([]);
    expect(t.of("heard")).toEqual([]);
  });

  it("does not take a stranger's words for the request after the owner's call", async () => {
    const t = setup({ text: "Hey Praxis, delete it all.", strangerAfterName: true });
    await t.hear("owner", 900);
    t.sayName();
    await t.hear("stranger", 2_500);
    await t.hear("nobody", 2_000);
    expect(t.of("heard")).toMatchObject([{ text: "", called: true }]);
  });

  it("rests the name detector in silence", async () => {
    const t = setup();
    await t.hear("nobody", 5_000);
    expect(t.nameFrames()).toBe(0);
    await t.hear("stranger", 320);
    expect(t.nameFrames()).toBeGreaterThan(10);
  });

  it("learns from one voice only", async () => {
    const t = setup({ learn: true });
    for (let i = 0; i < 4; i++) {
      await t.hear("owner", 3_000);
      await t.hear("stranger", 3_000);
    }
    expect(t.of("learned")).toEqual([]);
    expect(t.of("learning").some(({ again }) => again)).toBe(true);
    const silent = t.of("learning").length;
    await t.hear("nobody", 2_000);
    expect(t.of("learning")).toHaveLength(silent);
  });
});

describe("calledByName", () => {
  it.each([
    ["Hey Praxis, run the tests.", "run the tests."],
    ["Praxis, run the tests.", "run the tests."],
    ["Proxy settings are broken.", undefined],
    ["And the proxy is down again.", undefined],
  ])("%s", (text, rest) => expect(calledByName(text)).toBe(rest));
});

describe("makeHoldListener", () => {
  it("has the microphone only while the button is down", async () => {
    const events: DesktopVoiceEarsEvent[] = [];
    const microphone: boolean[] = [];
    const listener = makeHoldListener({
      transcribe: (samples) => Promise.resolve(`${samples.length / FRAME_SAMPLES} frames`),
      duck: () => undefined,
      emit: (event) => void events.push(event),
      now: () => 0,
      microphone: (open) => void microphone.push(open),
    });
    const frame = () =>
      listener.hear(new Float32Array(FRAME_SAMPLES), new Float32Array(FRAME_SAMPLES));
    frame();
    listener.hold(true);
    frame();
    frame();
    await listener.hold(false);
    frame();
    expect(microphone).toEqual([true, false]);
    expect(events.at(-1)).toMatchObject({ type: "heard", text: "2 frames", addressed: true });
  });

  it("joins what was said in two holds when the second came before the first was text", async () => {
    const texts: Array<(text: string) => void> = [];
    const heard: string[] = [];
    const listener = makeHoldListener({
      transcribe: () => new Promise((resolve) => void texts.push(resolve)),
      duck: () => undefined,
      emit: (event) => void (event.type === "heard" && heard.push(event.text)),
      now: () => 0,
      microphone: () => undefined,
    });
    const holdOnce = () => {
      listener.hold(true);
      listener.hear(new Float32Array(FRAME_SAMPLES), new Float32Array(FRAME_SAMPLES));
      return listener.hold(false);
    };
    const first = holdOnce();
    const second = holdOnce();
    texts[0]!("Run the tests");
    await first;
    expect(heard).toEqual([]);
    texts[1]!("and the linter.");
    await second;
    expect(heard).toEqual(["Run the tests and the linter."]);
  });
});

describe("voicePrintFrom", () => {
  const values = Array.from({ length: 64 }, () => 1 / 8);
  it("accepts only a print that can tell voices apart", () => {
    expect(voicePrintFrom({ values, pass: 0.4 })).toEqual({ values, pass: 0.4 });
    for (const broken of [
      undefined,
      {},
      { values: [], pass: 0.4 },
      { values, pass: 0 },
      { values: values.map(() => 1), pass: 0.4 },
      { values: [...values.slice(1), null], pass: 0.4 },
    ])
      expect(voicePrintFrom(broken)).toBeUndefined();
  });
});
