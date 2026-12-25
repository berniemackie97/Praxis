import { describe, expect, it } from "@effect/vitest";
import type { AgentProfile } from "@t3tools/contracts/agentProfile";
import {
  EventId,
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import {
  chatOf,
  fromBot,
  layerBotTeam,
  plainThread,
  seedTeam,
} from "../../testkit/BotTeamFixtures.ts";
import {
  makeMessage,
  makeRun,
  messageUpdatedEvent,
  runEvent,
  TEST_MODEL_SELECTION,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
} from "../../testkit/PersistenceFixtures.ts";
import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import { createOverrideRateTable } from "../usage/usagePricing.ts";
import * as BotSpending from "./BotSpending.ts";

const NOON = DateTime.makeZonedUnsafe(
  { year: 2026, month: 7, day: 2, hour: 12, minute: 0, second: 0, millisecond: 0 },
  { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
);

/** One dollar for a million tokens, in or out. */
const layerTest = BotSpending.layer.pipe(
  Layer.provideMerge(layerBotTeam),
  Layer.provide(
    Layer.succeed(
      BotSpending.ModelPrices,
      Effect.succeed({
        table: createOverrideRateTable({
          [TEST_MODEL_SELECTION.model]: {
            inputCostPerMillionTokens: 1,
            outputCostPerMillionTokens: 1,
          },
        }),
        overrides: new Map(),
      }),
    ),
  ),
);

const withSpending = <A, E, R>(
  use: (input: {
    readonly bots: Parameters<Parameters<typeof seedTeam>[0]>[0]["bots"];
    readonly spending: BotSpending.BotSpending["Service"];
    readonly profiles: AgentProfileService.AgentProfileService["Service"];
    /** A finished run that used this many dollars, or did not say. */
    readonly ran: (
      threadId: ThreadId,
      usd: number | undefined,
      options?: {
        readonly by?: "user" | "agent";
        readonly from?: string;
        readonly hoursAgo?: number;
      },
    ) => Effect.Effect<void>;
    readonly fits: (...bots: ReadonlyArray<AgentProfile>) => Effect.Effect<boolean>;
    readonly allow: (bot: AgentProfile, limitUsd: number) => Effect.Effect<void>;
  }) => Effect.Effect<A, E, R>,
) =>
  seedTeam(({ bots }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(DateTime.toEpochMillis(NOON));
      const spending = yield* BotSpending.BotSpending;
      const profiles = yield* AgentProfileService.AgentProfileService;
      const eventSink = yield* EventSink.EventSinkV2;
      let count = 0;
      return yield* use({
        bots,
        spending,
        profiles,
        fits: (...payers) =>
          spending.hold(payers.map(({ id }) => id)).pipe(
            Effect.tap((release) => release),
            Effect.isSuccess,
          ),
        allow: ({ id }, limitUsd) =>
          profiles
            .update({ profileId: id, dailySpend: { limitUsd } })
            .pipe(Effect.orDie, Effect.asVoid),
        ran: Effect.fnUntraced(function* (threadId, usd, options) {
          const { by = "user", from, hoursAgo = 1 } = options ?? {};
          count += 1;
          const key = `spent-${count}`;
          const at = DateTime.toUtc(DateTime.subtract(NOON, { hours: hoursAgo }));
          const [runId, attemptId] = [RunId.make(key), RunAttemptId.make(key)];
          const [nodeId, providerThreadId] = [NodeId.make(key), ProviderThreadId.make(key)];
          const providerTurnId = ProviderTurnId.make(key);
          const message = makeMessage(threadId, MessageId.make(key), at, {
            role: "user",
            runId,
            createdBy: by,
            ...(from === undefined ? {} : fromBot(from)),
          });
          yield* eventSink
            .write({
              events: [
                messageUpdatedEvent(`${key}:message`, message),
                runEvent(
                  `${key}:run`,
                  "run.created",
                  makeRun(threadId, runId, at, { ordinal: count, userMessageId: message.id }),
                ),
                {
                  id: EventId.make(`${key}:attempt`),
                  type: "run-attempt.created",
                  threadId,
                  runId,
                  occurredAt: at,
                  payload: {
                    id: attemptId,
                    runId,
                    attemptOrdinal: 1,
                    rootNodeId: nodeId,
                    providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
                    providerThreadId,
                    providerTurnId,
                    reason: "initial",
                    status: "completed",
                    startedAt: at,
                    completedAt: at,
                  },
                },
                {
                  id: EventId.make(`${key}:turn`),
                  type: "provider-turn.updated",
                  threadId,
                  driver: TEST_PROVIDER_DRIVER,
                  occurredAt: at,
                  payload: {
                    id: providerTurnId,
                    providerThreadId,
                    nodeId,
                    runAttemptId: attemptId,
                    nativeTurnRef: null,
                    ordinal: 1,
                    status: "completed",
                    startedAt: at,
                    completedAt: at,
                    ...(usd === undefined
                      ? {}
                      : {
                          turnTokenUsage: {
                            usageStatus: "complete",
                            usageScope: "main_agent",
                            hasSubagents: false,
                            inputTokens: usd * 900_000,
                            cachedInputTokens: usd * 500_000,
                            outputTokens: usd * 100_000,
                          },
                        }),
                  },
                },
              ],
            })
            .pipe(Effect.orDie);
        }),
      });
    }),
  ).pipe(Effect.provide(layerTest));

describe("BotSpending", () => {
  it.effect("adds up today's runs for the bot and for who gave it the work", () =>
    withSpending(({ bots: { Nova, Vera }, ran, fits, allow }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO bot_task_origins (thread_id, giver_thread_id, givers_json, who_json)
          VALUES (${chatOf("Vera")}, ${chatOf("Nova")}, ${`["${Nova.id}"]`}, '[]')
        `;
        yield* ran(chatOf("Vera"), 1, { hoursAgo: 13 });
        yield* ran(chatOf("Vera"), 1, { by: "agent" });
        yield* ran(chatOf("Vera"), 1, { by: "user" });

        // Yesterday's is not counted, and one more run would cost the usual dollar.
        yield* allow(Vera, 2.9);
        expect(yield* fits(Vera)).toBe(false);
        yield* allow(Vera, 3);
        expect(yield* fits(Vera)).toBe(true);
        // What the person asked Vera for is not Nova's.
        yield* allow(Nova, 2);
        expect(yield* fits(Nova, Vera)).toBe(true);
        // Work Vera starts in a chat without a bot is for both. The person's work there is not.
        yield* ran(plainThread, 1);
        expect(yield* fits(Nova)).toBe(true);
        yield* ran(plainThread, 1, { from: "Vera" });
        expect(yield* fits(Nova)).toBe(false);
        yield* allow(Vera, 4);
        expect(yield* fits(Vera)).toBe(true);
        yield* allow(Vera, 3.9);
        expect(yield* fits(Vera)).toBe(false);
        yield* allow(Nova, 3);
        expect(yield* fits(Nova)).toBe(true);
        yield* ran(chatOf("Vera"), undefined, { by: "agent" });
        expect(yield* fits(Nova)).toBe(false);
      }),
    ),
  );

  it.effect(
    "a scheduled task is held for whoever it is work for, and for the bot that starts it",
    () =>
      withSpending(({ bots: { Nova }, spending, allow }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
          INSERT INTO bot_task_origins (thread_id, giver_thread_id, givers_json, who_json)
          VALUES (${chatOf("Vera")}, ${chatOf("Nova")}, ${`["${Nova.id}"]`}, '[]')
        `;
          yield* allow(Nova, 0.01);
          const runs = (...task: Parameters<typeof spending.holdFor>) =>
            Effect.isSuccess(spending.holdFor(...task));
          const inVera = chatOf("Vera");
          expect(yield* runs({ threadId: inVera, createdBy: "agent" })).toBe(false);
          expect(yield* runs({ threadId: inVera, createdBy: "user" })).toBe(true);
          for (const threadId of [null, plainThread, inVera]) {
            const task = { threadId, createdBy: "user" } as const;
            expect(yield* runs(task, chatOf("Nova"))).toBe(false);
            expect(yield* runs(task, inVera)).toBe(false);
            expect(yield* runs(task, chatOf("Rex"))).toBe(true);
          }
        }),
      ),
  );

  it.effect("two runs cannot take the same money, and the person is asked once", () =>
    withSpending(({ bots: { Rex }, spending, profiles, ran, fits, allow }) =>
      Effect.gen(function* () {
        const stopped = Effect.map(profiles.get(Rex.id), ({ dailySpend }) => dailySpend?.stopped);
        yield* ran(chatOf("Rex"), 1);
        yield* allow(Rex, 2);
        const release = yield* spending.hold([Rex.id]);
        expect(yield* fits(Rex)).toBe(false);
        const asked = yield* stopped;
        expect(asked).toMatchObject({ usedUsd: expect.closeTo(2), limitUsd: 2, guessed: false });
        yield* release;
        expect(yield* fits(Rex)).toBe(true);

        yield* ran(chatOf("Rex"), 1);
        yield* profiles.update({
          profileId: Rex.id,
          dailySpend: { limitUsd: 2, stopped: { ...asked!, answer: "no" } },
        });
        expect(yield* fits(Rex)).toBe(false);
        expect(yield* stopped).toMatchObject({ answer: "no" });
        yield* profiles.update({
          profileId: Rex.id,
          dailySpend: { limitUsd: 2, stopped: { ...asked!, limitUsd: 4, answer: "more" } },
        });
        expect(yield* fits(Rex)).toBe(true);

        yield* TestClock.adjust("24 hours");
        yield* allow(Rex, 0.9);
        expect(yield* fits(Rex)).toBe(false);
        expect(yield* stopped).toMatchObject({ usedUsd: 0, limitUsd: 0.9 });
      }),
    ),
  );
});
