// Hears a few fixed phrases in running audio, even under other sound. Port of sherpa-onnx's
// transducer keyword decoder (Apache-2.0) for its streaming zipformer keyword models.
import type { InferenceSession, Tensor, TypedTensor } from "onnxruntime-node";

import { makeMelStream, MELS } from "./melFeatures.ts";

const WINDOW_FRAMES = 45;
const SHIFT_FRAMES = 32;
const BLANK = 0;
const UNKNOWN = 2;
const BOOST = 2;
const MAX_PATHS = 4;
const MIN_TRAILING_BLANKS = 1;

export interface SpottedPhrase {
  /** Word pieces from the model's own `tokens.txt`. */
  readonly pieces: ReadonlyArray<string>;
  readonly name: string;
  /** Lowest average chance per piece that still counts. */
  readonly threshold: number;
}

interface Node {
  readonly next: Map<number, Node>;
  readonly depth: number;
  fail: Node;
  phrase?: SpottedPhrase;
}

interface Path {
  readonly last: readonly [number, number];
  readonly chances: ReadonlyArray<number>;
  readonly node: Node;
  readonly blanks: number;
  readonly score: number;
  readonly key: string;
}

type Runtime = typeof import("onnxruntime-node");

export async function makePhraseSpotter(input: {
  readonly runtime: Runtime;
  readonly encoderPath: string;
  readonly decoderPath: string;
  readonly joinerPath: string;
  /** Contents of the model's `tokens.txt`. */
  readonly tokens: string;
  readonly phrases: ReadonlyArray<SpottedPhrase>;
}) {
  const { runtime } = input;
  const options: InferenceSession.SessionOptions = { intraOpNumThreads: 1, interOpNumThreads: 1 };
  const [encoder, decoder, joiner] = await Promise.all(
    [input.encoderPath, input.decoderPath, input.joinerPath].map((path) =>
      runtime.InferenceSession.create(path, options),
    ) as [Promise<InferenceSession>, Promise<InferenceSession>, Promise<InferenceSession>],
  );
  const ids = new Map(
    input.tokens
      .trim()
      .split("\n")
      .map((line) => {
        const cut = line.lastIndexOf(" ");
        return [line.slice(0, cut), Number(line.slice(cut + 1))] as const;
      }),
  );

  const root = { next: new Map(), depth: 0 } as unknown as Node;
  root.fail = root;
  for (const phrase of input.phrases) {
    let node = root;
    for (const piece of phrase.pieces) {
      const id = ids.get(piece);
      if (id === undefined) throw new Error(`The name detector has no piece "${piece}".`);
      let next = node.next.get(id);
      if (next === undefined) {
        next = { next: new Map(), depth: node.depth + 1, fail: root };
        node.next.set(id, next);
      }
      node = next;
    }
    node.phrase = phrase;
  }
  const queue = [...root.next.values()];
  for (let node = queue.shift(); node !== undefined; node = queue.shift())
    for (const [id, child] of node.next) {
      let fail = node.fail;
      while (fail !== root && !fail.next.has(id)) fail = fail.fail;
      child.fail = fail.next.get(id) ?? root;
      queue.push(child);
    }

  /** Each step into a phrase earns a boost, which leaving it takes back. */
  const step = (from: Node, id: number): { readonly node: Node; readonly boost: number } => {
    let at = from;
    while (at !== root && !at.next.has(id)) at = at.fail;
    const node = at.next.get(id) ?? root;
    const depth = BOOST * (node.depth - from.depth);
    return { node, boost: node.phrase === undefined ? depth : depth + BOOST * node.depth };
  };

  const startPath: Path = {
    last: [-1, BLANK],
    chances: [],
    node: root,
    blanks: 0,
    score: 0,
    key: "",
  };
  const freshStates = (): Record<string, Tensor> =>
    Object.fromEntries(
      encoder.inputMetadata.slice(1).map((meta) => {
        if (!meta.isTensor) throw new Error("Unexpected name detector model.");
        const shape = meta.shape.map((size) => (typeof size === "number" ? size : 1));
        const size = shape.reduce((a, b) => a * b, 1);
        return [
          meta.name,
          meta.type === "int64"
            ? new runtime.Tensor("int64", new BigInt64Array(size), shape)
            : new runtime.Tensor("float32", new Float32Array(size), shape),
        ];
      }),
    );

  let states = freshStates();
  let paths: ReadonlyArray<Path> = [startPath];
  let frames: Float32Array[] = [];
  let takeIn = makeMelStream((frame) => frames.push(frame));

  const hearFrame = async (sound: Float32Array): Promise<SpottedPhrase | undefined> => {
    const count = paths.length;
    const context = new BigInt64Array(count * 2);
    const sounds = new Float32Array(count * sound.length);
    paths.forEach(({ last }, index) => {
      context[index * 2] = BigInt(last[0]);
      context[index * 2 + 1] = BigInt(last[1]);
      sounds.set(sound, index * sound.length);
    });
    const said = await decoder.run({
      [decoder.inputNames[0]!]: new runtime.Tensor("int64", context, [count, 2]),
    });
    const { [joiner.outputNames[0]!]: logits } = await joiner.run({
      [joiner.inputNames[0]!]: new runtime.Tensor("float32", sounds, [count, sound.length]),
      [joiner.inputNames[1]!]: said[decoder.outputNames[0]!]!,
    });
    const values = (logits as TypedTensor<"float32">).data;
    const vocabulary = values.length / count;
    const options: Array<{ path: Path; id: number; chance: number; score: number }> = [];
    paths.forEach((path, index) => {
      const row = values.subarray(index * vocabulary, (index + 1) * vocabulary);
      let top = -Infinity;
      for (const value of row) if (value > top) top = value;
      let sum = 0;
      for (const value of row) sum += Math.exp(value - top);
      const total = top + Math.log(sum);
      for (let id = 0; id < vocabulary; id++) {
        const chance = row[id]! - total;
        const score = path.score + chance;
        if (options.length < MAX_PATHS || score > options.at(-1)!.score) {
          if (options.length === MAX_PATHS) options.pop();
          const at = options.findIndex((option) => option.score < score);
          options.splice(at === -1 ? options.length : at, 0, { path, id, chance, score });
        }
      }
    });

    const merged = new Map<string, Path>();
    for (const { path, id, chance, score } of options) {
      let next: Path;
      if (id === BLANK || id === UNKNOWN) next = { ...path, blanks: path.blanks + 1, score };
      else {
        const { node, boost } = step(path.node, id);
        next =
          node === root
            ? { ...startPath, score: score + boost }
            : {
                last: [path.last[1], id],
                chances: [...path.chances, Math.exp(chance)].slice(-node.depth),
                node,
                blanks: 0,
                score: score + boost,
                key: `${path.key} ${id}`,
              };
      }
      const twin = merged.get(next.key);
      merged.set(
        next.key,
        twin === undefined
          ? next
          : {
              ...twin,
              score:
                Math.max(twin.score, next.score) +
                Math.log1p(Math.exp(-Math.abs(twin.score - next.score))),
            },
      );
    }
    paths = [...merged.values()];
    const best = paths.reduce((a, b) => (b.score > a.score ? b : a));
    const phrase = best.node.phrase;
    if (phrase === undefined || best.blanks <= MIN_TRAILING_BLANKS) return undefined;
    const average = best.chances.reduce((a, b) => a + b, 0) / best.chances.length;
    if (average < phrase.threshold) return undefined;
    paths = [startPath];
    return phrase;
  };

  return {
    /** The phrase that just ended, if one did. Call it with the audio in order. */
    async hear(samples: Float32Array): Promise<SpottedPhrase | undefined> {
      takeIn(samples);
      let found: SpottedPhrase | undefined;
      while (frames.length >= WINDOW_FRAMES) {
        const x = new Float32Array(WINDOW_FRAMES * MELS);
        for (let t = 0; t < WINDOW_FRAMES; t++) x.set(frames[t]!, t * MELS);
        frames = frames.slice(SHIFT_FRAMES);
        const out = await encoder.run({
          [encoder.inputNames[0]!]: new runtime.Tensor("float32", x, [1, WINDOW_FRAMES, MELS]),
          ...states,
        });
        states = Object.fromEntries(
          encoder.inputNames.slice(1).map((name) => [name, out[`new_${name}`]!]),
        );
        const sounds = out[encoder.outputNames[0]!] as TypedTensor<"float32">;
        const [, steps, size] = sounds.dims as [number, number, number];
        for (let t = 0; t < steps; t++)
          found = (await hearFrame(sounds.data.slice(t * size, (t + 1) * size))) ?? found;
      }
      return found;
    },
    reset() {
      states = freshStates();
      paths = [startPath];
      frames = [];
      takeIn = makeMelStream((frame) => frames.push(frame));
    },
  };
}
export type PhraseSpotter = Awaited<ReturnType<typeof makePhraseSpotter>>;
