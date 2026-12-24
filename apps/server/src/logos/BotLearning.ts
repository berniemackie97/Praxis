import {
  type AgentProfile,
  type AgentProfileId,
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  messageAuthor,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { routineSpan } from "@t3tools/shared/observability";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  type HeardMessage,
  keptEntries,
  LearningAnswer,
  learnedFrom,
  learningPrompt,
  oneCallOf,
} from "./learningPass.ts";
import * as BotMind from "./BotMind.ts";
import * as BotMindStore from "./BotMindStore.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";

/**
 * Learns from a bot's chats in the background. It reads a chat once it has been quiet, with the
 * bot's own provider on its cheapest model and no tools. Code checks every suggestion before it is
 * saved.
 */

const QUIET = Duration.seconds(90);
const ENOUGH_MESSAGES = 12;
const RESPONSE_TIMEOUT = "90 seconds";
const LEASE = Duration.minutes(4);
const AT_ONCE = 2;
const RECENT_MESSAGES = 400;
const MESSAGES_BEFORE = 4;
const RETRY_AFTER = [2, 10, 60, 240].map(Duration.minutes);
const NO_MODEL_RETRY = Duration.minutes(30);
const RETIRED_KEPT = Duration.days(30);

const UNFINISHED = ["preparing", "queued", "starting", "running", "waiting"] as const;

const encodeAnswer = Schema.encodeSync(Schema.fromJsonString(LearningAnswer));

const teachingMessages = (messages: ReadonlyArray<OrchestrationV2ConversationMessage>): number =>
  messages.filter((message) => {
    const author = messageAuthor(message);
    return author === "owner" || author === "agent";
  }).length;

/** An answer on a question card repeats the question, which the person did not write. */
const answered = (
  said: Pick<HeardMessage, "ref" | "text" | "createdAt">,
  questions: ReadonlyArray<string>,
): ReadonlyArray<HeardMessage> => {
  const asked = questions.filter((question) => said.text.includes(`${question}\n`));
  const answer = asked.reduce((text, question) => text.replace(`${question}\n`, ""), said.text);
  return [
    ...(asked.length === 0 ? [] : [{ ...said, speaker: "BOT" as const, text: asked.join("\n\n") }]),
    { ...said, speaker: "PERSON", text: answer },
  ];
};

export const learnLater = Effect.fn("BotLearning.learnLater")(function* (
  store: BotMindStore.BotMindStore["Service"],
  input: {
    readonly profile: AgentProfile;
    readonly threadId: ThreadId;
    readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  },
) {
  const { profile, threadId, messages } = input;
  const now = yield* DateTime.now;
  if (profile.learnsFromChats !== true) return yield* store.passOver(threadId, now);
  const [first] = messages;
  const teaching = teachingMessages(messages);
  if (first === undefined || teaching === 0) return;
  yield* store.heard({
    threadId,
    profileId: profile.id,
    messages: teaching,
    enough: ENOUGH_MESSAGES,
    from: first.createdAt,
    now,
    dueAt: DateTime.addDuration(now, QUIET),
  });
});

/** Only the bot's own provider: the person chose who reads what they tell it. */
function learningModel(input: {
  readonly provider: ServerProvider | undefined;
  readonly thread: ModelSelection;
  /** Used when it is on the same provider. */
  readonly smallJobs: ModelSelection;
  readonly now: number;
}): ModelSelection | undefined {
  const { provider, thread, smallJobs, now } = input;
  if (
    provider === undefined ||
    !provider.enabled ||
    !provider.installed ||
    provider.status === "error" ||
    provider.auth.status === "unauthenticated" ||
    !isProviderAvailable(provider) ||
    !isProviderTextGenerationCapable(provider)
  ) {
    return undefined;
  }
  const small =
    DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[provider.driver] ??
    DEFAULT_MODEL_BY_PROVIDER[provider.driver];
  const candidates = [
    ...(smallJobs.instanceId === thread.instanceId ? [smallJobs] : []),
    ...(small === undefined ? [] : [{ instanceId: thread.instanceId, model: small }]),
    thread,
  ];
  return candidates.find(({ model }) => {
    const listed = provider.models.find((candidate) => candidate.slug === model);
    return (
      listed !== undefined &&
      listed.supportsTextGeneration !== false &&
      exhaustedUsageWindow(provider, now, model) === undefined
    );
  });
}

const describeBot = (
  { name, brief, description, instructions }: AgentProfile,
  circle: BotMind.BotCircle,
): string => {
  const names = (ids: ReadonlyArray<AgentProfile["id"]>) =>
    ids.flatMap((id) => circle.names.get(id) ?? []).join(", ");
  const groups = circle.groups.filter(({ id }) => circle.ledGroupIds.has(id));
  const members = groups.map((group) => {
    const ids = [...group.botIds, ...group.tiers.flatMap((tier) => tier.botIds)];
    return { name: group.name, ids: ids.filter((id) => circle.led.has(id)) };
  });
  const grouped = new Set(members.flatMap(({ ids }) => ids));
  const loose = [...circle.led].filter((id) => !grouped.has(id));
  const direct = [...circle.leads].flatMap(([id, rank]) => (rank === 0 ? [id] : []));
  return [
    `${name}, ${brief ?? description ?? "an assistant"}`,
    instructions.slice(0, 600),
    members.length === 0
      ? ""
      : `Runs the groups ${members.map((group) => `${group.name} (${names(group.ids)})`).join(" and ")}`,
    loose.length === 0 ? "" : `Runs ${names(loose)}`,
    direct.length === 0 ? "" : `Works for ${names(direct)}`,
  ]
    .map((part) => BotMind.oneLine(part).replace(/[.]+$/u, ""))
    .filter((part) => part !== "")
    .join(". ");
};

export const make = Effect.gen(function* () {
  const store = yield* BotMindStore.BotMindStore;
  const botMind = yield* BotMind.BotMind;
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const agentProfiles = yield* AgentProfileService.AgentProfileService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Outside every project, so no project instructions reach the call.
  const cwd = path.join(config.providerStatusCacheDir, "bots");

  /** Leaves out what guests, schedules and the app wrote. */
  const listen = Effect.fn("BotLearning.listen")(function* (
    profile: AgentProfile,
    thread: OrchestrationV2AppThread,
    messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
    circle: BotMind.BotCircle,
  ) {
    const forgotten = yield* memory.forgotten(
      profile.id,
      messages.map((message) => ({
        ref: BotMind.messageRef(message),
        createdAt: message.createdAt,
      })),
    );
    const isForgotten = (message: OrchestrationV2ConversationMessage) =>
      forgotten.has(BotMind.messageRef(message));
    // A reply can repeat a forgotten message, so it is left out too.
    const hiddenRuns = new Set(
      messages.flatMap((message) =>
        message.runId !== null && (isForgotten(message) || messageAuthor(message) === "guest")
          ? [message.runId]
          : [],
      ),
    );
    const senders = new Map(
      yield* Effect.forEach(
        new Set(messages.flatMap((message) => message.senderThreadId ?? [])),
        (threadId) =>
          projections.getThreadRecords(threadId, []).pipe(
            Effect.map(({ thread: sending }) => sending.agentProfile),
            Effect.orElseSucceed(() => undefined),
            Effect.map((binding) => [threadId, binding] as const),
          ),
      ),
    );
    const questions = messages.some(BotMind.isAnswer)
      ? (yield* projections.getThreadRecords(thread.id, ["turnItems"], {
          turnItemTypes: ["user_input_request"],
        })).turnItems.flatMap((item) =>
          item.type === "user_input_request" ? item.questions.map(({ question }) => question) : [],
        )
      : [];
    return messages.flatMap((message): ReadonlyArray<HeardMessage> => {
      const author = messageAuthor(message);
      const isHidden =
        isForgotten(message) ||
        (author === "self" && message.runId !== null && hiddenRuns.has(message.runId));
      if (isHidden || message.text.trim() === "") return [];
      const said = {
        ref: BotMind.messageRef(message),
        text: message.text,
        createdAt: message.createdAt,
      };
      if (author === "owner" && BotMind.isAnswer(message)) return answered(said, questions);
      if (author === "owner") return [{ ...said, speaker: "PERSON" }];
      if (author === "self") return [{ ...said, speaker: "BOT" }];
      if (author !== "agent") return [];
      const sender =
        message.senderThreadId === undefined ? undefined : senders.get(message.senderThreadId);
      if (sender === undefined) return [{ ...said, speaker: "OTHER" }];
      const { profileId } = sender;
      const isLead = circle.leads.has(profileId) && circle.worksIn(profileId, thread.projectId);
      return [
        {
          ...said,
          speaker: isLead ? "LEAD" : "OTHER",
          name: circle.names.get(profileId) ?? sender.name,
          profileId,
        },
      ];
    });
  });

  const learnerOf = Effect.fn("BotLearning.learnerOf")(function* (profileId: AgentProfileId) {
    const found = yield* agentProfiles
      .get(profileId)
      .pipe(Effect.catchTags({ AgentProfileNotFoundError: () => Effect.undefined }));
    return found?.archivedAt == null && found?.learnsFromChats === true ? found : undefined;
  });

  const learnFrom = Effect.fn("BotLearning.learnFrom")(function* (job: BotMindStore.LearningJob) {
    const { threadId, learnedTo, contextFrom } = job;
    const profile = yield* learnerOf(job.profileId);
    const isNew = (message: { readonly createdAt: DateTime.Utc }) =>
      DateTime.isGreaterThan(message.createdAt, learnedTo);
    const readChat = (window: { readonly recentMessageLimit?: number }) =>
      projections
        .getThreadRecords(threadId, ["messages", "runs"], { ...window, runStatuses: UNFINISHED })
        .pipe(Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.undefined }));
    const recent = yield* readChat({ recentMessageLimit: RECENT_MESSAGES });
    const [oldest] = recent?.messages ?? [];
    // One long run can fill the window and push out what the person said before it.
    const read =
      recent?.messages.length === RECENT_MESSAGES && oldest !== undefined && isNew(oldest)
        ? yield* readChat({})
        : recent;
    if (profile === undefined || read === undefined || read.thread.deletedAt !== null) {
      return yield* store.drop(threadId);
    }
    const { thread } = read;
    // Runs still going are read after they end.
    const unfinished = new Set(read.runs.map((run) => run.id));
    const settled = read.messages.filter(
      (message) => message.runId === null || !unfinished.has(message.runId),
    );
    const waiting = settled.filter(isNew);
    const end = waiting.at(-1)?.createdAt ?? learnedTo;

    const circle = yield* botMind.circle(profile.id);
    const said = yield* listen(profile, thread, settled, circle);
    const unheard = said.filter(isNew);
    const heard = oneCallOf(unheard);
    if (!unheard.some((message) => message.speaker !== "BOT")) {
      return yield* store.finish(job, { to: end, messages: teachingMessages(waiting) });
    }
    const isAll = heard.length === unheard.length;
    const to = isAll ? end : heard.at(-1)!.createdAt;

    const now = yield* DateTime.now;
    const today = BotMind.localDay(now);
    const instance = yield* providers.getInstance(thread.modelSelection.instanceId);
    const modelSelection = learningModel({
      provider: instance === undefined ? undefined : yield* instance.snapshot.getSnapshot,
      thread: thread.modelSelection,
      smallJobs: (yield* settings.getSettings).textGenerationModelSelection,
      now: DateTime.toEpochMillis(now),
    });
    const spend = { profileId: profile.id, day: today.day };
    // Waiting for a model or for tomorrow is not a failed try.
    const untried = { ...job, attempts: 0 };
    if (modelSelection === undefined) {
      yield* store.record({ ...spend, paused: "no-model" });
      return yield* store.postpone(untried, DateTime.addDuration(now, NO_MODEL_RETRY));
    }
    // Counted before the call, so a crash cannot leave a call uncounted.
    if (!(yield* store.reserve(profile.id, today.day, BotMind.LEARNING_CALLS_PER_DAY))) {
      yield* store.record({ ...spend, paused: "daily-limit" });
      const local = DateTime.setZone(now, DateTime.zoneMakeLocal());
      const tomorrow = DateTime.startOf(DateTime.add(local, { days: 1 }), "day");
      return yield* store.postpone(untried, DateTime.toUtc(tomorrow));
    }

    const { own, fromLeads } = yield* botMind.heldBy(circle);
    const kept = keptEntries(own, fromLeads);
    const prompt = learningPrompt({
      bot: describeBot(profile, circle),
      today: today.spoken,
      kept,
      circle,
      before: said
        .filter(
          (message) => !isNew(message) && DateTime.isGreaterThan(message.createdAt, contextFrom),
        )
        .slice(-MESSAGES_BEFORE),
      heard,
    });
    yield* fileSystem.makeDirectory(cwd, { recursive: true });
    const answer = yield* textGeneration.generateObject({
      cwd,
      prompt,
      outputSchema: LearningAnswer,
      modelSelection,
      projectId: thread.projectId,
      responseTimeout: RESPONSE_TIMEOUT,
      sameProviderOnly: true,
    });
    // Learning may have been switched off during the call.
    const learner = yield* learnerOf(profile.id);
    if (learner === undefined) return yield* store.drop(threadId);
    const isScratch = yield* managedFolders.isScratchProject(thread.projectId);
    yield* botMind.learned(
      profile.id,
      learnedFrom({
        answer,
        heard,
        kept,
        circle,
        learns: learner.learns ?? "everything",
        projectId: isScratch ? undefined : thread.projectId,
        today: today.day,
      }),
    );
    yield* store.record({
      ...spend,
      tokens: Math.ceil((prompt.length + encodeAnswer(answer).length) / 4),
      learnedAt: yield* DateTime.now,
      paused: null,
    });
    yield* store.finish(job, {
      to,
      messages: teachingMessages(
        waiting.filter((message) => !DateTime.isGreaterThan(message.createdAt, to)),
      ),
      moreAt: isAll ? undefined : now,
    });
  });

  /** Retries later with growing delays, then gives up on these messages. */
  const giveTime = Effect.fn("BotLearning.giveTime")(function* (
    job: BotMindStore.LearningJob,
    cause: Cause.Cause<unknown>,
  ) {
    yield* Effect.logWarning("A bot could not learn from a chat", {
      threadId: job.threadId,
      profileId: job.profileId,
      attempts: job.attempts,
      cause,
    });
    const now = yield* DateTime.now;
    const wait = RETRY_AFTER[job.attempts - 1];
    if (job.attempts > 1) {
      yield* store.record({
        profileId: job.profileId,
        day: BotMind.localDay(now).day,
        paused: "failing",
      });
    }
    yield* wait === undefined
      ? store.finish(job, { to: now, messages: Number.MAX_SAFE_INTEGER })
      : store.postpone(job, DateTime.addDuration(now, wait));
  });

  const learnAll = Effect.gen(function* () {
    while (true) {
      const now = yield* DateTime.now;
      const job = yield* store.claim({ now, leaseUntil: DateTime.addDuration(now, LEASE) });
      if (job === undefined) return;
      yield* learnFrom(job).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => giveTime(job, cause),
        ),
      );
    }
  });

  let tidiedOn = "";
  /** Once a day: retires what is over and deletes what was retired a month ago. */
  const tidy = Effect.fn("BotLearning.tidy")(function* (now: DateTime.Utc) {
    const { day } = BotMind.localDay(now);
    if (day === tidiedOn) return;
    tidiedOn = day;
    const profiles = yield* agentProfiles.list({ includeArchived: true });
    const records = yield* memory.minds(
      profiles.map((profile) => profile.id),
      { moments: 0 },
    );
    for (const record of records) {
      if (BotMind.isOver(LogosMemoryService.mindOf(record), day)) yield* memory.retire(record);
    }
    yield* memory.eraseRetired(DateTime.subtractDuration(now, RETIRED_KEPT));
  });

  return Effect.fn("BotLearning.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    yield* tidy(now);
    if (!(yield* store.isDue(now))) return;
    yield* Effect.all(
      Array.from({ length: AT_ONCE }, () => learnAll),
      { concurrency: "unbounded", discard: true },
    );
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* make;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("bot-learning", sweep());
  }),
);
