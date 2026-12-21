// Five-field cron expressions, read in a timezone. A workflow's schedule is a definition file's
// own code, so a bad expression fails the file when it loads, like `daily` does.
import * as DateTime from "effect/DateTime";

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const NAMES: Readonly<Record<string, ReadonlyArray<string>>> = {
  month: MONTHS,
  weekday: WEEKDAYS,
};

/** What one field allows, and whether it was written as `*` (which day matching cares about). */
interface Field {
  readonly values: ReadonlySet<number>;
  readonly any: boolean;
}

interface CronSchedule {
  readonly minutes: Field;
  readonly hours: Field;
  readonly daysOfMonth: Field;
  readonly months: Field;
  readonly daysOfWeek: Field;
}

const RANGES: Readonly<Record<string, { readonly low: number; readonly high: number }>> = {
  minute: { low: 0, high: 59 },
  hour: { low: 0, high: 23 },
  day: { low: 1, high: 31 },
  month: { low: 1, high: 12 },
  weekday: { low: 0, high: 7 },
};

const valueOf = (field: string, text: string): number => {
  const names = NAMES[field === "month" ? "month" : field === "weekday" ? "weekday" : ""];
  const named = names?.indexOf(text.toUpperCase()) ?? -1;
  if (named >= 0) return field === "weekday" ? named : named + 1;
  if (!/^\d+$/.test(text)) throw new Error(`"${text}" is not a number`);
  return Number(text);
};

const readField = (name: string, text: string, field: string): Field => {
  const range = RANGES[field]!;
  const values = new Set<number>();
  let any = false;
  for (const part of text.split(",")) {
    if (part === "") throw new Error(`the ${name} field has an empty entry`);
    if (part === "*" || part === "?") {
      any = true;
      for (let value = range.low; value <= range.high; value++) values.add(value);
      continue;
    }
    const [base, everyText, ...rest] = part.split("/");
    if (rest.length > 0) throw new Error(`"${part}" has more than one "/"`);
    const every = everyText === undefined ? 1 : Number(everyText);
    if (!Number.isInteger(every) || every < 1) {
      throw new Error(`"${part}" needs a whole step of 1 or more`);
    }
    let low: number;
    let high: number;
    if (base === "*") {
      low = range.low;
      high = range.high;
    } else if (base!.includes("-")) {
      const [from, to, ...more] = base!.split("-");
      if (more.length > 0) throw new Error(`"${part}" has more than one "-"`);
      low = valueOf(field, from!);
      high = valueOf(field, to!);
    } else {
      low = valueOf(field, base!);
      // `5/15` is every 15th from 5 to the end, as cron reads it.
      high = everyText === undefined ? low : range.high;
    }
    if (low < range.low || high > range.high || low > high) {
      throw new Error(
        `"${part}" is outside ${range.low} to ${range.high}, or ends before it starts`,
      );
    }
    for (let value = low; value <= high; value += every) values.add(value);
  }
  return { values, any };
};

/** The expression's five fields, or an error that names the field it cannot read. */
export const parseCron = (expression: string): CronSchedule => {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(
      `cron("${expression}") needs five fields: minute hour day-of-month month day-of-week.`,
    );
  }
  const [minute, hour, day, month, weekday] = fields as [string, string, string, string, string];
  const read = (name: string, text: string, field: string) => {
    try {
      return readField(name, text, field);
    } catch (error) {
      throw new Error(
        `cron("${expression}") cannot read its ${name} field "${text}": ${(error as Error).message}.`,
        { cause: error },
      );
    }
  };
  const rawDaysOfWeek = read("day-of-week", weekday, "weekday");
  // Sunday is both 0 and 7.
  const daysOfWeek = rawDaysOfWeek.values.has(7)
    ? {
        ...rawDaysOfWeek,
        values: new Set([...rawDaysOfWeek.values].map((value) => (value === 7 ? 0 : value))),
      }
    : rawDaysOfWeek;
  return {
    minutes: read("minute", minute, "minute"),
    hours: read("hour", hour, "hour"),
    daysOfMonth: read("day-of-month", day, "day"),
    months: read("month", month, "month"),
    daysOfWeek,
  };
};

interface Parts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  /** 0 is Sunday, as cron writes it. */
  readonly weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterOf = (timeZone: string) => {
  const kept = formatters.get(timeZone);
  if (kept !== undefined) return kept;
  const made = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  });
  formatters.set(timeZone, made);
  return made;
};

/** The wall clock in `timeZone`, or the server's own when none is named. */
const partsAt = (millis: number, timeZone?: string): Parts => {
  // oxlint-disable-next-line effecttsgo/global-date -- a zone's wall clock is Intl's, which reads a Date; Effect's DateTime has no zone database.
  const date = new Date(millis);
  if (timeZone === undefined) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      weekday: date.getDay(),
    };
  }
  const fields: Record<string, string> = {};
  for (const part of formatterOf(timeZone).formatToParts(date)) fields[part.type] = part.value;
  return {
    year: Number(fields.year),
    month: Number(fields.month),
    day: Number(fields.day),
    hour: Number(fields.hour),
    minute: Number(fields.minute),
    weekday: Math.max(0, WEEKDAYS.indexOf((fields.weekday ?? "Sun").slice(0, 3).toUpperCase())),
  };
};

/** The instant of a wall clock in `timeZone`, near `hint` for a clock that changes offset. */
const instantOf = (parts: Parts, hint: number, timeZone?: string): number => {
  if (timeZone === undefined) {
    // oxlint-disable-next-line effecttsgo/global-date -- a wall clock in the server's zone has no DateTime constructor without a zone value.
    return new Date(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      0,
      0,
    ).getTime();
  }
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  let guess = wall;
  for (let round = 0; round < 3; round++) {
    const seen = partsAt(guess, timeZone);
    const asWall = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    const next = guess + (wall - asWall);
    if (next === guess) return guess;
    guess = next;
  }
  // A wall time a clock skips (the spring change) has no instant: the nearest after it is used.
  return Math.max(guess, hint);
};

const isDay = (schedule: CronSchedule, parts: Parts): boolean => {
  const dayOfMonth = schedule.daysOfMonth.values.has(parts.day);
  const dayOfWeek = schedule.daysOfWeek.values.has(parts.weekday);
  // Vixie's rule: two restricted day fields mean either, one means both.
  return schedule.daysOfMonth.any || schedule.daysOfWeek.any
    ? dayOfMonth && dayOfWeek
    : dayOfMonth || dayOfWeek;
};

const matches = (schedule: CronSchedule, parts: Parts): boolean =>
  schedule.minutes.values.has(parts.minute) &&
  schedule.hours.values.has(parts.hour) &&
  schedule.months.values.has(parts.month) &&
  isDay(schedule, parts);

/** The first allowed value at or after `from`, or undefined when the field has none left. */
const nextValue = (values: ReadonlySet<number>, from: number, high: number) => {
  for (let value = from; value <= high; value++) if (values.has(value)) return value;
  return undefined;
};

const MINUTE = 60_000;

/**
 * The first instant after `from` that the expression allows in `timeZone`, or null when none
 * comes within the search's reach (as for `0 0 30 2 *`, a day that never is).
 */
export const nextCronOccurrence = (
  schedule: CronSchedule,
  from: DateTime.DateTime,
  timeZone?: string,
): DateTime.DateTime | null => {
  const fromMs = DateTime.toEpochMillis(from);
  let at = Math.floor(fromMs / MINUTE) * MINUTE + MINUTE;
  for (let guard = 0; guard < 100_000; guard++) {
    const parts = partsAt(at, timeZone);
    if (!schedule.months.values.has(parts.month)) {
      const month = nextValue(schedule.months.values, parts.month + 1, 12);
      at = instantOf(
        {
          ...parts,
          year: month === undefined ? parts.year + 1 : parts.year,
          month: month ?? 1,
          day: 1,
          hour: 0,
          minute: 0,
        },
        at,
        timeZone,
      );
      continue;
    }
    if (!isDay(schedule, parts)) {
      at = instantOf({ ...parts, day: parts.day + 1, hour: 0, minute: 0 }, at, timeZone);
      continue;
    }
    if (!schedule.hours.values.has(parts.hour)) {
      const hour = nextValue(schedule.hours.values, parts.hour + 1, 23);
      at =
        hour === undefined
          ? instantOf({ ...parts, day: parts.day + 1, hour: 0, minute: 0 }, at, timeZone)
          : instantOf({ ...parts, hour, minute: 0 }, at, timeZone);
      continue;
    }
    if (!schedule.minutes.values.has(parts.minute)) {
      const minute = nextValue(schedule.minutes.values, parts.minute + 1, 59);
      at =
        minute === undefined
          ? instantOf({ ...parts, hour: parts.hour + 1, minute: 0 }, at, timeZone)
          : instantOf({ ...parts, minute }, at, timeZone);
      continue;
    }
    // A jump across a clock change can land on a wall time that reads differently, or before
    // where the search started (a repeated hour). Only a match after it counts.
    if (at > fromMs && matches(schedule, partsAt(at, timeZone))) return DateTime.makeUnsafe(at);
    at += MINUTE;
  }
  return null;
};
