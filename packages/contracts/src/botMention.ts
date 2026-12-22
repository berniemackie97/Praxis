import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";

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

/** A message calls in a handful of bots, each a full agent run; more is a mistake or abuse. */
export const BOT_CALL_IN_MAX = 8;

/** The bots a message calls into its thread. The server starts them once the message commits. */
export const BotCallIns = Schema.Array(AgentProfileId).check(Schema.isMaxLength(BOT_CALL_IN_MAX));
