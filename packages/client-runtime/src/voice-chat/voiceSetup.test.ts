import { describe, expect, it } from "vite-plus/test";

import { nextVoiceSetupStep } from "./voiceSetup.ts";

const nothing = { microphone: false, macSound: false, knowsVoice: false };
const allowed = { microphone: true, macSound: true, knowsVoice: false };
const everything = { ...allowed, knowsVoice: true };
const first = { listening: "always", learn: false, basicsDone: false } as const;

describe("what voice mode asks for before it listens", () => {
  it("goes through every step the first time, and skips what is already allowed", () => {
    expect(nextVoiceSetupStep(nothing, first)).toBe("basics");
    expect(nextVoiceSetupStep(nothing, { ...first, basicsDone: true })).toBe("access");
    expect(nextVoiceSetupStep(allowed, { ...first, basicsDone: true })).toBe("voice");
    expect(nextVoiceSetupStep(everything, first)).toBeNull();
  });

  it("never listens without both permissions, and asks only for those when it knows the voice", () => {
    expect(nextVoiceSetupStep({ ...everything, macSound: false }, first)).toBe("access");
    expect(
      nextVoiceSetupStep({ ...allowed, microphone: false }, { ...first, listening: "hold" }),
    ).toBe("basics");
  });

  it("learns no voice for a button that is held, and learns a known one again when asked", () => {
    expect(nextVoiceSetupStep(allowed, { ...first, listening: "hold" })).toBeNull();
    expect(nextVoiceSetupStep(everything, { ...first, learn: true })).toBe("voice");
  });
});
