import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { BotLearningPause } from "@t3tools/contracts/botMind";
import type { MemoryId } from "@t3tools/contracts/logosMemory";
import { type ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as DueHint from "../scheduling/DueHint.ts";

/**
 * Holds no memory text: what each provider session was given, which chats wait for learning, and
 * what learning cost.
 */

export class BotMindStoreError extends Schema.TaggedError<BotMindStoreError>()(
  "BotMindStoreError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Bot mind store failed during ${this.operation}.`;
  }
}

export const GivenMind = Schema.Struct({
  entries: Schema.Record(Schema.String, Schema.Int),
  day: Schema.String,
});
export type GivenMind = typeof GivenMind.Type;

const GivenMindJson = Schema.fromJsonString(GivenMind);
const encodeGiven = Schema.encodeSync(GivenMindJson);
const decodeGiven = Schema.decodeUnknownSync(GivenMindJson);

export interface LearningJob {
  readonly threadId: ThreadId;
  readonly profileId: AgentProfileId;
  readonly attempts: number;
  /** Messages up to here were read, or were sent while learning was off. */
  readonly learnedTo: DateTime.Utc;
  /** Nothing up to here may even be shown as context: learning was off, or had not begun. */
  readonly contextFrom: DateTime.Utc;
}

export interface LearningDay {
  readonly calls: number;
  readonly tokens: number;
  readonly learnedAt: DateTime.Utc | undefined;
  readonly paused: BotLearningPause | undefined;
}

interface JobRow {
  readonly thread_id: string;
  readonly profile_id: string;
  readonly attempts: number;
  readonly learned_to: string;
  readonly context_from: string;
}

interface DayRow {
  readonly calls: number;
  readonly tokens: number;
  readonly learned_at: string | null;
  readonly paused: string | null;
}

const LOOK_AT_CHATS = 20;

const isPause = Schema.is(BotLearningPause);
const iso = DateTime.formatIso;

export class BotMindStore extends Context.Service<
  BotMindStore,
  {
    /** `nativeId` is empty until the provider has named the session. */
    readonly given: (
      providerThreadId: ProviderThreadId,
      nativeId: string,
    ) => Effect.Effect<GivenMind | undefined, BotMindStoreError>;
    readonly saveGiven: (
      providerThreadId: ProviderThreadId,
      nativeId: string,
      given: GivenMind,
    ) => Effect.Effect<void, BotMindStoreError>;
    /** Before an erase: notes the entries in sessions that got them by recall or search. */
    readonly forgetting: (input: {
      readonly profileId: AgentProfileId;
      readonly entryId?: MemoryId;
    }) => Effect.Effect<void, BotMindStoreError>;
    readonly heard: (input: {
      readonly threadId: ThreadId;
      readonly profileId: AgentProfileId;
      readonly messages: number;
      readonly enough: number;
      /** When the turn began. A new chat is read from here. */
      readonly from: DateTime.Utc;
      readonly now: DateTime.Utc;
      readonly dueAt: DateTime.Utc;
    }) => Effect.Effect<void, BotMindStoreError>;
    /** Learning is off, so nothing up to now is ever learned from. */
    readonly passOver: (
      threadId: ThreadId,
      now: DateTime.Utc,
    ) => Effect.Effect<void, BotMindStoreError>;
    /** Cached until something changes, so a sweep costs no query. */
    readonly isDue: (now: DateTime.Utc) => Effect.Effect<boolean, BotMindStoreError>;
    /** Leases the chat that waited longest, so no other sweep takes it. */
    readonly claim: (input: {
      readonly now: DateTime.Utc;
      readonly leaseUntil: DateTime.Utc;
    }) => Effect.Effect<LearningJob | undefined, BotMindStoreError>;
    /** Messages that arrived meanwhile keep their own due time. */
    readonly finish: (
      job: Pick<LearningJob, "threadId">,
      done: {
        readonly to: DateTime.Utc;
        readonly messages: number;
        readonly moreAt?: DateTime.Utc | undefined;
      },
    ) => Effect.Effect<void, BotMindStoreError>;
    readonly postpone: (
      job: Pick<LearningJob, "threadId" | "attempts">,
      dueAt: DateTime.Utc,
    ) => Effect.Effect<void, BotMindStoreError>;
    readonly drop: (threadId: ThreadId) => Effect.Effect<void, BotMindStoreError>;
    /** Counts the call first. False when today's calls are used up. */
    readonly reserve: (
      profileId: AgentProfileId,
      day: string,
      callsPerDay: number,
    ) => Effect.Effect<boolean, BotMindStoreError>;
    readonly record: (input: {
      readonly profileId: AgentProfileId;
      readonly day: string;
      readonly tokens?: number;
      readonly learnedAt?: DateTime.Utc;
      readonly paused: BotLearningPause | null;
    }) => Effect.Effect<void, BotMindStoreError>;
    /** Its chats since `since`, latest first, when it learned something since it last looked. */
    readonly chatsToLookAt: (
      profileId: AgentProfileId,
      since: DateTime.Utc,
    ) => Effect.Effect<
      ReadonlyArray<Pick<LearningJob, "threadId" | "learnedTo" | "contextFrom">>,
      BotMindStoreError
    >;
    readonly looked: (
      profileId: AgentProfileId,
      day: string,
      at: DateTime.Utc,
    ) => Effect.Effect<void, BotMindStoreError>;
    /** Includes the last time it learned on any day. */
    readonly day: (
      profileId: AgentProfileId,
      day: string,
    ) => Effect.Effect<LearningDay, BotMindStoreError>;
    /**
     * Whether the chat's task came with the limits it needs, from `giverThreadId` when that is set.
     */
    readonly limitsMatched: (
      threadId: ThreadId,
      giverThreadId: ThreadId | undefined,
    ) => Effect.Effect<boolean, BotMindStoreError>;
    readonly subscribeDays: Effect.Effect<PubSub.Subscription<AgentProfileId>, never, Scope.Scope>;
  }
>()("t3/logos/BotMindStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const days = yield* PubSub.unbounded<AgentProfileId>();
  const due = DueHint.make();
  const at =
    (operation: string) =>
    <A, R>(effect: Effect.Effect<A, SqlError.SqlError, R>) =>
      Effect.mapError(effect, (cause) => new BotMindStoreError({ operation, cause }));

  return BotMindStore.of({
    given: Effect.fn("BotMindStore.given")(function* (providerThreadId, nativeId) {
      const [row] = yield* sql<{ readonly given_json: string }>`
        SELECT given_json FROM bot_mind_sessions
        WHERE provider_thread_id = ${providerThreadId} AND native_id = ${nativeId}
      `.pipe(at("given"));
      return row === undefined ? undefined : decodeGiven(row.given_json);
    }),

    saveGiven: Effect.fn("BotMindStore.saveGiven")(function* (providerThreadId, nativeId, given) {
      yield* sql`
        INSERT INTO bot_mind_sessions (provider_thread_id, native_id, given_json)
        VALUES (${providerThreadId}, ${nativeId}, ${encodeGiven(given)})
        ON CONFLICT DO UPDATE SET given_json = excluded.given_json
      `.pipe(at("save-given"));
    }),

    forgetting: Effect.fn("BotMindStore.forgetting")(function* ({ profileId, entryId }) {
      yield* sql`
        UPDATE bot_mind_sessions
        SET given_json = json_set(given_json, '$.entries."' || used.memory_id || '"', 0)
        FROM (
          SELECT provider_thread.provider_thread_id, MIN(usage.memory_id) AS memory_id
          FROM logos_memory_records AS record
          JOIN logos_memory_usage AS usage ON usage.memory_id = record.memory_id
          JOIN orchestration_v2_projection_provider_threads AS provider_thread
            ON provider_thread.thread_id = usage.thread_id
          WHERE record.scope_kind = 'bot' AND record.scope_ref = ${profileId}
            AND record.memory_id = COALESCE(${entryId ?? null}, record.memory_id)
          GROUP BY provider_thread.provider_thread_id
        ) AS used
        WHERE bot_mind_sessions.provider_thread_id = used.provider_thread_id
      `.pipe(at("forgetting"));
    }),

    heard: Effect.fn("BotMindStore.heard")(function* (input) {
      const now = iso(input.now);
      const dueAt = iso(input.dueAt);
      const before = iso(DateTime.subtract(input.from, { milliseconds: 1 }));
      yield* sql`
        INSERT INTO bot_learning_jobs
          (thread_id, profile_id, learned_to, context_from, due_at, waiting)
        VALUES (${input.threadId}, ${input.profileId}, ${before}, ${before},
                ${input.messages >= input.enough ? now : dueAt}, ${input.messages})
        ON CONFLICT DO UPDATE SET
          profile_id = excluded.profile_id,
          waiting = waiting + excluded.waiting,
          due_at = CASE WHEN waiting + excluded.waiting >= ${input.enough} THEN ${now} ELSE ${dueAt} END
      `.pipe(at("heard"));
      yield* due.invalidate;
    }),

    passOver: Effect.fn("BotMindStore.passOver")(function* (threadId, now) {
      yield* sql`
        UPDATE bot_learning_jobs
        SET learned_to = ${iso(now)}, context_from = ${iso(now)}, waiting = 0, due_at = NULL
        WHERE thread_id = ${threadId}
      `.pipe(at("pass-over"));
      yield* due.invalidate;
    }),

    isDue: Effect.fn("BotMindStore.isDue")(function* (now) {
      const nowMs = DateTime.toEpochMillis(now);
      if (yield* due.isIdle(nowMs)) return false;
      const version = yield* due.version;
      const [row] = yield* sql<{ readonly at: string | null }>`
        SELECT MIN(MAX(due_at, COALESCE(lease_until, due_at))) AS at
        FROM bot_learning_jobs WHERE due_at IS NOT NULL
      `.pipe(at("is-due"));
      const next = row?.at == null ? Infinity : Date.parse(row.at);
      yield* due.record(version, next, nowMs);
      return next <= nowMs;
    }),

    claim: Effect.fn("BotMindStore.claim")(function* (input) {
      const now = iso(input.now);
      const [row] = yield* sql<JobRow>`
        UPDATE bot_learning_jobs SET lease_until = ${iso(input.leaseUntil)}, attempts = attempts + 1
        WHERE thread_id = (
          SELECT thread_id FROM bot_learning_jobs
          WHERE due_at <= ${now} AND (lease_until IS NULL OR lease_until <= ${now})
          ORDER BY due_at LIMIT 1
        )
        RETURNING thread_id, profile_id, attempts, learned_to, context_from
      `.pipe(at("claim"));
      yield* due.invalidate;
      return row === undefined
        ? undefined
        : {
            threadId: ThreadId.make(row.thread_id),
            profileId: row.profile_id as AgentProfileId,
            attempts: row.attempts,
            learnedTo: DateTime.makeUnsafe(row.learned_to),
            contextFrom: DateTime.makeUnsafe(row.context_from),
          };
    }),

    finish: Effect.fn("BotMindStore.finish")(function* ({ threadId }, done) {
      const moreAt = done.moreAt === undefined ? null : iso(done.moreAt);
      yield* sql`
        UPDATE bot_learning_jobs SET
          lease_until = NULL,
          attempts = 0,
          learned_to = MAX(learned_to, ${iso(done.to)}),
          waiting = MAX(0, waiting - ${done.messages}),
          due_at = CASE
            WHEN ${moreAt} IS NOT NULL THEN ${moreAt}
            WHEN waiting > ${done.messages} THEN due_at
            ELSE NULL
          END
        WHERE thread_id = ${threadId}
      `.pipe(at("finish"));
      yield* due.invalidate;
    }),

    postpone: Effect.fn("BotMindStore.postpone")(function* ({ threadId, attempts }, dueAt) {
      yield* sql`
        UPDATE bot_learning_jobs
        SET lease_until = NULL, due_at = ${iso(dueAt)}, attempts = ${attempts}
        WHERE thread_id = ${threadId}
      `.pipe(at("postpone"));
      yield* due.invalidate;
    }),

    drop: Effect.fn("BotMindStore.drop")(function* (threadId) {
      yield* sql`DELETE FROM bot_learning_jobs WHERE thread_id = ${threadId}`.pipe(at("drop"));
    }),

    reserve: Effect.fn("BotMindStore.reserve")(function* (profileId, day, callsPerDay) {
      const rows = yield* sql`
        INSERT INTO bot_learning_days (profile_id, day, calls) VALUES (${profileId}, ${day}, 1)
        ON CONFLICT DO UPDATE SET calls = calls + 1 WHERE calls < ${callsPerDay}
        RETURNING calls
      `.pipe(at("reserve"));
      return rows.length > 0;
    }),

    record: Effect.fn("BotMindStore.record")(function* (input) {
      const learnedAt = input.learnedAt === undefined ? null : iso(input.learnedAt);
      yield* sql`
        INSERT INTO bot_learning_days (profile_id, day, tokens, learned_at, paused)
        VALUES (${input.profileId}, ${input.day}, ${input.tokens ?? 0}, ${learnedAt}, ${input.paused})
        ON CONFLICT DO UPDATE SET
          tokens = tokens + excluded.tokens,
          learned_at = COALESCE(excluded.learned_at, learned_at),
          paused = excluded.paused
      `.pipe(at("record"));
      yield* PubSub.publish(days, input.profileId);
    }),

    day: Effect.fn("BotMindStore.day")(function* (profileId, day) {
      const [row] = yield* sql<DayRow>`
        SELECT COALESCE(SUM(calls) FILTER (WHERE day = ${day}), 0) AS calls,
               COALESCE(SUM(tokens) FILTER (WHERE day = ${day}), 0) AS tokens,
               MAX(learned_at) AS learned_at,
               MAX(paused) FILTER (WHERE day = ${day}) AS paused
        FROM bot_learning_days WHERE profile_id = ${profileId}
      `.pipe(at("day"));
      return {
        calls: row?.calls ?? 0,
        tokens: row?.tokens ?? 0,
        learnedAt: row?.learned_at == null ? undefined : DateTime.makeUnsafe(row.learned_at),
        paused: isPause(row?.paused) ? row.paused : undefined,
      };
    }),

    chatsToLookAt: Effect.fn("BotMindStore.chatsToLookAt")(function* (profileId, since) {
      const rows = yield* sql<Pick<JobRow, "thread_id" | "learned_to" | "context_from">>`
        SELECT thread_id, learned_to, context_from FROM bot_learning_jobs
        WHERE profile_id = ${profileId} AND learned_to > ${iso(since)} AND (
          SELECT MAX(learned_at) > COALESCE(MAX(looked_at), '')
          FROM bot_learning_days WHERE profile_id = ${profileId}
        )
        ORDER BY learned_to DESC LIMIT ${LOOK_AT_CHATS}
      `.pipe(at("chats-to-look-at"));
      return rows.map((row) => ({
        threadId: ThreadId.make(row.thread_id),
        learnedTo: DateTime.makeUnsafe(row.learned_to),
        contextFrom: DateTime.makeUnsafe(row.context_from),
      }));
    }),

    looked: Effect.fn("BotMindStore.looked")(function* (profileId, day, lookedAt) {
      yield* sql`
        INSERT INTO bot_learning_days (profile_id, day, looked_at)
        VALUES (${profileId}, ${day}, ${iso(lookedAt)})
        ON CONFLICT DO UPDATE SET looked_at = excluded.looked_at
      `.pipe(at("looked"));
    }),

    limitsMatched: Effect.fn("BotMindStore.limitsMatched")(function* (threadId, giverThreadId) {
      const rows = yield* sql`
        SELECT giver_thread_id FROM bot_task_origins
        WHERE thread_id = ${threadId}
          AND giver_thread_id = COALESCE(${giverThreadId ?? null}, giver_thread_id)
      `.pipe(at("limits-matched"));
      return rows.length > 0;
    }),

    subscribeDays: PubSub.subscribe(days),
  });
});

export const layer = Layer.effect(BotMindStore, make);
