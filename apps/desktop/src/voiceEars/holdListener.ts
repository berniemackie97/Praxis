// Listens only while a button is held, so it needs none of the models that tell voices apart.
import { joined, makeSoundCleaner, type Frame } from "./cleanSound.ts";
import type { ListenerParts } from "./listener.ts";

const MAX_FRAMES = 4_000;

export function makeHoldListener(
  parts: Pick<ListenerParts, "transcribe" | "duck" | "emit" | "now"> & {
    /** Opens or closes the microphone. */
    readonly microphone: (open: boolean) => void;
  },
) {
  const sound = makeSoundCleaner();
  let held: { readonly frames: Frame[]; startedAt: number } | undefined;
  let count = 0;
  /** Said in earlier holds, while the button was pressed again before the text was there. */
  let said: { readonly startedAt: number; readonly texts: string[] } | undefined;
  let transcribing = 0;

  const release = async () => {
    if (held === undefined) return;
    const { frames, startedAt } = held;
    held = undefined;
    parts.microphone(false);
    parts.duck(false);
    said ??= { startedAt, texts: [] };
    const { texts } = said;
    transcribing += 1;
    if (frames.length > 0) texts.push((await parts.transcribe(joined(frames))).trim());
    transcribing -= 1;
    if (held !== undefined || transcribing > 0) return;
    const text = texts.filter(Boolean).join(" ");
    const since = said.startedAt;
    said = undefined;
    if (text === "") return parts.emit({ type: "resume" });
    parts.emit({
      type: "heard",
      text,
      addressed: true,
      called: false,
      startedAt: since,
      endedAt: parts.now(),
    });
  };

  return {
    hear(mic: Float32Array, mac: Float32Array) {
      if (held === undefined) return;
      const frame = sound.clean(mic, mac, { ducked: true, theirs: true });
      if (held.frames.length === 0) {
        held.startedAt = parts.now();
        parts.emit({ type: "hearing" });
      }
      held.frames.push(frame);
      if (++count % 3 === 0) parts.emit({ type: "level", level: frame.level });
      if (held.frames.length >= MAX_FRAMES) return release();
    },
    hold(down: boolean) {
      if (!down) return release();
      if (held !== undefined) return;
      held = { frames: [], startedAt: 0 };
      parts.emit({ type: "hush" });
      parts.duck(true);
      parts.microphone(true);
    },
    devicesChanged: sound.devicesChanged,
  };
}
