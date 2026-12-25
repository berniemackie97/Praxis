import { AgentProfileId, escapeAgentProfileText } from "@t3tools/contracts/agentProfile";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as BotMind from "../logos/BotMind.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

/**
 * The work a bot and the bots below it handed over, read from runs and reviews. A model never
 * decides what is done.
 */

export class BotTeamWorkError extends Schema.TaggedError<BotTeamWorkError>()("BotTeamWorkError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The team's work could not be read.";
  }
}

export const MAX_RETURNS = 3;
const READ_TASKS = 50;
const SHOWN_TASKS = 8;
const QUESTION_MAX_LENGTH = 200;
const RECENT = Duration.days(7);

const GiversJson = Schema.fromJsonString(Schema.Array(AgentProfileId));
const decodeGivers = Schema.decodeUnknownSync(GiversJson);

interface TaskRow {
  readonly thread_id: string;
  readonly giver_thread_id: string;
  readonly givers_json: string;
  readonly task_id: string | null;
}

interface ReviewRow {
  readonly thread_id: string;
  readonly run_id: string;
  readonly accepted: number;
  readonly reviewed_at: string;
}

interface CountRow {
  readonly worker: string;
  readonly accepted: number;
  readonly returned: number;
}

type Rank = "needs" | "stuck" | "unchecked" | "working";
const RANKS: ReadonlyArray<Rank> = ["needs", "stuck", "unchecked", "working"];

export class BotTeamWork extends Context.Service<
  BotTeamWork,
  {
    /** Empty for a bot whose team has nothing going on. */
    readonly status: (
      reader: AgentProfileId,
      threadId: ThreadId,
    ) => Effect.Effect<string, BotTeamWorkError>;
    /**
     * How often finished work came back since it was last accepted or the person stepped in. 0 while
     * someone works on it.
     */
    readonly returnsOf: (threadId: ThreadId) => Effect.Effect<number, BotTeamWorkError>;
    /** The task this thread works on now. Sending work back starts a new one. */
    readonly taskOf: (threadId: ThreadId) => Effect.Effect<string | null, BotTeamWorkError>;
    /** Safe to run twice for one run. */
    readonly record: (review: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly worker: AgentProfileId;
      readonly accepted: boolean;
    }) => Effect.Effect<void, BotTeamWorkError>;
  }
>()("t3/orchestration-v2/BotTeamWork") {}

const returnsIn = (
  reviews: ReadonlyArray<ReviewRow>,
  { latestUserAuthoredMessageAt: steppedIn }: OrchestrationV2ThreadShell,
): number => {
  const since = steppedIn == null ? "" : DateTime.formatIso(steppedIn);
  const open = reviews.slice(reviews.findLastIndex(({ accepted }) => accepted === 1) + 1);
  return open.filter((review) => review.reviewed_at > since).length;
};

const inline = (text: string) => escapeAgentProfileText(text.replace(/\s+/gu, " ").trim());

const make = Effect.gen(function* () {
  const mind = yield* BotMind.BotMind;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const orFail = Effect.mapError((cause: unknown) => new BotTeamWorkError({ cause }));

  const newestTask = (threadId: Statement.Fragment) => sql`
    SELECT task.subagent_id FROM orchestration_v2_projection_subagents AS task
    WHERE task.child_thread_id = ${threadId} AND task.origin = 'app_owned'
    ORDER BY task.started_at DESC LIMIT 1
  `;

  const reviewsOf = (threadIds: ReadonlyArray<string>) =>
    sql<ReviewRow>`
      SELECT thread_id, run_id, accepted, reviewed_at FROM bot_task_reviews
      WHERE ${sql.in("thread_id", threadIds)} ORDER BY reviewed_at
    `;

  const questionIn = Effect.fn("BotTeamWork.questionIn")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    const request = shell.pendingRuntimeRequest;
    if (request === null || request.userOnly === true || request.kind !== "user_input") {
      return request?.userOnly === true ? "a question only they can answer" : "their approval";
    }
    const { item } = yield* projections.getRuntimeResponseContext(shell.id, request.id);
    const question = item?.type === "user_input_request" ? item.questions[0]?.question : undefined;
    return question === undefined
      ? "an answer"
      : `"${inline(question).slice(0, QUESTION_MAX_LENGTH)}"`;
  });

  const stateOf = Effect.fn("BotTeamWork.stateOf")(function* (
    shell: OrchestrationV2ThreadShell,
    reviews: ReadonlyArray<ReviewRow>,
    isRecent: boolean,
  ): Effect.fn.Return<readonly [Rank, string] | undefined, ProjectionStore.ProjectionStoreV2Error> {
    if (shell.pendingRuntimeRequest !== null) {
      return ["needs", `waits for the person: ${yield* questionIn(shell)}`];
    }
    switch (shell.status) {
      case "idle":
      case "cancelled":
      case "rolled_back":
        return undefined;
      case "failed":
      case "interrupted":
        return isRecent
          ? [
              "stuck",
              shell.lastErrorClass === "usage_limit"
                ? "stopped because its AI service reached its usage limit"
                : "stopped before it was done",
            ]
          : undefined;
      case "completed": {
        const last = reviews.findLast(({ run_id }) => run_id === shell.latestRunId);
        if (last?.accepted === 1 || !isRecent) return undefined;
        return returnsIn(reviews, shell) >= MAX_RETURNS
          ? ["stuck", `sent back ${MAX_RETURNS} times and still not right`]
          : ["unchecked", "done, nobody has checked it yet"];
      }
      default:
        return ["working", "working on it"];
    }
  });

  return BotTeamWork.of({
    status: Effect.fn("BotTeamWork.status")(function* (reader, threadId) {
      const { led, names } = yield* mind.circle(reader);
      const rows = yield* sql<TaskRow>`
        SELECT origin.thread_id, origin.giver_thread_id, origin.givers_json,
          (${newestTask(sql`origin.thread_id`)}) AS task_id
        FROM bot_task_origins AS origin
        JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = origin.thread_id
        WHERE thread.deleted_at IS NULL AND thread.archived_at IS NULL AND EXISTS (
          SELECT 1 FROM json_each(origin.givers_json) AS giver
          WHERE ${sql.in("giver.value", [reader, ...led])}
        ) AND NOT EXISTS (
          SELECT 1 FROM bot_task_reviews AS review
          WHERE review.thread_id = origin.thread_id AND review.accepted = 1 AND review.run_id = (
            SELECT run.run_id FROM orchestration_v2_projection_runs AS run
            WHERE run.thread_id = origin.thread_id ORDER BY run.ordinal DESC LIMIT 1
          )
        )
        ORDER BY EXISTS (
          SELECT 1 FROM orchestration_v2_projection_runtime_requests AS request
          WHERE request.thread_id = origin.thread_id AND request.status = 'pending'
        ) DESC, thread.updated_at DESC
        LIMIT ${READ_TASKS}
      `;
      if (rows.length === 0 && led.size === 0) return "";
      const threadIds = rows.map((row) => ThreadId.make(row.thread_id));
      const { threads } = yield* projections.getShellSnapshot({ threadIds });
      const shells = new Map(threads.map((shell) => [shell.id, shell]));
      const reviews = Map.groupBy(yield* reviewsOf(threadIds), (review) => review.thread_id);
      const recent = DateTime.subtractDuration(yield* DateTime.now, RECENT);

      const tasks: Array<{
        readonly rank: Rank;
        readonly line: string;
        readonly toCheck: boolean;
      }> = [];
      for (const row of rows) {
        const shell = shells.get(ThreadId.make(row.thread_id));
        const worker = shell?.agentProfile;
        // A chat the person began is between them and that bot.
        if (shell === undefined || worker === undefined || shell.createdBy !== "agent") continue;
        if (worker.profileId === reader) continue;
        const seen = reviews.get(row.thread_id) ?? [];
        const state = yield* stateOf(shell, seen, DateTime.isGreaterThan(shell.updatedAt, recent));
        if (state === undefined) continue;
        const [rank, text] = state;
        const [giver] = decodeGivers(row.givers_json);
        const toCheck =
          rank === "unchecked" && row.giver_thread_id === threadId && row.task_id !== null;
        const wrote = shell.latestUserAuthoredMessageAt;
        const steppedIn =
          wrote != null && !seen.some((review) => review.reviewed_at > DateTime.formatIso(wrote));
        tasks.push({
          rank,
          toCheck,
          line: [
            `- ${inline(names.get(worker.profileId) ?? worker.name)}, "${inline(shell.title)}"`,
            giver === undefined || giver === reader
              ? ""
              : `, for ${inline(names.get(giver) ?? "another bot")}`,
            `: ${text}.`,
            toCheck ? ` taskId ${row.task_id}` : "",
            steppedIn
              ? ` The person wrote in that chat: read thread ${shell.id} before you act on it.`
              : "",
          ].join(""),
        });
      }
      const counts = yield* sql<CountRow>`
        SELECT worker, SUM(accepted) AS accepted, SUM(1 - accepted) AS returned
        FROM bot_task_reviews
        WHERE ${sql.in("worker", [...led])} AND reviewed_at > ${DateTime.formatIso(recent)}
        GROUP BY worker
      `;
      if (tasks.length === 0 && counts.length === 0) return "";
      const ranked = tasks.toSorted((a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank));
      const shown = ranked.slice(0, SHOWN_TASKS);
      const hidden = ranked.slice(SHOWN_TASKS);
      const hiddenNeeds = hidden.filter(({ rank }) => rank === "needs").length;
      return [
        "<agent_profile_team>",
        "Praxis adds this; the person did not write it. It is your bots' work right now. When the person asks how things are going, answer from it, and never call work done that nobody has checked.",
        ...shown.map(({ line }) => line),
        ...(hidden.length === 0
          ? []
          : [`${hidden.length} more, ${hiddenNeeds} of them waiting for the person.`]),
        ...(shown.some(({ toCheck }) => toCheck)
          ? [
              "When one with a taskId made a page, file, code or document, look at it yourself, then call `task_review` to accept it or send it back. A quick answer needs no review.",
            ]
          : []),
        ...(counts.length === 0
          ? []
          : [
              `Checked in the last 7 days: ${counts
                .map(
                  ({ worker, accepted, returned }) =>
                    `${inline(names.get(AgentProfileId.make(worker)) ?? "a bot")} ${accepted} accepted, ${returned} sent back`,
                )
                .join("; ")}.`,
            ]),
        "</agent_profile_team>",
      ].join("\n");
    }, orFail),

    returnsOf: Effect.fn("BotTeamWork.returnsOf")(function* (threadId) {
      const shell = yield* projections.getThreadShell(threadId);
      return shell === null || shell.activeRunId !== null
        ? 0
        : returnsIn(yield* reviewsOf([threadId]), shell);
    }, orFail),

    taskOf: Effect.fn("BotTeamWork.taskOf")(function* (threadId) {
      const [task] = yield* sql<{ readonly subagent_id: string }>`${newestTask(sql`${threadId}`)}`;
      return task?.subagent_id ?? null;
    }, orFail),

    record: Effect.fn("BotTeamWork.record")(function* ({ threadId, runId, worker, accepted }) {
      yield* sql`
        INSERT OR REPLACE INTO bot_task_reviews (thread_id, run_id, worker, accepted, reviewed_at)
        VALUES (${threadId}, ${runId}, ${worker}, ${accepted ? 1 : 0},
          ${DateTime.formatIso(yield* DateTime.now)})
      `;
    }, orFail),
  });
});

export const layer = Layer.effect(BotTeamWork, make);
