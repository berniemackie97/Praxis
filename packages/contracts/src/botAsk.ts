import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BotLimitKind, MemoryId } from "./logosMemory.ts";

export const BotTaskDoes = Schema.Literals([...BotLimitKind.literals, "none", "unsure"]);
export type BotTaskDoes = typeof BotTaskDoes.Type;

export const BOT_ASK_TASK_MAX_LENGTH = 4_000;

const BotName = Schema.Struct({ id: AgentProfileId, name: Schema.String });

/** `id` is the question's id on the card. */
export const BotHandoverPoint = Schema.Union([
  /** Medicine always needs the person's decision. */
  Schema.Struct({ id: TrimmedNonEmptyString, kind: Schema.Literal("medicine") }),
  Schema.Struct({
    id: TrimmedNonEmptyString,
    kind: Schema.Literal("limit"),
    owner: BotName,
    entryId: MemoryId,
    revision: Schema.Int,
    /** Absent when the person has to write it. */
    line: Schema.optionalKey(Schema.String),
  }),
]);
export type BotHandoverPoint = typeof BotHandoverPoint.Type;

/**
 * A question the server asks the person for a bot. No agent can answer it, not even a bot above.
 */
export const BotAsk = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("handover"),
    from: BotName,
    to: BotName,
    task: Schema.String,
    /** Limits that are sent along without asking. */
    lines: Schema.Array(Schema.String),
    points: Schema.Array(BotHandoverPoint),
  }),
  Schema.Struct({
    type: Schema.Literal("allow"),
    bot: BotName,
    what: Schema.String,
  }),
]);
export type BotAsk = typeof BotAsk.Type;
export type BotHandoverAsk = Extract<BotAsk, { type: "handover" }>;

export const BOT_ALLOW_QUESTION_ID = "allow";

/** Button values. Any other answer is typed text. */
export const BOT_ASK_YES = "yes";
export const BOT_ASK_NO = "no";

/** A typed yes or no counts like the button, in every language of the apps. */
const SAID_YES = new Set(
  "yes|ok|okay|yep|yeah|sure|fine|go ahead|ja|oui|d'accord|sí|si|vale|sim|tak|はい|いいよ|네|예|응|да|是|好|好的|可以".split(
    "|",
  ),
);
const SAID_NO = new Set(
  "no|nope|no thanks|no thank you|don't|do not|nein|nein danke|non|non merci|no gracias|não|não obrigado|nao|nie|nie dziękuję|nej|いいえ|だめ|아니요|아니|нет|不|不要|不行".split(
    "|",
  ),
);

/** "No peanuts" is something to pass on. "Don't ..." could be either, so nothing is sent. */
const isNo = (said: string): boolean => {
  const [start = ""] = said.split(/[,;:.!，、。！]|\s[-–—]\s/u);
  return SAID_NO.has(start) || /^(keep with|don't|do not) /u.test(said);
};

export type BotAskAnswer =
  | { readonly type: "yes" }
  | { readonly type: "no" }
  | { readonly type: "text"; readonly text: string };

/** Undefined when the question was not answered. */
export const readBotAskAnswer = (answer: unknown): BotAskAnswer | undefined => {
  const value = Array.isArray(answer) ? answer.join(" ") : answer;
  if (typeof value !== "string") return undefined;
  const text = value.replaceAll(/\s+/gu, " ").trim();
  if (text === "") return undefined;
  const said = text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[.!。！]+$/u, "");
  if (SAID_YES.has(said)) return { type: "yes" };
  return isNo(said) ? { type: "no" } : { type: "text", text };
};
