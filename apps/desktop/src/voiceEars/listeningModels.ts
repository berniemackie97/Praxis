import type { Tensor } from "onnxruntime-node";

import { FRAME_SAMPLES } from "./echoCancel.ts";
import type { ListenerParts } from "./listener.ts";
import { makePhraseSpotter } from "./phraseSpotter.ts";
import { makeSpeakerPrint } from "./speakerPrint.ts";

type Runtime = typeof import("onnxruntime-node");

export interface ListeningModelFiles {
  readonly speech: string;
  readonly print: string;
  /** Only for calling it by name. */
  readonly name?: {
    readonly encoder: string;
    readonly decoder: string;
    readonly joiner: string;
    /** Contents of the name detector's `tokens.txt`. */
    readonly tokens: string;
  };
}

// Spelled the ways the detector hears the name, in its own word pieces.
const CALLS = [
  "▁HE Y ▁P RA X IS",
  "▁HE Y ▁P RA X ES",
  "▁HE Y ▁P RA X US",
  "▁HE Y ▁B RA X IS",
  "▁HE Y ▁P R ACT IC E",
  "▁OKAY ▁P RA X IS",
].map((pieces) => ({ name: "call", pieces: pieces.split(" "), threshold: 0.08 }));

const CONTEXT = 64;
const STATE = [1, 1, 128] as const;

/** Silero's voice activity model, which keeps what it heard from one frame to the next. */
async function makeSpeechChance(runtime: Runtime, path: string): Promise<ListenerParts["speech"]> {
  const model = await runtime.InferenceSession.create(path, {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  });
  const empty = () => new runtime.Tensor("float32", new Float32Array(128), [...STATE]);
  let h: Tensor = empty();
  let c: Tensor = empty();
  let before = new Float32Array(CONTEXT);
  return async (frame) => {
    const input = new Float32Array(CONTEXT + FRAME_SAMPLES);
    input.set(before);
    input.set(frame, CONTEXT);
    before = input.slice(FRAME_SAMPLES);
    const out = await model.run({
      [model.inputNames[0]!]: new runtime.Tensor("float32", input, [1, input.length]),
      h,
      c,
    });
    const [chance, nextH, nextC] = model.outputNames.map((name) => out[name]!);
    h = nextH!;
    c = nextC!;
    return (chance!.data as Float32Array)[0]!;
  };
}

export async function loadListeningModels(
  runtime: Runtime,
  files: ListeningModelFiles,
): Promise<Pick<ListenerParts, "speech" | "print" | "name">> {
  const [speech, print, name] = await Promise.all([
    makeSpeechChance(runtime, files.speech),
    makeSpeakerPrint(runtime, files.print),
    files.name === undefined
      ? undefined
      : makePhraseSpotter({
          runtime,
          encoderPath: files.name.encoder,
          decoderPath: files.name.decoder,
          joinerPath: files.name.joiner,
          tokens: files.name.tokens,
          phrases: CALLS,
        }),
  ]);
  return { speech, print, name };
}
