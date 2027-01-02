// Makes the microphone easy to understand: without what the Mac plays, and at an even level.
import { FRAME_SAMPLES, makeEchoCanceller } from "./echoCancel.ts";

export const FRAME_MS = 32;

export interface Frame {
  readonly samples: Float32Array;
  /** Before it was brought to an even level. */
  readonly loud: number;
  /** How loud the Mac's own sound was in it, before that was taken out. */
  readonly taken: number;
  /** For showing how loud they are, 0 to 1. */
  readonly level: number;
}

export const joined = (parts: ReadonlyArray<Frame>) => {
  const out = new Float32Array(parts.length * FRAME_SAMPLES);
  parts.forEach(({ samples }, i) => out.set(samples, i * FRAME_SAMPLES));
  return out;
};

export function makeSoundCleaner() {
  let echo = makeEchoCanceller();
  let level = 0.02;
  let highPass = [0, 0] as [number, number];

  return {
    /** `ducked`: other apps are turned down. `theirs`: this is surely the person talking. */
    clean(
      mic: Float32Array,
      mac: Float32Array,
      { ducked, theirs }: { readonly ducked: boolean; readonly theirs: boolean },
    ): Frame {
      let played = 0;
      for (const value of mac) played += value * value;
      // With other apps turned down and the app silent, what is left teaches the filter nonsense.
      const clean = echo.process(mic, mac, !(ducked && played / FRAME_SAMPLES < 4e-4));
      const gain = Math.min(20, Math.max(1, 0.08 / level));
      const samples = new Float32Array(FRAME_SAMPLES);
      let energy = 0;
      let peak = 0;
      for (let i = 0; i < FRAME_SAMPLES; i++) {
        const value = clean[i]! - highPass[0] + 0.97 * highPass[1];
        highPass = [clean[i]!, value];
        energy += value * value;
        samples[i] = Math.max(-1, Math.min(1, value * gain));
        peak = Math.max(peak, Math.abs(samples[i]!));
      }
      const loud = Math.sqrt(energy / FRAME_SAMPLES);
      if (theirs) level = 0.97 * level + 0.03 * Math.max(0.004, loud);
      return { samples, loud, taken: echo.taken(), level: Math.min(1, peak * 2) };
    },
    /** Another microphone or speaker hears and plays with another delay. */
    devicesChanged() {
      echo = makeEchoCanceller();
    },
  };
}
