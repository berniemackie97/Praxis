// What starts a run by itself. A trigger hands its workflow one value, so a workflow that lists
// a trigger takes that value as its payload: `Tick` for a schedule, `WebhookRequest` for a hook.
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import { nextScheduledRunAt, parseTimeOfDay } from "../scheduledTasks/Schedule.ts";
import { nextCronOccurrence, parseCron } from "./cron.ts";
import { checkOptions, durationOf } from "./options.ts";
import type { Issue, PullRequest } from "./WorkflowForge.ts";

/** The time a scheduled run was due, which is not the time it started. */
export const Tick = Schema.Struct({ scheduledAt: Schema.String });
export type Tick = typeof Tick.Type;

/** A request to a workflow's hook URL, as it arrived. Header names are lower case. */
export const WebhookRequest = Schema.Struct({
  method: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  query: Schema.String,
  body: Schema.String,
});
export type WebhookRequest = typeof WebhookRequest.Type;

export interface ScheduleTrigger {
  readonly kind: "schedule";
  /** The same for every spelling of one schedule, and across restarts. */
  readonly id: string;
  readonly schedule:
    | { readonly type: "interval"; readonly everyMs: number }
    | {
        readonly type: "fixed_time";
        readonly timeOfDay: string;
        readonly weekdays?: ReadonlyArray<number>;
      }
    | {
        readonly type: "cron";
        readonly expression: string;
        /** A zone name such as "America/New_York". Absent is the server's own clock. */
        readonly timezone?: string;
      };
  /** What a missed or overlapping tick does. Absent is the schedule's own default. */
  readonly policy?: TriggerPolicy;
}

/** A tick the server was down for: run once (skip_missed), once for the latest (coalesce), or all (queue). */
export type TriggerCatchUp = "skip_missed" | "coalesce" | "queue";
/** A tick while a run of the workflow is still going: drop it, keep one pending, or start another. */
export type TriggerConcurrency = "skip" | "coalesce" | "queue";

/**
 * What happens to ticks that came while a run was going or the server was down. `skip` drops
 * them, `coalesce` keeps at most one pending, and `queue` starts every one, up to a bound.
 */
export interface TriggerPolicy {
  readonly catchUp?: TriggerCatchUp;
  readonly concurrency?: TriggerConcurrency;
}

export interface TriggerPlan {
  /** Runs to start, each with the slot it is for: the slot is the run's key, so it starts once. */
  readonly starts: ReadonlyArray<{ readonly scheduledAt: string; readonly key: string }>;
  /** When the trigger is next due. Never before `dueAt`. */
  readonly nextAt: string;
}

/** The most missed ticks one plan starts, so a schedule left off for a year cannot flood the run list. */
const MAX_TRIGGER_STARTS = 100;

/** A schedule's policy as it is applied: what it declares, and the rest by the schedule's kind. */
export const policyOf = (trigger: {
  readonly schedule: ScheduleTrigger["schedule"];
  readonly policy?: TriggerPolicy | undefined;
}): Required<TriggerPolicy> => ({
  catchUp:
    trigger.policy?.catchUp ?? (trigger.schedule.type === "interval" ? "coalesce" : "skip_missed"),
  // An interval or a daily time has always started a run whether or not the last ended. A cron
  // trigger follows the routine default instead: one at a time unless it asks otherwise.
  concurrency: trigger.policy?.concurrency ?? (trigger.schedule.type === "cron" ? "skip" : "queue"),
});

/** How late a tick may still start when the catch-up policy skips missed ones. */
const TRIGGER_GRACE = Duration.minutes(10);

export const nextTriggerAt = (
  schedule: ScheduleTrigger["schedule"],
  now: DateTime.DateTime,
  intervalDueAt?: DateTime.DateTime,
): DateTime.DateTime | null => {
  if (schedule.type === "cron") {
    return nextCronOccurrence(parseCron(schedule.expression), now, schedule.timezone);
  }
  // A time of day is the server's own wall clock, whatever zone the caller's DateTime is in.
  const local = (value: DateTime.DateTime) => DateTime.setZone(value, DateTime.zoneMakeLocal());
  return nextScheduledRunAt(
    schedule,
    local(now),
    intervalDueAt === undefined ? undefined : local(intervalDueAt),
  );
};

const cronIterator = (expression: string, timezone: string | undefined) => {
  const parsed = parseCron(expression);
  return (after: DateTime.DateTime) => nextCronOccurrence(parsed, after, timezone);
};

/** Queue the first bounded batch, or find just the latest slot without replaying a long outage. */
const missedSlots = (
  schedule: ScheduleTrigger["schedule"],
  due: DateTime.DateTime,
  nowMs: number,
  queue: boolean,
): ReadonlyArray<DateTime.DateTime> => {
  const dueMs = DateTime.toEpochMillis(due);
  if (schedule.type === "interval") {
    const last = Math.floor((nowMs - dueMs) / schedule.everyMs);
    const slot = (index: number) => DateTime.makeUnsafe(dueMs + index * schedule.everyMs);
    return queue
      ? Array.from({ length: Math.min(last + 1, MAX_TRIGGER_STARTS) }, (_, index) => slot(index))
      : [slot(last)];
  }
  const next =
    schedule.type === "cron"
      ? cronIterator(schedule.expression, schedule.timezone)
      : (after: DateTime.DateTime) => nextTriggerAt(schedule, after);
  let at = schedule.type === "cron" ? next(DateTime.subtract(due, { minutes: 1 })) : due;
  const slots: Array<DateTime.DateTime> = [];
  while (at !== null && DateTime.toEpochMillis(at) <= nowMs) {
    if (!queue) {
      // Skip whole ranges only when they contain a later due slot.
      let low = DateTime.toEpochMillis(at);
      let high = nowMs;
      while (high - low >= 60_000) {
        const middle = Math.floor((low + high) / 2);
        const later = next(DateTime.makeUnsafe(middle));
        if (later === null || DateTime.toEpochMillis(later) > nowMs) high = middle;
        else {
          at = later;
          low = DateTime.toEpochMillis(later);
        }
      }
      return [at];
    }
    slots.push(at);
    if (slots.length >= MAX_TRIGGER_STARTS) break;
    at = next(at);
  }
  return slots;
};

/**
 * What one due trigger starts now, and when it is due next. A run still going means `skip` drops
 * the tick, `coalesce` leaves it pending and `queue` starts it; catch-up gives a missed period one
 * run (`skip_missed`, `coalesce`) or one per slot (`queue`, up to `MAX_TRIGGER_STARTS`).
 */
export const planTrigger = (input: {
  readonly id: string;
  readonly schedule: ScheduleTrigger["schedule"];
  readonly policy?: TriggerPolicy | undefined;
  readonly dueAt: string;
  readonly now: DateTime.DateTime;
  readonly activeRuns: number;
}): TriggerPlan => {
  const due = DateTime.makeUnsafe(input.dueAt);
  const nowMs = DateTime.toEpochMillis(input.now);
  const dueMs = DateTime.toEpochMillis(due);
  const policy = policyOf(input);
  if (dueMs > nowMs) return { starts: [], nextAt: input.dueAt };

  const next = nextTriggerAt(input.schedule, input.now, due);
  // A clock range that cannot be written as a date, or an expression that never matches: park the
  // trigger far ahead rather than fire its old time on every sweep.
  const nextAt =
    next === null || Number.isNaN(DateTime.toDateUtc(next).getTime())
      ? "9999-12-31T23:59:59.999Z"
      : DateTime.formatIso(next);
  if (input.activeRuns > 0 && policy.concurrency === "coalesce") {
    return { starts: [], nextAt: input.dueAt };
  }
  if (input.activeRuns > 0 && policy.concurrency === "skip") {
    return { starts: [], nextAt };
  }
  const slots = missedSlots(input.schedule, due, nowMs, policy.catchUp === "queue");
  const latest = slots.at(-1);
  const lateEnoughToSkip =
    policy.catchUp === "skip_missed" &&
    latest !== undefined &&
    nowMs - DateTime.toEpochMillis(latest) > Duration.toMillis(TRIGGER_GRACE);
  const chosen = lateEnoughToSkip
    ? []
    : policy.catchUp === "queue"
      ? slots
      : latest === undefined
        ? []
        : [latest];
  return {
    starts: chosen.map((slot) => {
      const scheduledAt = DateTime.formatIso(slot);
      return { scheduledAt, key: `trigger:${input.id}:${scheduledAt}` };
    }),
    nextAt,
  };
};
export interface WebhookTrigger {
  readonly kind: "webhook";
  readonly name: string;
  readonly key: ((request: WebhookRequest) => string | undefined) | undefined;
}
/** New issues or pull requests of a project, which the engine looks for by itself. */
export interface OpenedTrigger {
  readonly kind: "issues" | "pullRequests";
  /** Stable across restarts: where this trigger keeps how far it has looked. */
  readonly id: string;
  readonly project: string;
  readonly labels?: ReadonlyArray<string> | undefined;
  readonly query?: string | undefined;
}
/** `Fires` is what the trigger gives the run it starts. */
export type Trigger<Fires> = (ScheduleTrigger | WebhookTrigger | OpenedTrigger) & {
  readonly fires?: (value: Fires) => void;
};

/** A run every so often, counted from when the last one was started. At least a minute. */
export const every = (interval: Duration.Input, options?: TriggerPolicy): Trigger<Tick> => {
  checkOptions(
    `every(${typeof interval === "bigint" ? `${interval}n` : JSON.stringify(interval)})`,
    options,
    ["catchUp", "concurrency"],
  );
  const label = `every(${typeof interval === "bigint" ? `${interval}n` : JSON.stringify(interval)})`;
  const everyMs = Duration.toMillis(durationOf(label, interval));
  if (!Number.isFinite(everyMs)) {
    throw new Error(`${label} needs a finite interval.`);
  }
  // The sweep would quietly stretch a shorter one to a minute.
  if (everyMs < 60_000) {
    throw new Error(`${label} is shorter than the shortest, one minute.`);
  }
  return {
    kind: "schedule",
    id: `every:${everyMs}`,
    schedule: { type: "interval", everyMs },
    ...(options === undefined ? {} : { policy: options }),
  };
};

/** A trigger's declared policy, with no field left as an explicit undefined. */
const policyOption = (options?: TriggerPolicy): { readonly policy?: TriggerPolicy } => {
  const policy: { catchUp?: TriggerCatchUp; concurrency?: TriggerConcurrency } = {
    ...(options?.catchUp === undefined ? {} : { catchUp: options.catchUp }),
    ...(options?.concurrency === undefined ? {} : { concurrency: options.concurrency }),
  };
  return Object.keys(policy).length === 0 ? {} : { policy };
};

const dailyId = (time: { hour: number; minute: number }, weekdays: ReadonlyArray<number>) => {
  const pad = (part: number) => String(part).padStart(2, "0");
  // None and all seven are both every day, as the schedule reads them.
  const days = weekdays.length === 0 || weekdays.length === 7 ? "all" : weekdays.join(",");
  return `daily:${pad(time.hour)}:${pad(time.minute)}:${days}`;
};

const WEEKDAY = /^[0-6]$/;

/**
 * The id `daily` gives now for one it gave when ids followed the spelling (`daily:9:00:all`,
 * `daily:09:00:3,1,1`), which saved next times and run keys may still carry. Any other id is
 * returned as it is.
 */
export const currentScheduleId = (id: string): string => {
  const written = /^daily:(.*):([^:]*)$/s.exec(id);
  const time = written === null ? null : parseTimeOfDay(written[1]!);
  if (written === null || time === null) return id;
  const days = written[2] === "all" || written[2] === "" ? [] : written[2]!.split(",");
  if (!days.every((day) => WEEKDAY.test(day))) return id;
  return dailyId(time, [...new Set(days.map(Number))].toSorted());
};

/**
 * A run at a time of day (`"09:00"`) on the server's clock, on every day or on the given weekdays
 * (0 is Sunday). A time missed by more than ten minutes, for a server that was down, is skipped.
 */
export const daily = (
  timeOfDay: string,
  options?: { readonly weekdays?: ReadonlyArray<number> } & TriggerPolicy,
): Trigger<Tick> => {
  checkOptions(`daily("${timeOfDay}")`, options, ["weekdays", "catchUp", "concurrency"]);
  const weekdays = options?.weekdays;
  // Read once here: a time the schedule cannot read would otherwise never fire, without a word.
  const time = parseTimeOfDay(timeOfDay);
  if (time === null) {
    throw new Error(`daily("${timeOfDay}") needs a 24-hour time such as "09:00".`);
  }
  const days = [...new Set(weekdays)].toSorted();
  if (days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error(
      `daily's weekdays are 0 (Sunday) to 6 (Saturday), not ${weekdays?.join(", ")}.`,
    );
  }
  const policy = policyOption(options);
  return {
    kind: "schedule",
    // From what the schedule reads, not how it was written: `"9:00"` and `"09:00"` are one time.
    id: dailyId(time, days),
    schedule: {
      type: "fixed_time",
      timeOfDay,
      ...(weekdays === undefined ? {} : { weekdays: days }),
    },
    ...policy,
  };
};

/**
 * A run on a five-field cron expression (`"0 9 * * 1-5"`), in `timezone` when one is named and on
 * the server's clock otherwise. A tick missed while the server was down or a run was going is
 * handled by the policy: once for the latest by default, every one with `catchUp: "queue"`.
 */
export const cron = (
  expression: string,
  options?: { readonly timezone?: string } & TriggerPolicy,
): Trigger<Tick> => {
  checkOptions(`cron("${expression}")`, options, ["timezone", "catchUp", "concurrency"]);
  // Read once here, so a bad expression fails the file and not a sweep later.
  parseCron(expression);
  const timezone = options?.timezone;
  if (timezone !== undefined) {
    try {
      const probe = new Intl.DateTimeFormat("en-US", { timeZone: timezone });
      if (probe.resolvedOptions().timeZone === "") throw new Error("no zone");
    } catch {
      throw new Error(`cron("${expression}") does not know the timezone "${timezone}".`);
    }
  }
  const policy = policyOption(options);
  return {
    kind: "schedule",
    id: `cron:${expression.trim().split(/\s+/).join(" ")}:${timezone ?? "local"}`,
    schedule: { type: "cron", expression, ...(timezone === undefined ? {} : { timezone }) },
    ...policy,
  };
};

/**
 * A run for each request to this workflow's hook URL (`t3 workflow hooks` prints it). The run
 * decides what the request means, `stop` included. Two requests for which `key` gives the same
 * text are one run, which is how a sender's retries are told from new deliveries.
 */
export const webhook = (
  name: string,
  options?: { readonly key?: (request: WebhookRequest) => string | undefined },
): Trigger<WebhookRequest> => {
  checkOptions(`webhook("${name}")`, options, ["key"]);
  return { kind: "webhook", name, key: options?.key };
};

/** Refuses two hooks of one name, or two triggers that would fire on the same thing. */
export const checkTriggers = (
  workflow: string,
  triggers: ReadonlyArray<ScheduleTrigger | WebhookTrigger | OpenedTrigger>,
) => {
  const seen = new Set<string>();
  for (const trigger of triggers) {
    // Labels are all-of, so repeats match the same issues; saved ids keep them to keep cursors.
    const id =
      trigger.kind === "webhook"
        ? `webhook:${trigger.name}`
        : trigger.kind === "issues"
          ? openedId("issues", { ...trigger, labels: [...new Set(trigger.labels)] })
          : trigger.id;
    if (seen.has(id)) {
      throw new Error(
        trigger.kind === "webhook"
          ? `workflow("${workflow}") has two hooks named "${trigger.name}". Give each its own name.`
          : `workflow("${workflow}") lists the same ${trigger.kind === "schedule" ? "schedule" : "trigger"} twice. List it once.`,
      );
    }
    seen.add(id);
  }
};

const openedId = (
  kind: OpenedTrigger["kind"],
  options: Pick<OpenedTrigger, "project" | "labels" | "query">,
) =>
  // A tuple, so no label or query can be read as part of another.
  JSON.stringify([kind, options.project, options.labels?.toSorted() ?? [], options.query ?? ""]);

/**
 * A run for each issue opened in the project's tracker from now on, with the issue as its
 * payload (`Issue`). Issues that were already there when the workflow was first loaded start
 * nothing. `labels` are ones the issue must carry, all of them; `query` is free text for the
 * tracker. The tracker is asked about once a minute.
 */
export const issuesOpened = (options: {
  readonly project: string;
  readonly labels?: ReadonlyArray<string>;
  readonly query?: string;
}): Trigger<Issue> => {
  checkOptions("issues.opened", options, ["project", "labels", "query"]);
  const trigger = {
    ...options,
    ...(options.labels === undefined ? {} : { labels: [...options.labels] }),
  };
  return { kind: "issues", id: openedId("issues", trigger), ...trigger };
};

/**
 * A run for each pull request opened against the project's repository from now on, with the pull
 * request as its payload (`PullRequest`). `query` is free text for the host.
 */
export const pullRequestsOpened = (options: {
  readonly project: string;
  readonly query?: string;
}): Trigger<PullRequest> => {
  checkOptions("pullRequests.opened", options, ["project", "query"]);
  return { kind: "pullRequests", id: openedId("pullRequests", options), ...options };
};
