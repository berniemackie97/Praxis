import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { BotAskAnswer, BotHandoverPoint, BotTaskDoes } from "@t3tools/contracts/botAsk";

import { type HeldLimit, sameWords, wordsOf } from "./BotMind.ts";

/** Any other value is the name of a person a limit is about. */
const FOR_ANYONE = ["home", "other", "unsure"];
const MEDICINE_POINT = "medicine";

export interface TaskWork {
  readonly does: ReadonlySet<BotTaskDoes>;
  readonly who: ReadonlySet<string>;
}

export interface Handover {
  readonly lines: ReadonlyArray<string>;
  /** What the person typed on a medicine card. */
  readonly details: string | undefined;
  /** What the person has to decide first. */
  readonly points: ReadonlyArray<BotHandoverPoint>;
  /** The person wants the bot to do it itself. */
  readonly kept: boolean;
}

export const peopleIn = (limits: ReadonlyArray<HeldLimit>): ReadonlyArray<string> => [
  ...new Set(
    limits.flatMap(({ who }) => (who === "" || who === "home" || who === "any" ? [] : [who])),
  ),
];

/**
 * `strangers` are names no limit mentions. They can be someone a limit covers under another name.
 */
export function whomItIsFor(
  given: ReadonlyArray<string>,
  limits: ReadonlyArray<HeldLimit>,
): { readonly who: ReadonlySet<string>; readonly strangers: ReadonlyArray<string> } {
  const people = peopleIn(limits);
  const who = new Set<string>();
  const strangers: Array<string> = [];
  for (const name of given) {
    const words = wordsOf(name);
    if (words === "") continue;
    if (FOR_ANYONE.includes(words)) {
      who.add(words);
      continue;
    }
    const isPartOf = (whole: string, part: string) => ` ${whole} `.includes(` ${part} `);
    const meant = people.filter((person) => {
      const known = wordsOf(person);
      return isPartOf(known, words) || isPartOf(words, known);
    });
    for (const person of meant) who.add(person);
    if (meant.length === 0) strangers.push(name);
  }
  return { who, strangers };
}

const applies = (limit: HeldLimit, { does, who }: TaskWork): boolean => {
  const kind =
    limit.kinds.length > 0
      ? limit.kinds.some((entry) => does.has(entry))
      : !limit.private || [...does].some((entry) => entry !== "none");
  return (
    kind && (limit.who === "any" || limit.who === "" || who.has("unsure") || who.has(limit.who))
  );
};

/** Whether the person's approval covers this task too. */
const goesByItself = (limit: HeldLimit, { who }: TaskWork): boolean =>
  !limit.private ||
  (limit.approved === true &&
    limit.line !== undefined &&
    limit.kinds.length > 0 &&
    limit.who !== "" &&
    !who.has("unsure"));

export function matchLimits(input: {
  readonly limits: ReadonlyArray<HeldLimit>;
  readonly work: TaskWork;
  /** Set for a bot's own helper. What this bot holds itself then needs no approval. */
  readonly helperOf?: AgentProfileId | undefined;
  /** By question id, for this exact task. */
  readonly answers?: ReadonlyMap<string, BotAskAnswer> | undefined;
}): Handover {
  const { work, helperOf, answers } = input;
  const lines: Array<string> = [];
  const points: Array<BotHandoverPoint> = [];
  let kept = false;
  let details: string | undefined;

  if (work.does.has("medicine") && helperOf === undefined) {
    const answer = answers?.get(MEDICINE_POINT);
    if (answer === undefined) points.push({ id: MEDICINE_POINT, kind: "medicine" });
    else if (answer.type === "no") kept = true;
    else if (answer.type === "text") details = answer.text;
  }
  for (const limit of input.limits) {
    if (!applies(limit, work)) continue;
    if (limit.owner.id === helperOf || goesByItself(limit, work)) {
      lines.push(limit.line ?? limit.text);
      continue;
    }
    const { entryId, revision, owner, line } = limit;
    const answer = answers?.get(entryId);
    if (answer?.type === "no") kept = true;
    // What they agreed to is saved in the limit. They may have changed it since.
    else if (answer !== undefined && limit.approved === true && line !== undefined) {
      lines.push(line);
    } else {
      points.push({
        id: entryId,
        kind: "limit",
        owner,
        entryId,
        revision,
        ...(line === undefined ? {} : { line }),
      });
    }
  }
  return {
    lines: lines.filter(
      (line, index) => lines.findIndex((other) => sameWords(other, line)) === index,
    ),
    details,
    points,
    kept,
  };
}

const PERSON_DETAIL = "\n\nFrom the person: ";
const LIMITS = "\n\nLimits for this task. Keep to every one:\n";

export const hasAddedLimits = (task: string, sent: string): boolean =>
  sent.startsWith(task + PERSON_DETAIL) || sent.startsWith(task + LIMITS);

export const taskWithLimits = (task: string, { lines, details }: Handover): string =>
  task +
  (details === undefined ? "" : PERSON_DETAIL + details) +
  (lines.length === 0 ? "" : LIMITS + lines.map((line) => `- ${line}`).join("\n"));
