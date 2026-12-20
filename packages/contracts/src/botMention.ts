import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";
import { MessageId, NodeId, ThreadId } from "./baseSchemas.ts";

/**
 * A bot mention in composer text: `@bot:<profileId>`. The profile id is the identity, so a
 * renamed bot keeps its mention; the name is read from the profile list for display only.
 * The token is ordinary draft text, so it survives draft persistence like a file link does.
 */
const BOT_MENTION_PREFIX = "bot:";

export const botMentionSource = (profileId: AgentProfileId): string =>
  `@${BOT_MENTION_PREFIX}${profileId}`;

export interface BotMention {
  readonly profileId: AgentProfileId;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

// Ends on an id character, so "@bot:<id>, please" does not swallow the comma.
const BOT_MENTION_PATTERN = /(^|\s)@bot:([\w:-]*\w)/gu;

/** Every bot mention in `text`, in order. A mention starts a word, as a file mention does. */
export function collectBotMentions(text: string): BotMention[] {
  const mentions: BotMention[] = [];
  for (const match of text.matchAll(BOT_MENTION_PATTERN)) {
    const prefix = match[1] ?? "";
    const profileId = match[2];
    if (!profileId) continue;
    const start = (match.index ?? 0) + prefix.length;
    mentions.push({
      profileId: AgentProfileId.make(profileId),
      source: match[0].slice(prefix.length),
      start,
      end: start + match[0].length - prefix.length,
    });
  }
  return mentions;
}

/** Rewrites each mention, keeping the rest of the text as written. */
export function replaceBotMentions(text: string, replace: (mention: BotMention) => string): string {
  let result = "";
  let cursor = 0;
  for (const mention of collectBotMentions(text)) {
    result += text.slice(cursor, mention.start) + replace(mention);
    cursor = mention.end;
  }
  return result + text.slice(cursor);
}

/** The text without its bot mentions, for a prompt the called bot reads. */
export function stripBotMentions(text: string): string {
  return replaceBotMentions(text, () => "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Distinct mentioned profile ids, in first-mention order: one call-in per bot per message. */
export function botMentionProfileIds(text: string): AgentProfileId[] {
  return [...new Set(collectBotMentions(text).map((mention) => mention.profileId))];
}

// RPC payloads for calling a mentioned bot into an existing thread.

export const BotCallInInput = Schema.Struct({
  threadId: ThreadId,
  /** The user message whose turn the bot is called into. */
  messageId: MessageId,
  profileId: AgentProfileId,
});
export type BotCallInInput = typeof BotCallInInput.Type;

export const BotCallInResult = Schema.Struct({
  taskId: NodeId,
  childThreadId: ThreadId,
});
export type BotCallInResult = typeof BotCallInResult.Type;

export class BotCallInNoTurnError extends Schema.TaggedError<BotCallInNoTurnError>()(
  "BotCallInNoTurnError",
  { threadId: ThreadId, messageId: MessageId },
) {
  override get message(): string {
    return `Message ${this.messageId} has no turn on thread ${this.threadId} to call a bot into.`;
  }
}

export class BotCallInTurnEndedError extends Schema.TaggedError<BotCallInTurnEndedError>()(
  "BotCallInTurnEndedError",
  { threadId: ThreadId, messageId: MessageId },
) {
  override get message(): string {
    return `The turn for ${this.messageId} already ended, so a bot can no longer join it. Send the mention again.`;
  }
}

export class BotCallInDeniedError extends Schema.TaggedError<BotCallInDeniedError>()(
  "BotCallInDeniedError",
  {
    profileId: AgentProfileId,
    reason: Schema.Literals(["spawn-policy", "no-profile"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class BotCallInFailedError extends Schema.TaggedError<BotCallInFailedError>()(
  "BotCallInFailedError",
  { profileId: AgentProfileId, detail: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.detail;
  }
}

export const BotCallInError = Schema.Union([
  BotCallInNoTurnError,
  BotCallInTurnEndedError,
  BotCallInDeniedError,
  BotCallInFailedError,
]);
export type BotCallInError = typeof BotCallInError.Type;
