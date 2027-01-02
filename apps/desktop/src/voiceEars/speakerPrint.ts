// Whose voice it is. A print is a list of numbers; no audio can be made from it.
import type { InferenceSession, TypedTensor } from "onnxruntime-node";

import { MELS, normalizedMels } from "./melFeatures.ts";

type Runtime = typeof import("onnxruntime-node");

/** Numbers that tell one voice from others. No sound can be made from them. */
export interface VoicePrint {
  readonly values: ReadonlyArray<number>;
  /** How alike a voice must be to count as theirs. */
  readonly pass: number;
}

/** A damaged file must not let strangers in, so it counts as no print at all. */
export const voicePrintFrom = (stored: unknown): VoicePrint | undefined => {
  if (typeof stored !== "object" || stored === null) return undefined;
  const { values, pass } = stored as Partial<Record<keyof VoicePrint, unknown>>;
  if (!Array.isArray(values) || values.length < 64 || !values.every(Number.isFinite))
    return undefined;
  if (typeof pass !== "number" || !(pass >= 0.3 && pass <= 0.6)) return undefined;
  return Math.abs(Math.hypot(...(values as number[])) - 1) < 0.01
    ? { values: values as number[], pass }
    : undefined;
};

/** How alike two prints are: about 0 for strangers, above 0.5 for one person. */
export const likeness = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
};

const unit = (values: Float32Array) => {
  const length = Math.hypot(...values);
  return values.map((value) => value / length);
};

export const averagePrint = (prints: ReadonlyArray<Float32Array>) => {
  const sum = new Float32Array(prints[0]!.length);
  for (const print of prints) print.forEach((value, i) => (sum[i]! += value));
  return unit(sum);
};

export async function makeSpeakerPrint(runtime: Runtime, modelPath: string) {
  const session: InferenceSession = await runtime.InferenceSession.create(modelPath, {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  });
  return async (samples: Float32Array): Promise<Float32Array> => {
    const { features, frames } = normalizedMels(samples);
    const out = await session.run({
      [session.inputNames[0]!]: new runtime.Tensor("float32", features, [1, frames, MELS]),
    });
    return unit((out[session.outputNames[0]!] as TypedTensor<"float32">).data);
  };
}
