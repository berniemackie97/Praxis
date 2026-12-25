import type { AgentProfileId, BotLearns } from "@t3tools/contracts/agentProfile";
import {
  BOT_MIND_TEXT_MAX_LENGTH,
  BOT_RULES_MAX,
  type BotLearningState,
  type BotMindEntry,
  BotMindError,
  type BotMindSnapshot,
  type BotSkill,
} from "@t3tools/contracts/botMind";
import { checkInBot, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  messageAuthor,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { copySorted } from "@t3tools/shared/Array";
import { formatTokens } from "@t3tools/shared/usageFormat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { msg, type M, type Msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createBotMindAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  const live = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:bot-mind:subscribe",
    tag: WS_METHODS.botMindSubscribe,
  });
  type Live = Atom.Atom<AsyncResult.AsyncResult<BotMindSnapshot, unknown>>;
  const none: Live = Atom.make<AsyncResult.AsyncResult<BotMindSnapshot, unknown>>(
    AsyncResult.initial(false),
  );
  return {
    mind: (target: {
      readonly environmentId: EnvironmentId | null;
      readonly profileId: AgentProfileId | null;
      readonly momentPage?: number | undefined;
    }): Live =>
      target.environmentId === null || target.profileId === null
        ? none
        : live({
            environmentId: target.environmentId,
            input: {
              profileId: target.profileId,
              ...(target.momentPage === undefined ? {} : { momentPage: target.momentPage }),
            },
          }),
    remember: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:remember",
      tag: WS_METHODS.botMindRemember,
    }),
    revise: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:revise",
      tag: WS_METHODS.botMindRevise,
    }),
    forget: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:forget",
      tag: WS_METHODS.botMindForget,
    }),
    forgetAll: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:forget-all",
      tag: WS_METHODS.botMindForgetAll,
    }),
    saveSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:save-skill",
      tag: WS_METHODS.botMindSaveSkill,
    }),
    undoSkill: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-mind:undo-skill",
      tag: WS_METHODS.botMindUndoSkill,
    }),
  };
}

export const botMindOf = (
  result: AsyncResult.AsyncResult<BotMindSnapshot, unknown>,
): BotMindSnapshot | null => AsyncResult.getOrElse(result, () => null);

const gather = (
  into: Map<string, Array<BotMindEntry>>,
  messageId: string,
  entry: BotMindEntry,
): void => {
  const known = into.get(messageId);
  if (known === undefined) into.set(messageId, [entry]);
  else known.push(entry);
};

export interface BotMindInChat {
  readonly rules: ReadonlyMap<string, ReadonlyArray<BotMindEntry>>;
  /** Messages that taught something private, so the chat only says that something was learned. */
  readonly learned: ReadonlySet<string>;
  /** By the reply that used them. */
  readonly used: ReadonlyMap<string, ReadonlyArray<BotMindEntry>>;
  /** Only the person's own messages: the server rejects others. */
  readonly teachable: ReadonlySet<string>;
  /** What waits for a yes goes under it. */
  readonly lastReply: string | null;
  readonly offer: BotSkill | null;
  /** Names of the skills a reply followed. */
  readonly skills: ReadonlyMap<string, string>;
}

export function botMindInChat(
  mind: BotMindSnapshot | null,
  threadId: ThreadId,
  messages: OrchestrationV2ThreadProjection["messages"],
): BotMindInChat {
  const rules = new Map<string, Array<BotMindEntry>>();
  const learned = new Set<string>();
  const used = new Map<string, Array<BotMindEntry>>();
  const replies = new Map<string, string>();
  for (const { id, role, runId } of messages) {
    if (role === "assistant" && runId !== null) replies.set(runId, id);
  }
  for (const entry of mind?.entries ?? []) {
    const { source, usedIn = [] } = entry;
    if (source?.threadId === threadId) {
      if (entry.part === "how" && entry.private !== true && entry.allows !== true) {
        gather(rules, source.messageId, entry);
      } else learned.add(source.messageId);
    }
    for (const use of usedIn) {
      const reply = use.threadId === threadId ? replies.get(use.runId) : undefined;
      if (reply !== undefined) gather(used, reply, entry);
    }
  }
  const skills = new Map<string, string>();
  for (const { name, usedIn } of mind?.skills ?? []) {
    for (const use of usedIn) {
      const reply = use.threadId === threadId ? replies.get(use.runId) : undefined;
      if (reply !== undefined)
        skills.set(reply, [skills.get(reply), name].filter(Boolean).join(", "));
    }
  }
  const last = messages
    .filter(({ role, text }) => role === "assistant" && text.trim() !== "")
    .at(-1);
  return {
    rules,
    learned,
    used,
    teachable: new Set(
      messages.flatMap((message) =>
        messageAuthor(message) === "owner" && message.text.trim() !== "" ? [message.id] : [],
      ),
    ),
    lastReply: last?.id ?? null,
    offer: mind?.skills?.find(({ state }) => state === "proposed") ?? null,
    skills,
  };
}

export interface BotMindItem {
  readonly entry: BotMindEntry;
  readonly notes: ReadonlyArray<string>;
  /** For a limit: what other bots are told. Null for any other entry. */
  readonly shared: { readonly note: string; readonly line: string } | null;
}

export interface BotMindSection {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<BotMindItem>;
}

const SECTIONS: ReadonlyArray<{
  readonly id: string;
  readonly title: string | Msg;
  readonly holds: (entry: BotMindEntry) => boolean;
}> = [
  {
    id: "limits",
    title: msg("Always careful about"),
    holds: (entry) => entry.limit !== undefined,
  },
  { id: "about", title: msg("About you"), holds: (entry) => entry.part === "about" },
  {
    id: "allows",
    title: msg("May do without asking you"),
    holds: (entry) => entry.allows === true,
  },
  { id: "how", title: msg("How to talk and work"), holds: (entry) => entry.part === "how" },
  { id: "open", title: msg("Coming up"), holds: (entry) => entry.part === "open" },
  {
    id: "notes",
    title: msg("What you are doing together"),
    holds: (entry) => entry.part === "notes",
  },
  { id: "moments", title: msg("Moments"), holds: () => true },
];

const dayOf = (date: string): string =>
  new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(
    Date.parse(date),
  );

const sameWords = (left: string, right: string) => {
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replaceAll(/[\s\p{P}]+/gu, " ")
      .trim();
  return plain(left) === plain(right);
};

export function botMindItem(
  entry: BotMindEntry,
  profileId: AgentProfileId,
  resolve: M,
): BotMindItem {
  const { owner, taughtBy, passedOnBy, limit, until, source } = entry;
  const quote = source?.quote;
  const notes = [
    owner.id !== profileId
      ? resolve(msg`${{ name: owner.name }}’s rule for the team`)
      : entry.audience === "team"
        ? resolve(msg`For everyone ${{ name: owner.name }} leads`)
        : entry.groupName !== undefined
          ? resolve(msg`For ${{ group: entry.groupName }}`)
          : null,
    passedOnBy === undefined ? null : resolve(msg`You told ${{ name: passedOnBy.name }}`),
    entry.private === true ? resolve(msg("Private")) : null,
    until === undefined ? null : resolve(msg`Until ${{ day: dayOf(until) }}`),
    quote === undefined || sameWords(quote, entry.text)
      ? taughtBy === undefined
        ? null
        : resolve(msg`From ${{ name: taughtBy.name }}`)
      : taughtBy === undefined
        ? resolve(msg`You said “${{ quote }}”`)
        : resolve(msg`${{ name: taughtBy.name }} said “${{ quote }}”`),
    entry.struggling === true
      ? resolve(msg("This model keeps missing it. A stronger one may do better."))
      : null,
  ].filter((note) => note !== null);
  const line = limit?.line ?? "";
  return {
    entry,
    notes,
    shared:
      limit === undefined
        ? null
        : {
            line,
            note:
              line === ""
                ? resolve(msg("Other bots are not told."))
                : entry.private === true && !limit.approved
                  ? resolve(msg`Other bots would hear “${{ line }}”, once you agree.`)
                  : resolve(msg`Other bots hear only “${{ line }}”`),
          },
  };
}

export function botMindSections(mind: BotMindSnapshot, resolve: M): ReadonlyArray<BotMindSection> {
  const held = new Map<string, Array<BotMindItem>>();
  for (const entry of mind.entries) {
    const { id } = SECTIONS.find((section) => section.holds(entry))!;
    const items = held.get(id) ?? [];
    items.push(botMindItem(entry, mind.profileId, resolve));
    held.set(id, items);
  }
  return SECTIONS.flatMap(({ id, title }) => {
    const items = held.get(id);
    if (items === undefined) return [];
    return [{ id, title: resolve(title), items: id === "moments" ? [...items].reverse() : items }];
  });
}

/** When a bot writes to the person first, the next time at the top. */
export const botCheckIns = (
  tasks: ReadonlyArray<ScheduledTask>,
  profileId: AgentProfileId,
): ReadonlyArray<ScheduledTask> =>
  copySorted(
    tasks.filter(({ id, nextRunAt }) => nextRunAt !== null && checkInBot(id) === profileId),
    (left, right) => Date.parse(left.nextRunAt!) - Date.parse(right.nextRunAt!),
  );

/** The AI service that reads a bot's chats, or null when it depends on the chat. */
export function botProviderName(
  ready: ReadonlyArray<{ readonly instanceId: string; readonly name: string }>,
  preference: ModelSelection | null | undefined,
): string | null {
  const names = new Set(
    ready
      .filter(({ instanceId }) => preference == null || instanceId === preference.instanceId)
      .map(({ name }) => name),
  );
  const [only] = names;
  return names.size === 1 && only !== undefined ? only : null;
}

/** `name` is empty for a bot that does not exist yet. */
export function botLearningPromise(
  bot: { readonly name: string; readonly provider: string | null; readonly learns?: BotLearns },
  resolve: M,
): string {
  const { name, provider } = bot;
  const learns =
    name === ""
      ? resolve(
          msg(
            "Your bot learns from your chats, including personal things, and may ask how they turned out.",
          ),
        )
      : bot.learns === "work"
        ? resolve(msg`${{ name }} learns how to work from your chats, and nothing personal.`)
        : resolve(
            msg`${{ name }} learns from your chats, including personal things, and may ask how they turned out.`,
          );
  const kept =
    provider === null
      ? resolve(
          msg(
            "Stored on your computer, read by the AI service you chat with. See or delete any of it.",
          ),
        )
      : resolve(msg`Stored on your computer, read by ${{ provider }}. See or delete any of it.`);
  return `${learns} ${kept}`;
}

export function botLearningPause({ on, paused }: BotLearningState, resolve: M): string | null {
  if (!on || paused === undefined) return null;
  switch (paused) {
    case "no-model":
      return resolve(msg("Learning is paused: no model is ready for it."));
    case "daily-limit":
      return resolve(msg("Learning is paused until tomorrow: today’s limit is used up."));
    case "failing":
      return resolve(msg("Learning is paused: it keeps failing. It tries again by itself."));
  }
}

export const botLearningUse = (learning: BotLearningState, resolve: M): string | null =>
  learning.callsToday === 0
    ? null
    : resolve(
        msg`Learned ${{ count: learning.callsToday }} of at most ${{ most: learning.callsPerDay }} times today, about ${{ tokens: formatTokens(learning.tokensToday) }} tokens.`,
      );

export const botMindDraft = (text: string): string =>
  Array.from(text.replaceAll(/\s+/g, " ").trim())
    .slice(0, BOT_MIND_TEXT_MAX_LENGTH)
    .join("")
    .trim();

const isBotMindError = Schema.is(BotMindError);

export function botMindFailure(
  resolve: M,
  result: AtomCommandResult<unknown, unknown>,
): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const error = squashAtomCommandFailure(result);
  switch (isBotMindError(error) ? error.reason : "store-error") {
    case "not-a-bot":
      return resolve(msg`This chat is not with a bot.`);
    case "not-your-message":
      return resolve(msg`Only something you typed here can be remembered.`);
    case "not-found":
      return resolve(msg`That one is already gone.`);
    case "full":
      return resolve(
        msg`One bot can follow ${{ count: BOT_RULES_MAX }} of these. Remove one first.`,
      );
    case "name-taken":
      return resolve(msg`There is already a skill with this name.`);
    case "unsafe":
      return resolve(
        msg`This was not saved: a step tells the bot to work around you, or could harm this computer.`,
      );
    case "not-below-you":
    case "store-error":
      return resolve(msg`That did not work. Try again.`);
  }
}

/** Null when no confirmation is needed. */
export function botMindForgetQuestion(
  { entry }: Pick<BotMindItem, "entry">,
  bot: { readonly profileId: AgentProfileId; readonly name: string },
  resolve: M,
): string | null {
  if (entry.owner.id !== bot.profileId || entry.audience !== undefined) {
    return resolve(msg`Forget “${{ text: entry.text }}” for every bot it is for?`);
  }
  return entry.limit === undefined
    ? null
    : resolve(
        msg`Forget “${{ text: entry.text }}”? ${{ name: bot.name }} will no longer watch out for it.`,
      );
}

export const botMindForgetAllQuestion = (name: string, resolve: M): string =>
  resolve(msg`Forget everything ${{ name }} learned? You cannot undo this.`);

export const botMindForgetNote = (provider: string | null, resolve: M): string =>
  provider === null
    ? resolve(
        msg(
          "Forgetting deletes it here for good. The chat keeps the words until you delete the chat, and what was already sent to the AI service cannot be called back.",
        ),
      )
    : resolve(
        msg`Forgetting deletes it here for good. The chat keeps the words until you delete the chat, and what was already sent to ${{ provider }} cannot be called back.`,
      );
