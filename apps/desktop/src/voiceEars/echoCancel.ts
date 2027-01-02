// Takes what the Mac is playing out of the microphone. Only linear filtering, which never chops the
// person's own voice: a partitioned frequency-domain Kalman filter, after Enzner and Vary (2006).
import { makeTransform } from "./fourier.ts";

export const FRAME_SAMPLES = 512;
const BLOCK = 256;
const BINS = BLOCK + 1;
const PARTS = 12;
// How fast the room may change, and how boldly the filter follows.
const MEMORY = 0.9995 ** 2;
const STEP = 0.7;
const DOUBT = 10;

function makeFilter() {
  const transform = makeTransform(2 * BLOCK);
  const parts = () => Array.from({ length: PARTS }, () => new Float64Array(BINS));
  const [refRe, refIm, roomRe, roomIm] = [parts(), parts(), parts(), parts()];
  const doubt = parts().map((part) => part.fill(DOUBT));
  const last = new Float64Array(BLOCK);
  const noise = new Float64Array(BINS);
  const re = new Float64Array(2 * BLOCK);
  const im = new Float64Array(2 * BLOCK);
  const mirror = () => {
    for (let k = 1; k < BLOCK; k++) {
      re[2 * BLOCK - k] = re[k]!;
      im[2 * BLOCK - k] = -im[k]!;
    }
  };

  return (mic: Float32Array, ref: Float32Array, learn: boolean): Float32Array => {
    refRe.unshift(refRe.pop()!);
    refIm.unshift(refIm.pop()!);
    im.fill(0);
    re.set(last);
    re.set(ref, BLOCK);
    last.set(ref);
    transform(re, im);
    refRe[0]!.set(re.subarray(0, BINS));
    refIm[0]!.set(im.subarray(0, BINS));

    re.fill(0);
    im.fill(0);
    for (let p = 0; p < PARTS; p++)
      for (let k = 0; k < BINS; k++) {
        re[k]! += roomRe[p]![k]! * refRe[p]![k]! - roomIm[p]![k]! * refIm[p]![k]!;
        im[k]! += roomRe[p]![k]! * refIm[p]![k]! + roomIm[p]![k]! * refRe[p]![k]!;
      }
    mirror();
    transform(re, im, true);
    const left = new Float32Array(BLOCK);
    let before = 0;
    let after = 0;
    for (let i = 0; i < BLOCK; i++) {
      left[i] = mic[i]! - re[i + BLOCK]!;
      before += mic[i]! ** 2;
      after += left[i]! ** 2;
    }
    // While it still knows little of the room it may only make things louder.
    const cleaned = after > 1.5 * before ? Float32Array.from(mic) : left;
    if (!learn) return cleaned;

    re.fill(0);
    im.fill(0);
    re.set(left, BLOCK);
    transform(re, im);
    const errorRe = re.slice(0, BINS);
    const errorIm = im.slice(0, BINS);
    const gain = new Float64Array(BINS);
    for (let p = 0; p < PARTS; p++)
      for (let k = 0; k < BINS; k++)
        gain[k]! += doubt[p]![k]! * (refRe[p]![k]! ** 2 + refIm[p]![k]! ** 2);
    for (let k = 0; k < BINS; k++) {
      noise[k] = 0.8 * noise[k]! + 0.2 * (errorRe[k]! ** 2 + errorIm[k]! ** 2);
      gain[k] = 1 / (gain[k]! + noise[k]! + 1e-9);
    }
    for (let p = 0; p < PARTS; p++) {
      const [hr, hi, d, xr, xi] = [roomRe[p]!, roomIm[p]!, doubt[p]!, refRe[p]!, refIm[p]!];
      for (let k = 0; k < BINS; k++) {
        const step = STEP * d[k]! * gain[k]!;
        const x = xr[k]!;
        const y = xi[k]!;
        hr[k]! += step * (x * errorRe[k]! + y * errorIm[k]!);
        hi[k]! += step * (x * errorIm[k]! - y * errorRe[k]!);
        d[k] =
          MEMORY * (1 - 0.5 * step * (x * x + y * y)) * d[k]! +
          (1 - MEMORY) * (hr[k]! ** 2 + hi[k]! ** 2) +
          1e-10;
      }
      // Each part covers one block of the room's echo, and nothing past it.
      re.set(hr);
      im.set(hi);
      mirror();
      transform(re, im, true);
      re.fill(0, BLOCK);
      im.fill(0);
      transform(re, im);
      hr.set(re.subarray(0, BINS));
      hi.set(im.subarray(0, BINS));
    }
    return cleaned;
  };
}

const SPAN = 32_768;
const transformSpan = makeTransform(SPAN);
// The filter expects the echo a little after its reference.
const LEAD = 128;
const MIN_SHARPNESS = 9;
const MEASURE_EVERY = 32;
/** A known gap only changes with the devices, so it is checked now and then. */
const RECHECK_EVERY = 320;
/** Every echo the filter can know of has died away. */
const SILENT_FRAMES = Math.ceil((PARTS * BLOCK + 6400) / FRAME_SAMPLES) + 1;

/**
 * Speakers and microphone are never lined up exactly, and the gap differs per device. It measures
 * that gap while the Mac plays something, then lines the two up so the filter can work.
 */
export function makeEchoCanceller() {
  let lag: number | undefined;
  let filter = makeFilter();
  const micRing = new Float32Array(SPAN);
  const refRing = new Float32Array(SPAN);
  let at = 0;
  let loudFrames = 0;
  let silentFrames = 0;
  const crossRe = new Float64Array(SPAN);
  const crossIm = new Float64Array(SPAN);
  let candidate: number | undefined;
  let agreed = 0;
  let taken = 0;

  const measure = () => {
    const [mr, mi, rr, ri] = Array.from({ length: 4 }, () => new Float64Array(SPAN)) as [
      Float64Array,
      Float64Array,
      Float64Array,
      Float64Array,
    ];
    for (let i = 0; i < SPAN / 2; i++) {
      const weight = Math.sin((Math.PI * i) / (SPAN / 2));
      const k = (at + SPAN / 2 + i) % SPAN;
      mr[i] = micRing[k]! * weight;
      rr[i] = refRing[k]! * weight;
    }
    transformSpan(mr, mi);
    transformSpan(rr, ri);
    for (let k = 0; k < SPAN; k++) {
      const hertz = Math.min(k, SPAN - k) * (16_000 / SPAN);
      if (hertz < 200 || hertz > 5000) {
        crossRe[k] = crossIm[k] = 0;
        continue;
      }
      const x = mr[k]! * rr[k]! + mi[k]! * ri[k]!;
      const y = mi[k]! * rr[k]! - mr[k]! * ri[k]!;
      const size = Math.hypot(x, y) + 1e-9;
      crossRe[k] = 0.7 * crossRe[k]! + x / size;
      crossIm[k] = 0.7 * crossIm[k]! + y / size;
    }
    const match = crossRe.slice();
    transformSpan(
      match,
      crossIm.map((value) => -value),
    );
    let best = 0;
    let bestLag = 0;
    let energy = 0;
    let count = 0;
    for (let l = -4000; l <= 6400; l++) {
      const value = match[(l + SPAN) % SPAN]!;
      energy += value * value;
      count++;
      if (value > best) {
        best = value;
        bestLag = l;
      }
    }
    if (best / Math.sqrt(energy / count) < MIN_SHARPNESS) return;
    agreed = candidate !== undefined && Math.abs(candidate - bestLag) < 24 ? agreed + 1 : 0;
    candidate = bestLag;
    if (agreed < (lag === undefined ? 1 : 3)) return;
    if (lag !== undefined && Math.abs(lag - bestLag) <= 64) return;
    lag = bestLag;
    filter = makeFilter();
  };

  const delayed = (ring: Float32Array, by: number) => {
    const out = new Float32Array(FRAME_SAMPLES);
    for (let i = 0; i < FRAME_SAMPLES; i++)
      out[i] = ring[(at - FRAME_SAMPLES - by + i + 2 * SPAN) % SPAN]!;
    return out;
  };

  return {
    /** How loud the sound was that the last frame had taken out of it. */
    taken: () => taken,
    /** One frame of the microphone without the Mac in it. */
    process(mic: Float32Array, ref: Float32Array, learn: boolean): Float32Array {
      let energy = 0;
      for (let i = 0; i < FRAME_SAMPLES; i++) {
        micRing[at + i] = mic[i]!;
        refRing[at + i] = ref[i]!;
        energy += ref[i]! ** 2;
      }
      at = (at + FRAME_SAMPLES) % SPAN;
      if (
        energy / FRAME_SAMPLES > 1e-6 &&
        ++loudFrames >= (lag === undefined ? MEASURE_EVERY : RECHECK_EVERY)
      ) {
        loudFrames = 0;
        measure();
      }
      const shift = (lag ?? LEAD) - LEAD;
      const m = delayed(micRing, Math.max(0, -shift));
      silentFrames = energy / FRAME_SAMPLES < 1e-9 ? silentFrames + 1 : 0;
      if (silentFrames > SILENT_FRAMES) {
        taken = 0;
        return m;
      }
      const r = delayed(refRing, Math.max(0, shift));
      const out = new Float32Array(FRAME_SAMPLES);
      for (let i = 0; i < FRAME_SAMPLES; i += BLOCK)
        out.set(filter(m.subarray(i, i + BLOCK), r.subarray(i, i + BLOCK), learn), i);
      let removed = 0;
      for (let i = 0; i < FRAME_SAMPLES; i++) removed += (m[i]! - out[i]!) ** 2;
      taken = Math.sqrt(removed / FRAME_SAMPLES);
      return out;
    },
  };
}
