import { isBotChatThreadId } from "@t3tools/contracts/agentProfile";
import { CommandId, type MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import {
  spokenReplyMessageId,
  type VoiceChatCloseInput,
  VoiceChatError,
  type VoiceChatOpenInput,
  type VoiceChatReplyEvent,
  type VoiceChatReplyInput,
  type VoiceChatSayInput,
  type VoiceChatSettleInput,
  type VoiceChatSpeech,
} from "@t3tools/contracts/voiceChat";
import type { ProviderConversation } from "@t3tools/provider-core/server/conversation";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as BotMind from "../logos/BotMind.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as CloudSpeech from "../speech/CloudSpeech.ts";
import * as LocalSpeechSynthesis from "../speech/LocalSpeechSynthesis.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { clickNeeded } from "./spokenJob.ts";
import { makeSpokenText } from "./spokenText.ts";
import { type ChatLine, voiceMessage, voiceSystemPrompt } from "./voicePrompt.ts";

const IDLE = Duration.minutes(10);
const RECENT_MESSAGES = 8;
/** A session holds every word so far, so a long talk goes on in a new one before it gets dear. */
const MAX_REPLIES = 40;
const SILENCE = Duration.seconds(45);

/** The open model session of one chat. */
interface Talk {
  readonly instance: ProviderInstance;
  readonly modelSelection: ModelSelection;
  readonly systemPrompt: string;
  readonly scope: Scope.Closeable;
  readonly conversation: ProviderConversation;
  /** Messages of the chat the session already knows. */
  readonly told: Set<MessageId>;
  /** They called off a job the session thinks it passed on. */
  calledOff: boolean;
  replies: number;
}

/** Said and answered, but not saved until the client reports how much was heard. */
interface Exchange {
  readonly threadId: ThreadId;
  readonly sessionId: string;
  readonly said: string;
  readonly held: boolean;
  readonly modelSelection: ModelSelection;
  reply: string;
  /** How the chat's agent gets it, once it turned out to need one. */
  job: "queue" | "auto" | undefined;
}

type Events = Queue.Queue<VoiceChatReplyEvent, VoiceChatError | Cause.Done>;

const CLICK_LINES = {
  first: "One click first, so your voice can start work here. It's on your screen.",
  risky: "That one needs a click from you. It's on your screen.",
} as const;

const lineOf = (message: OrchestrationV2ConversationMessage): ChatLine => ({
  who:
    message.role === "assistant" ? "you" : message.senderThreadId === undefined ? "person" : "bot",
  text: message.text,
});

const Reply = Schema.Struct({ reply: Schema.String });

/**
 * Talking out loud with a bot in its direct chat. A small session with no tools answers, so a reply
 * starts at once and small talk never reaches the chat's agent. What needs work is sent to that
 * agent as the person's own message, so a voice can do nothing that typing could not.
 */
export class VoiceChat extends Context.Service<
  VoiceChat,
  {
    readonly open: (input: VoiceChatOpenInput) => Effect.Effect<void, VoiceChatError>;
    readonly reply: (
      input: VoiceChatReplyInput,
    ) => Stream.Stream<VoiceChatReplyEvent, VoiceChatError>;
    readonly say: (input: VoiceChatSayInput) => Stream.Stream<VoiceChatReplyEvent, VoiceChatError>;
    readonly settle: (input: VoiceChatSettleInput) => Effect.Effect<void, VoiceChatError>;
    readonly close: (input: VoiceChatCloseInput) => Effect.Effect<void>;
  }
>()("t3/voiceChat/VoiceChat") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const botMind = yield* BotMind.BotMind;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const installations = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const localSpeech = yield* LocalSpeechSynthesis.LocalSpeechSynthesis;
  const cloudSpeech = yield* CloudSpeech.CloudSpeech;
  const fileSystem = yield* FileSystem.FileSystem;
  const serviceScope = yield* Effect.scope;

  const talks = new Map<ThreadId, Talk>();
  const unsettled = new Map<MessageId, Exchange>();
  /** Sessions in which the person has clicked once. */
  const unlocked = new Set<string>();
  const openingPermit = yield* Semaphore.make(1);
  const idle = yield* FiberMap.make<ThreadId>();

  /** For providers without a warm session: each reply is one generation over the whole talk. */
  const openGenerated = Effect.fn("VoiceChat.openGenerated")(function* (
    systemPrompt: string,
    modelSelection: ModelSelection,
  ) {
    const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-voice-chat-" });
    const said: string[] = [];
    const say: ProviderConversation["say"] = (text) =>
      Stream.fromEffect(
        textGeneration
          .generateObject({
            cwd,
            prompt: [
              systemPrompt,
              ...said,
              `Person: ${text}`,
              "Answer with only your next spoken reply, in `reply`.",
            ].join("\n\n"),
            outputSchema: Reply,
            modelSelection,
            sameProviderOnly: true,
          })
          .pipe(
            Effect.map(({ reply }) => {
              // Words meant for someone else are no part of the talk.
              if (!/^\s*\[\s*skip/iu.test(reply)) said.push(`Person: ${text}`, `You: ${reply}`);
              // A previous prompt can include a whole written transcript. Bound the replay by size too.
              while (said.length > 2 * RECENT_MESSAGES || said.join("\n").length > 8_000) {
                said.splice(0, 2);
              }
              return reply;
            }),
          ),
      );
    return { say };
  });

  /** The chat as it is now, and what its bot is told before it talks. */
  const readChat = Effect.fn("VoiceChat.readChat")(function* (threadId: ThreadId) {
    const { thread, messages, runs } = yield* projections
      .getThreadRecords(threadId, ["messages", "runs"], {
        recentMessageLimit: RECENT_MESSAGES,
        runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES,
      })
      .pipe(Effect.mapError((cause) => new VoiceChatError({ reason: "chat-unreadable", cause })));
    const binding = thread.agentProfile;
    if (binding === undefined || !isBotChatThreadId(thread.id) || thread.deletedAt !== null)
      return yield* new VoiceChatError({ reason: "not-a-bot-chat" });
    const mind = yield* botMind
      .carried({ profileId: binding.profileId, projectId: thread.projectId, withPerson: true })
      .pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("A bot's mind could not be read; it talks without it", { cause }),
        ),
        Effect.orElseSucceed(() => undefined),
      );
    return {
      messages,
      working: runs.length > 0,
      systemPrompt: voiceSystemPrompt({
        binding,
        entries: mind?.active ?? [],
        rules: mind?.rules ?? [],
        today: BotMind.localDay(yield* DateTime.now).spoken,
      }),
    };
  });

  const openTalk = Effect.fn("VoiceChat.openTalk")(function* (
    threadId: ThreadId,
    modelSelection: ModelSelection,
    systemPrompt: string,
  ) {
    const { instanceId, model } = modelSelection;
    const instance = yield* providers.getInstance(instanceId);
    if (instance === undefined) return yield* new VoiceChatError({ reason: "model-unavailable" });
    const scope = yield* Scope.fork(serviceScope);
    const opening = Effect.gen(function* () {
      const snapshot = yield* instance.snapshot.getSnapshot;
      // Generation adapters can fall back to a flagship when a saved model disappears.
      const selected = snapshot.models.find((candidate) => candidate.slug === model);
      if (
        !snapshot.enabled ||
        snapshot.auth.status === "unauthenticated" ||
        (snapshot.models.length > 0 && !selected) ||
        selected?.supportsTextGeneration === false
      )
        return yield* new VoiceChatError({ reason: "model-unavailable" });
      if (exhaustedUsageWindow(snapshot, DateTime.toEpochMillis(yield* DateTime.now), model))
        return yield* new VoiceChatError({ reason: "model-exhausted" });
      if (instance.openConversation === undefined)
        return yield* openGenerated(systemPrompt, modelSelection);
      return yield* installations.execute(
        instanceId,
        instance.openConversation({ systemPrompt, modelSelection }),
      );
    });
    const conversation = yield* opening.pipe(
      Effect.mapError((cause) =>
        cause._tag === "VoiceChatError"
          ? cause
          : new VoiceChatError({ reason: "model-unavailable", cause }),
      ),
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
    const talk: Talk = {
      instance,
      modelSelection,
      systemPrompt,
      scope,
      conversation,
      told: new Set(),
      calledOff: false,
      replies: 0,
    };
    talks.set(threadId, talk);
    return talk;
  });

  const drop = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const talk = talks.get(threadId);
      talks.delete(threadId);
      return talk === undefined ? Effect.void : Scope.close(talk.scope, Exit.void);
    });

  /** The open session, or a new one when its model, its bot or its length calls for that. */
  const talkFor = (threadId: ThreadId, modelSelection: ModelSelection, systemPrompt: string) =>
    openingPermit.withPermits(1)(
      Effect.gen(function* () {
        const talk = talks.get(threadId);
        // Changing a provider's settings replaces its instance, and the session was the old one's.
        const instance = yield* providers.getInstance(modelSelection.instanceId);
        if (
          talk !== undefined &&
          talk.instance === instance &&
          talk.replies < MAX_REPLIES &&
          talk.systemPrompt === systemPrompt &&
          modelSelectionsEqual(talk.modelSelection, modelSelection)
        )
          return talk;
        yield* drop(threadId);
        return yield* openTalk(threadId, modelSelection, systemPrompt);
      }),
    );

  /** The same command however often it is asked for, so nothing is saved or started twice. */
  const save = Effect.fn("VoiceChat.save")(function* (
    messageId: MessageId,
    { threadId, said, job, modelSelection }: Exchange,
    reply: string,
  ) {
    const commandId = CommandId.make(`spoken:${messageId}`);
    if (job === undefined) {
      yield* threads
        .dispatch({
          type: "thread.spoken.record",
          commandId,
          threadId,
          messageId,
          said,
          reply: reply.trim(),
        })
        .pipe(Effect.mapError((cause) => new VoiceChatError({ reason: "not-saved", cause })));
      return;
    }
    yield* projections.getThreadRecords(threadId, []).pipe(
      Effect.flatMap(({ thread }) =>
        threads.sendToThread({
          projectId: thread.projectId,
          commandId,
          threadId,
          messageId,
          text: said,
          modelSelection,
          attachments: [],
          mode: job,
          createdBy: "user",
          creationSource: "web",
        }),
      ),
      Effect.mapError((cause) => new VoiceChatError({ reason: "not-sent", cause })),
    );
  });

  /**
   * Ends the model session. Talk nobody reported on is saved as it was. A job never starts here: it
   * waits for its click until the session it was asked in is over, and is dropped with that.
   */
  const end = Effect.fn("VoiceChat.end")(function* (threadId: ThreadId, sessionId?: string) {
    for (const [messageId, exchange] of unsettled) {
      if (exchange.threadId !== threadId) continue;
      if (exchange.job !== undefined && exchange.sessionId !== sessionId) continue;
      unsettled.delete(messageId);
      if (exchange.job === undefined && exchange.reply !== "")
        yield* save(messageId, exchange, exchange.reply).pipe(
          Effect.catch((error) => Effect.logWarning("A spoken exchange was lost", error)),
        );
    }
    yield* drop(threadId);
    if (talks.size === 0) yield* localSpeech.release;
  });
  const closeWhenIdle = (threadId: ThreadId) =>
    FiberMap.run(idle, threadId, Effect.sleep(IDLE).pipe(Effect.andThen(end(threadId))));

  const sound = (speech: VoiceChatSpeech, index: number, text: string, events: Events) => {
    const { provider, ...voice } = speech;
    if (provider === "local")
      return localSpeech.stream({ ...voice, text }).pipe(
        Stream.runForEach((part) =>
          part instanceof Uint8Array || !("pcm" in part)
            ? Effect.void
            : Queue.offer(events, {
                type: "audio",
                index,
                encoding: "pcm16",
                rate: part.rate,
                data: Buffer.from(
                  part.pcm.buffer,
                  part.pcm.byteOffset,
                  part.pcm.byteLength,
                ).toString("base64"),
              }),
        ),
      );
    return cloudSpeech.stream(provider, { ...voice, text }).pipe(
      Stream.runFold(
        () => [] as Uint8Array[],
        (chunks, part) => {
          if (part instanceof Uint8Array) chunks.push(part);
          return chunks;
        },
      ),
      Effect.flatMap((chunks) =>
        Queue.offer(events, {
          type: "audio",
          index,
          encoding: "mp3",
          rate: 0,
          data: Buffer.concat(chunks).toString("base64"),
        }),
      ),
    );
  };

  /** Shows and says each piece in order. A voice that fails leaves the rest as text. */
  const voice = Effect.fn("VoiceChat.voice")(function* (
    pieces: Queue.Dequeue<string, Cause.Done>,
    speech: VoiceChatSpeech | null,
    events: Events,
  ) {
    let index = 0;
    let silent = speech === null;
    yield* Stream.fromQueue(pieces).pipe(
      Stream.runForEach((text) =>
        Effect.suspend(() => {
          const at = index++;
          const shown = Queue.offer(events, { type: "sentence", index: at, text });
          if (silent || speech === null) return shown;
          return shown.pipe(
            Effect.andThen(sound(speech, at, text, events)),
            Effect.catch((error) => {
              silent = true;
              return Queue.offer(events, { type: "silent", reason: error.message });
            }),
          );
        }),
      ),
    );
  });

  const answer = Effect.fn("VoiceChat.answer")(function* (
    input: VoiceChatReplyInput,
    exchange: Exchange,
    events: Events,
  ) {
    const { threadId, messageId } = input;
    const pieces = yield* Queue.make<string, Cause.Done>();
    const speaking = yield* voice(pieces, input.speech, events).pipe(Effect.forkScoped);
    const utter = (texts: ReadonlyArray<string>) => {
      for (const text of texts) {
        exchange.reply += `${exchange.reply === "" ? "" : " "}${text}`;
        Queue.offerUnsafe(pieces, text);
      }
    };

    const ask = Effect.fn("VoiceChat.ask")(function* () {
      const spoken = makeSpokenText();
      const { messages, working, systemPrompt } = yield* readChat(threadId);
      const talk = yield* talkFor(threadId, input.modelSelection, systemPrompt);
      const missed = messages.filter(
        ({ id, role, streaming, text }) =>
          !talk.told.has(id) &&
          !streaming &&
          text.trim() !== "" &&
          (role === "user" || role === "assistant"),
      );
      const asking = unsettled
        .values()
        .some((other) => other !== exchange && other.sessionId === input.sessionId && other.job);
      /** Whether the rest of the reply is wanted. */
      const take = (ready: ReadonlyArray<string>): boolean => {
        if (spoken.marks.has("skip")) return false;
        if (
          exchange.job === undefined &&
          (spoken.marks.has("work") || spoken.marks.has("change"))
        ) {
          exchange.job = spoken.marks.has("change") ? "auto" : "queue";
          const click = exchange.held
            ? null
            : clickNeeded({ said: exchange.said, unlocked: unlocked.has(input.sessionId) });
          Queue.offerUnsafe(events, { type: "working", click });
          if (click !== null) {
            utter([CLICK_LINES[click]]);
            return false;
          }
        }
        utter(ready);
        return true;
      };
      talk.replies += 1;
      let wanted = true;
      yield* talk.conversation
        .say(
          voiceMessage({
            text: input.text,
            addressed: input.addressed,
            talkedOver: input.talkedOver,
            missed: missed.map(lineOf),
            jobs: [
              ...(working ? (["running"] as const) : []),
              ...(asking ? (["asking"] as const) : []),
              ...(talk.calledOff ? (["calledOff"] as const) : []),
            ],
          }),
        )
        .pipe(
          Stream.timeoutOrElse({
            duration: SILENCE,
            orElse: () => Stream.fail(new VoiceChatError({ reason: "model-failed" })),
          }),
          Stream.runForEachWhile((delta) =>
            Effect.sync(() => {
              for (const { id } of missed) talk.told.add(id);
              talk.told.add(messageId).add(spokenReplyMessageId(messageId));
              talk.calledOff = false;
              wanted = take(spoken.push(delta));
              return wanted;
            }),
          ),
          Effect.mapError((cause) =>
            cause._tag === "VoiceChatError"
              ? cause
              : new VoiceChatError({ reason: "model-failed", cause }),
          ),
        );
      if (wanted) take(spoken.end());
      return spoken.marks;
    });

    const warm = talks.get(threadId);
    const marks = yield* ask().pipe(
      Effect.catchIf(
        (error) =>
          // A warm session can die between replies, as after an update. A new one catches up.
          warm?.instance.openConversation !== undefined &&
          talks.get(threadId) === warm &&
          error.reason === "model-failed" &&
          exchange.reply === "" &&
          exchange.job === undefined,
        () => drop(threadId).pipe(Effect.andThen(ask())),
      ),
      // Talking over a reply interrupts it instead, which keeps the session.
      Effect.tapError(() => drop(threadId)),
    );
    if (marks.has("skip")) {
      unsettled.delete(messageId);
      yield* Queue.offer(events, { type: "skipped" });
      return;
    }
    if (exchange.job !== undefined && exchange.reply === "") utter(["On it."]);
    yield* Queue.end(pieces);
    yield* Fiber.join(speaking);
    yield* Queue.offer(events, { type: "done", closing: marks.has("bye") });
  });

  return VoiceChat.of({
    open: Effect.fn("VoiceChat.open")(function* (input) {
      yield* closeWhenIdle(input.threadId);
      yield* Effect.all(
        [
          readChat(input.threadId).pipe(
            Effect.flatMap(({ systemPrompt }) =>
              talkFor(input.threadId, input.modelSelection, systemPrompt),
            ),
          ),
          input.speech?.provider === "local"
            ? localSpeech.prepare(input.speech.model)
            : Effect.void,
        ],
        { concurrency: 2, discard: true },
      );
    }),

    reply: (input) =>
      Stream.callback<VoiceChatReplyEvent, VoiceChatError>((events) =>
        Effect.gen(function* () {
          yield* closeWhenIdle(input.threadId);
          const exchange: Exchange = {
            threadId: input.threadId,
            sessionId: input.sessionId,
            said: input.text,
            held: input.held ?? false,
            modelSelection: input.modelSelection,
            reply: "",
            job: undefined,
          };
          unsettled.set(input.messageId, exchange);
          yield* answer(input, exchange, events).pipe(
            Effect.tapError(() => Effect.sync(() => unsettled.delete(input.messageId))),
          );
          yield* Queue.end(events);
        }),
      ).pipe(Stream.withSpan("VoiceChat.reply")),

    say: (input) =>
      Stream.callback<VoiceChatReplyEvent, VoiceChatError>((events) =>
        Effect.gen(function* () {
          const spoken = makeSpokenText();
          const pieces = yield* Queue.make<string, Cause.Done>();
          Queue.offerAllUnsafe(pieces, [...spoken.push(input.text), ...spoken.end()]);
          yield* Queue.end(pieces);
          yield* voice(pieces, input.speech, events);
          yield* Queue.end(events);
        }),
      ).pipe(Stream.withSpan("VoiceChat.say")),

    settle: Effect.fn("VoiceChat.settle")(function* ({ threadId, messageId, outcome, clicked }) {
      const exchange = unsettled.get(messageId);
      if (exchange?.threadId !== threadId) {
        if (outcome === "withdrawn") return;
        // Asked again after an answer that got lost, or after this server forgot it.
        const { messages } = yield* readChat(threadId);
        if (messages.some(({ id }) => id === messageId)) return;
        return yield* new VoiceChatError({ reason: clicked ? "not-sent" : "not-saved" });
      }
      // Cut off before they heard that it was taken, a job is not one they count on.
      if (outcome === "withdrawn" || (exchange.job !== undefined && outcome !== "heard")) {
        unsettled.delete(messageId);
        const talk = talks.get(threadId);
        if (exchange.job !== undefined && talk !== undefined) talk.calledOff = true;
        return;
      }
      if (exchange.job !== undefined) {
        if (clicked === true) unlocked.add(exchange.sessionId);
        else if (
          !exchange.held &&
          clickNeeded({ said: exchange.said, unlocked: unlocked.has(exchange.sessionId) }) !== null
        )
          return yield* new VoiceChatError({ reason: "needs-click" });
      }
      yield* save(messageId, exchange, outcome === "heard" ? exchange.reply : outcome.cutAfter);
      // Only now: what could not be saved stays for another try.
      unsettled.delete(messageId);
    }),

    close: Effect.fn("VoiceChat.close")(function* ({ threadId, sessionId }) {
      yield* FiberMap.remove(idle, threadId);
      yield* end(threadId, sessionId);
      unlocked.delete(sessionId);
    }),
  });
});

export const layer = Layer.effect(VoiceChat, make);
