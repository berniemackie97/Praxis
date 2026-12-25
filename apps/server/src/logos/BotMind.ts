import {
  type AgentProfileId,
  agentProfileNameKey,
  type BotGroup,
  isAgentProfileEligibleInProject,
} from "@t3tools/contracts/agentProfile";
import {
  type BotLearningState,
  type BotMindEntry,
  BotMindError,
  type BotMindForgetAllInput,
  type BotMindForgetInput,
  type BotMindPromptEntry,
  type BotMindRememberInput,
  type BotMindReviseInput,
  BotMindSnapshot,
  type BotMindSubscribeInput,
  BOT_RULES_MAX,
  type BotRuleLine,
  type BotSkill,
  type BotSkillSaveInput,
} from "@t3tools/contracts/botMind";
import {
  isDelegatedAppThread,
  messageAuthor,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import {
  isWorkMind,
  type MemoryId,
  type MemoryLimit,
  type MemoryMindTraits,
  type MemoryOperationError,
  type MemoryRecord,
} from "@t3tools/contracts/logosMemory";
import { MessageId, type ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import { botRelations, ledBots } from "../argos/agentProfiles/botManagement.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { teamStanding } from "@t3tools/shared/botTeams";
import * as BotMindStore from "./BotMindStore.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";
import { mindOf, type MindWrite } from "./LogosMemoryService.ts";
import { saveSkill, skillsOf, undoSkill } from "./botSkills.ts";
import type { ForgettableMessage } from "./MemoryStore.ts";

/**
 * Every entry needs proof of who said it. The proof comes from the server's own record of the
 * message and is kept as evidence.
 */

const QUOTE_MAX = 2_000;
const MOMENTS_PER_PAGE = 30;
const ACTIVE_MIND_CHARS = 1_400;
const OPEN_DAYS_AFTER = 14;
const STRUGGLING_AFTER = 3;
/** How often a broken rule is reworded before the person is told. */
export const RULE_REWRITES_MAX = STRUGGLING_AFTER - 1;
export const LEARNING_CALLS_PER_DAY = 40;

export const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();
/** Compares by words only, because models change quotes and case. */
export const wordsOf = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export const sameWords = (left: string, right: string): boolean => wordsOf(left) === wordsOf(right);

export const localDay = (now: DateTime.Utc) => {
  const local = DateTime.setZone(now, DateTime.zoneMakeLocal());
  return {
    day: DateTime.formatIsoDate(local),
    spoken: DateTime.formatIntl(
      local,
      new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    ).replaceAll(",", ""),
  };
};

const addDays = (day: string, days: number): string =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days }));

export const isOver = ({ part, until }: MemoryMindTraits, today: string): boolean =>
  until !== undefined && (part === "open" ? addDays(until, OPEN_DAYS_AFTER) : until) < today;

const sourceOf = (memory: MemoryRecord): BotMindEntry["source"] => {
  const evidence = memory.evidence.find((entry) => entry.kind === "message");
  const cut = evidence?.ref.indexOf("/") ?? -1;
  return evidence === undefined || cut <= 0 || cut === evidence.ref.length - 1
    ? undefined
    : {
        threadId: ThreadId.make(evidence.ref.slice(0, cut)),
        messageId: MessageId.make(evidence.ref.slice(cut + 1)),
        ...(evidence.quote === undefined ? {} : { quote: evidence.quote }),
      };
};

export const messageRef = (message: {
  readonly threadId: ThreadId;
  readonly id: MessageId;
}): string => `${message.threadId}/${message.id}`;

const storeError = (cause: unknown) => new BotMindError({ reason: "store-error", cause });

export interface BotCircle {
  readonly profileId: AgentProfileId;
  /** Includes archived bots, which may have taught something. */
  readonly names: ReadonlyMap<AgentProfileId, string>;
  readonly groups: ReadonlyArray<BotGroup>;
  /** 0 is the nearest lead. */
  readonly leads: ReadonlyMap<AgentProfileId, number>;
  readonly equals: ReadonlyArray<AgentProfileId>;
  readonly led: ReadonlySet<AgentProfileId>;
  readonly ledGroupIds: ReadonlySet<string>;
  /** Its own group and the ones above. */
  readonly groupIds: ReadonlySet<string>;
  readonly worksIn: (profileId: AgentProfileId, projectId: ProjectId | undefined) => boolean;
}

export interface BotMindThread {
  readonly profileId: AgentProfileId;
  readonly projectId: ProjectId | undefined;
  /** False for work another bot handed over. The bot then gets only its work entries. */
  readonly withPerson: boolean;
  /** The task already carries the limits it needs. */
  readonly limitsMatched?: boolean;
}

/** The person's answer on a question card, whoever words it. */
export const isAnswer = ({ id }: Pick<OrchestrationV2ConversationMessage, "id">): boolean =>
  id.startsWith("async-answer:");

/** Entries about the person are used only when the person is in the chat. */
export const isWithPerson = (
  thread: Pick<OrchestrationV2AppThread, "lineage" | "delegatedFrom" | "workflowRun">,
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
): boolean =>
  !isDelegatedAppThread(thread) &&
  thread.workflowRun === undefined &&
  messages.every((message) => {
    const author = messageAuthor(message);
    // The person's schedules and the app's notices count as the person.
    return author === "owner" || author === "automation" || isAnswer(message);
  });

export interface CarriedEntry extends BotMindPromptEntry {
  readonly id: string;
  readonly revision: number;
}

export interface CarriedRule extends BotRuleLine {
  readonly id: string;
  readonly revision: number;
}

export interface CarriedMind {
  readonly rules: ReadonlyArray<CarriedRule>;
  readonly active: ReadonlyArray<CarriedEntry>;
  readonly more: boolean;
  readonly over: ReadonlyArray<{ readonly id: string; readonly text: string }>;
  readonly skills: ReadonlyArray<BotSkill>;
}

export interface HeldLimit extends MemoryLimit {
  readonly entryId: MemoryId;
  readonly revision: number;
  readonly owner: { readonly id: AgentProfileId; readonly name: string };
  readonly text: string;
  readonly private: boolean;
}

export type LearnedChange = { readonly message: ForgettableMessage } & (
  | { readonly op: "add"; readonly owner: AgentProfileId; readonly write: MindWrite }
  | { readonly op: "replace"; readonly entry: MemoryRecord; readonly write: MindWrite }
  | { readonly op: "retire"; readonly entry: MemoryRecord }
);

const EVERYONE = ["everyone below me", "everyone", "team", "my team"];

/**
 * `wanted` is `me`, everyone, or a bot in `mayReach` or a group below it. Undefined when nothing
 * matches.
 */
export const whomFor = (
  around: BotCircle,
  wanted: string | undefined,
  mayReach: ReadonlySet<AgentProfileId>,
): AgentProfileId | NonNullable<MemoryMindTraits["audience"]> | undefined => {
  const named = (id: AgentProfileId) => agentProfileNameKey(around.names.get(id) ?? "");
  const key = agentProfileNameKey(wanted ?? "me");
  if (key === "" || key === "me" || key === named(around.profileId)) return around.profileId;
  if (EVERYONE.includes(key)) return around.led.size === 0 ? around.profileId : { kind: "team" };
  const bot = [...mayReach].find((id) => named(id) === key);
  if (bot !== undefined) return bot;
  const group = around.groups.find(
    ({ id, name }) => around.ledGroupIds.has(id) && agentProfileNameKey(name) === key,
  );
  return group === undefined ? undefined : { kind: "group", groupId: group.id };
};

const isTeamRule = (memory: MemoryRecord) => mindOf(memory).audience !== undefined;

const reaches = (memory: MemoryRecord, circle: BotCircle): boolean => {
  const { audience } = mindOf(memory);
  return (
    audience?.kind === "team" || (audience !== undefined && circle.groupIds.has(audience.groupId))
  );
};

/**
 * Order: the person to this bot, the person to its team, then its leads from the top down. Rules
 * from a former lead come last.
 */
const rulesOf = (
  own: ReadonlyArray<MemoryRecord>,
  fromLeads: ReadonlyArray<MemoryRecord>,
  circle: BotCircle,
  projectId: ProjectId | undefined,
  today: string,
): ReadonlyArray<CarriedRule> => {
  const inTeam = circle.leads.size + circle.led.size + circle.equals.length > 0;
  const ranked = [...own.filter((memory) => !isTeamRule(memory)), ...fromLeads].flatMap(
    (memory) => {
      const mind = mindOf(memory);
      const { part, taughtBy, audience } = mind;
      if (part !== "how" || isOver(mind, today)) return [];
      const rank = taughtBy === undefined ? undefined : circle.leads.get(taughtBy);
      const leads = rank !== undefined && circle.worksIn(taughtBy!, projectId);
      // A team rule ends when its author stops leading the team. A personal one stays.
      if (audience !== undefined && taughtBy !== undefined && !leads) return [];
      const weight =
        taughtBy === undefined
          ? audience === undefined
            ? Infinity
            : Number.MAX_SAFE_INTEGER
          : leads
            ? rank
            : -1;
      const speaker =
        taughtBy === undefined
          ? "From the person"
          : leads
            ? `From ${circle.names.get(taughtBy)}`
            : undefined;
      return [
        {
          weight,
          rule: {
            id: memory.id as string,
            revision: memory.revision,
            text: memory.text,
            ...(mind.allows === true ? { allows: true } : {}),
            ...(inTeam && speaker !== undefined
              ? { from: audience === undefined ? speaker : `${speaker}, for the whole team` }
              : {}),
          },
        },
      ];
    },
  );
  const rules = ranked
    .toSorted((left, right) => right.weight - left.weight)
    .map(({ rule }) => rule);
  return rules
    .filter((rule, index) => rules.findIndex((other) => sameWords(other.text, rule.text)) === index)
    .slice(0, BOT_RULES_MAX);
};

const LIMIT_SUBJECT: Record<MemoryLimit["kinds"][number], string> = {
  food: "food or drink",
  medicine: "medicine or treatment",
  body: "anything physical for someone",
  data: "deleting or changing files or records",
  money: "spending money",
  public: "publishing or sending something outside",
};

/**
 * For work whose limits were not matched, such as a task in a chat the bot was called into. A
 * private limit shows only its approved line, or that there is one.
 */
const unmatchedLimits = (
  own: ReadonlyArray<MemoryRecord>,
  projectId: ProjectId | undefined,
  today: string,
): ReadonlyArray<CarriedRule> => {
  const rules = own.flatMap((memory): ReadonlyArray<CarriedRule> => {
    const mind = mindOf(memory);
    const { limit } = mind;
    if (limit === undefined || isOver(mind, today) || isWorkMind(memory, projectId)) return [];
    const isPrivate = memory.sensitivity === "private";
    const line = isPrivate && limit.approved !== true ? undefined : limit.line;
    const words = isPrivate ? line : (line ?? memory.text);
    const about = limit.kinds.map((kind) => LIMIT_SUBJECT[kind]).join(" or ");
    const isSayable = words !== undefined && (limit.who === "home" || limit.who === "any");
    const text = isSayable
      ? `${about === "" ? "For work" : `For work about ${about}`}${limit.who === "home" ? " that is for the person, their family or guests" : ""}: ${words}`
      : `You keep something private${about === "" ? "" : ` about ${about}`} that this chat does not show. If the work here could touch it, do not guess: say that the person should ask you in your own chat.`;
    return [{ id: memory.id, revision: memory.revision, text }];
  });
  return rules.filter(
    ({ text }, index) => rules.findIndex((other) => sameWords(other.text, text)) === index,
  );
};

/**
 * Critical entries are always in. The rest take turns by part, newest first, until the room is used
 * up.
 */
const activeMind = (
  own: ReadonlyArray<MemoryRecord>,
  thread: BotMindThread,
  today: string,
): Pick<CarriedMind, "active" | "more"> => {
  const entries = own.flatMap((memory) => {
    const mind = mindOf(memory);
    const readable = thread.withPerson || isWorkMind(memory, thread.projectId);
    if (!readable || mind.part === "how" || mind.part === "moment" || isOver(mind, today))
      return [];
    const entry: CarriedEntry = {
      id: memory.id,
      revision: memory.revision,
      part: mind.part,
      text: memory.text,
      private: memory.sensitivity === "private",
      critical: mind.limit !== undefined,
      until: mind.until,
    };
    return [entry];
  });
  const kept = new Set(entries.filter((entry) => entry.critical));
  let room = ACTIVE_MIND_CHARS;
  for (const entry of kept) room -= entry.text.length;
  const newest = entries.toReversed().filter((entry) => !entry.critical);
  const queues = [
    newest.filter((entry) => entry.private),
    ...(["open", "about", "notes"] as const).map((part) =>
      newest.filter((entry) => entry.part === part && !entry.private),
    ),
  ];
  for (let turn = 0; queues.some((queue) => queue.length > turn); turn += 1) {
    for (const queue of queues) {
      const entry = queue[turn];
      if (entry === undefined || entry.text.length > room) continue;
      kept.add(entry);
      room -= entry.text.length;
    }
  }
  return { active: entries.filter((entry) => kept.has(entry)), more: kept.size < entries.length };
};

export class BotMind extends Context.Service<
  BotMind,
  {
    readonly read: (input: BotMindSubscribeInput) => Effect.Effect<BotMindSnapshot, BotMindError>;
    readonly changes: (
      input: BotMindSubscribeInput,
    ) => Stream.Stream<BotMindSnapshot, BotMindError>;
    /** Nobody but the person, their schedules and the app speaks in the turn. */
    readonly answersPerson: (threadId: ThreadId, runId: RunId | null) => Effect.Effect<boolean>;
    readonly carried: (thread: BotMindThread) => Effect.Effect<CarriedMind, BotMindError>;
    readonly anyForgotten: (
      entryIds: ReadonlyArray<string>,
    ) => Effect.Effect<boolean, BotMindError>;
    readonly circle: (profileId: AgentProfileId) => Effect.Effect<BotCircle, BotMindError>;
    /**
     * The messages of this turn must all be from the person, or all from one bot above this one.
     * `for` is `me`, `everyone below me`, or a bot or group below it.
     */
    readonly rememberFromTurn: (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId | null;
      readonly rule: string;
      readonly for?: string | undefined;
    }) => Effect.Effect<BotMindEntry, BotMindError>;
    readonly rememberFromMessage: (
      input: BotMindRememberInput,
    ) => Effect.Effect<BotMindEntry, BotMindError>;
    readonly heldBy: (circle: BotCircle) => Effect.Effect<
      {
        readonly own: ReadonlyArray<MemoryRecord>;
        readonly fromLeads: ReadonlyArray<MemoryRecord>;
      },
      BotMindError
    >;
    readonly limitsOf: (
      profileIds: ReadonlyArray<AgentProfileId>,
    ) => Effect.Effect<ReadonlyArray<HeldLimit>, BotMindError>;
    /** The person typed in the turn, and no bot did. */
    readonly askedByPerson: (threadId: ThreadId, runId: RunId) => Effect.Effect<boolean>;
    readonly allow: (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly for: AgentProfileId;
      readonly what: string;
    }) => Effect.Effect<BotMindEntry, BotMindError>;
    /** A bot may always go back to asking, so this needs no approval. */
    readonly disallow: (input: {
      readonly profileId: AgentProfileId;
      readonly what: string;
    }) => Effect.Effect<boolean, BotMindError>;
    /** Skips a change whose message was forgotten or whose entry changed since the pass read it. */
    readonly learned: (
      profileId: AgentProfileId,
      changes: ReadonlyArray<LearnedChange>,
    ) => Effect.Effect<void, BotMindError>;
    /** An entry another bot taught becomes the person's. Any other `revision` counts as gone. */
    readonly revise: (
      input: BotMindReviseInput & { readonly revision?: number },
    ) => Effect.Effect<BotMindEntry, BotMindError>;
    readonly forget: (input: BotMindForgetInput) => Effect.Effect<void, BotMindError>;
    readonly forgetAll: (input: BotMindForgetAllInput) => Effect.Effect<void, BotMindError>;
    readonly saveSkill: (input: BotSkillSaveInput) => Effect.Effect<void, BotMindError>;
    readonly undoSkill: (input: BotMindForgetInput) => Effect.Effect<void, BotMindError>;
  }
>()("t3/logos/BotMind") {}

const sameSnapshot = Schema.toEquivalence(BotMindSnapshot);

const make = Effect.gen(function* () {
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const store = yield* BotMindStore.BotMindStore;
  const agentProfiles = yield* AgentProfileService.AgentProfileService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  // Two saves at once could both miss a duplicate, and a late one could undo a forget.
  const saving = yield* Semaphore.make(1);

  const roster = Effect.fn("BotMind.roster")(function* () {
    const profiles = yield* agentProfiles.list({ includeArchived: true });
    const { groups } = yield* agentProfiles.organization;
    return { profiles, groups };
  }, Effect.mapError(storeError));

  const circleIn = (
    profileId: AgentProfileId,
    { profiles, groups }: Effect.Success<ReturnType<typeof roster>>,
  ): BotCircle => {
    const byId = new Map(profiles.map((profile) => [profile.id, profile]));
    const active = profiles.filter((profile) => profile.archivedAt == null);
    const { above, equals, groupIds } = botRelations(profileId, active, groups);
    return {
      profileId,
      names: new Map(profiles.map((profile) => [profile.id, profile.name])),
      groups,
      leads: new Map(above.flatMap((level, rank) => level.map((id) => [id, rank] as const))),
      equals,
      led: ledBots(profileId, active, groups),
      ledGroupIds: teamStanding(groups, profileId)?.ledGroupIds ?? new Set(),
      groupIds: new Set(groupIds),
      worksIn: (id, projectId) => {
        const profile = byId.get(id);
        return (
          profile !== undefined &&
          (projectId === undefined || isAgentProfileEligibleInProject(profile, projectId))
        );
      },
    };
  };

  const circle: BotMind["Service"]["circle"] = Effect.fn("BotMind.circle")(function* (profileId) {
    return circleIn(profileId, yield* roster());
  });

  const inMemory = Effect.provideService(LogosMemoryService.LogosMemoryService, memory);
  const orStoreError = Effect.mapError((cause: BotMindError | MemoryOperationError) =>
    cause._tag === "BotMindError" ? cause : storeError(cause),
  );
  const skills = (profileId: AgentProfileId) =>
    skillsOf(profileId).pipe(inMemory, Effect.mapError(storeError));

  type MindOptions = Parameters<typeof memory.minds>[1];
  const minds = (profileIds: ReadonlyArray<AgentProfileId>, options?: MindOptions) =>
    memory.minds(profileIds, options).pipe(Effect.mapError(storeError));

  /** `fromLeads` are the team rules that apply to this bot. */
  const held = Effect.fn("BotMind.held")(function* (
    around: BotCircle,
    moments?: number,
    offset?: number,
  ) {
    const records = yield* minds([around.profileId, ...around.leads.keys()], { moments, offset });
    const isOwn = ({ scope }: MemoryRecord) =>
      scope.kind === "bot" && scope.profileId === around.profileId;
    return {
      own: records.filter(isOwn),
      fromLeads: records.filter((record) => !isOwn(record) && reaches(record, around)),
    };
  });

  const entryOf = (
    record: MemoryRecord,
    around: BotCircle,
    shown?: ReadonlyArray<{ readonly threadId: string; readonly turnId: string }>,
  ): BotMindEntry => {
    const mind = mindOf(record);
    const named = (id: AgentProfileId) => ({ id, name: around.names.get(id) ?? "" });
    const source = sourceOf(record);
    const groupId = mind.audience?.kind === "group" ? mind.audience.groupId : undefined;
    const groupName = around.groups.find((group) => group.id === groupId)?.name;
    return {
      id: record.id,
      owner: named(record.scope.kind === "bot" ? record.scope.profileId : around.profileId),
      part: mind.part,
      text: record.text,
      revision: record.revision,
      ...(mind.audience === undefined ? {} : { audience: mind.audience.kind }),
      ...(groupName === undefined ? {} : { groupName }),
      ...(mind.taughtBy === undefined ? {} : { taughtBy: named(mind.taughtBy) }),
      ...(mind.passedOnBy === undefined ? {} : { passedOnBy: named(mind.passedOnBy) }),
      ...(mind.allows === true ? { allows: true } : {}),
      ...(record.sensitivity === "private" ? { private: true } : {}),
      ...(mind.limit === undefined ? {} : { limit: mind.limit }),
      ...(mind.until === undefined ? {} : { until: mind.until }),
      ...(source === undefined ? {} : { source }),
      ...((mind.broken ?? 0) < STRUGGLING_AFTER ? {} : { struggling: true }),
      ...(shown === undefined || shown.length === 0
        ? {}
        : {
            usedIn: shown.map((use) => ({
              threadId: ThreadId.make(use.threadId),
              runId: RunId.make(use.turnId),
            })),
          }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  };

  const learningOf = Effect.fn("BotMind.learningOf")(function* (profileId: AgentProfileId) {
    const profile = yield* agentProfiles
      .get(profileId)
      .pipe(
        Effect.mapError((cause) =>
          cause._tag === "AgentProfileNotFoundError"
            ? new BotMindError({ reason: "not-a-bot" })
            : storeError(cause),
        ),
      );
    const today = yield* store
      .day(profileId, localDay(yield* DateTime.now).day)
      .pipe(Effect.mapError(storeError));
    const state: BotLearningState = {
      on: profile.learnsFromChats === true,
      learns: profile.learns ?? "everything",
      ...(today.paused === undefined ? {} : { paused: today.paused }),
      ...(today.learnedAt === undefined ? {} : { lastLearnedAt: today.learnedAt }),
      callsToday: today.calls,
      callsPerDay: LEARNING_CALLS_PER_DAY,
      tokensToday: today.tokens,
    };
    return state;
  });

  const read: BotMind["Service"]["read"] = Effect.fn("BotMind.read")(function* ({
    profileId,
    momentPage,
  }) {
    const learning = yield* learningOf(profileId);
    const around = yield* circle(profileId);
    const { own, fromLeads } = yield* held(
      around,
      momentPage === undefined ? MOMENTS_PER_PAGE : MOMENTS_PER_PAGE + 1,
      momentPage === undefined ? undefined : momentPage * MOMENTS_PER_PAGE,
    );
    const moments = own.filter((record) => mindOf(record).part === "moment");
    const extra =
      momentPage !== undefined && moments.length > MOMENTS_PER_PAGE ? moments[0] : undefined;
    const records = [...own.filter((record) => record !== extra), ...fromLeads];
    const shown = yield* memory
      .shownIn(records.map((record) => record.id))
      .pipe(Effect.mapError(storeError));
    return {
      profileId,
      entries: records.map((record) => entryOf(record, around, shown.get(record.id))),
      learning,
      hasOlderMoments: extra !== undefined,
      skills: yield* skills(profileId),
    };
  });

  const readThread = (
    threadId: ThreadId,
    filter: NonNullable<Parameters<typeof projections.getThreadRecords>[2]>,
  ) =>
    projections.getThreadRecords(threadId, ["messages"], filter).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("A bot's mind could not read the thread", { threadId, cause }),
      ),
      Effect.mapError(storeError),
      Effect.flatMap(({ thread, messages }) => {
        const profileId = thread.agentProfile?.profileId;
        return profileId === undefined
          ? Effect.fail(new BotMindError({ reason: "not-a-bot" }))
          : Effect.succeed({ profileId, projectId: thread.projectId, messages });
      }),
    );

  const saveRule = Effect.fn("BotMind.saveRule")(function* (
    around: BotCircle,
    input: {
      readonly message: OrchestrationV2ConversationMessage;
      readonly rule: string;
      readonly for: AgentProfileId | NonNullable<MemoryMindTraits["audience"]>;
      readonly taughtBy?: AgentProfileId | undefined;
      readonly fixed?: boolean;
      readonly allows?: boolean;
    },
  ) {
    const text = oneLine(input.rule);
    const owner = typeof input.for === "string" ? input.for : around.profileId;
    const audience = typeof input.for === "string" ? undefined : input.for;
    const rules = (yield* minds([owner], { moments: 0 })).filter(
      (record) => mindOf(record).part === "how",
    );
    const audienceKey = (traits: MemoryMindTraits) => JSON.stringify(traits.audience ?? null);
    const known = rules.find((record) => {
      const mind = mindOf(record);
      return (
        sameWords(record.text, text) &&
        (mind.allows === true) === (input.allows === true) &&
        audienceKey(mind) === audienceKey({ part: "how", ...(audience && { audience }) }) &&
        // When the person repeats a lead's rule, it becomes the person's and is saved again.
        (mind.taughtBy === undefined || input.taughtBy !== undefined)
      );
    });
    if (known !== undefined) return entryOf(known, around);
    if (rules.length >= BOT_RULES_MAX) return yield* new BotMindError({ reason: "full" });
    const quote = Array.from(input.message.text.trim()).slice(0, QUOTE_MAX).join("").trim();
    const saved = yield* memory
      .keep(owner, {
        text,
        mind: {
          part: "how",
          ...(audience === undefined ? {} : { audience }),
          ...(input.taughtBy === undefined ? {} : { taughtBy: input.taughtBy }),
          ...(owner === around.profileId ? {} : { passedOnBy: around.profileId }),
          ...(input.fixed === true ? { fixed: true } : {}),
          ...(input.allows === true ? { allows: true } : {}),
        },
        private: false,
        evidence: [
          {
            kind: "message",
            ref: messageRef(input.message),
            ...(quote === "" ? {} : { quote }),
          },
        ],
        author: input.taughtBy === undefined ? "owner" : "agent",
        actor: input.taughtBy ?? "owner",
      })
      .pipe(Effect.mapError(storeError));
    return entryOf(saved, around);
  }, saving.withPermits(1));

  /** Checks that the entry is on this bot's page. Without it, any memory id would work. */
  const mustHold = Effect.fn("BotMind.mustHold")(function* (input: BotMindForgetInput) {
    const around = yield* circle(input.profileId);
    const { own, fromLeads } = yield* held(around);
    const record = [...own, ...fromLeads].find(({ id }) => id === input.entryId);
    if (record === undefined || record.scope.kind !== "bot") {
      return yield* new BotMindError({ reason: "not-found" });
    }
    return { around, record, owner: record.scope.profileId };
  });

  return BotMind.of({
    read,
    circle,
    heldBy: held,

    limitsOf: Effect.fn("BotMind.limitsOf")(function* (profileIds) {
      if (profileIds.length === 0) return [];
      const { profiles } = yield* roster();
      const names = new Map(profiles.map(({ id, name }) => [id, name]));
      const today = localDay(yield* DateTime.now).day;
      return (yield* minds(profileIds, { moments: 0 })).flatMap((record) => {
        const mind = mindOf(record);
        if (mind.limit === undefined || record.scope.kind !== "bot" || isOver(mind, today)) {
          return [];
        }
        const id = record.scope.profileId;
        const limit: HeldLimit = {
          ...mind.limit,
          entryId: record.id,
          revision: record.revision,
          owner: { id, name: names.get(id) ?? "" },
          text: record.text,
          private: record.sensitivity === "private",
        };
        return [limit];
      });
    }),

    askedByPerson: Effect.fn("BotMind.askedByPerson")(
      function* (threadId, runId) {
        const { messages } = yield* readThread(threadId, { messageRunIds: [runId] });
        const asked = messages.filter((message) => message.role === "user");
        return (
          asked.length > 0 &&
          asked.every((message) => messageAuthor(message) !== "agent") &&
          asked.some((message) => messageAuthor(message) === "owner")
        );
      },
      Effect.orElseSucceed(() => false),
    ),

    allow: Effect.fn("BotMind.allow")(function* (input) {
      const { profileId, messages } = yield* readThread(input.threadId, {
        messageRunIds: [input.runId],
      });
      const message = messages.findLast((candidate) => messageAuthor(candidate) === "owner");
      if (message === undefined) return yield* new BotMindError({ reason: "not-your-message" });
      return yield* saveRule(yield* circle(profileId), {
        message,
        rule: input.what,
        for: input.for,
        fixed: true,
        allows: true,
      });
    }),

    disallow: Effect.fn("BotMind.disallow")(function* ({ profileId, what }) {
      const given = (yield* minds([profileId], { moments: 0 })).filter(
        (record) => mindOf(record).allows === true && sameWords(record.text, what),
      );
      for (const record of given) {
        yield* memory.retire(record).pipe(Effect.mapError(storeError));
      }
      return given.length > 0;
    }),

    learned: Effect.fn("BotMind.learned")(function* (profileId, changes) {
      for (const change of changes) {
        // A rule passed on to another bot may have been forgotten there.
        const owners = new Set([profileId, change.op === "add" ? change.owner : profileId]);
        const forgotten = yield* Effect.forEach(owners, (owner) =>
          memory.forgotten(owner, [change.message]).pipe(Effect.mapError(storeError)),
        );
        if (forgotten.some((refs) => refs.has(change.message.ref))) continue;
        if (change.op === "add") {
          const { owner, write } = change;
          const kept = yield* minds([owner]);
          const isRule = write.mind.part === "how";
          const isKnown = kept.some((record) => sameWords(record.text, write.text));
          const isFull =
            isRule &&
            kept.filter((record) => mindOf(record).part === "how").length >= BOT_RULES_MAX;
          if (!isKnown && !isFull) {
            yield* memory.keep(owner, write).pipe(Effect.mapError(storeError));
          }
        } else if (change.op === "replace") {
          yield* memory.rewrite(change.entry, change.write).pipe(Effect.mapError(storeError));
        } else {
          yield* memory.retire(change.entry).pipe(Effect.mapError(storeError));
        }
      }
    }, saving.withPermits(1)),

    changes: (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribe before the first read, so no change is missed.
          const memories = yield* memory.subscribeChanges;
          const learning = yield* store.subscribeDays;
          const later = Stream.mergeAll(
            [
              // A lead's team rules and changes to the team also change this mind.
              Stream.fromSubscription(memories).pipe(
                Stream.filter((scope) => scope.kind === "bot"),
                Stream.map(() => undefined),
              ),
              Stream.fromSubscription(learning).pipe(
                Stream.filter((id) => id === input.profileId),
                Stream.map(() => undefined),
              ),
              agentProfiles.changes.pipe(
                Stream.map(() => undefined),
                Stream.mapError(storeError),
              ),
            ],
            { concurrency: "unbounded" },
          );
          return Stream.concat(Stream.make(undefined), later).pipe(
            Stream.mapEffect(() => read(input)),
            Stream.changesWith(sameSnapshot),
          );
        }),
      ),

    answersPerson: Effect.fn("BotMind.answersPerson")(
      function* (threadId, runId) {
        if (runId === null) return false;
        const { thread, messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageRunIds: [runId],
        });
        const asked = messages.filter((message) => message.role === "user");
        return asked.length > 0 && isWithPerson(thread, asked);
      },
      Effect.orElseSucceed(() => false),
    ),

    carried: Effect.fn("BotMind.carried")(function* (thread) {
      const around = yield* circle(thread.profileId);
      const { own, fromLeads } = yield* held(around, 0);
      const retired = yield* minds([thread.profileId], { over: true });
      const today = localDay(yield* DateTime.now).day;
      const limits =
        thread.withPerson || thread.limitsMatched === true
          ? []
          : unmatchedLimits(own, thread.projectId, today);
      const mayFollow = (record: MemoryRecord) =>
        thread.withPerson || record.sensitivity !== "private";
      const rules = rulesOf(
        own.filter(mayFollow),
        fromLeads.filter(mayFollow),
        around,
        thread.projectId,
        today,
      );
      return {
        rules: [...limits, ...rules],
        skills: (yield* skills(thread.profileId)).filter(({ state }) => state === "on"),
        ...activeMind(own, thread, today),
        over: retired
          .filter((record) => thread.withPerson || isWorkMind(record, thread.projectId))
          .map(({ id, text }) => ({ id, text })),
      };
    }),

    anyForgotten: Effect.fn("BotMind.anyForgotten")(function* (entryIds) {
      if (entryIds.length === 0) return false;
      const kept = yield* memory.existing(entryIds).pipe(Effect.mapError(storeError));
      return entryIds.some((id) => !kept.has(id));
    }),

    rememberFromTurn: Effect.fn("BotMind.rememberFromTurn")(function* (input) {
      if (input.runId === null) return yield* new BotMindError({ reason: "not-your-message" });
      const { profileId, projectId, messages } = yield* readThread(input.threadId, {
        messageRunIds: [input.runId],
      });
      const asked = messages.filter((message) => message.role === "user");
      const last = asked.at(-1);
      if (last === undefined) return yield* new BotMindError({ reason: "not-your-message" });
      const around = yield* circle(profileId);
      const refused = new BotMindError({ reason: "not-your-message" });

      let taughtBy: AgentProfileId | undefined;
      if (asked.some((message) => messageAuthor(message) !== "owner")) {
        const senders = new Set(asked.map((message) => message.senderThreadId));
        const [sender] = senders;
        if (
          senders.size !== 1 ||
          sender === undefined ||
          asked.some((message) => messageAuthor(message) !== "agent")
        ) {
          return yield* refused;
        }
        const { thread } = yield* projections
          .getThreadRecords(sender, [])
          .pipe(Effect.mapError(storeError));
        taughtBy = thread.agentProfile?.profileId;
        if (
          taughtBy === undefined ||
          !around.leads.has(taughtBy) ||
          !around.worksIn(taughtBy, projectId)
        ) {
          return yield* refused;
        }
      }
      // A lead may name only bots that work in this project.
      const mayReach =
        taughtBy === undefined
          ? around.led
          : new Set([...around.led].filter((id) => around.worksIn(id, projectId)));
      const target = whomFor(around, input.for, mayReach);
      if (target === undefined) return yield* new BotMindError({ reason: "not-below-you" });
      return yield* saveRule(around, { message: last, rule: input.rule, for: target, taughtBy });
    }),

    rememberFromMessage: Effect.fn("BotMind.rememberFromMessage")(function* (input) {
      const { profileId, messages } = yield* readThread(input.threadId, {
        messageIds: [input.messageId],
      });
      const message = messages.find((candidate) => candidate.id === input.messageId);
      if (message === undefined || messageAuthor(message) !== "owner") {
        return yield* new BotMindError({ reason: "not-your-message" });
      }
      return yield* saveRule(yield* circle(profileId), {
        message,
        rule: input.text,
        for: profileId,
        fixed: true,
      });
    }),

    revise: Effect.fn("BotMind.revise")(function* (input) {
      const { around, record } = yield* mustHold(input);
      if (input.revision !== undefined && input.revision !== record.revision) {
        return yield* new BotMindError({ reason: "not-found" });
      }
      const { taughtBy: _taughtBy, broken: _broken, limit, ...mind } = mindOf(record);
      const text = input.text === undefined ? record.text : oneLine(input.text);
      // The old line was worded from the old text.
      const kept = sameWords(text, record.text) ? limit?.line : undefined;
      const line = input.line === undefined ? kept : (input.line ?? undefined);
      const revised = yield* memory
        .rewrite(record, {
          text,
          mind: {
            ...mind,
            ...(input.text === undefined ? {} : { fixed: true }),
            ...(limit === undefined
              ? {}
              : {
                  limit: {
                    kinds: limit.kinds,
                    who: limit.who,
                    ...(line === undefined ? {} : { line: oneLine(line) }),
                    approved:
                      line !== undefined && (input.line !== undefined || limit.approved === true),
                  },
                }),
          },
          private: record.sensitivity === "private",
          evidence: record.evidence,
          author: "owner",
          actor: "owner",
        })
        .pipe(Effect.mapError(storeError));
      if (revised._tag === "None") return yield* new BotMindError({ reason: "not-found" });
      return entryOf(revised.value, around);
    }),

    forget: Effect.fn("BotMind.forget")(function* (input) {
      const { profileId, entryId } = input;
      const isSkill = (yield* skills(profileId)).some(({ id }) => id === entryId);
      const owner = isSkill ? profileId : (yield* mustHold(input)).owner;
      yield* store.forgetting({ profileId: owner, entryId }).pipe(Effect.mapError(storeError));
      yield* memory.erase(owner, entryId).pipe(Effect.mapError(storeError));
    }, saving.withPermits(1)),

    forgetAll: Effect.fn("BotMind.forgetAll")(
      function* ({ profileId }) {
        yield* store.forgetting({ profileId });
        yield* memory.erase(profileId);
      },
      Effect.mapError(storeError),
      saving.withPermits(1),
    ),

    saveSkill: Effect.fn("BotMind.saveSkill")(
      (input) => saveSkill(input).pipe(inMemory, orStoreError),
      saving.withPermits(1),
    ),

    undoSkill: Effect.fn("BotMind.undoSkill")(
      ({ profileId, entryId }) => undoSkill(profileId, entryId).pipe(inMemory, orStoreError),
      saving.withPermits(1),
    ),
  });
});

export const layer = Layer.effect(BotMind, make);
