import {
  BOT_CALL_IN_MAX,
  collectBotMentions,
  type BotMention,
} from "@t3tools/contracts/botMention";
import type {
  AgentProfileId,
  AgentProfileSummary,
  BotAppearance,
} from "@t3tools/contracts/agentProfile";
import { markdownLinkExclusionRanges } from "@t3tools/shared/composerContextReferences";

const BOT_MENTION_RESULT_LIMIT = 6;
const BOT_DESCRIPTION_MAX_CHARS = 90;

export interface ComposerBotItem {
  readonly id: string;
  readonly type: "bot";
  readonly profileId: AgentProfileId;
  readonly appearance?: BotAppearance;
  readonly label: string;
  readonly description: string;
}

function botDescription(profile: AgentProfileSummary): string {
  const text = (profile.description ?? "").replace(/\s+/g, " ").trim();
  return text.length <= BOT_DESCRIPTION_MAX_CHARS
    ? text
    : `${text.slice(0, BOT_DESCRIPTION_MAX_CHARS - 1).trimEnd()}…`;
}

/** Bot mentions outside Markdown code: an example in a code sample is not a call-in. */
export function botCallInMentions(text: string): BotMention[] {
  const mentions = collectBotMentions(text);
  if (!mentions.length) return mentions;
  const code = markdownLinkExclusionRanges(text);
  if (code.length === 0) return mentions;
  return mentions.filter(
    (mention) => !code.some((range) => mention.start < range.end && mention.end > range.start),
  );
}

/** One call-in per mentioned bot, in first-mention order. */
export function botCallInProfileIds(text: string): AgentProfileId[] {
  return [...new Set(botCallInMentions(text).map((mention) => mention.profileId))];
}

export function invitedBots(text: string, profiles: ReadonlyArray<AgentProfileSummary>) {
  if (!text.includes("@")) return [];
  return botCallInProfileIds(text).flatMap(
    (id) => profiles.find((profile) => profile.id === id) ?? [],
  );
}

/**
 * The text the thread's own agent reads: a bot mention becomes the bot's current name (or
 * nothing when the profile is gone from this client's list). Text without mentions is returned
 * exactly as written.
 */
export function parentTextForBotCallIns(
  text: string,
  nameFor: (profileId: AgentProfileId) => string | undefined,
): string {
  return replaceMentions(text, botCallInMentions(text), nameFor);
}

function replaceMentions(
  text: string,
  mentions: ReadonlyArray<BotMention>,
  nameFor: (profileId: AgentProfileId) => string | undefined,
) {
  if (mentions.length === 0) return text;
  // Only the mention spans change: the rest of the message, code indentation included, stays.
  let result = "";
  let cursor = 0;
  for (const mention of mentions) {
    result += text.slice(cursor, mention.start);
    const name = nameFor(mention.profileId);
    if (name !== undefined) result += `@${name}`;
    cursor = mention.end;
  }
  return (result + text.slice(cursor)).trim();
}

export function rankBots(
  profiles: readonly AgentProfileSummary[],
  search: string,
  membership?: ReadonlyMap<AgentProfileId, { readonly path: string }>,
) {
  const query = search.trim().toLowerCase();
  const ranked: Array<{ profile: AgentProfileSummary; rank: number }> = [];
  for (const profile of profiles) {
    const name = profile.name.toLowerCase();
    const job = (profile.description ?? "").toLowerCase();
    const rank =
      name === query
        ? 0
        : name.startsWith(query)
          ? 1
          : name.includes(query)
            ? 2
            : job.includes(query)
              ? 3
              : membership?.get(profile.id)?.path.toLowerCase().includes(query)
                ? 4
                : -1;
    if (rank >= 0) ranked.push({ profile, rank });
  }
  return ranked.sort(
    (left, right) => left.rank - right.rank || left.profile.name.localeCompare(right.profile.name),
  );
}

/**
 * The bots the `@` menu offers for a query, best first: an exact name, then a name that starts
 * with the query, then any other name or job that contains it. Archived bots never reach here;
 * the list already drops them, and the server refuses one by id anyway.
 */
export function matchComposerBotItems(input: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly query: string;
  readonly limit?: number;
}): ComposerBotItem[] {
  return rankBots(input.profiles, input.query)
    .slice(0, input.limit ?? BOT_MENTION_RESULT_LIMIT)
    .map(({ profile }) => ({
      id: `bot:${profile.id}`,
      type: "bot",
      profileId: profile.id,
      ...(profile.appearance ? { appearance: profile.appearance } : {}),
      label: profile.name,
      description: botDescription(profile),
    }));
}

/**
 * What a message sends: the text the thread's agent reads, and the bots the server calls in.
 * With Bots off a mention left in a draft is only a name.
 */
export function prepareBotCallIns(
  text: string,
  profiles: ReadonlyArray<Pick<AgentProfileSummary, "id" | "name">>,
  enabled = true,
): {
  readonly text: string;
  readonly botCallIns?: ReadonlyArray<AgentProfileId>;
  readonly botOnly?: boolean;
} {
  const mentions = botCallInMentions(text);
  const botCallIns = [...new Set(mentions.map((mention) => mention.profileId))].slice(
    0,
    BOT_CALL_IN_MAX,
  );
  if (botCallIns.length === 0) return { text };
  const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
  const parentText = replaceMentions(text, mentions, (id) => names.get(id));
  if (!enabled) return { text: parentText };
  // Only a leading bot chip addresses the bots directly. A file or thread can also start with @.
  const first = mentions[0]!;
  return { text: parentText, botCallIns, botOnly: text.slice(0, first.start).trim() === "" };
}
