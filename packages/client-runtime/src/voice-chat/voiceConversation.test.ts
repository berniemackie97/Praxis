import type { VoiceChatReplyInput, VoiceChatSettleInput } from "@t3tools/contracts/voiceChat";
import { describe, expect, it } from "vite-plus/test";

import { isEchoOf, modelByName, spokenCommand, withoutEcho } from "./spokenCommands.ts";
import {
  makeVoiceConversation,
  type ReplyListener,
  type UtteranceEvents,
  type VoiceConversationState,
} from "./voiceConversation.ts";

type Asked = Pick<VoiceChatReplyInput, "text" | "addressed" | "talkedOver">;

function setup(mode: "always" | "toggle" | "hold" = "always") {
  let now = 0;
  let id = 0;
  const log: string[] = [];
  const asked: Asked[] = [];
  const settled: Array<VoiceChatSettleInput["outcome"]> = [];
  let saving: Promise<unknown> = Promise.resolve();
  let refusal: string | undefined;
  let listener: ReplyListener | undefined;
  let speaker: UtteranceEvents | undefined;
  let state: VoiceConversationState | undefined;
  const talk = makeVoiceConversation(
    {
      ears: (command) =>
        void log.push(command.type === "app-speaks" ? `speaks ${command.on}` : command.type),
      speaker: (events) => {
        speaker = events;
        return {
          add: () => undefined,
          end: () => undefined,
          hush: () => void log.push("hushed"),
          pause: () => void log.push("paused"),
          resume: () => void log.push("resumed"),
          stop: () => void log.push("stopped"),
        };
      },
      reply: ({ text, addressed, talkedOver }, to) => {
        asked.push({ text, addressed, ...(talkedOver === undefined ? {} : { talkedOver }) });
        listener = to;
        return () => undefined;
      },
      say: (text, to) => {
        log.push(`says ${text}`);
        listener = to;
        return () => undefined;
      },
      refusal: () => refusal,
      keepDraft: (text) => void log.push(`draft ${text}`),
      settle: ({ outcome, clicked }) => {
        settled.push(outcome);
        if (clicked) log.push("clicked");
        return saving;
      },
      switchModel: (name) => modelByName(name, [{ name: "Claude Opus 5.6" }])?.name,
      turnOff: () => void log.push("off"),
      onState: (next) => (state = next),
      now: () => now,
      uniqueId: () => String(id++),
    },
    mode,
  );
  const hear = (text: string, options: { at?: number; called?: boolean } = {}) =>
    talk.onEars({
      type: "heard",
      text,
      called: options.called ?? false,
      addressed: options.called ?? false,
      startedAt: options.at ?? now,
      endedAt: options.at ?? now,
    });
  const replies = (...sentences: string[]) => {
    sentences.forEach((text, index) => {
      listener!.onEvent({ type: "sentence", index, text });
      listener!.onEvent({ type: "audio", index, encoding: "pcm16", rate: 24_000, data: "" });
    });
    listener!.onEvent({ type: "done", closing: false });
  };
  talk.onEars({ type: "ready" });
  talk.onEars({ type: "awake", awake: true });
  return {
    talk,
    log,
    asked,
    settled,
    hear,
    replies,
    listener: () => listener!,
    speaker: () => speaker!,
    state: () => state!,
    failSaving: () => {
      saving = Promise.reject(new Error("offline"));
      saving.catch(() => undefined);
    },
    refuse: (line: string) => (refusal = line),
    passTime: (ms: number) => (now += ms),
  };
}

describe("voice conversation", () => {
  it("answers a microphone check and closes voice mode without asking a model", () => {
    const t = setup("toggle");
    t.hear("Can you hear me?");
    expect(t.log).toContain("says Yes, I can hear you.");
    t.hear("Alright, end voice mode.");
    expect(t.log).toContain("off");
    expect(t.asked).toEqual([]);
  });

  it("keeps only what was heard when the person talks over a reply", () => {
    const t = setup();
    t.hear("Tell me about Rome");
    t.replies("Rome began small.", "Then it grew.", "Then it fell.");
    t.speaker().onSentence(0);
    t.passTime(3_000);
    t.speaker().onSentence(1);
    t.passTime(1_000);
    t.talk.onEars({ type: "hearing" });
    t.hear("Who founded it?");
    expect(t.log).toContain("paused");
    expect(t.settled).toEqual([{ cutAfter: "Rome began small. Then it grew." }]);
    expect(t.asked.at(-1)).toEqual({
      text: "Who founded it?",
      addressed: false,
      talkedOver: "Rome began small. Then it grew.",
    });
  });

  it("joins a sentence the person had not finished", () => {
    const t = setup();
    t.hear("Delete the branch", { called: true });
    t.hear("but only the local one");
    expect(t.settled).toEqual(["withdrawn"]);
    expect(t.asked.at(-1)).toEqual({
      text: "Delete the branch but only the local one",
      addressed: true,
    });
  });

  it("goes on after a mere sound or its own echo", () => {
    const t = setup();
    t.hear("Tell me about Rome");
    t.replies("Rome was founded in the eighth century.", "It grew.");
    t.speaker().onSentence(0);
    t.passTime(3_000);
    t.hear("Mm-hmm.");
    t.hear("founded in the eighth century");
    expect(t.settled).toEqual([]);
    expect(t.asked).toHaveLength(1);
    expect(t.log.filter((line) => line === "resumed")).toHaveLength(2);
  });

  const job = (click: "first" | "risky" | null = null, mode?: "always" | "toggle" | "hold") => {
    const t = setup(mode);
    t.hear("Run the tests");
    t.listener().onEvent({ type: "working", click });
    t.replies("On it.");
    t.speaker().onSentence(0);
    t.passTime(2_000);
    return t;
  };

  it.each([
    ["said", (t: ReturnType<typeof setup>) => t.hear("Stop.")],
    ["clicked", (t: ReturnType<typeof setup>) => t.talk.hush()],
  ])("drops a job that is stopped before it began (%s)", (_, stop) => {
    const t = job();
    stop(t);
    expect(t.settled).toEqual(["withdrawn"]);
    expect(t.state().job?.status).toBe("cancelled");
    expect(t.asked).toHaveLength(1);
  });

  it("changes a job that was not sent yet", () => {
    const t = job();
    t.hear("Wait, don't do that, only lint it");
    expect(t.settled).toEqual(["withdrawn"]);
    expect(t.asked.at(-1)?.text).toBe("Run the tests Wait, don't do that, only lint it");
  });

  it("sends a job once, also when a goodbye follows it", async () => {
    const t = job();
    t.hear("Thanks, bye.");
    t.speaker().onFinished();
    t.talk.end();
    expect(t.settled).toEqual(["heard"]);
  });

  it("says so when a job could not be sent", async () => {
    const t = job();
    t.failSaving();
    t.speaker().onFinished();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.state().job?.status).toBe("failed");
    expect(t.log).toContain(
      "says I'm not sure that one went through. Check the chat before you ask again.",
    );
  });

  it("holds a job until the click, and drops it when voice mode ends first", () => {
    const clicked = job("risky");
    clicked.speaker().onFinished();
    expect(clicked.state().job?.status).toBe("asking");
    expect(clicked.settled).toEqual([]);
    clicked.talk.decide(true);
    clicked.talk.end();
    expect(clicked.settled).toEqual(["heard"]);
    expect(clicked.log).toContain("clicked");

    const left = job("risky");
    left.speaker().onFinished();
    left.talk.end();
    expect(left.settled).toEqual(["withdrawn"]);
    expect(left.log).toContain("draft Run the tests");
  });

  it("starts nothing when voice mode is closed while a job is being taken", () => {
    const t = job();
    t.speaker().onSentence(0);
    t.talk.end();
    expect(t.settled).toEqual(["withdrawn"]);
    expect(t.log).toContain("draft Run the tests");
  });

  it("shows the whole answer when the voice fails halfway", () => {
    const t = setup();
    t.hear("Tell me about Rome");
    t.listener().onEvent({ type: "sentence", index: 0, text: "Rome is old." });
    t.listener().onEvent({ type: "audio", index: 0, encoding: "pcm16", rate: 24_000, data: "" });
    t.speaker().onSentence(0);
    t.listener().onEvent({ type: "silent", reason: "broken" });
    t.listener().onEvent({ type: "sentence", index: 1, text: "It fell." });
    t.listener().onEvent({ type: "done", closing: false });
    t.speaker().onFinished();
    expect(t.state().said).toBe("Rome is old. It fell.");
  });

  it("goes back to waiting after a goodbye and turns off only when told to", () => {
    const t = setup();
    t.hear("Okay, stop talking now.");
    expect(t.log).toContain("says Okay.");
    t.replies("Okay.");
    t.speaker().onSentence(0);
    t.speaker().onFinished();
    expect(t.log.at(-1)).toBe("sleep");
    expect(t.log).not.toContain("off");
    t.hear("Turn off voice mode.");
    expect(t.log.at(-1)).toBe("off");
  });

  it("holds a finished job's answer until someone is listening", () => {
    const t = setup();
    t.talk.onEars({ type: "awake", awake: false });
    t.talk.tell("The tests pass.");
    expect(t.log).toEqual([]);
    t.talk.onEars({ type: "awake", awake: true });
    t.hear("", { called: true });
    expect(t.log).toContain("says Yes? The tests pass.");
  });
});

describe("spoken commands", () => {
  it.each([
    ["Bye.", "goodbye"],
    ["Okay, that's all for now, thanks.", "goodbye"],
    ["Stop.", "hush"],
    ["Actually, never mind.", "hush"],
    ["No, don't send it", "hush"],
    ["Don't delete the tests", undefined],
    ["Wait, stop. What was the keeper's name?", undefined],
    ["Can you switch to Opus?", "switch-model"],
    ["Please turn off voice mode", "turn-off"],
    ["All right, end voice mode.", "turn-off"],
    ["How do I turn off voice mode?", undefined],
    ["Stop the dev server", undefined],
  ])("%s", (text, type) => {
    expect(spokenCommand(text)?.type).toBe(type);
  });

  it("finds a model however it was heard", () => {
    const models = [
      "Claude Opus 5.6",
      "Claude Haiku 5.5",
      "Claude Sonnet 5.6",
      "GPT-5.6 Codex",
    ].map((name) => ({
      name,
    }));
    expect(modelByName("opis", models)?.name).toBe("Claude Opus 5.6");
    expect(modelByName("hi coo", models)?.name).toBe("Claude Haiku 5.5");
    expect(modelByName("sonid", models)?.name).toBe("Claude Sonnet 5.6");
    expect(modelByName("codex", models)?.name).toBe("GPT-5.6 Codex");
    expect(modelByName("dark theme", models)).toBeUndefined();
  });

  it("tells the app's own words from the person's", () => {
    expect(isEchoOf("founded in the eighth", "Rome was founded in the eighth century.")).toBe(true);
    expect(isEchoOf("stop", "You can stop the server.")).toBe(false);
    expect(withoutEcho("the next day what about snow", "It starts again the next day.")).toBe(
      "what about snow",
    );
  });

  it("says why instead of asking the model past the daily limit", () => {
    const t = setup();
    t.refuse("That's today's limit.");
    t.hear("Tell me about Rome");
    expect(t.asked).toEqual([]);
    expect(t.log).toContain("says That's today's limit.");
    expect(t.state().heard).toBe("Tell me about Rome");
  });
});
