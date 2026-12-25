import {
  AgentProfileId,
  botHandoverGuide,
  isBotChatThreadId,
} from "@t3tools/contracts/agentProfile";
import {
  BOT_ALLOW_QUESTION_ID,
  BOT_ASK_TASK_MAX_LENGTH,
  BOT_CHECK_IN_QUESTION_ID,
  type BotAsk,
  type BotAskAnswer,
  type BotCheckInWhen,
  BotTaskDoes,
  readBotAskAnswer,
} from "@t3tools/contracts/botAsk";
import { BOT_MIND_TEXT_MAX_LENGTH, type BotMindError } from "@t3tools/contracts/botMind";
import { CommandId, RuntimeRequestId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotMind from "../logos/BotMind.ts";
import * as BotSpending from "../logos/BotSpending.ts";
import { matchLimits, peopleIn, taskWithLimits, whomItIsFor } from "../logos/handover.ts";
import { checkInSchedule, checkInWords, comingCheckIns } from "../scheduledTasks/checkIns.ts";
import * as BotCheckIns from "./BotCheckIns.ts";
import { approvedRequestIn, questionsOf } from "./botQuestions.ts";
import type { OrchestratorV2Error } from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * Three things need the person: sending something private or medical to another bot, letting a bot
 * stop asking, and letting it write first. The answer is the person's click on a card, so no bot can
 * give or fake it.
 */

/** The message is written for the bot that tried. */
export class BotAskRefusal extends Schema.TaggedError<BotAskRefusal>()("BotAskRefusal", {
  message: Schema.String,
}) {}

/** An approval covers one task and expires. */
const APPROVAL_HOLDS = Duration.hours(24);
const FORGOTTEN_ASK_AFTER = Duration.days(30);
/** After a No, the bot offers no check-in by itself for this long. */
const NO_CHECK_IN_FOR = Duration.days(7);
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
  readonly givers_json: string;
  readonly who_json: string;
}

type Caller = Pick<OrchestrationV2ThreadShell, "id" | "agentProfile">;

export interface HandOverInput {
  readonly caller: Caller;
  readonly to: AgentProfileId | undefined;
  readonly task: string;
  readonly does?: ReadonlyArray<BotTaskDoes> | undefined;
  readonly who?: ReadonlyArray<string> | undefined;
}

export interface HandedOver {
  readonly task: string;
  /** Remembers whose work the chat does, for when it hands some of it on. */
  readonly sentTo: (threadId: ThreadId) => Effect.Effect<void>;
}

export class BotAskService extends Context.Service<
  BotAskService,
  {
    /**
     * Adds the limits a task needs, or asks the person and refuses for now. Also refuses when a bot
     * has no money left today. Messages from a thread without a bot or to a bot above pass unchanged.
     */
    readonly handOver: (input: HandOverInput) => Effect.Effect<HandedOver, BotAskRefusal>;
    readonly askToAllow: (input: {
      readonly caller: Caller;
      readonly what: string;
      readonly for?: string | undefined;
      readonly stop?: boolean | undefined;
    }) => Effect.Effect<"asked" | "already" | "stopped", BotAskRefusal>;
    readonly offerCheckIn: (input: {
      readonly caller: Caller;
      readonly what: string;
      readonly when: Partial<BotCheckInWhen>;
      /** The person asked for this one, so an earlier No does not count. */
      readonly asked?: boolean | undefined;
      readonly stop?: boolean | undefined;
    }) => Effect.Effect<"asked" | "already" | "stopped", BotAskRefusal>;
    /** Safe to run twice. */
    readonly settle: (input: {
      readonly threadId: ThreadId;
      readonly requestId: RuntimeRequestId;
    }) => Effect.Effect<
      void,
      | BotMindError
      | ProjectionStore.ProjectionStoreV2Error
      | ScheduledTaskError
      | OrchestratorV2Error
    >;
  }
>()("t3/orchestration-v2/BotAskService") {}

const isCheckInOffer = (
  item: OrchestrationV2TurnItem,
): item is Extract<OrchestrationV2TurnItem, { type: "user_input_request" }> =>
  item.type === "user_input_request" && item.ask?.type === "checkIn";

const make = Effect.gen(function* () {
  const mind = yield* BotMind.BotMind;
  const spending = yield* BotSpending.BotSpending;
  const checkIns = yield* BotCheckIns.BotCheckIns;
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

  /** Whose work the chat does. A new request from the person is not about the same people. */
  const originOf = Effect.fn("BotAskService.originOf")(function* (threadId: ThreadId) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
    });
    const run = ThreadManagementService.latestActiveRun({ runs });
    const isNewRequest = yield* mind.answersPerson(threadId, run?.id ?? null);
    const [row] =
      isNewRequest && isBotChatThreadId(threadId)
        ? []
        : yield* sql<OriginRow>`
            SELECT givers_json, who_json FROM bot_task_origins WHERE thread_id = ${threadId}
          `;
    return {
      givers: row === undefined ? [] : decodeGivers(row.givers_json),
      who: row === undefined || isNewRequest ? [] : decodeNames(row.who_json),
    };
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

  const settle = Effect.fn("BotAskService.settle")(function* ({
    threadId,
    requestId,
  }: {
    readonly threadId: ThreadId;
    readonly requestId: RuntimeRequestId;
  }) {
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
    if (item.ask.type === "checkIn") {
      const { bot, what, when } = item.ask;
      if (readBotAskAnswer(answers[BOT_CHECK_IN_QUESTION_ID])?.type !== "yes") return;
      const uniqueId = requestId.slice(requestId.lastIndexOf(":") + 1);
      yield* checkIns.start({ threadId, bot: bot.id, uniqueId, what, when });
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
      const { owner, entryId, revision } = point;
      yield* mind.revise({ profileId: owner.id, entryId, revision, line }).pipe(
        // The entry was changed or forgotten while the question was open.
        Effect.catchIf(
          (error) => error.reason === "not-found",
          () => Effect.void,
        ),
      );
    }
  });

  return BotAskService.of({
    handOver: Effect.fn("BotAskService.handOver")(function* (input) {
      const { caller, to: receiver } = input;
      const from = caller.agentProfile?.profileId;
      const asItIs: HandedOver = { task: input.task, sentTo: () => Effect.void };
      if (from === undefined) return asItIs;
      const around = yield* orRefuse(mind.circle(from));
      if (receiver !== undefined && around.leads.has(receiver)) return asItIs;
      const origin = yield* orRefuse(originOf(caller.id));
      const givers = [...new Set([from, ...origin.givers])];
      const handedOver = Effect.fn("BotAskService.handedOver")(function* (sent: HandedOver) {
        const release = yield* spending
          .hold(receiver === undefined ? givers : [...givers, receiver])
          .pipe(
            Effect.catchTags({
              BotOverLimit: ({ bot }) =>
                refuse(
                  `${NOTHING_SENT} ${bot === from ? "You have" : `${around.names.get(bot) ?? "A bot above you"} has`} no money left for this today, and only the person can allow more: they open Edit on that bot and choose how much. Do not try again today. Tell them this and what is left undone.`,
                ),
              BotSpendingError: (error) => orRefuse(Effect.fail(error)),
            }),
          );
        return {
          task: sent.task,
          sentTo: (threadId: ThreadId) => Effect.andThen(sent.sentTo(threadId), release),
        };
      });
      if (receiver === undefined) return yield* handedOver(asItIs);

      const toItself = receiver === from;
      const ownName = around.names.get(from) ?? "";
      const name = toItself ? `${ownName}'s helper` : (around.names.get(receiver) ?? "that bot");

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
      if (asked !== undefined && decision !== undefined) {
        // The outbox may not have saved their answer yet.
        const requestId = RuntimeRequestId.make(asked.request_id);
        yield* orRefuse(settle({ threadId: caller.id, requestId }));
      }
      const task = asked !== undefined && decision !== undefined ? asked.task : input.task;

      const said =
        asked !== undefined && decision !== undefined
          ? { does: decodeDoes(asked.does_json), who: decodeNames(asked.who_json) }
          : { does: input.does ?? [], who: input.who ?? [] };
      const sentFor = (who: Iterable<string>) =>
        Effect.fn("BotAskService.sentTo")(
          function* (threadId: ThreadId) {
            yield* sql`
              INSERT OR REPLACE INTO bot_task_origins
                (thread_id, giver_thread_id, givers_json, who_json)
              VALUES (${threadId}, ${caller.id}, ${encodeGivers(givers)}, ${encodeNames([...who])})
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
      const limits = yield* orRefuse(mind.limitsOf([...new Set([...givers, receiver])]));
      if (toItself && limits.length === 0) {
        // Its helpers also work for whoever gave it the job.
        return yield* handedOver(
          origin.givers.length === 0 ? asItIs : { task: input.task, sentTo: sentFor(origin.who) },
        );
      }
      // Names come from the bot's own limits only. Other bots' limits stay private.
      const own = limits.filter(({ owner }) => owner.id === from);
      if (said.does.length === 0 || said.who.length === 0) {
        return yield* refuse(
          `${NOTHING_SENT} Call again with \`does\` and \`who\`.\n${botHandoverGuide(peopleIn(own))}`,
        );
      }
      const does = new Set(said.does);
      if (does.has("unsure")) {
        return yield* refuse(
          `${NOTHING_SENT} You are unsure what this task does, and it could be about medicine. Find out first, asking the person if you have to, then call again.`,
        );
      }

      const { who: meant, strangers } = whomItIsFor(said.who, limits);
      const isSure = meant.size + strangers.length > 0 && !meant.has("unsure");
      const who = new Set([
        ...[...meant].filter((entry) => entry !== "unsure" || origin.who.length === 0),
        ...origin.who.filter((entry) => entry !== "unsure" || !isSure),
      ]);
      const helperOf = toItself ? from : undefined;
      const match = (held: typeof limits, as: string) =>
        matchLimits({ limits: held, work: { does, who: new Set([...who, as]) }, helperOf });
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

      const handover = matchLimits({ limits, work: { does, who }, helperOf, answers: decision });
      if (handover.kept) {
        return yield* refuse(
          `${NOTHING_SENT} The person wants you to do this one yourself. Do it now.`,
        );
      }
      if (handover.points.length === 0) {
        return yield* handedOver({ task: taskWithLimits(task, handover), sentTo: sentFor(who) });
      }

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
            from: { id: from, name: ownName },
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

    offerCheckIn: Effect.fn("BotAskService.offerCheckIn")(function* (input) {
      const { caller, when } = input;
      const from = caller.agentProfile?.profileId;
      if (from === undefined) return yield* refuse("Only a bot can use this.");
      const what = BotMind.oneLine(input.what);
      const coming = yield* orRefuse(
        comingCheckIns(from).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      );
      const same = coming.filter(({ prompt }) => BotMind.sameWords(prompt, what));
      if (input.stop === true) {
        yield* orRefuse(Effect.forEach(same, ({ id }) => checkIns.stop(id), { discard: true }));
        return same.length > 0
          ? "stopped"
          : yield* refuse("There is no such check-in. Copy `what` exactly as it is listed.");
      }
      if (same.length > 0) return "already";
      const zone = DateTime.zoneMakeLocal();
      const now = DateTime.setZone(yield* DateTime.now, zone);
      const { time } = when;
      const schedule = time === undefined ? undefined : checkInSchedule({ ...when, time }, zone);
      if (time === undefined || schedule === undefined) {
        return yield* refuse("Give `time` and either a real `date` or `days`, not both.");
      }
      if (schedule.type === "once" && Date.parse(schedule.runAt) <= DateTime.toEpochMillis(now)) {
        return yield* refuse(`That time has passed. Here it is ${DateTime.formatIsoZoned(now)}.`);
      }
      const { runs, turnItems } = yield* orRefuse(
        projections.getThreadRecords(caller.id, ["runs", "turnItems"], {
          runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
          turnItemTypes: ["user_input_request"],
        }),
      );
      const run = ThreadManagementService.latestActiveRun({ runs });
      if (run === undefined || !(yield* mind.askedByPerson(caller.id, run.id))) {
        return yield* refuse("Only in your own chat, in answer to the person.");
      }
      const offers = turnItems.filter(isCheckInOffer);
      if (offers.some(({ status }) => status === "waiting")) return "already";
      const quietSince = DateTime.subtractDuration(now, NO_CHECK_IN_FOR);
      const saidNo = offers.some(
        ({ questionAnswer, updatedAt }) =>
          readBotAskAnswer(questionAnswer?.answers?.[BOT_CHECK_IN_QUESTION_ID])?.type === "no" &&
          DateTime.isGreaterThan(updatedAt, quietSince),
      );
      if (saidNo && input.asked !== true) {
        return yield* refuse(
          "They said no to a check-in this week. Do not bring it up unless they ask for one.",
        );
      }
      const around = yield* orRefuse(mind.circle(from));
      yield* orRefuse(
        ask(caller.id, {
          type: "checkIn",
          bot: { id: from, name: around.names.get(from) ?? "" },
          what,
          when: { ...when, time },
          words: checkInWords(schedule, zone),
        }),
      );
      return "asked";
    }),

    settle,
  });
});

export const layer = Layer.effect(BotAskService, make);
