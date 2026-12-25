import { type AgentProfileId, escapeAgentProfileText } from "@t3tools/contracts/agentProfile";
import type { BotCheckInWhen } from "@t3tools/contracts/botAsk";
import {
  checkInTaskId,
  type ScheduledTask,
  ScheduledTaskSchedule,
} from "@t3tools/contracts/scheduledTask";
import { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { isLate, nextScheduledRunAt } from "./Schedule.ts";

const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 8;
/** So a daily one goes out at most 8 hours late. */
const SOON = Duration.hours(16);

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const CheckIn = Schema.Struct({
  id: ScheduledTaskId,
  prompt: Schema.String,
  schedule: Schema.fromJsonString(ScheduledTaskSchedule),
});
export type CheckIn = typeof CheckIn.Type;
const decodeCheckIns = Schema.decodeUnknownEffect(Schema.Array(CheckIn));

export const isCheckInOf = (sql: SqlClient.SqlClient, bot: AgentProfileId): Statement.Fragment => {
  const start = checkInTaskId(bot, "");
  return sql`substr(task_id, 1, ${start.length}) = ${start}`;
};

export const comingCheckIns = Effect.fn("comingCheckIns")(function* (bot: AgentProfileId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT task_id AS id, prompt, schedule_json AS schedule FROM scheduled_tasks
    WHERE ${isCheckInOf(sql, bot)} AND enabled = 1 AND next_run_at IS NOT NULL
    ORDER BY next_run_at
  `;
  return yield* decodeCheckIns(rows);
});

/** Undefined unless it names one real day or some weekdays. */
export function checkInSchedule(
  { time, date, days }: BotCheckInWhen,
  zone: DateTime.TimeZone,
): Extract<ScheduledTaskSchedule, { type: "once" | "fixed_time" }> | undefined {
  if (date === undefined) {
    return days === undefined || days.length === 0
      ? undefined
      : { type: "fixed_time", timeOfDay: time, weekdays: [...new Set(days)].toSorted() };
  }
  const at = DateTime.makeZoned(`${date}T${time}:00`, { timeZone: zone, adjustForTimeZone: true });
  return days !== undefined || Option.isNone(at) || DateTime.formatIsoDate(at.value) !== date
    ? undefined
    : { type: "once", runAt: DateTime.formatIso(at.value) };
}

export function checkInWords(schedule: ScheduledTaskSchedule, zone: DateTime.TimeZone): string {
  if (schedule.type === "once") {
    const at = DateTime.setZone(DateTime.makeUnsafe(schedule.runAt), zone);
    return DateTime.formatIntl(
      at,
      new Intl.DateTimeFormat("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );
  }
  if (schedule.type !== "fixed_time") return "";
  const { weekdays = [], timeOfDay } = schedule;
  const days =
    weekdays.length === 0 || weekdays.length === 7
      ? "day"
      : new Intl.ListFormat("en-GB").format(weekdays.map((day) => DAYS[day]!));
  return `every ${days} at ${timeOfDay}`;
}

/** What the bot reads when it is time. Several that are due together become one message. */
export const checkInMessage = (tasks: ReadonlyArray<Pick<ScheduledTask, "prompt">>): string =>
  [
    "Praxis sends this, not the person. They agreed that you write to them first now:",
    ...tasks.map(({ prompt }) => `- ${prompt}`),
    "Write one short message, the way you would start a chat. If you already know how something turned out, do not ask about it again. Do not mention this note.",
  ].join("\n");

/** Sits beside the person's message, so the bot can drop one that is no longer needed. */
export const checkInBlock = (tasks: ReadonlyArray<CheckIn>, zone: DateTime.TimeZone): string =>
  tasks.length === 0
    ? ""
    : [
        "<agent_profile_check_ins>",
        "Praxis adds this; the person did not write it. They agreed that you write to them first:",
        ...tasks.map(
          ({ prompt, schedule }) =>
            `- ${checkInWords(schedule, zone)}: "${escapeAgentProfileText(prompt)}"`,
        ),
        "When one is settled or they no longer want it, call `offer_check_in` with `stop: true` and copy its words.",
        "</agent_profile_check_ins>",
      ].join("\n");

/**
 * One that is late, because the computer was off, still goes out, but not at night. A routine that
 * comes again soon is left to its next turn.
 */
export function checkInTiming(
  { schedule }: Pick<ScheduledTask, "schedule">,
  dueAt: DateTime.DateTime,
  now: DateTime.Zoned,
): "send" | "wait" | "skip" {
  if (!isLate(dueAt, now)) return "send";
  const next = nextScheduledRunAt(schedule, now);
  if (next !== null && DateTime.isLessThan(next, DateTime.addDuration(now, SOON))) return "skip";
  const { hour } = DateTime.toParts(now);
  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR ? "wait" : "send";
}
