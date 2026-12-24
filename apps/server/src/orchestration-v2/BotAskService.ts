import {
  AgentProfileId,
  BOT_ALLOW_QUESTION_ID,
  BOT_ASK_TASK_MAX_LENGTH,
  BOT_MIND_TEXT_MAX_LENGTH,
  type BotAsk,
  type BotAskAnswer,
  type BotMindError,
  BotTaskDoes,
  CommandId,
  type OrchestrationV2ThreadShell,
  readBotAskAnswer,
  RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotMind from "../logos/BotMind.ts";
import { matchLimits, peopleIn, taskWithLimits, whomItIsFor } from "../logos/handover.ts";
import { approvedRequestIn, questionsOf } from "./botQuestions.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * Two things need the person: sending something private or medical to another bot, and letting a
 * bot stop asking. The answer is the person's click on a card, so no bot can give or fake it.
 */

/** The message is written for the bot that tried. */
export class BotAskRefusal extends Schema.TaggedError<BotAskRefusal>()("BotAskRefusal", {
  message: Schema.String,
}) {}

/** An approval covers one task and expires. */
const APPROVAL_HOLDS = Duration.hours(24);
const FORGOTTEN_ASK_AFTER = Duration.days(30);
const NOTHING_SENT = "Nothing was handed over.";

const DoesJson = Schema.fromJsonString(Schema.Array(BotTaskDoes));
const NamesJson = Schema.fromJsonString(Schema.Array(Schema.String));
const GiversJson = Schema.fromJsonString(Schema.Array(AgentProfileId));
const encodeDoes = Schema.encodeSync(DoesJson);
const encodeNames = Schema.encodeSync(NamesJson);
const encodeGivers = Schema.encodeSync(GiversJson);
const decodeDoes = Schema.decodeUnknownSync(DoesJson);
const decodeNames = Schema.decodeUnknownSync(NamesJson);
const decodeGivers = Schema.decodeUnknownSync(GiversJson);

interface AskRow {
  readonly request_id: string;
  readonly receiver: string;
  readonly task: string;
  readonly does_json: string;
  readonly who_json: string;
}

interface OriginRow {
  readonly giver_thread_id: string;
  readonly givers_json: string;
  readonly does_json: string;
  readonly who_json: string;
}

type Caller = Pick<OrchestrationV2ThreadShell, "id" | "agentProfile">;

export interface HandOverInput {
  readonly caller: Caller;
  readonly to: {
    readonly profileId: AgentProfileId | undefined;
    /** Set when the task goes to an existing chat. */
    readonly threadId?: ThreadId;
  };
  readonly task: string;
  readonly does?: ReadonlyArray<BotTaskDoes> | undefined;
  readonly who?: ReadonlyArray<string> | undefined;
}

export interface HandedOver {
  readonly task: string;
  /** Remembers whose work the chat does, for when it hands some of it on. */
  readonly sentTo: (threadId: ThreadId) => Effect.Effect<void>;
}

/** Tuned on real models, so rerun those cases before changing it. */
const howToSay = (people: ReadonlyArray<string>): string =>
  `${NOTHING_SENT} Call again with \`does\` and \`who\`: what the task itself will do and who it is for.
does: every one that fits, and "unsure" if you cannot tell.
food: choose, buy, order, cook or recommend food or drink, or a place or event where people will eat
medicine: choose, buy or give advice about medicine, supplements or treatment
body: plan exercise, travel or anything physical for a person
data: delete, move or overwrite files or records
money: spend or commit money
public: publish or send something outside
none: none of these
Writing or designing something about a subject is not doing it: a poster for a restaurant is not "food".
who: every one it is for: "home" for the person you work for, their family and guests; ${people.map((name) => `"${name}"; `).join("")}"other" for anyone else; "unsure" if you cannot tell.`;

export class BotAskService extends Context.Service<
  BotAskService,
  {
    /**
     * Adds the limits a task needs, or asks the person and refuses for now. Threads without a bot
     * and messages to a bot above pass unchanged.
     */
    readonly handOver: (input: HandOverInput) => Effect.Effect<HandedOver, BotAskRefusal>;
    readonly askToAllow: (input: {
      readonly caller: Caller;
      readonly what: string;
      readonly for?: string | undefined;
      readonly stop?: boolean | undefined;
    }) => Effect.Effect<"asked" | "already" | "stopped", BotAskRefusal>;
    /** Safe to run twice. */
    readonly settle: (input: {
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
    }) => Effect.Effect<void, BotMindError | ProjectionStore.ProjectionStoreV2Error>;
  }
>()("t3/orchestration-v2/BotAskService") {}

const make = Effect.gen(function* () {
  const mind = yield* BotMind.BotMind;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;

  const refuse = (message: string) => new BotAskRefusal({ message });
  /** A failure means the server could not check the task, so it is not sent. */
  const orRefuse = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) => Effect.logWarning("A bot's question could not be handled", cause)),
      Effect.mapError(() => refuse(`${NOTHING_SENT} The server could not check it. Try again.`)),
    );

  /** Undefined when the person asked in this turn. */
  const originOf = Effect.fn("BotAskService.originOf")(function* (threadId: ThreadId) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
    });
    const run = ThreadManagementService.latestActiveRun({ runs });
    if (yield* mind.answersPerson(threadId, run?.id ?? null)) return undefined;
    const [row] = yield* sql<OriginRow>`
      SELECT * FROM bot_task_origins WHERE thread_id = ${threadId}
    `;
    return row;
  });

  const requestOf = (threadId: ThreadId, requestId: string) =>
    projections.getRuntimeResponseContext(threadId, RuntimeRequestId.make(requestId));

  const forgetAsk = (requestId: string) =>
    sql`DELETE FROM bot_handover_asks WHERE request_id = ${requestId}`;

  const decisionOn = Effect.fn("BotAskService.decisionOn")(function* (
    threadId: ThreadId,
    requestId: string,
  ) {
    const { request, item } = yield* requestOf(threadId, requestId);
    if (request?.status === "pending") return "open" as const;
    const given = item?.type === "user_input_request" ? item.questionAnswer?.answers : undefined;
    const isFresh =
      request?.resolvedAt != null &&
      DateTime.isLessThan(
        yield* DateTime.now,
        DateTime.addDuration(request.resolvedAt, APPROVAL_HOLDS),
      );
    if (request?.status !== "resolved" || given === undefined || !isFresh) {
      yield* forgetAsk(requestId);
      return undefined;
    }
    return new Map(
      Object.entries(given).flatMap(([id, answer]): ReadonlyArray<[string, BotAskAnswer]> => {
        const read = readBotAskAnswer(answer);
        return read === undefined ? [] : [[id, read]];
      }),
    );
  });

  const ask = Effect.fn("BotAskService.ask")(function* (threadId: ThreadId, question: BotAsk) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
    });
    const run = ThreadManagementService.latestActiveRun({ runs });
    if (run === undefined || run.rootNodeId === null) {
      return yield* refuse(`${NOTHING_SENT} The person can only be asked during your turn.`);
    }
    const requestId = RuntimeRequestId.make(`runtime-request:bot:${yield* random.uuidV4()}`);
    yield* threads.dispatch({
      type: "bot_question.ask",
      commandId: CommandId.make(`command:bot-question:${requestId}`),
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      requestId,
      ask: question,
      questions: questionsOf(question),
    });
    return requestId;
  });

  return BotAskService.of({
    handOver: Effect.fn("BotAskService.handOver")(function* (input) {
      const { caller, to } = input;
      const from = caller.agentProfile?.profileId;
      const receiver = to.profileId;
      const asItIs: HandedOver = { task: input.task, sentTo: () => Effect.void };
      if (from === undefined || receiver === undefined) return asItIs;
      const around = yield* orRefuse(mind.circle(from));
      if (around.leads.has(receiver)) return asItIs;
      const toItself = receiver === from;
      const name = around.names.get(receiver) ?? "that bot";

      const approved = approvedRequestIn(input.task);
      const [asked] = yield* orRefuse(
        approved === undefined
          ? sql<AskRow>`
              SELECT * FROM bot_handover_asks
              WHERE thread_id = ${caller.id} AND receiver = ${receiver} AND task = ${input.task}
            `
          : sql<AskRow>`
              SELECT * FROM bot_handover_asks
              WHERE thread_id = ${caller.id} AND receiver = ${receiver} AND request_id = ${approved}
            `,
      );
      const decision =
        asked === undefined ? undefined : yield* orRefuse(decisionOn(caller.id, asked.request_id));
      if (decision === "open") {
        return yield* refuse(
          `${NOTHING_SENT} The person has not answered the question about it yet. Do not ask it again. You hear when they do.`,
        );
      }
      if (approved !== undefined && (asked === undefined || decision === undefined)) {
        return yield* refuse(
          `${NOTHING_SENT} That go-ahead was used, is too old, or was for another bot. Call again with the task itself.`,
        );
      }
      const task = asked !== undefined && decision !== undefined ? asked.task : input.task;

      const origin = yield* orRefuse(originOf(caller.id));
      const earlier =
        to.threadId === undefined
          ? undefined
          : (yield* orRefuse(
              sql<OriginRow>`
                SELECT * FROM bot_task_origins
                WHERE thread_id = ${to.threadId} AND giver_thread_id = ${caller.id}
              `,
            ))[0];
      const said =
        asked !== undefined && decision !== undefined
          ? { does: decodeDoes(asked.does_json), who: decodeNames(asked.who_json) }
          : {
              // A follow-up without `does` counts as the same work.
              does: input.does ?? (earlier === undefined ? [] : decodeDoes(earlier.does_json)),
              who: input.who ?? (earlier === undefined ? [] : decodeNames(earlier.who_json)),
            };
      const givers = [
        ...new Set([from, ...(origin === undefined ? [] : decodeGivers(origin.givers_json))]),
      ];
      const limits = yield* orRefuse(mind.limitsOf([...new Set([...givers, receiver])]));
      if (toItself && limits.length === 0) return asItIs;
      // Names come from the bot's own limits only. Other bots' limits stay private.
      const own = limits.filter(({ owner }) => owner.id === from);
      if (said.does.length === 0 || said.who.length === 0) {
        return yield* refuse(howToSay(peopleIn(own)));
      }
      const does = new Set(said.does);
      if (does.has("unsure")) {
        return yield* refuse(
          `${NOTHING_SENT} You are unsure what this task does, and it could be about medicine. Find out first, asking the person if you have to, then call again.`,
        );
      }

      const { who: meant, strangers } = whomItIsFor(said.who, limits);
      const further = origin === undefined ? [] : decodeNames(origin.who_json);
      const isSure = meant.size + strangers.length > 0 && !meant.has("unsure");
      const who = new Set([
        ...[...meant].filter((entry) => entry !== "unsure" || further.length === 0),
        ...further.filter((entry) => entry !== "unsure" || !isSure),
      ]);
      const match = (held: typeof limits, as: string) =>
        matchLimits({ limits: held, work: { does, who: new Set([...who, as]) }, toItself });
      const differs = (held: typeof limits) => {
        const [other, unsure] = [match(held, "other"), match(held, "unsure")];
        return (
          other.lines.length !== unsure.lines.length || other.points.length !== unsure.points.length
        );
      };
      if (strangers.length > 0) {
        if (differs(own)) {
          return yield* refuse(
            `${NOTHING_SENT} None of what you must respect is about ${strangers.map((stranger) => `"${stranger}"`).join(" or ")}. In \`who\` use "home" for the person and their family and guests, ${peopleIn(
              own,
            )
              .map((person) => `"${person}", `)
              .join("")}"other" for anyone else, or "unsure".`,
          );
        }
        who.add(differs(limits) ? "unsure" : "other");
      }

      const handover = matchLimits({ limits, work: { does, who }, toItself, answers: decision });
      const sentTo = Effect.fn("BotAskService.sentTo")(
        function* (threadId: ThreadId) {
          yield* sql`
            INSERT OR REPLACE INTO bot_task_origins
              (thread_id, giver_thread_id, givers_json, does_json, who_json)
            VALUES (${threadId}, ${caller.id}, ${encodeGivers(givers)}, ${encodeDoes([...does])},
              ${encodeNames([...who])})
          `;
          if (asked !== undefined) yield* forgetAsk(asked.request_id);
        },
        (effect, threadId) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not note whose work a bot's chat is doing", {
                threadId,
                cause,
              }),
            ),
          ),
      );
      if (handover.kept) {
        return yield* refuse(
          `${NOTHING_SENT} The person wants you to do this one yourself. Do it now.`,
        );
      }
      if (handover.points.length === 0) return { task: taskWithLimits(task, handover), sentTo };

      const isMedical = handover.points.some(({ kind }) => kind === "medicine");
      if (isMedical && task.length > BOT_ASK_TASK_MAX_LENGTH) {
        return yield* refuse(
          `${NOTHING_SENT} The person reads every task about medicine before it goes, and this one is too long for that. Say it in under ${BOT_ASK_TASK_MAX_LENGTH} characters.`,
        );
      }
      yield* orRefuse(
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const requestId = yield* ask(caller.id, {
            type: "handover",
            from: { id: from, name: around.names.get(from) ?? "" },
            to: { id: receiver, name },
            task: task.slice(0, BOT_ASK_TASK_MAX_LENGTH),
            lines: handover.lines,
            points: handover.points,
          });
          yield* sql`
            DELETE FROM bot_handover_asks
            WHERE asked_at < ${DateTime.formatIso(DateTime.subtractDuration(now, FORGOTTEN_ASK_AFTER))}
          `;
          yield* sql`
            INSERT INTO bot_handover_asks
              (request_id, thread_id, receiver, task, does_json, who_json, asked_at)
            VALUES (${requestId}, ${caller.id}, ${receiver}, ${task}, ${encodeDoes([...does])},
              ${encodeNames([...who])}, ${DateTime.formatIso(now)})
          `;
        }),
      );
      return yield* refuse(
        `Not handed over yet. The person now sees a question about it, because ${isMedical ? "it is about medicine" : "something private may matter for it"}. You hear when they answer. Until then do other work or end your turn, telling them only that ${name} starts once they have answered. Do not repeat the private part.`,
      );
    }),

    askToAllow: Effect.fn("BotAskService.askToAllow")(function* (input) {
      const { caller } = input;
      const from = caller.agentProfile?.profileId;
      if (from === undefined) return yield* refuse("Only a bot can use this.");
      const around = yield* orRefuse(mind.circle(from));
      const target = BotMind.whomFor(around, input.for, around.led);
      if (typeof target !== "string") {
        return yield* refuse(
          target === undefined
            ? "Nobody by that name answers to you. Use `me` or a name from your team."
            : "Ask for one bot at a time, by its name.",
        );
      }
      const what = BotMind.oneLine(input.what).replace(/[.!]+$/u, "");
      if (input.stop === true) {
        const stopped = yield* orRefuse(mind.disallow({ profileId: target, what }));
        return stopped
          ? "stopped"
          : yield* refuse("Copy `what` exactly as the rules list it, without the words before it.");
      }
      const { runs, turnItems } = yield* orRefuse(
        projections.getThreadRecords(caller.id, ["runs", "turnItems"], {
          runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
          turnItemTypes: ["user_input_request"],
        }),
      );
      const run = ThreadManagementService.latestActiveRun({ runs });
      if (run === undefined || !(yield* mind.askedByPerson(caller.id, run.id))) {
        return yield* refuse("Only when the person asked for it in this turn.");
      }
      const isOpen = turnItems.some(
        (item) =>
          item.type === "user_input_request" &&
          item.status === "waiting" &&
          item.ask?.type === "allow" &&
          item.ask.bot.id === target &&
          BotMind.sameWords(item.ask.what, what),
      );
      if (isOpen) return "already";
      yield* orRefuse(
        ask(caller.id, {
          type: "allow",
          bot: { id: target, name: around.names.get(target) ?? "" },
          what,
        }),
      );
      return "asked";
    }),

    settle: Effect.fn("BotAskService.settle")(function* ({ threadId, requestId }) {
      const { item } = yield* requestOf(threadId, requestId);
      if (item?.type !== "user_input_request" || item.ask === undefined) return;
      const answers = item.questionAnswer?.answers ?? {};
      if (item.ask.type === "allow") {
        const { bot, what } = item.ask;
        if (readBotAskAnswer(answers[BOT_ALLOW_QUESTION_ID])?.type !== "yes") return;
        if (item.runId === null) return;
        yield* mind.allow({ threadId, runId: item.runId, for: bot.id, what });
        return;
      }
      for (const point of item.ask.points) {
        if (point.kind !== "limit") continue;
        const answer = readBotAskAnswer(answers[point.id]);
        const line =
          answer?.type === "text"
            ? answer.text.slice(0, BOT_MIND_TEXT_MAX_LENGTH)
            : answer?.type === "yes" && point.line;
        if (typeof line !== "string") continue;
        yield* mind.revise({ profileId: point.owner.id, entryId: point.entryId, line }).pipe(
          // The entry was forgotten while the question was open.
          Effect.catchIf(
            (error) => error.reason === "not-found",
            () => Effect.void,
          ),
        );
      }
    }),
  });
});

export const layer = Layer.effect(BotAskService, make);
