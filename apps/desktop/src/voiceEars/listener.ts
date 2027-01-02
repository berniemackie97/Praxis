// Decides what of all the sound in the room is the person talking to the app. Nothing leaves here
// unless it is their voice and they called first or opened a conversation.
import type { DesktopVoiceEarsEvent } from "@t3tools/contracts/ipc";

import { calledByName, soundsUnfinished, TURN_OFF, wordsAfterName } from "./calledByName.ts";
import { FRAME_MS, joined, makeSoundCleaner, type Frame } from "./cleanSound.ts";
import { averagePrint, likeness, type VoicePrint } from "./speakerPrint.ts";

const frames = (ms: number) => Math.round(ms / FRAME_MS);
/** Speech this much quieter than theirs is what is left of a turned-down video. */
const QUIET_SHARE = 0.16;
const SPEECH = 0.5;
const STILL_SPEECH = 0.4;
const PAUSE_MS = 500;
const UNFINISHED_PAUSE_MS = 1_500;
/** How alike a few words must be, which say less about a voice than a sentence does. */
const SHORT_LIKE = 0.27;
const LEARN_FRAMES = frames(18_000);
const LEARN_PART = frames(3_000);

/** The name detector sleeps in silence, and is given this much of what came before it woke. */
const NAME_LEAD = 12;
const NAME_REST = 30;
/** Further behind than this, old sound is dropped rather than answered late. */
const MAX_BEHIND = frames(3_000);

export interface ListenerParts {
  /** The chance a frame holds speech. */
  readonly speech: (frame: Float32Array) => Promise<number>;
  readonly print: (samples: Float32Array) => Promise<Float32Array>;
  /** Hears the name in any voice. Without it only a button opens a conversation. */
  readonly name?:
    | {
        readonly hear: (frame: Float32Array) => Promise<unknown>;
        readonly reset: () => void;
      }
    | undefined;
  readonly transcribe: (samples: Float32Array) => Promise<string>;
  /** Turns other apps down while a conversation is open. */
  readonly duck: (on: boolean) => void;
  readonly emit: (event: DesktopVoiceEarsEvent) => void;
  /** Their voice was learned anew. */
  readonly learned: (print: VoicePrint) => Promise<void>;
  readonly fail: (cause: unknown) => void;
  readonly now: () => number;
}

const loudnessAt = (parts: ReadonlyArray<Frame>, share: number) =>
  parts.map(({ loud }) => loud).sort((a, b) => a - b)[Math.floor(parts.length * share)] ?? 0;

/** One stretch of sound that may become something they said. */
interface Stretch {
  frames: Frame[];
  /** It is theirs, so the app is told and it ends in text. */
  theirs: boolean;
  voiced: number;
  quiet: number;
  /** Consecutive checks that heard someone else. */
  strange: number;
  theirsUntil: number;
  /** Short words are checked once, loosely. */
  checked: boolean;
  startedAt: number;
  endedAt: number;
  pauseMs: number;
  judged: boolean;
  /** Text worked out ahead, at the first short pause. */
  early: Promise<string> | undefined;
}

/** Sound over the app's own voice, while it is turned down to hear who it is. */
interface Interruption {
  since: number;
  lastLoud: number;
  loud: Frame[];
}

export function makeListener(
  parts: ListenerParts,
  setup: {
    readonly print: VoicePrint | undefined;
    readonly learn: boolean;
  },
) {
  const sound = makeSoundCleaner();
  let owner = setup.print;
  let learning: Frame[] | undefined = setup.learn ? [] : undefined;
  let settling = 0;

  let awake = false;
  let speaking = false;
  let ducked = false;

  let count = 0;
  let recent: Frame[] = [];
  let lead: Frame[] = [];
  let run = 0;
  let stretch: Stretch | undefined;
  let interruption: Interruption | undefined;
  /** How loud they usually are. */
  let theirLevel: number | undefined;
  /** The share of the app's own voice that is left after taking it out. */
  let leak = 0.5;
  /** How loud the app was in the microphone a moment ago, echoes included. */
  let appLoud = 0;
  let named = false;
  /** Where in the stretch the name ended. */
  let nameAt = 0;
  let nameRest = NAME_REST;
  let sinceName = 0;
  let voicedAfterName = 0;

  const duck = (on: boolean) => {
    if (on === ducked) return;
    ducked = on;
    parts.duck(on);
  };
  const like = async (part: ReadonlyArray<Frame>) =>
    owner === undefined ? 0 : likeness(owner.values, await parts.print(joined(part)));
  const learnLevel = (part: ReadonlyArray<Frame>) => {
    if (awake || theirLevel === undefined) theirLevel = loudnessAt(part, 0.8);
  };

  const wake = () => {
    if (awake) return;
    awake = true;
    duck(true);
    parts.emit({ type: "awake", awake });
  };
  const forget = (resume: boolean) => {
    stretch = undefined;
    interruption = undefined;
    lead = [];
    run = 0;
    named = false;
    if (resume) parts.emit({ type: "resume" });
  };
  const sleep = () => {
    if (!awake) return;
    awake = false;
    named = false;
    nameRest = NAME_REST;
    duck(learning !== undefined);
    parts.emit({ type: "awake", awake });
  };

  const newStretch = (from: Frame[]): Stretch => ({
    frames: from,
    theirs: false,
    voiced: run,
    quiet: 0,
    strange: 0,
    theirsUntil: from.length,
    checked: false,
    startedAt: 0,
    endedAt: 0,
    pauseMs: PAUSE_MS,
    judged: false,
    early: undefined,
  });
  /** From here on it is them talking. */
  const begin = (from: Frame[], options: { quiet?: number; short?: boolean }) => {
    const now = parts.now();
    stretch = {
      ...newStretch(from),
      voiced: stretch?.voiced ?? 0,
      theirs: true,
      quiet: options.quiet ?? 0,
      checked: options.short ?? false,
      startedAt: now - from.length * FRAME_MS,
      endedAt: now,
    };
    interruption = undefined;
    parts.emit({ type: "hearing" });
    return stretch;
  };

  const textOf = async (said: Stretch, part: ReadonlyArray<Frame>) => {
    if (owner !== undefined && !said.checked) {
      // After a call another voice may go on, so what follows the name is checked alone.
      const heard = named ? part.slice(nameAt, part.length - Math.max(0, said.quiet - 4)) : part;
      const isLong = heard.length > 47;
      const bar = isLong ? owner.pass * (awake ? 0.75 : 1) : SHORT_LIKE;
      if ((isLong || (named && heard.length >= 10)) && (await like(heard)) < bar) return "";
    }
    return (await parts.transcribe(joined(part))).trim();
  };

  const finish = async (said: Stretch, force: boolean) => {
    if (said.judged) return;
    said.judged = true;
    const words = (said.early ??= textOf(said, said.frames.slice()));
    const text = await words;
    // They went on talking while the text was worked out.
    if (stretch !== said || (!force && (!said.judged || said.early !== words))) return;
    if (!force && said.quiet * FRAME_MS < 300) return;
    let call = calledByName(text);
    if (named) {
      // Only the video went on after the name.
      call = voicedAfterName < 6 || text === "" ? "" : wordsAfterName(text);
    } else if (text === "") return forget(true);
    if (
      !force &&
      call !== "" &&
      soundsUnfinished(text) &&
      said.quiet * FRAME_MS < UNFINISHED_PAUSE_MS
    ) {
      said.judged = false;
      said.pauseMs = UNFINISHED_PAUSE_MS;
      parts.emit({ type: "waiting", text });
      return;
    }
    if (!awake && call === undefined && !TURN_OFF.test(text)) return forget(true);
    if (parts.name !== undefined && call !== undefined) wake();
    const { startedAt, endedAt } = said;
    forget(false);
    parts.emit({
      type: "heard",
      text: call ?? text,
      addressed: call !== undefined,
      called: call !== undefined,
      startedAt,
      endedAt,
    });
  };

  const learnFrame = async (frame: Frame, chance: number, heard: Frame[]) => {
    if (chance <= SPEECH) return;
    heard.push(frame);
    if (heard.length % 10 === 0)
      parts.emit({ type: "learning", share: heard.length / LEARN_FRAMES, again: false });
    if (heard.length < LEARN_FRAMES) return;
    const prints: Float32Array[] = [];
    for (let i = 0; i + LEARN_PART <= heard.length; i += LEARN_PART)
      prints.push(await parts.print(joined(heard.slice(i, i + LEARN_PART))));
    const alike = prints
      .map((print, i) => likeness(print, averagePrint(prints.filter((_, j) => j !== i))))
      .sort((a, b) => a - b);
    const middle = alike[alike.length >> 1]!;
    if (middle < 0.5 || alike[0]! < 0.3) {
      // More than one voice, or a poor microphone: this print would let anyone in.
      learning = [];
      parts.emit({ type: "learning", share: 0, again: true });
      return;
    }
    owner = {
      values: [...averagePrint(prints)],
      pass: Math.min(0.46, Math.max(0.38, middle * 0.58)),
    };
    learning = undefined;
    settling = 25;
    forget(false);
    duck(awake);
    await parts.learned(owner);
    parts.emit({ type: "learned" });
  };

  /**
   * They may be talking over the app. It is turned down as soon as something loud starts, and
   * what stays loud after that is checked to be them, which takes about a quarter of a second.
   */
  const overApp = async (maybe: Stretch, frame: Frame, chance: number): Promise<boolean> => {
    const usual = theirLevel ?? 0.02;
    const floor = 0.3 * usual;
    if (interruption === undefined) {
      const bar = Math.max(floor, Math.min(1.6 * leak * appLoud, usual));
      const latest = maybe.frames.slice(-3);
      if (chance > STILL_SPEECH && latest.every(({ loud }) => loud > bar)) {
        interruption = { since: 0, lastLoud: 0, loud: latest };
        parts.emit({ type: "hush" });
      }
      return false;
    }
    const over = interruption;
    const check = async () => {
      const heard = over.loud.slice(-28);
      const at = Math.max(0, maybe.frames.indexOf(heard[0]!));
      const around = maybe.frames.slice(
        Math.max(0, at - 4),
        maybe.frames.length - Math.max(0, over.since - over.lastLoud - 3),
      );
      const score = Math.max(await like(heard), around.length > 9 ? await like(around) : 0);
      return { score, from: Math.max(0, at - 8) };
    };
    over.since++;
    if (frame.loud > floor) {
      over.loud.push(frame);
      over.lastLoud = over.since;
      if (over.loud.length < 8 || over.loud.length % 2 !== 0) return false;
      const { score, from } = await check();
      if (score < 0.3) return false;
      learnLevel(over.loud);
      begin(maybe.frames.slice(from), {});
      return true;
    }
    if (over.since - over.lastLoud <= 9) return false;
    const { score, from } = over.loud.length >= 4 ? await check() : { score: 0, from: 0 };
    if (score >= 0.27) {
      learnLevel(over.loud);
      begin(maybe.frames.slice(from), { short: true, quiet: over.since - over.lastLoud });
      return true;
    }
    forget(true);
    return true;
  };

  /** Walks back from a stretch that is surely theirs to where they started. */
  const startOfTheirs = async (all: ReadonlyArray<Frame>) => {
    let from = Math.max(0, all.length - 57);
    while (from > 0 && (await like(all.slice(Math.max(0, from - 16), from + 16))) > 0.25)
      from = Math.max(0, from - 16);
    return from;
  };

  const judgeShort = async (maybe: Stretch) => {
    let said = maybe.frames.slice(0, maybe.frames.length - maybe.quiet + 4);
    let all = maybe.frames;
    let score = maybe.voiced >= 6 ? await like(said) : 0;
    if (awake && score < 0.33 && said.length > 40) {
      // A short answer right after the app's own voice: only the end is theirs.
      const end = said.slice(-32);
      const atEnd = await like(end);
      if (atEnd >= 0.33) {
        score = atEnd;
        said = end;
        all = all.slice(-(end.length + maybe.quiet));
      }
    }
    const isShort = maybe.voiced < 25;
    const bar = awake
      ? isShort
        ? SHORT_LIKE
        : 0.33
      : Math.min(owner?.pass ?? 1, isShort ? 0.36 : 0.4);
    if (score < bar) return forget(interruption !== undefined);
    learnLevel(said);
    void finish(begin(all, { short: true, quiet: maybe.quiet }), false);
  };

  const nameHeard = async (frame: Frame, chance: number): Promise<boolean> => {
    if (parts.name === undefined || owner === undefined) return false;
    const resting = nameRest >= NAME_REST;
    nameRest = chance > 0.2 ? 0 : nameRest + 1;
    if (nameRest >= NAME_REST) return false;
    if (!resting) return (await parts.name.hear(frame.samples)) !== undefined;
    parts.name.reset();
    let found: unknown;
    for (const { samples } of recent.slice(-NAME_LEAD - 1))
      found = (await parts.name.hear(samples)) ?? found;
    return found !== undefined;
  };

  const hearFrame = async (frame: Frame) => {
    let chance = await parts.speech(frame.samples);
    if (awake && theirLevel !== undefined && frame.loud < QUIET_SHARE * theirLevel) chance = 0;
    if (named && ++sinceName > 14 && chance > SPEECH) voicedAfterName++;
    appLoud = Math.max(frame.taken, 0.7 * appLoud);
    if (speaking && stretch?.theirs !== true && frame.taken > 0.005) {
      const left = frame.loud / appLoud;
      leak += (left > leak ? 0.08 : 0.04) * (Math.min(1, left) - leak);
    }
    recent.push(frame);
    if (recent.length > 47) recent.shift();
    if (learning !== undefined) return learnFrame(frame, chance, learning);
    if (settling > 0) {
      settling = chance > STILL_SPEECH ? 25 : settling - 1;
      return;
    }

    if (!awake && (await nameHeard(frame, chance)) && (await like(recent.slice(-40))) >= 0.26) {
      wake();
      if (stretch?.theirs !== true) begin(recent.slice(), {});
      named = true;
      nameAt = stretch!.frames.length;
      sinceName = voicedAfterName = 0;
      stretch!.quiet = 0;
    }

    if (stretch === undefined) {
      lead.push(frame);
      if (lead.length > 12) lead.shift();
      if (owner === undefined || (!awake && parts.name === undefined)) return;
      run = chance > SPEECH ? run + 1 : 0;
      if (run >= 4) stretch = newStretch(lead.slice());
      return;
    }

    const now = stretch;
    now.frames.push(frame);
    if (!now.theirs && (speaking || interruption !== undefined)) {
      if (await overApp(now, frame, chance)) return;
    }
    if (chance > STILL_SPEECH) {
      now.voiced++;
      now.quiet = 0;
      if (now.theirs) {
        now.endedAt = parts.now();
        now.judged = false;
        now.early = undefined;
        now.pauseMs = PAUSE_MS;
      }
    } else if (++now.quiet === 7 && now.theirs) {
      now.early = textOf(now, now.frames.slice());
      // Thrown away when they go on talking, and then nobody cares how it ended.
      now.early.catch(() => undefined);
    }

    if (now.quiet < 3 && now.voiced >= 25 && now.voiced % 8 === 0) {
      const score = await like(now.frames.slice(now.theirs ? -40 : -47));
      const pass = owner?.pass ?? 1;
      if (!now.theirs) {
        if (score >= pass * (awake ? 0.8 : 1)) {
          learnLevel(now.frames.slice(-40));
          begin(now.frames.slice(await startOfTheirs(now.frames)), {});
          return;
        }
      } else if (score >= pass * 0.5) {
        now.strange = 0;
        now.theirsUntil = now.frames.length;
      } else if (++now.strange >= 4) {
        // Someone else took over: keep only their part.
        now.frames = now.frames.slice(0, Math.max(20, now.theirsUntil - 12));
        now.early = undefined;
        void finish(now, true);
        return;
      }
    }
    if (!now.theirs) {
      if (now.quiet * FRAME_MS >= PAUSE_MS) await judgeShort(now);
      else if (now.frames.length > 190) now.frames.shift();
      return;
    }
    if (now.quiet * FRAME_MS >= now.pauseMs) void finish(now, false);
  };

  let queue = Promise.resolve();
  const inOrder = (work: () => Promise<void> | void) => {
    queue = queue.then(work).catch((cause: unknown) => {
      parts.fail(cause);
    });
    return queue;
  };

  ducked = learning !== undefined;
  let behind = 0;

  return {
    /** One frame of the microphone, and of what the Mac played at that moment. */
    hear(mic: Float32Array, mac: Float32Array) {
      const frame = sound.clean(mic, mac, {
        ducked,
        theirs: stretch?.theirs === true || learning !== undefined,
      });
      if (++count % 3 === 0 && (awake || learning !== undefined))
        parts.emit({ type: "level", level: frame.level });
      if (behind > MAX_BEHIND) return queue;
      behind += 1;
      return inOrder(() => {
        behind -= 1;
        return hearFrame(frame);
      });
    },
    /** The app's own voice started or stopped coming out of the speakers. */
    appSpeaks: (on: boolean) =>
      inOrder(() => {
        speaking = on;
      }),
    wake: () => inOrder(wake),
    sleep: () => inOrder(sleep),
    devicesChanged: sound.devicesChanged,
    /** Whether other apps should be turned down right now. */
    ducks: () => ducked,
  };
}
export type Listener = ReturnType<typeof makeListener>;
