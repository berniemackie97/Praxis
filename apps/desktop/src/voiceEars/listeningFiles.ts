// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Runs in the listening worker, outside Effect.
// The models that tell speech from noise, whose voice it is and whether the name was called.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import type { ListeningModelFiles } from "./listeningModels.ts";

interface Download {
  readonly url: string;
  readonly size: number;
  readonly sha256: string;
}

// Silero VAD 6, MIT.
const SPEECH: Download = {
  url: "https://raw.githubusercontent.com/SYSTRAN/faster-whisper/v1.2.1/faster_whisper/assets/silero_vad_v6.onnx",
  size: 1_245_151,
  sha256: "4cbf549b8326f60f80f2536d9eefeb450a9abe83365a098031c89719f1be17d2",
};
// 3D-Speaker CAM++, Apache-2.0.
const PRINT: Download = {
  url: "https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/7829dca2f727a909e19d85983779c16db91a8f98/3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx",
  size: 29_596_979,
  sha256: "98daf9bcf1c8abf3db374fec4c27a5eda7c58705bb3f180d057b085a72a88bb5",
};
// icefall zipformer keyword model, Apache-2.0.
const NAME: Download = {
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2",
  size: 17_626_723,
  sha256: "f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a",
};
const NAME_FOLDER = "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01";
const NAME_PART = "epoch-12-avg-2-chunk-16-left-64";

const exists = (path: string) =>
  NodeFSP.access(path).then(
    () => true,
    () => false,
  );

async function download(file: Download, to: string, onBytes: (count: number) => void) {
  const response = await fetch(file.url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok || response.body === null)
    throw new Error(`The download server answered with HTTP ${response.status}.`);
  const hash = NodeCrypto.createHash("sha256");
  const handle = await NodeFSP.open(to, "w", 0o600);
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > file.size) break;
      hash.update(chunk);
      await handle.write(chunk);
      onBytes(chunk.byteLength);
    }
  } finally {
    await handle.close();
  }
  if (size !== file.size || hash.digest("hex") !== file.sha256)
    throw new Error("A downloaded listening model is damaged. Try again.");
}

/** Where the models are, fetching the missing ones first. */
export async function listeningFiles(
  directory: string,
  byName: boolean,
  onShare: (share: number) => void,
): Promise<ListeningModelFiles> {
  const speech = NodePath.join(directory, "silero_vad_v6.onnx");
  const print = NodePath.join(directory, "campplus_sv_en_voxceleb_16k.onnx");
  const name = NodePath.join(directory, NAME_FOLDER);
  const missing: Array<{ file: Download; path: string }> = [];
  for (const [file, path] of [
    [SPEECH, speech],
    [PRINT, print],
    ...(byName ? ([[NAME, name]] as const) : []),
  ] as const)
    if (!(await exists(path))) missing.push({ file, path });

  if (missing.length > 0) {
    await NodeFSP.mkdir(directory, { recursive: true });
    // Beside its final place, so a finished file appears whole or not at all.
    const temporary = await NodeFSP.mkdtemp(NodePath.join(directory, ".new-"));
    try {
      const total = missing.reduce((sum, { file }) => sum + file.size, 0);
      let done = 0;
      await Promise.all(
        missing.map(async ({ file, path }) => {
          const fresh = NodePath.join(temporary, NodePath.basename(new URL(file.url).pathname));
          await download(file, fresh, (count) => onShare((done += count) / total));
          if (file !== NAME) return NodeFSP.rename(fresh, path);
          await NodeUtil.promisify(NodeChildProcess.execFile)("/usr/bin/tar", [
            "-xjf",
            fresh,
            "-C",
            temporary,
          ]);
          await NodeFSP.rename(NodePath.join(temporary, NAME_FOLDER), path);
        }),
      );
    } finally {
      await NodeFSP.rm(temporary, { recursive: true, force: true });
    }
  }
  return {
    speech,
    print,
    ...(byName
      ? {
          name: {
            encoder: NodePath.join(name, `encoder-${NAME_PART}.int8.onnx`),
            decoder: NodePath.join(name, `decoder-${NAME_PART}.onnx`),
            joiner: NodePath.join(name, `joiner-${NAME_PART}.int8.onnx`),
            tokens: await NodeFSP.readFile(NodePath.join(name, "tokens.txt"), "utf8"),
          },
        }
      : {}),
  };
}
