import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { nextCronOccurrence, parseCron } from "./cron.ts";
import {
  cron,
  checkTriggers,
  daily,
  every,
  type ScheduleTrigger,
  planTrigger,
  policyOf,
} from "./triggers.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);
const next = (expression: string, from: string, timezone?: string) =>
  nextCronOccurrence(parseCron(expression), at(from), timezone);

it("reads the five fields, with lists, ranges, steps and names", () => {
  const schedule = parseCron("*/15 9-17 * JAN,MAR MON-FRI");
  assert.deepEqual(
    [...schedule.minutes.values].toSorted((a, b) => a - b),
    [0, 15, 30, 45],
  );
  assert.deepEqual(
    [...schedule.hours.values].toSorted((a, b) => a - b),
    [9, 10, 11, 12, 13, 14, 15, 16, 17],
  );
  assert.deepEqual(
    [...schedule.months.values].toSorted((a, b) => a - b),
    [1, 3],
  );
  assert.deepEqual(
    [...schedule.daysOfWeek.values].toSorted((a, b) => a - b),
    [1, 2, 3, 4, 5],
  );
  assert.isTrue(schedule.daysOfMonth.any);
});

it("refuses an expression it cannot read, naming the field", () => {
  for (const bad of ["", "* * * *", "60 * * * *", "* * 32 * *", "*/0 * * * *", "x * * * *"]) {
    assert.throws(() => parseCron(bad), /cron\(/);
  }
});

it("finds the next matching minute, across hours, days and months", () => {
  assert.equal(
    DateTime.formatIso(next("0 9 * * *", "2026-01-15T08:30:00.000Z", "UTC")!),
    "2026-01-15T09:00:00.000Z",
  );
  // 23:30 on the 31st: the next 9:00 is next month.
  assert.equal(
    DateTime.formatIso(next("0 9 * * *", "2026-01-31T23:30:00.000Z", "UTC")!),
    "2026-02-01T09:00:00.000Z",
  );
  // Weekdays only: Saturday the 17th skips to Monday the 19th.
  assert.equal(
    DateTime.formatIso(next("0 9 * * 1-5", "2026-01-17T10:00:00.000Z", "UTC")!),
    "2026-01-19T09:00:00.000Z",
  );
});

it("reads a cron expression on a timezone's clock, daylight saving included", () => {
  // 9:00 in New York is 14:00 UTC in winter and 13:00 UTC in summer.
  assert.equal(
    DateTime.formatIso(next("0 9 * * *", "2026-01-15T00:00:00.000Z", "America/New_York")!),
    "2026-01-15T14:00:00.000Z",
  );
  assert.equal(
    DateTime.formatIso(next("0 9 * * *", "2026-07-15T00:00:00.000Z", "America/New_York")!),
    "2026-07-15T13:00:00.000Z",
  );
  // The morning the clocks go forward: 9:00 local is still 9:00 local, now 13:00 UTC.
  assert.equal(
    DateTime.formatIso(next("0 9 * * *", "2026-03-08T06:30:00.000Z", "America/New_York")!),
    "2026-03-08T13:00:00.000Z",
  );
});

it("matches a day when either restricted day field does, as cron does", () => {
  // The 13th or a Friday: in March 2026 the first Friday is the 6th.
  assert.equal(
    DateTime.formatIso(next("0 0 13 * 5", "2026-03-01T00:00:00.000Z", "UTC")!),
    "2026-03-06T00:00:00.000Z",
  );
  // With one field unrestricted both must match: the next 13th that is a Friday.
  assert.equal(
    DateTime.formatIso(next("0 0 13 * *", "2026-03-01T00:00:00.000Z", "UTC")!),
    "2026-03-13T00:00:00.000Z",
  );
});

it("gives a policy's defaults by schedule kind, and keeps what it declares", () => {
  const schedule = (trigger: ScheduleTrigger) => policyOf(trigger);
  assert.deepEqual(schedule(every("5 minutes") as ScheduleTrigger), {
    catchUp: "coalesce",
    concurrency: "queue",
  });
  assert.deepEqual(schedule(daily("09:00") as ScheduleTrigger), {
    catchUp: "skip_missed",
    concurrency: "queue",
  });
  assert.deepEqual(schedule(cron("0 9 * * *") as ScheduleTrigger), {
    catchUp: "skip_missed",
    concurrency: "skip",
  });
  assert.deepEqual(
    schedule(cron("0 9 * * *", { catchUp: "queue", concurrency: "coalesce" }) as ScheduleTrigger),
    { catchUp: "queue", concurrency: "coalesce" },
  );
});

it("refuses two triggers that would fire on the same thing", () => {
  assert.throws(
    () => checkTriggers("twice", [cron("0 9 * * *"), cron("0 9 * * *")] as never),
    /lists the same schedule twice/,
  );
});

const plan = (input: {
  readonly schedule?: ScheduleTrigger["schedule"];
  readonly policy?: ScheduleTrigger["policy"];
  readonly dueAt: string;
  readonly now: string;
  readonly activeRuns?: number;
}) =>
  planTrigger({
    id: "wf/schedule",
    schedule: input.schedule ?? { type: "cron", expression: "0 9 * * *", timezone: "UTC" },
    policy: input.policy,
    dueAt: input.dueAt,
    now: at(input.now),
    activeRuns: input.activeRuns ?? 0,
  });

it("starts one run for the latest missed slot, unless asked for every one", () => {
  // Within the grace, a late tick still starts.
  const late = plan({ dueAt: "2026-01-04T09:00:00.000Z", now: "2026-01-04T09:05:00.000Z" });
  assert.deepEqual(late.starts, [
    {
      scheduledAt: "2026-01-04T09:00:00.000Z",
      key: "trigger:wf/schedule:2026-01-04T09:00:00.000Z",
    },
  ]);
  assert.equal(late.nextAt, "2026-01-05T09:00:00.000Z");

  // Skipped by default once it is long past, with nothing started for it.
  const skipped = plan({ dueAt: "2026-01-01T09:00:00.000Z", now: "2026-01-04T10:00:00.000Z" });
  assert.deepEqual(skipped.starts, []);
  assert.equal(skipped.nextAt, "2026-01-05T09:00:00.000Z");

  // Coalesced: one run for the latest slot, however many were missed.
  const coalesced = plan({
    dueAt: "2026-01-01T09:00:00.000Z",
    now: "2026-01-04T10:00:00.000Z",
    policy: { catchUp: "coalesce" },
  });
  assert.deepEqual(
    coalesced.starts.map((start) => start.scheduledAt),
    ["2026-01-04T09:00:00.000Z"],
  );

  const queued = plan({
    dueAt: "2026-01-01T09:00:00.000Z",
    now: "2026-01-03T10:00:00.000Z",
    policy: { catchUp: "queue" },
  });
  assert.deepEqual(
    queued.starts.map((start) => start.scheduledAt),
    ["2026-01-01T09:00:00.000Z", "2026-01-02T09:00:00.000Z", "2026-01-03T09:00:00.000Z"],
  );
});

it("queues consecutive cron minutes and coalesces beyond the queue bound", () => {
  const input = {
    schedule: { type: "cron", expression: "* * * * *", timezone: "UTC" } as const,
    dueAt: "2026-01-01T00:00:00.000Z",
    now: "2026-01-01T03:00:00.000Z",
  };
  const queued = plan({ ...input, policy: { catchUp: "queue" } });
  assert.equal(queued.starts.length, 100);
  assert.equal(queued.starts[1]?.scheduledAt, "2026-01-01T00:01:00.000Z");
  assert.equal(plan(input).starts[0]?.scheduledAt, input.now);
  assert.equal(
    plan({ ...input, schedule: { type: "interval", everyMs: 60_000 } }).starts[0]?.scheduledAt,
    input.now,
  );
});

it("drops a tick while a run is going, or keeps one pending for later", () => {
  const busy = {
    dueAt: "2026-01-01T09:00:00.000Z",
    now: "2026-01-01T09:30:00.000Z",
    activeRuns: 1,
  };
  const dropped = plan(busy);
  assert.deepEqual(dropped.starts, []);
  assert.equal(dropped.nextAt, "2026-01-02T09:00:00.000Z");

  const pending = plan({ ...busy, policy: { concurrency: "coalesce" } });
  assert.deepEqual(pending.starts, []);
  // Left due, so the next sweep plans it again once the run ends.
  assert.equal(pending.nextAt, busy.dueAt);

  const started = plan({ ...busy, policy: { concurrency: "queue", catchUp: "coalesce" } });
  assert.equal(started.starts.length, 1);
});

it("starts nothing before its time, and keeps the time it was given", () => {
  const early = plan({ dueAt: "2026-01-02T09:00:00.000Z", now: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(early.starts, []);
  assert.equal(early.nextAt, "2026-01-02T09:00:00.000Z");
});

it("refuses a cron trigger with a timezone it does not know", () => {
  assert.throws(() => cron("0 9 * * *", { timezone: "Mars/Olympus" }), /timezone/);
});
