// Kaldi-style log mel features at 16 kHz, which both voice models were trained on.
import { makeTransform } from "./fourier.ts";

const FFT = 512;
const WINDOW = 400;
const HOP = 160;
export const MELS = 80;

const melOf = (hertz: number) => 1127 * Math.log(1 + hertz / 700);
const poveyWindow = Float64Array.from(
  { length: WINDOW },
  (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1))) ** 0.85,
);
const transform = makeTransform(FFT);

function makeBank(highest: number) {
  const low = melOf(20);
  const step = (melOf(highest) - low) / (MELS + 1);
  return Array.from({ length: MELS }, (_, band) => {
    const left = low + band * step;
    const weights: Array<readonly [bin: number, weight: number]> = [];
    for (let bin = 0; bin < FFT / 2; bin++) {
      const at = melOf((bin * 16_000) / FFT);
      const weight =
        at <= left || at >= left + 2 * step
          ? 0
          : at <= left + step
            ? (at - left) / step
            : (left + 2 * step - at) / step;
      if (weight > 0) weights.push([bin, weight]);
    }
    return weights;
  });
}

function makeFrame(highest: number) {
  const bank = makeBank(highest);
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  return (sampleAt: (index: number) => number, out: Float32Array, offset: number) => {
    re.fill(0);
    im.fill(0);
    let mean = 0;
    for (let i = 0; i < WINDOW; i++) mean += re[i] = sampleAt(i);
    mean /= WINDOW;
    for (let i = 0; i < WINDOW; i++) re[i]! -= mean;
    for (let i = WINDOW - 1; i > 0; i--) re[i]! -= 0.97 * re[i - 1]!;
    re[0]! *= 0.03;
    for (let i = 0; i < WINDOW; i++) re[i]! *= poveyWindow[i]!;
    transform(re, im);
    for (let band = 0; band < MELS; band++) {
      let energy = 0;
      for (const [bin, weight] of bank[band]!)
        energy += weight * (re[bin]! * re[bin]! + im[bin]! * im[bin]!);
      out[offset + band] = Math.log(Math.max(energy, 1.1920929e-7));
    }
  };
}

const wholeFrame = makeFrame(8_000);

/** Features of one stretch of audio, with each band's average taken out. */
export function normalizedMels(samples: Float32Array) {
  const frames = Math.max(0, 1 + Math.floor((samples.length - WINDOW) / HOP));
  const features = new Float32Array(frames * MELS);
  const means = new Float64Array(MELS);
  for (let t = 0; t < frames; t++) {
    wholeFrame((i) => samples[t * HOP + i]!, features, t * MELS);
    for (let band = 0; band < MELS; band++) means[band]! += features[t * MELS + band]! / frames;
  }
  for (let i = 0; i < features.length; i++) features[i]! -= means[i % MELS]!;
  return { features, frames };
}

/** Features of endless audio, 10 ms apart, each centred on its own 10 ms. */
export function makeMelStream(push: (frame: Float32Array) => void) {
  const frameOf = makeFrame(7_600);
  const lead = WINDOW / 2 - HOP / 2;
  let held = new Float32Array(0);
  // Index, in the whole stream, of the first held sample.
  let heldFrom = 0;
  let next = 0;
  return (samples: Float32Array) => {
    const joined = new Float32Array(held.length + samples.length);
    joined.set(held);
    joined.set(samples, held.length);
    held = joined;
    for (;;) {
      const start = next * HOP - lead;
      if (start + WINDOW > heldFrom + held.length) break;
      const frame = new Float32Array(MELS);
      // Before the first sample, the audio is mirrored.
      frameOf((i) => held[(start + i < 0 ? -start - i - 1 : start + i) - heldFrom]!, frame, 0);
      push(frame);
      next += 1;
    }
    const drop = Math.max(0, next * HOP - lead) - heldFrom;
    if (next * HOP > lead && drop > 0) {
      held = held.slice(drop);
      heldFrom += drop;
    }
  };
}
