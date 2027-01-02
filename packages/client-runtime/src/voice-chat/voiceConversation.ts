import type { DesktopVoiceEarsCommand, DesktopVoiceEarsEvent } from "@t3tools/contracts/ipc";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import {
  spokenMessageId,
  type VoiceChatClickReason,
  type VoiceChatListening,
  type VoiceChatReplyEvent,
  type VoiceChatReplyInput,
  type VoiceChatSettleInput,
} from "@t3tools/contracts/voiceChat";

import { isEchoOf, isOnlyFiller, spokenCommand, withoutEcho } from "./spokenCommands.ts";

/** Talking this soon into a reply means the person was not done, so both parts are one sentence. */
const NOT_DONE_MS = 1_200;
/** What was heard just after the app spoke can start with the app's last words. */
const ECHO_TAIL_MS = 300;

type Audio = Extract<VoiceChatReplyEvent, { type: "audio" }>;

/** One reply coming out of the speakers, sentence by sentence. */
export interface Utterance {
  readonly add: (audio: Audio) => void;
  /** Nothing more comes, so it finishes once what it has was played. */
  readonly end: () => void;
  /** Quieter, while it is unclear whether the person is talking. */
  readonly hush: () => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly stop: () => void;
}
export interface UtteranceEvents {
  /** This sentence is heard from now on. */
  readonly onSentence: (index: number) => void;
  readonly onFinished: () => void;
}

export interface VoiceConversationPorts {
  readonly ears: (command: DesktopVoiceEarsCommand) => void;
  readonly speaker: (events: UtteranceEvents) => Utterance;
  readonly reply: (
    input: Pick<VoiceChatReplyInput, "messageId" | "text" | "addressed" | "held" | "talkedOver">,
    listener: ReplyListener,
  ) => () => void;
  /** A fixed line, with no model behind it. */
  readonly say: (text: string, listener: ReplyListener) => () => void;
  /** What to say instead of asking the model, when it may not be asked now. */
  readonly refusal: (text: string) => string | undefined;
  /** Leaves words in the chat's message box, for the person to send or drop. */
  readonly keepDraft: (text: string) => void;
  /** Rejects with what to show when it could not be saved or sent. */
  readonly settle: (
    input: Pick<VoiceChatSettleInput, "messageId" | "outcome" | "clicked">,
  ) => Promise<unknown>;
  /** Changes the model by the name it was called, and returns what it is now. */
  readonly switchModel: (name: string) => string | undefined;
  readonly turnOff: () => void;
  readonly onState: (state: VoiceConversationState) => void;
  readonly now: () => number;
  readonly uniqueId: () => string;
}
export interface ReplyListener {
  readonly onEvent: (event: VoiceChatReplyEvent) => void;
  readonly onError: (message: string) => void;
}

/** What they said that the chat's agent does, from the moment it is known to be work. */
export interface VoiceJob {
  /** `asking` waits for a click. */
  readonly status: "asking" | "sending" | "sent" | "cancelled" | "failed";
  readonly text: string;
  readonly click: VoiceChatClickReason | null;
}

export interface VoiceConversationState {
  readonly phase:
    | "starting"
    | "fetching"
    | "learning"
    /** Waiting to be called. */
    | "waiting"
    | "listening"
    /** The person is talking. */
    | "hearing"
    | "thinking"
    | "speaking";
  /** How far fetching or learning is, 0 to 1. */
  readonly share: number;
  /** More than one voice was heard while learning. */
  readonly learningAgain: boolean;
  /** What the person said last. */
  readonly heard: string;
  /** What is being said back, up to the sentence being heard. */
  readonly said: string;
  readonly trouble: string | undefined;
  readonly job: VoiceJob | undefined;
}

interface Turn {
  /** Absent for a fixed line. */
  readonly messageId: MessageId | undefined;
  readonly text: string;
  readonly addressed: boolean;
  readonly sentences: string[];
  readonly utterance: Utterance;
  cancel: () => void;
  sounding: boolean;
  /** The sentence being heard. */
  at: number;
  startedAt: number | undefined;
  closing: boolean;
  /** It is a job, which settles on its own. */
  working: boolean;
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * The flow of a spoken conversation: who talks, what an interruption means, and what the chat keeps.
 * Ears, speaker and server are given, so it holds for any client.
 */
export function makeVoiceConversation(ports: VoiceConversationPorts, mode: VoiceChatListening) {
  let state: VoiceConversationState = {
    phase: "starting",
    share: 0,
    learningAgain: false,
    heard: "",
    said: "",
    trouble: undefined,
    job: undefined,
  };
  let awake = false;
  let ready = false;
  let over = false;
  let turn: Turn | undefined;
  /** The end of what was said last, and when. */
  let last: { readonly text: string; readonly at: number } | undefined;
  /** What they should know but were not there to hear. */
  let news: string | undefined;
  /** Not sent yet: its answer is still being said, or it waits for a click. */
  let pending: (Pick<VoiceJob, "text" | "click"> & { readonly messageId: MessageId }) | undefined;

  const show = (next: Partial<VoiceConversationState>) => {
    if (over) return;
    state = { ...state, ...next };
    ports.onState(state);
  };
  const isOpen = () => awake || mode === "hold";
  const rest = (): VoiceConversationState["phase"] =>
    !ready ? "starting" : isOpen() ? "listening" : "waiting";
  const heardPart = ({ sentences, at, sounding }: Turn) =>
    sounding ? sentences.slice(0, at + 1).join(" ") : "";

  const silence = (current: Turn) => {
    turn = undefined;
    current.cancel();
    current.utterance.stop();
    if (current.sounding) {
      last = { text: current.sentences[current.at] ?? "", at: ports.now() };
      ports.ears({ type: "app-speaks", on: false });
    }
  };
  const sendJob = (clicked: boolean) => {
    if (pending === undefined) return;
    const { messageId, ...job } = pending;
    pending = undefined;
    const sending: VoiceJob = { ...job, status: "sending" };
    show({ job: sending });
    const end = (status: VoiceJob["status"]) => {
      if (state.job === sending) show({ job: { ...job, status } });
    };
    ports.settle({ messageId, outcome: "heard", ...(clicked ? { clicked } : {}) }).then(
      () => end("sent"),
      (cause: unknown) => {
        end("failed");
        show({ trouble: messageOf(cause) });
        tell("I'm not sure that one went through. Check the chat before you ask again.");
      },
    );
  };
  const cancelJob = () => {
    if (pending === undefined) return;
    const { messageId, ...job } = pending;
    pending = undefined;
    show({ job: { ...job, status: "cancelled" } });
    settle(messageId, "withdrawn");
  };
  const settle = (messageId: MessageId, outcome: VoiceChatSettleInput["outcome"]) =>
    void ports
      .settle({ messageId, outcome })
      .catch((cause: unknown) => show({ trouble: messageOf(cause) }));
  const isPending = (current: Turn) =>
    pending !== undefined && pending.messageId === current.messageId;

  const finish = (current: Turn) => {
    if (turn !== current) return;
    silence(current);
    if (isPending(current)) {
      if (pending?.click === null) sendJob(false);
    } else if (current.messageId !== undefined && !current.working)
      settle(current.messageId, "heard");
    // Also what came after a voice that failed halfway.
    show({ phase: rest(), said: current.sentences.join(" ") });
    if (current.closing) {
      if (mode === "toggle") ports.turnOff();
      else ports.ears({ type: "sleep" });
    } else if (news !== undefined && isOpen()) {
      const text = news;
      news = undefined;
      report(text);
    }
  };

  const begin = (
    input: Pick<Turn, "messageId" | "text" | "addressed"> & { readonly closing?: boolean },
    ask: (listener: ReplyListener) => () => void,
  ) => {
    let sound = false;
    const current: Turn = {
      ...input,
      sentences: [],
      cancel: () => undefined,
      sounding: false,
      at: 0,
      startedAt: undefined,
      closing: input.closing ?? false,
      working: false,
      utterance: ports.speaker({
        onSentence: (index) => {
          if (turn !== current) return;
          current.at = index;
          if (!current.sounding) {
            current.sounding = true;
            current.startedAt = ports.now();
            ports.ears({ type: "app-speaks", on: true });
          }
          show({ phase: "speaking", said: heardPart(current) });
        },
        onFinished: () => finish(current),
      }),
    };
    turn = current;
    const complete = () => {
      if (sound) current.utterance.end();
      // No voice: the words are on screen, so they count as heard.
      else finish(current);
    };
    current.cancel = ask({
      onEvent: (event) => {
        if (turn !== current) return;
        switch (event.type) {
          case "sentence":
            current.sentences[event.index] = event.text;
            return;
          case "audio":
            sound = true;
            current.utterance.add(event);
            return;
          case "silent":
            show({ trouble: event.reason });
            return;
          case "skipped":
            silence(current);
            show({ phase: rest() });
            return;
          case "working":
            if (current.messageId === undefined) return;
            cancelJob();
            current.working = true;
            pending = { messageId: current.messageId, text: current.text, click: event.click };
            show({
              job: {
                text: current.text,
                click: event.click,
                status: event.click === null ? "sending" : "asking",
              },
            });
            return;
          case "done":
            current.closing ||= event.closing;
            complete();
        }
      },
      onError: (message) => {
        if (turn !== current) return;
        withdraw(current);
        show({ phase: rest(), trouble: message });
        if (current.messageId !== undefined) speak("Sorry, something went wrong. Say that again?");
      },
    });
  };

  const speak = (text: string, closing = false) =>
    begin({ messageId: undefined, text, addressed: false, closing }, (listener) =>
      ports.say(text, listener),
    );

  /** News answers nothing they just said, so their last words and a job that went out go. */
  const report = (text: string) => {
    show({ heard: "", said: "", ...(state.job?.status === "sent" ? { job: undefined } : {}) });
    speak(text);
  };

  const answer = (text: string, addressed: boolean, talkedOver: string | undefined) => {
    const refusal = ports.refusal(text);
    if (refusal !== undefined) {
      show({ heard: text, said: "", trouble: undefined });
      return speak(refusal);
    }
    const messageId = spokenMessageId(ports.uniqueId());
    show({
      phase: "thinking",
      heard: text,
      said: "",
      trouble: undefined,
      ...(pending === undefined ? { job: undefined } : {}),
    });
    begin({ messageId, text, addressed }, (listener) =>
      ports.reply(
        {
          messageId,
          text,
          addressed,
          ...(mode === "hold" ? { held: true } : {}),
          ...(talkedOver === undefined ? {} : { talkedOver }),
        },
        listener,
      ),
    );
  };

  /**
   * Ends what is being said, and says what they had heard of it. A job goes on once they heard it
   * was taken, as with "do this, thanks, bye"; only a stop takes it back.
   */
  const interrupt = (current: Turn): string | undefined => {
    const part = heardPart(current);
    silence(current);
    if (current.messageId === undefined) return undefined;
    if (!current.working) settle(current.messageId, { cutAfter: part });
    else if (isPending(current) && pending?.click === null) {
      if (part === "") cancelJob();
      else sendJob(false);
    }
    return part;
  };

  const withdraw = (current: Turn) => {
    silence(current);
    if (isPending(current)) cancelJob();
    else if (current.messageId !== undefined && !current.working)
      settle(current.messageId, "withdrawn");
  };

  /** Stopped before the answer or the job began, so neither should happen. */
  const stop = (current: Turn) => {
    if (isPending(current) || !current.sounding) withdraw(current);
    else interrupt(current);
    show({ phase: rest() });
  };

  const goOn = () => {
    turn?.utterance.resume();
    show({
      phase: turn === undefined ? rest() : turn.sounding ? "speaking" : "thinking",
    });
  };

  const onHeard = (event: Extract<DesktopVoiceEarsEvent, { type: "heard" }>) => {
    const current = turn;
    let { text } = event;
    if (current === undefined && last !== undefined && event.startedAt < last.at + ECHO_TAIL_MS)
      text = withoutEcho(text, last.text);

    if (text === "") {
      if (!event.called) return goOn();
      if (current !== undefined) interrupt(current);
      show({ heard: "", said: "", trouble: undefined });
      const waiting = news;
      news = undefined;
      return speak(waiting === undefined ? "Yes?" : `Yes? ${waiting}`);
    }

    const command = spokenCommand(text);
    if (command?.type === "turn-off") {
      if (current?.sounding) interrupt(current);
      return ports.turnOff();
    }
    if (current?.sounding) {
      const question =
        current.at >= current.sentences.length - 1 &&
        /\?\s*$/u.test(current.sentences.at(-1) ?? "");
      if (!question && isOnlyFiller(text)) return goOn();
      const near = current.sentences.slice(Math.max(0, current.at - 1), current.at + 2).join(" ");
      if (!event.addressed && isEchoOf(text, near)) return goOn();
    }
    switch (command?.type) {
      case "mic-check":
        if (current !== undefined) interrupt(current);
        show({ heard: text, said: "", trouble: undefined });
        return speak("Yes, I can hear you.");
      case "goodbye":
        if (current !== undefined) interrupt(current);
        show({ heard: text, said: "" });
        return speak(command.farewell, true);
      case "hush":
        // With nothing to stop, it may be meant for a job that runs, which the model decides.
        if (current === undefined && pending === undefined) break;
        if (current === undefined) cancelJob();
        else stop(current);
        return show({ phase: rest(), heard: text });
      case "switch-model": {
        const name = ports.switchModel(command.name);
        if (name === undefined) break;
        if (current !== undefined) interrupt(current);
        show({ heard: text, said: "" });
        return speak(`Switched to ${name}.`);
      }
    }

    if (current?.messageId !== undefined) {
      // A job not sent yet can still be changed, as with "wait, only the local one".
      const early =
        isPending(current) ||
        current.startedAt === undefined ||
        event.startedAt - current.startedAt < NOT_DONE_MS;
      if (early) {
        withdraw(current);
        return answer(`${current.text} ${text}`, current.addressed || event.addressed, undefined);
      }
    }
    answer(text, event.addressed, current === undefined ? undefined : interrupt(current));
  };

  /** Says it now if they are in conversation, else when they next call. */
  const tell = (text: string) => {
    if (over) return;
    if (isOpen() && turn === undefined && state.phase !== "hearing") report(text);
    else news = text;
  };

  return {
    /** What the ears noticed. Sound levels go straight to the picture, not here. */
    onEars(event: Exclude<DesktopVoiceEarsEvent, { type: "level" | "stopped" | "unpaused" }>) {
      if (over) return;
      switch (event.type) {
        case "fetching":
          return show({ phase: "fetching", share: event.share });
        case "ready":
          ready = true;
          if (state.phase !== "learning") {
            show({ phase: rest() });
            if (mode === "toggle") ports.ears({ type: "wake" });
          }
          return;
        case "learning":
          return show({
            phase: "learning",
            share: event.share,
            learningAgain: event.again || (state.learningAgain && event.share < 0.1),
          });
        case "learned":
          show({ phase: rest(), share: 0, learningAgain: false });
          if (mode === "toggle") ports.ears({ type: "wake" });
          return speak(
            mode === "always"
              ? "Got it. I know your voice now. Call me when you need me."
              : "Got it. I know your voice now.",
          );
        case "awake":
          awake = event.awake;
          if (turn === undefined) show({ phase: rest() });
          return;
        case "hush":
          return turn?.utterance.hush();
        case "hearing":
          turn?.utterance.pause();
          return show({ phase: "hearing" });
        case "resume":
          return goOn();
        case "waiting":
          return show({ heard: event.text });
        case "heard":
          return onHeard(event);
      }
    },
    tell,
    /** Sends the job that waits for a click, or drops it. */
    decide: (send: boolean) => (send ? sendJob(true) : cancelJob()),
    hold: (down: boolean) => ports.ears({ type: "hold", down }),
    /** Opens or ends the conversation without a word. */
    setAwake(on: boolean) {
      if (on) ports.ears({ type: "wake" });
      else {
        if (turn !== undefined) interrupt(turn);
        ports.ears({ type: "sleep" });
      }
    },
    /** Stops what is being said. */
    hush() {
      if (turn !== undefined) stop(turn);
    },
    /** Lets them hear a voice they picked. */
    speak: (text: string) => {
      if (turn !== undefined) interrupt(turn);
      speak(text);
    },
    /** A job that was not sent starts nothing, but its words are not lost either. */
    end() {
      const unsent = pending?.text;
      cancelJob();
      if (turn !== undefined) interrupt(turn);
      if (unsent !== undefined) ports.keepDraft(unsent);
      over = true;
    },
  };
}
export type VoiceConversation = ReturnType<typeof makeVoiceConversation>;
