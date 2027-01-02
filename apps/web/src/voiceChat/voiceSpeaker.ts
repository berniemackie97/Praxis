import type { Utterance, UtteranceEvents } from "@t3tools/client-runtime/voice-chat";
import type { VoiceChatReplyEvent } from "@t3tools/contracts/voiceChat";

type Audio = Extract<VoiceChatReplyEvent, { type: "audio" }>;

const HUSHED = 0.25;
/** Enough to start the next piece without a gap. */
const LEAD_SECONDS = 0.03;
const LEVEL_MS = 60;

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Plays replies piece by piece as they arrive, one at a time. */
export function makeVoiceSpeaker(onLevel: (level: number) => void) {
  let context: AudioContext | undefined;
  let current: { readonly stop: () => void } | undefined;

  // Pieces play at their own rate, as resampling each one alone would click between them.
  const contextFor = ({ encoding, rate }: Audio): AudioContext => {
    const wanted = encoding === "pcm16" ? rate : undefined;
    if (context !== undefined && (wanted === undefined || context.sampleRate === wanted))
      return context;
    void context?.close();
    context = new AudioContext(wanted === undefined ? {} : { sampleRate: wanted });
    return context;
  };
  const decode = async (output: AudioContext, { encoding, rate, data }: Audio) => {
    const bytes = bytesOf(data);
    if (encoding === "mp3") return output.decodeAudioData(bytes.buffer);
    const samples = new Int16Array(bytes.buffer, 0, bytes.byteLength >> 1);
    const buffer = output.createBuffer(1, Math.max(1, samples.length), rate);
    const channel = buffer.getChannelData(0);
    for (let at = 0; at < samples.length; at++) channel[at] = samples[at]! / 32_768;
    return buffer;
  };

  const utter = (events: UtteranceEvents): Utterance => {
    current?.stop();
    let output: AudioContext | undefined;
    let volume: GainNode | undefined;
    let meter: AnalyserNode | undefined;
    let levels: ReturnType<typeof setInterval> | undefined;
    /** Scheduled pieces that have not ended, by the sentence each belongs to. */
    const playing: { readonly index: number; readonly source: AudioBufferSourceNode }[] = [];
    let cursor = 0;
    let arriving = Promise.resolve();
    let waiting = 0;
    let complete = false;
    let over = false;
    let paused = false;
    let sentence = -1;

    const stop = () => {
      if (over) return;
      over = true;
      clearInterval(levels);
      for (const { source } of playing) {
        source.onended = null;
        source.disconnect();
        source.stop();
      }
      volume?.disconnect();
      if (current === self) current = undefined;
    };
    const self = { stop };
    current = self;
    const settle = () => {
      if (over || !complete || waiting > 0 || playing.length > 0) return;
      stop();
      events.onFinished();
    };
    const sounding = (index: number) => {
      if (index === sentence) return;
      sentence = index;
      events.onSentence(index);
    };
    const connect = (target: AudioContext) => {
      output = target;
      meter = target.createAnalyser();
      meter.fftSize = 512;
      volume = target.createGain();
      volume.connect(meter).connect(target.destination);
      const wave = new Float32Array(meter.fftSize);
      const heard = meter;
      levels = setInterval(() => {
        if (paused) return;
        heard.getFloatTimeDomainData(wave);
        onLevel(Math.sqrt(wave.reduce((sum, value) => sum + value * value, 0) / wave.length));
      }, LEVEL_MS);
    };
    const play = async (audio: Audio) => {
      if (output === undefined) connect(contextFor(audio));
      const target = output!;
      // Still held from the reply someone talked over, or held since before this one had sound.
      await (paused ? target.suspend() : target.resume());
      const buffer = await decode(target, audio);
      if (over) return;
      const source = target.createBufferSource();
      source.buffer = buffer;
      source.connect(volume!);
      const startsAt = Math.max(cursor, target.currentTime + LEAD_SECONDS);
      cursor = startsAt + buffer.duration;
      source.start(startsAt);
      source.onended = () => {
        playing.shift();
        const next = playing[0];
        if (next !== undefined) sounding(next.index);
        settle();
      };
      playing.push({ index: audio.index, source });
      if (playing.length === 1) sounding(audio.index);
    };
    const fade = (to: number) => {
      if (output !== undefined) volume?.gain.setTargetAtTime(to, output.currentTime, 0.02);
    };

    return {
      add: (audio) => {
        waiting += 1;
        arriving = arriving
          .then(() => (over ? undefined : play(audio)))
          // One bad piece is skipped; the words stay on screen.
          .catch((cause: unknown) => console.warn("A piece of speech could not be played", cause))
          .then(() => {
            waiting -= 1;
            settle();
          });
      },
      end: () => {
        complete = true;
        settle();
      },
      hush: () => fade(HUSHED),
      pause: () => {
        paused = true;
        void output?.suspend();
      },
      resume: () => {
        paused = false;
        void output?.resume();
        fade(1);
      },
      stop,
    };
  };

  return {
    utter,
    close: () => {
      current?.stop();
      void context?.close();
      context = undefined;
    },
  };
}
