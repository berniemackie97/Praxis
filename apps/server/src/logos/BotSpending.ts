import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import type { UsageReadError } from "@t3tools/contracts/usage";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import {
  createOverrideRateTable,
  priceUsageWithCacheSavings,
  type RateTable,
} from "../usage/usagePricing.ts";
import * as UsageService from "../usage/UsageService.ts";

/**
 * What a bot spent today is worked out from the use its runs reported, so there is no second record
 * to keep right. A run someone else's bot asked for counts for both.
 */

export class BotOverLimit extends Schema.TaggedError<BotOverLimit>()("BotOverLimit", {
  bot: AgentProfileId,
  botName: Schema.String,
}) {
  override get message(): string {
    return `${this.botName} reached the most it may spend today.`;
  }
}

export class BotSpendingError extends Schema.TaggedError<BotSpendingError>()("BotSpendingError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "What the bot spent today could not be read.";
  }
}

interface Prices {
  readonly table: RateTable;
  /** The person's own prices. */
  readonly overrides: RateTable;
}

/** Without a price list every cost is a guess. */
export class ModelPrices extends Context.Reference<Effect.Effect<Prices, UsageReadError>>(
  "t3/logos/BotSpending/ModelPrices",
  { defaultValue: () => Effect.succeed({ table: new Map(), overrides: new Map() }) },
) {}

export const layerPrices = Layer.effect(
  ModelPrices,
  Effect.gen(function* () {
    return (yield* UsageService.UsageService).rates;
  }),
);

type Release = Effect.Effect<void>;

export class BotSpending extends Context.Service<
  BotSpending,
  {
    /**
     * Sets money aside for one run nobody is watching, or fails when it does not fit. Release it
     * once the run exists, because from then on the run counts.
     */
    readonly hold: (
      bots: ReadonlyArray<AgentProfileId>,
    ) => Effect.Effect<Release, BotOverLimit | BotSpendingError>;
    /** For everyone who pays for this task, and for the chat of the agent that starts it. */
    readonly holdFor: (
      task: Pick<ScheduledTask, "threadId" | "createdBy">,
      startedFrom?: ThreadId | null,
    ) => Effect.Effect<Release, BotOverLimit | BotSpendingError>;
  }
>()("t3/logos/BotSpending") {}

const AVERAGED_RUNS = 10;
/** Set aside for a bot whose runs never reported any use. */
const UNKNOWN_RUN_USD = 0.25;
/** Creating a worktree can take minutes. A run that never started frees its money after this. */
const HOLD_LASTS = Duration.minutes(10);
/** For a model without a list price. */
const TYPICAL_PRICE = {
  inputCostPerMillionTokens: 3,
  outputCostPerMillionTokens: 15,
  cacheReadCostPerMillionTokens: 0.3,
  cacheWriteCostPerMillionTokens: 3.75,
};

const decodeUsage = Schema.decodeUnknownOption(Schema.fromJsonString(TurnTokenUsage));

interface TurnRow {
  readonly run_id: string;
  readonly completed_at: string | null;
  readonly model: string;
  readonly turn_id: string | null;
  readonly usage: string | null;
}

interface PayerRow {
  readonly bot: string;
}

const costOf = (
  { usage: json, model }: TurnRow,
  { table, overrides }: Prices,
): { readonly usd: number; readonly guessed: boolean } | undefined => {
  const usage = Option.getOrUndefined(decodeUsage(json));
  if (usage === undefined) return undefined;
  if (usage.localCommand === true) return { usd: 0, guessed: false };
  const { inputTokens, outputTokens, cachedInputTokens = 0, cacheCreationTokens = 0 } = usage;
  if (inputTokens === undefined || outputTokens === undefined) return undefined;
  const { inputTokens: otherInput, outputTokens: otherOutput } = usage.otherUsage ?? {
    inputTokens: 0,
    outputTokens: 0,
  };
  // Helpers report no cache split, so they get the main agent's.
  const grow = inputTokens === 0 ? 1 : (inputTokens + otherInput) / inputTokens;
  const record = {
    model: usage.models?.[0] ?? model,
    totals: {
      uncachedInputTokens:
        Math.max(0, inputTokens - cachedInputTokens - cacheCreationTokens) * grow,
      cachedInputTokens: cachedInputTokens * grow,
      cacheCreationTokens: cacheCreationTokens * grow,
      outputTokens: outputTokens + otherOutput,
      // Already in the output.
      reasoningTokens: 0,
    },
    speed: "standard",
    reportedCostUsd: null,
    // A turn sums many requests, and long-prompt prices apply to single ones.
    modelCalls: Infinity,
  } as const;
  const listed = priceUsageWithCacheSavings(table, record, overrides);
  if (listed.costSource !== "unpriced") return { usd: listed.costUsd, guessed: false };
  const typical = createOverrideRateTable({ [record.model]: TYPICAL_PRICE });
  return { usd: priceUsageWithCacheSavings(typical, record, typical).costUsd, guessed: true };
};

const make = Effect.gen(function* () {
  const agentProfiles = yield* AgentProfileService.AgentProfileService;
  const prices = yield* ModelPrices;
  const sql = yield* SqlClient.SqlClient;
  const oneAtATime = yield* Semaphore.make(1);
  let holds: ReadonlyArray<{
    readonly bots: ReadonlySet<AgentProfileId>;
    readonly until: DateTime.Utc;
  }> = [];
  const orFail = Effect.mapError((cause: unknown) => new BotSpendingError({ cause }));

  /** Its runs that are open or ended today, and the last few before those. */
  const runsOf = (bot: AgentProfileId, since: DateTime.Utc) => sql<TurnRow>`
    WITH bot_chats AS (
      SELECT thread_id, 1 AS is_own FROM orchestration_v2_projection_threads
      WHERE json_extract(payload_json, '$.agentProfile.profileId') = ${bot}
      UNION ALL
      SELECT origin.thread_id, 0 FROM bot_task_origins AS origin, json_each(origin.givers_json) AS giver
      WHERE giver.value = ${bot}
    ), bot_runs AS (
      SELECT run.run_id, run.completed_at FROM bot_chats AS chat
      -- CROSS keeps SQLite from reading every run first.
      CROSS JOIN orchestration_v2_projection_runs AS run ON run.thread_id = chat.thread_id
      LEFT JOIN orchestration_v2_projection_messages AS message
        ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
      -- What the person asks for in someone else's chat is not the giver's doing.
      WHERE chat.is_own OR json_extract(message.payload_json, '$.createdBy') IS NOT 'user'
      UNION
      -- Today's runs it started by writing to a chat that has no bot.
      SELECT run.run_id, run.completed_at FROM orchestration_v2_projection_threads AS thread
      CROSS JOIN orchestration_v2_projection_runs AS run ON run.thread_id = thread.thread_id
        AND (run.completed_at >= ${DateTime.formatIso(since)} OR run.completed_at IS NULL)
      JOIN orchestration_v2_projection_messages AS message
        ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
      WHERE thread.updated_at >= ${DateTime.formatIso(since)}
        AND json_extract(thread.payload_json, '$.agentProfile') IS NULL
        AND json_extract(message.payload_json, '$.senderThreadId') IN (SELECT thread_id FROM bot_chats)
    )
    SELECT run.run_id, run.completed_at, turn.provider_turn_id AS turn_id,
      COALESCE(json_extract(turn.payload_json, '$.model'),
        json_extract(run.payload_json, '$.modelSelection.model')) AS model,
      json_extract(turn.payload_json, '$.turnTokenUsage') AS usage
    FROM bot_runs JOIN orchestration_v2_projection_runs AS run ON run.run_id = bot_runs.run_id
    LEFT JOIN orchestration_v2_projection_run_attempts AS attempt ON attempt.run_id = run.run_id
    LEFT JOIN orchestration_v2_projection_provider_turns AS turn
      ON turn.run_attempt_id = attempt.attempt_id
    WHERE run.completed_at >= ${DateTime.formatIso(since)}
      OR run.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
      OR run.run_id IN (
        SELECT run_id FROM bot_runs WHERE completed_at IS NOT NULL
        ORDER BY completed_at DESC LIMIT ${AVERAGED_RUNS}
      )
    ORDER BY run.completed_at DESC
  `;

  const spentBy = Effect.fn("BotSpending.spentBy")(function* (
    bot: AgentProfileId,
    since: DateTime.Utc,
  ) {
    const rates = yield* prices;
    const runs = [...Map.groupBy(yield* runsOf(bot, since), ({ run_id }) => run_id).values()].map(
      (turns) => {
        const costs = turns
          .filter(({ turn_id }) => turn_id !== null)
          .map((turn) => costOf(turn, rates));
        const known = costs.filter((cost) => cost !== undefined);
        return {
          endedAt: turns[0]!.completed_at,
          usd: known.reduce((sum, { usd }) => sum + usd, 0),
          guessed: known.some(({ guessed }) => guessed),
          reported: known.length > 0 && known.length === costs.length,
          started: costs.length > 0,
        };
      },
    );
    const averaged = runs
      .filter(({ endedAt, reported }) => endedAt !== null && reported)
      .slice(0, AVERAGED_RUNS);
    const usualUsd =
      averaged.length === 0
        ? UNKNOWN_RUN_USD
        : averaged.reduce((sum, { usd }) => sum + usd, 0) / averaged.length;
    let [usedUsd, guessed] = [0, false];
    for (const run of runs) {
      if (run.endedAt !== null && run.endedAt < DateTime.formatIso(since)) continue;
      // A run dropped from the queue cost nothing.
      if (run.endedAt !== null && !run.started) continue;
      const isKnown = run.endedAt !== null && run.reported;
      usedUsd += isKnown ? run.usd : Math.max(run.usd, usualUsd);
      guessed ||= run.guessed || (run.endedAt !== null && !run.reported);
    }
    return { usedUsd, usualUsd, guessed };
  });

  const limitOf = (id: AgentProfileId) =>
    agentProfiles.get(id).pipe(
      Effect.map(({ name, dailySpend }) =>
        dailySpend === undefined ? undefined : { name, ...dailySpend },
      ),
      Effect.catchTags({ AgentProfileNotFoundError: () => Effect.undefined }),
      orFail,
    );

  const hold = Effect.fn("BotSpending.hold")(function* (ids: ReadonlyArray<AgentProfileId>) {
    const bots = new Set(ids);
    const now = yield* DateTime.now;
    const today = DateTime.startOf(DateTime.setZone(now, DateTime.zoneMakeLocal()), "day");
    holds = holds.filter(({ until }) => DateTime.isGreaterThan(until, now));
    for (const id of bots) {
      if ((yield* limitOf(id)) === undefined) continue;
      const { usedUsd, usualUsd, guessed } = yield* spentBy(id, DateTime.toUtc(today)).pipe(orFail);
      // Read again: the person may have allowed more while the runs were added up.
      const limit = yield* limitOf(id);
      if (limit === undefined) continue;
      const stopped =
        limit.stopped !== undefined && DateTime.isGreaterThan(limit.stopped.until, now)
          ? limit.stopped
          : undefined;
      const limitUsd = stopped?.limitUsd ?? limit.limitUsd;
      const setAside = holds.filter((held) => held.bots.has(id)).length * usualUsd;
      if (usedUsd + setAside + usualUsd <= limitUsd) continue;
      // Asks once a day, and again only after the person allowed more.
      if (stopped === undefined || stopped.answer === "more") {
        const until = DateTime.toUtc(DateTime.add(today, { days: 1 }));
        const asked = { until, usedUsd: usedUsd + setAside, limitUsd, guessed };
        yield* agentProfiles
          .update({ profileId: id, dailySpend: { limitUsd: limit.limitUsd, stopped: asked } })
          .pipe(orFail);
      }
      return yield* new BotOverLimit({ bot: id, botName: limit.name });
    }
    const held = { bots, until: DateTime.addDuration(now, HOLD_LASTS) };
    holds = [...holds, held];
    return Effect.sync(() => {
      holds = holds.filter((other) => other !== held);
    });
  }, oneAtATime.withPermit);

  return BotSpending.of({
    hold,
    holdFor: Effect.fn("BotSpending.holdFor")(function* (
      { threadId, createdBy },
      startedFrom = null,
    ) {
      const payers = yield* sql<PayerRow>`
        SELECT json_extract(payload_json, '$.agentProfile.profileId') AS bot
        FROM orchestration_v2_projection_threads
        WHERE thread_id IN (${threadId}, ${startedFrom})
          AND json_extract(payload_json, '$.agentProfile') IS NOT NULL
        UNION
        SELECT giver.value FROM bot_task_origins AS origin, json_each(origin.givers_json) AS giver
        WHERE origin.thread_id = ${startedFrom}
          -- What the person scheduled in someone else's chat is not the giver's doing.
          OR (origin.thread_id = ${threadId} AND ${createdBy} <> 'user')
      `.pipe(orFail);
      return yield* hold(payers.map(({ bot }) => AgentProfileId.make(bot)));
    }),
  });
});

export const layer = Layer.effect(BotSpending, make);
