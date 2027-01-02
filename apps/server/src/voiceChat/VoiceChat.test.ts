// oxlint-disable t3code/no-mock-soup-in-tests -- The model, voices and bot memory sit outside what is tested; the chat itself runs on the real in-memory orchestration.
import { describe, expect, it } from "@effect/vitest";
import { AgentProfileId, newBotChatThreadId } from "@t3tools/contracts/agentProfile";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  spokenMessageId,
  type VoiceChatError,
  type VoiceChatReplyEvent,
} from "@t3tools/contracts/voiceChat";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { bindingOf } from "../../testkit/BotTeamFixtures.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import {
  makeThread,
  TEST_MODEL_SELECTION,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as BotMind from "../logos/BotMind.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import * as LocalSpeechSynthesis from "../speech/LocalSpeechSynthesis.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as VoiceChat from "./VoiceChat.ts";

const threadId = newBotChatThreadId("voice");
const sessionId = "session:voice";

/** Answers each message with the next reply; an `Error` is a session that died. */
const withVoice = <A, E, R>(
  replies: Array<string | Error>,
  use: (talk: {
    readonly heard: ReadonlyArray<string>;
    readonly opened: () => number;
    readonly say: (
      id: string,
      text: string,
    ) => Effect.Effect<ReadonlyArray<VoiceChatReplyEvent>, VoiceChatError, VoiceChat.VoiceChat>;
    readonly saved: Effect.Effect<
      ReadonlyArray<{ readonly text: string; readonly ran: boolean }>,
      ProjectionStore.ProjectionStoreV2Error,
      ProjectionStore.ProjectionStoreV2
    >;
  }) => Effect.Effect<A, E, R>,
) => {
  const heard: string[] = [];
  let opened = 0;
  const snapshot: Partial<ServerProvider> = {
    enabled: true,
    models: [{ slug: "voice-model", name: "Voice", isCustom: false, capabilities: null }],
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
  };
  const instance = {
    snapshot: { getSnapshot: Effect.succeed(snapshot) },
    openConversation: () =>
      Effect.sync(() => {
        opened += 1;
        return {
          say: (text: string) =>
            Stream.suspend(() => {
              heard.push(text);
              const reply = replies.shift() ?? "";
              return typeof reply === "string"
                ? Stream.make(reply)
                : Stream.fail(
                    new TextGenerationError({ operation: "generateObject", detail: reply.message }),
                  );
            }),
        };
      }),
  } as unknown as ProviderInstance;
  const layerTest = VoiceChat.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(BotMind.BotMind)({
          carried: () =>
            Effect.succeed({ rules: [], active: [], more: false, over: [], skills: [] }),
        }),
        Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({
          getInstance: () => Effect.succeed(instance),
        }),
        Layer.mock(ProviderInstallationGate.ProviderInstallationGate)({
          execute: (_id, effect) => effect,
        }),
        Layer.mock(TextGeneration.TextGeneration)({}),
        Layer.mock(LocalSpeechSynthesis.LocalSpeechSynthesis)({ release: Effect.void }),
        Layer.mock(CloudSpeech.CloudSpeech)({}),
      ),
    ),
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        name: "voice-chat",
        adapterRegistry: ProviderAdapterRegistry.layerSingle(
          McpToolkitSupport.makeScriptedProviderAdapter({
            instanceId: TEST_PROVIDER_INSTANCE_ID,
            driver: TEST_PROVIDER_DRIVER,
            model: TEST_MODEL_SELECTION.model,
            cwd: process.cwd(),
            capabilities: CodexProviderCapabilities,
            turns: [],
          }),
        ),
      }),
    ),
  );
  return Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    yield* eventSink.write({
      events: [
        threadCreatedEvent(
          "seed",
          makeThread(threadId, yield* DateTime.now, {
            projectId: ProjectId.make("project:voice"),
            agentProfile: bindingOf(AgentProfileId.make("profile:praxis"), "Praxis"),
          }),
        ),
      ],
    });
    return yield* use({
      heard,
      opened: () => opened,
      say: Effect.fn("say")(function* (id, text) {
        const voice = yield* VoiceChat.VoiceChat;
        return yield* voice
          .reply({
            threadId,
            sessionId,
            messageId: spokenMessageId(id),
            text,
            addressed: true,
            modelSelection: {
              ...TEST_MODEL_SELECTION,
              model: "voice-model",
              options: [{ id: "reasoningEffort", value: "low" }],
            },
            workModelSelection: { ...TEST_MODEL_SELECTION, model: "legacy-draft" },
            speech: null,
          })
          .pipe(Stream.runCollect);
      }),
      saved: Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"]);
        return messages.map(({ text, runId }) => ({ text, ran: runId !== null }));
      }),
    });
  }).pipe(Effect.provide(layerTest));
};

describe("VoiceChat", () => {
  it.effect("refuses a vanished pick before the adapter can substitute a different model", () =>
    withVoice([], ({ opened }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        const failure = yield* Effect.flip(
          voice.open({ threadId, modelSelection: TEST_MODEL_SELECTION, speech: null }),
        );
        expect(failure.reason).toBe("model-unavailable");
        expect(opened()).toBe(0);
      }),
    ),
  );

  it.effect("keeps what was heard, and nothing of a reply to an unfinished sentence", () =>
    withVoice(
      ["Morning. It is a fine day.", "It is raining. Take a coat.", "Sure.", "[skip]"],
      ({ say, saved, heard, opened }) =>
        Effect.gen(function* () {
          const voice = yield* VoiceChat.VoiceChat;
          const settle = (id: string, outcome: "heard" | "withdrawn" | { cutAfter: string }) =>
            voice.settle({ threadId, messageId: spokenMessageId(id), outcome });

          const events = yield* say("one", "Good morning");
          expect(
            events.flatMap((event) => (event.type === "sentence" ? [event.text] : [])),
          ).toEqual(["Morning.", "It is a fine day."]);
          expect(yield* saved).toEqual([]);
          yield* settle("one", "heard");
          yield* say("two", "And the weather?");
          yield* settle("two", { cutAfter: "It is raining." });
          yield* say("three", "Could you");
          yield* settle("three", "withdrawn");
          expect((yield* say("four", "Pass me the salt")).map(({ type }) => type)).toEqual([
            "skipped",
          ]);
          yield* voice.close({ threadId, sessionId });

          expect(yield* saved).toEqual([
            { text: "Good morning", ran: false },
            { text: "Morning. It is a fine day.", ran: false },
            { text: "And the weather?", ran: false },
            { text: "It is raining.", ran: false },
          ]);
          // The session already knows its own talk, so none of it is sent again.
          expect(heard.join("\n")).not.toContain("<written_chat>");
          expect(opened()).toBe(1);
        }),
    ),
  );

  it.effect("sends work to the chat once, in the person's own words, after a first click", () =>
    withVoice(["[work] On it.", "[work] On it."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        const settle = (id: string, clicked?: boolean) =>
          voice.settle({
            threadId,
            messageId: spokenMessageId(id),
            outcome: "heard",
            ...(clicked === undefined ? {} : { clicked }),
          });
        expect(yield* say("job", "Fix the failing test")).toContainEqual({
          type: "working",
          click: "first",
        });
        expect((yield* Effect.flip(settle("job"))).reason).toBe("needs-click");
        expect(yield* saved).toEqual([]);
        yield* settle("job", true);
        yield* settle("job", true);
        expect(yield* saved).toEqual([{ text: "Fix the failing test", ran: true }]);
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const { runs } = yield* store.getThreadRecords(threadId, ["runs"]);
        expect(runs.map((run) => run.modelSelection)).toEqual([
          {
            ...TEST_MODEL_SELECTION,
            model: "voice-model",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
        ]);
        expect(runs[0]?.userMessageId).toBe(spokenMessageId("job"));
        expect(yield* say("next", "Now run the linter")).toContainEqual({
          type: "working",
          click: null,
        });
      }),
    ),
  );

  it.effect("asks for a click each time something is hard to take back", () =>
    withVoice(["[work] On it.", "[work] Deleting it."], ({ say }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("job", "Fix the failing test");
        yield* voice.settle({
          threadId,
          messageId: spokenMessageId("job"),
          outcome: "heard",
          clicked: true,
        });
        const events = yield* say("risky", "Delete the old branch");
        expect(events).toContainEqual({ type: "working", click: "risky" });
        // Nothing may sound as if it already happened.
        expect(events.map((event) => (event.type === "sentence" ? event.text : "")).join("")).toBe(
          "That one needs a click from you. It's on your screen.",
        );
      }),
    ),
  );

  it.effect("tells the session that a job waits for a click, and once that it was called off", () =>
    withVoice(
      ["[work] On it.", "Not yet.", "All quiet.", "Still quiet."],
      ({ say, saved, heard }) =>
        Effect.gen(function* () {
          const voice = yield* VoiceChat.VoiceChat;
          yield* say("job", "Fix the failing test");
          yield* say("early", "Is it done?");
          yield* voice.settle({
            threadId,
            messageId: spokenMessageId("job"),
            outcome: "withdrawn",
          });
          yield* say("next", "How is it going?");
          yield* say("later", "And now?");
          expect(heard.map((text) => /waits for|called off/u.exec(text)?.[0])).toEqual([
            undefined,
            "waits for",
            "called off",
            undefined,
          ]);
          expect((yield* saved).some(({ ran }) => ran)).toBe(false);
        }),
    ),
  );

  it.effect("starts no work for a client that went away, and loses no talk", () =>
    withVoice(["Hello.", "[work] On it."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("talk", "Hi");
        yield* say("job", "Fix the failing test");
        yield* voice.close({ threadId, sessionId });
        expect((yield* saved).map(({ text }) => text)).toEqual(["Hi", "Hello."]);
      }),
    ),
  );

  it.effect("starts no work they never heard was taken", () =>
    withVoice(["[work] On it."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("job", "Fix the failing test");
        yield* voice.settle({
          threadId,
          messageId: spokenMessageId("job"),
          outcome: { cutAfter: "On it." },
          clicked: true,
        });
        expect(yield* saved).toEqual([]);
      }),
    ),
  );

  it.effect("keeps a job waiting for its click after the model session went idle", () =>
    withVoice(["Hello.", "[work] On it."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("talk", "Hi");
        yield* say("job", "Fix the failing test");
        yield* TestClock.adjust("1 hour");
        // Saved by then, which is what the client asks for too.
        yield* voice.settle({ threadId, messageId: spokenMessageId("talk"), outcome: "heard" });
        yield* voice.settle({
          threadId,
          messageId: spokenMessageId("job"),
          outcome: "heard",
          clicked: true,
        });
        expect(yield* saved).toEqual([
          { text: "Hi", ran: false },
          { text: "Hello.", ran: false },
          { text: "Fix the failing test", ran: true },
        ]);
      }),
    ),
  );

  it.effect("never says that a job went through when it no longer knows it", () =>
    withVoice(["[work] On it."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("job", "Fix the failing test");
        yield* voice.close({ threadId, sessionId });
        const late = voice.settle({
          threadId,
          messageId: spokenMessageId("job"),
          outcome: "heard",
          clicked: true,
        });
        expect((yield* Effect.flip(late)).reason).toBe("not-sent");
        expect(yield* saved).toEqual([]);
      }),
    ),
  );

  it.effect("settles an earlier exchange after the next one began", () =>
    withVoice(["Rome is old.", "Yes."], ({ say, saved }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("one", "Tell me about Rome");
        yield* say("two", "Really?");
        yield* voice.settle({ threadId, messageId: spokenMessageId("one"), outcome: "withdrawn" });
        yield* voice.settle({ threadId, messageId: spokenMessageId("two"), outcome: "heard" });
        expect((yield* saved).map(({ text }) => text)).toEqual(["Really?", "Yes."]);
      }),
    ),
  );

  it.effect("opens a new session when the warm one died, and tells it the chat so far", () =>
    withVoice(["Hello.", new Error("gone"), "Still here."], ({ say, heard, opened }) =>
      Effect.gen(function* () {
        const voice = yield* VoiceChat.VoiceChat;
        yield* say("one", "Hi, I am in Oslo");
        yield* voice.settle({ threadId, messageId: spokenMessageId("one"), outcome: "heard" });
        const events = yield* say("two", "Where am I?");
        expect(events[0]).toMatchObject({ type: "sentence", text: "Still here." });
        expect(opened()).toBe(2);
        expect(heard.at(-1)).toContain("Person: Hi, I am in Oslo\nYou: Hello.");
      }),
    ),
  );
});
