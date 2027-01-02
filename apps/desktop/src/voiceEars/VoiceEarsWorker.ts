// oxlint-disable effecttsgo/node-builtin-import -- This child process owns its pipes and files.
// oxlint-disable effecttsgo/global-timers -- Deadlines on a native child, in a process with no Effect runtime.
// Hears the microphone for voice mode. It runs in its own process so that listening never holds up
// the app, and so that everything ends with it. Sound is never written to disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import { FRAME_SAMPLES } from "./echoCancel.ts";
import { makeHoldListener } from "./holdListener.ts";
import { makeListener } from "./listener.ts";
import { listeningFiles } from "./listeningFiles.ts";
import { loadListeningModels } from "./listeningModels.ts";
import { voicePrintFrom } from "./speakerPrint.ts";
import {
  VOICE_PRINT_FILE,
  type VoiceEarsWorkerEvent,
  type VoiceEarsWorkerRequest,
  type VoiceEarsWorkerStart,
} from "./voiceEarsMessages.ts";

// Exit codes of `t3-apple-speech`.
const UNSUPPORTED_LOCALE = 2;
const UNAVAILABLE = 3;
const DEVICE_CHANGED = 4;
const MICROPHONE_DENIED = 5;
const MAC_SOUND_DENIED = 6;

const TRANSCRIBE_MS = 20_000;
/** macOS may have to fetch the language first. */
const PREPARE_MS = 10 * 60_000;
/** How often in a row the devices may change before the microphone has run at all. */
const MAX_QUICK_RESTARTS = 3;
/** A microphone that goes quiet on us sends nothing at all; a silent room still sends frames. */
const STALLED_MS = 5_000;

const FRAME_BYTES = 2 * FRAME_SAMPLES * Float32Array.BYTES_PER_ELEMENT;
// Much quieter and a voice over a video is still missed; silent and it sounds broken.
const DUCKED = 0.02;

const emit = (event: VoiceEarsWorkerEvent) => void process.send?.(event);
/** Says why, then ends. The promise never settles, since nothing may follow. */
const stop = (event: Extract<VoiceEarsWorkerEvent, { type: "stopped" }>): Promise<never> => {
  if (process.send === undefined) process.exit(0);
  process.send(event, () => process.exit(0));
  return new Promise(() => undefined);
};
const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const fail = (cause: unknown) =>
  void stop({ type: "stopped", reason: "failed", detail: messageOf(cause) });

const readJson = (path: string): Promise<unknown> =>
  NodeFSP.readFile(path, "utf8").then(
    (text) => JSON.parse(text) as unknown,
    () => undefined,
  );

/** One process that keeps the speech model in memory and answers in order. */
function makeTranscriber(helper: string, locale: string) {
  const child = NodeChildProcess.spawn(helper, ["listen", locale], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting: Array<(answer: { readonly value?: string; readonly error?: string }) => void> = [];
  const ready = new Promise<void>((resolve, reject) => {
    const late = setTimeout(
      () => reject(new Error("Speech recognition did not get ready.")),
      PREPARE_MS,
    );
    waiting.push(() => {
      clearTimeout(late);
      resolve();
    });
  });
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) =>
    waiting.shift()?.(JSON.parse(line)),
  );
  child.stdin.on("error", () => undefined);
  child.on("error", fail);
  child.on("exit", (code) => {
    void stop({
      type: "stopped",
      reason: code === UNSUPPORTED_LOCALE || code === UNAVAILABLE ? "unsupported" : "failed",
      detail: "Speech recognition stopped.",
    });
  });
  return {
    ready,
    transcribe: (samples: Float32Array) =>
      new Promise<string>((resolve, reject) => {
        const late = setTimeout(
          () => reject(new Error("Speech recognition took too long.")),
          TRANSCRIBE_MS,
        );
        waiting.push(({ value, error }) => {
          clearTimeout(late);
          if (value === undefined) reject(new Error(error ?? "Speech recognition failed."));
          else resolve(value);
        });
        const sound = Int16Array.from(samples, (sample) => sample * 32_767);
        child.stdin.write(`${Buffer.from(sound.buffer).toString("base64")}\n`);
      }),
  };
}

/** The microphone and the Mac's own sound while open, started again whenever a device changes. */
function makeEars(
  start: VoiceEarsWorkerStart,
  on: {
    readonly hear: (microphone: Float32Array, mac: Float32Array) => void;
    readonly devicesChanged: () => void;
  },
) {
  let ducked = false;
  let child:
    | NodeChildProcess.ChildProcessByStdio<
        import("node:stream").Writable,
        import("node:stream").Readable,
        import("node:stream").Readable
      >
    | undefined;
  let lastFrameAt: number | undefined;
  let quickRestarts = 0;
  setInterval(() => {
    if (child !== undefined && lastFrameAt !== undefined)
      if (performance.now() - lastFrameAt > STALLED_MS) fail("The microphone stopped.");
  }, STALLED_MS).unref();

  const tellDuck = () => child?.stdin.write(`duck ${ducked ? DUCKED : 1}\n`);
  const open = () => {
    if (child !== undefined) return;
    const opened = performance.now();
    const own = NodeChildProcess.spawn(start.helper, ["ears", String(start.appPid)], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    child = own;
    lastFrameAt = undefined;
    let pending: Buffer = Buffer.alloc(0);
    let trouble = "";
    own.stdin.on("error", () => undefined);
    own.stderr.on("data", (data: Buffer) => (trouble = (trouble + String(data)).slice(-500)));
    own.stdout.on("data", (data: Buffer) => {
      if (child !== own) return;
      lastFrameAt = performance.now();
      pending = pending.length === 0 ? data : Buffer.concat([pending, data]);
      while (pending.length >= FRAME_BYTES) {
        // Copied, because floats need an aligned start.
        const both = new Float32Array(new Uint8Array(pending.subarray(0, FRAME_BYTES)).buffer);
        pending = pending.subarray(FRAME_BYTES);
        on.hear(both.subarray(0, FRAME_SAMPLES), both.subarray(FRAME_SAMPLES));
      }
    });
    own.on("error", fail);
    own.on("exit", (code, signal) => {
      const denied =
        code === MICROPHONE_DENIED
          ? "microphone-denied"
          : code === MAC_SOUND_DENIED
            ? "mac-sound-denied"
            : undefined;
      // A button let go before macOS said no still has to hear about it.
      if (child !== own && denied === undefined) return;
      child = undefined;
      quickRestarts = performance.now() - opened > 300 ? 0 : quickRestarts + 1;
      // Devices change a few times in a row when a headset connects. Without end, one is broken.
      if (code === DEVICE_CHANGED && quickRestarts <= MAX_QUICK_RESTARTS) {
        on.devicesChanged();
        return open();
      }
      void stop({
        type: "stopped",
        reason: denied ?? "failed",
        detail: `The microphone helper ended (${signal ?? code}). ${trouble.trim()}`.trim(),
      });
    });
    if (ducked) tellDuck();
  };
  return {
    open,
    /** Ends the helper, which closes the microphone and gives other apps their sound back. */
    close() {
      const ending = child;
      child = undefined;
      ending?.stdin.end();
    },
    duck(next: boolean) {
      ducked = next;
      tellDuck();
    },
  };
}

// Compared with the page's clock, which starts at another moment.
const now = () => performance.timeOrigin + performance.now();
type Obey = (command: Exclude<VoiceEarsWorkerRequest, VoiceEarsWorkerStart>) => unknown;

async function listenWhileHeld(start: VoiceEarsWorkerStart): Promise<Obey> {
  const { transcribe, ready } = makeTranscriber(start.helper, start.locale);
  await ready;
  const ears = makeEars(start, {
    hear: (microphone, mac) => void listener.hear(microphone, mac),
    devicesChanged: () => listener.devicesChanged(),
  });
  const listener = makeHoldListener({
    transcribe,
    duck: ears.duck,
    emit,
    now,
    microphone: (open) => (open ? ears.open() : ears.close()),
  });
  emit({ type: "ready" });
  return (command) => (command.type === "hold" ? listener.hold(command.down) : undefined);
}

async function listen(start: VoiceEarsWorkerStart): Promise<Obey> {
  let shown = -1;
  const modelsPath = NodePath.join(start.directory, "models");
  const files = await listeningFiles(modelsPath, start.mode === "always", (share) => {
    const percent = Math.floor(share * 100);
    if (percent === shown) return;
    shown = percent;
    emit({ type: "fetching", share });
  }).catch((cause: unknown) =>
    stop({
      type: "stopped",
      reason: "fetch-failed",
      detail: messageOf(cause),
    }),
  );
  const printPath = NodePath.join(start.directory, VOICE_PRINT_FILE);
  const [models, print] = await Promise.all([
    // Here, so holding a button to talk never loads it.
    import("onnxruntime-node").then((onnxRuntime) =>
      loadListeningModels(onnxRuntime, files).catch(async (cause: unknown) => {
        // A damaged file would fail each time. Without it the next start fetches it again.
        await NodeFSP.rm(modelsPath, { recursive: true, force: true });
        throw cause;
      }),
    ),
    readJson(printPath).then(voicePrintFrom),
  ]);
  const { transcribe, ready } = makeTranscriber(start.helper, start.locale);
  await ready;

  const learn = start.learn || print === undefined;
  const ears = makeEars(start, {
    hear: (microphone, mac) => void listener.hear(microphone, mac),
    devicesChanged: () => listener.devicesChanged(),
  });
  const listener = makeListener(
    {
      ...models,
      transcribe,
      duck: ears.duck,
      emit,
      learned: (next) =>
        NodeFSP.writeFile(`${printPath}.new`, JSON.stringify(next), { mode: 0o600 }).then(() =>
          NodeFSP.rename(`${printPath}.new`, printPath),
        ),
      fail,
      now,
    },
    { print, learn },
  );
  ears.duck(listener.ducks());
  ears.open();
  if (learn) emit({ type: "learning", share: 0, again: false });
  emit({ type: "ready" });
  return (command) => {
    switch (command.type) {
      case "app-speaks":
        return listener.appSpeaks(command.on);
      case "wake":
        return listener.wake();
      case "sleep":
        return listener.sleep();
    }
  };
}

// Leaving closes the pipes of both helpers, which ends them and gives other apps their sound back.
process.once("disconnect", () => process.exit(0));
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

let obeying: Promise<Obey> | undefined;
process.on("message", (request: VoiceEarsWorkerRequest) => {
  if (request.type === "start") {
    obeying ??= request.mode === "hold" ? listenWhileHeld(request) : listen(request);
    obeying.catch(fail);
    return;
  }
  void obeying?.then((obey) => obey(request)).catch(fail);
});
