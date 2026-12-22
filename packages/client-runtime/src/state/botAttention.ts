import type { AgentProfileId } from "@t3tools/contracts";
import { msg, part, plural } from "gt-i18n";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "./threadStatus.ts";

/** What a bot's work wants from the person: an answer, another try, or a look. */
export type BotAttentionKind = "needs" | "failed" | "done";

export interface BotAttentionItem {
  /** Names this moment of the work, so clearing it lets the next one show. */
  readonly key: string;
  readonly kind: BotAttentionKind;
  readonly status: ThreadListStatus;
  readonly profileId: AgentProfileId;
  readonly botName: string;
  /** The thread that shows it: the one the bot was asked into, or its own. */
  readonly thread: EnvironmentThreadShell;
  /** The bot was asked into `thread` by a mention, so a retry has to mention it again. */
  readonly calledIn: boolean;
  readonly at: string;
}

const ORDER: Record<BotAttentionKind, number> = { needs: 0, failed: 1, done: 2 };

function kindOf(thread: EnvironmentThreadShell): BotAttentionKind | null {
  switch (resolveThreadListRowStatus(thread)) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "limited":
      return "needs";
    case "failed":
      return "failed";
    case "ready":
      return hasUnseenCompletion(thread) ? "done" : null;
    default:
      return null;
  }
}

const inactive = (thread: EnvironmentThreadShell) =>
  thread.archivedAt !== null || thread.deletedAt !== null;

/**
 * Work bots did for the person that waits on them, across projects: their own conversations and
 * the threads they were asked into. Threads without a bot never count, and work an agent handed
 * to a bot is that agent's to follow up.
 */
export function botAttention(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly cleared: ReadonlyArray<string>;
}): ReadonlyArray<BotAttentionItem> {
  const byKey = new Map(
    input.threads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread,
    ]),
  );
  const cleared = new Set(input.cleared);
  return input.threads
    .flatMap((thread): BotAttentionItem[] => {
      const bot = thread.source.agentProfile;
      if (bot == null || thread.source.createdBy !== "user" || inactive(thread)) return [];
      const { parentThreadId, relationshipToParent } = thread.lineage;
      const calledIn = relationshipToParent === "subagent";
      const parent =
        calledIn && parentThreadId !== null
          ? byKey.get(scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId)))
          : undefined;
      if (calledIn && (parent === undefined || inactive(parent))) return [];
      const shown = parent ?? thread;
      // Nobody opens a call-in's own thread; seeing the one it was asked into is seeing it.
      const seen = { ...thread, lastVisitedAt: shown.lastVisitedAt ?? null };
      const kind = kindOf(seen);
      if (kind === null) return [];
      const key = `${scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}:${kind}:${thread.latestRun?.runId ?? ""}`;
      if (cleared.has(key)) return [];
      return [
        {
          key,
          kind,
          status: resolveThreadListRowStatus(seen),
          profileId: bot.profileId,
          botName: bot.name,
          thread: shown,
          calledIn,
          at: thread.latestRun?.completedAt ?? thread.updatedAt,
        },
      ];
    })
    .sort((left, right) => ORDER[left.kind] - ORDER[right.kind] || (left.at < right.at ? 1 : -1));
}

/** The next item after `key`, wrapping round, so one button walks the whole list. */
export function nextBotAttention(
  items: ReadonlyArray<BotAttentionItem>,
  key: string | null,
): BotAttentionItem | null {
  if (items.length === 0) return null;
  const index = items.findIndex((item) => item.key === key);
  return items[(index + 1) % items.length]!;
}

/** The strip's one line: what waits on the person, or what finished when nothing does. */
export function botAttentionLabel(items: ReadonlyArray<BotAttentionItem>) {
  const waiting = items.filter((item) => item.kind !== "done").length;
  const count = waiting > 0 ? waiting : items.length;
  return waiting > 0
    ? msg`${plural(
        { count },
        { one: part`${{ count }} bot needs you`, other: part`${{ count }} bots need you` },
      )}`
    : msg`${plural(
        { count },
        { one: part`${{ count }} bot finished`, other: part`${{ count }} bots finished` },
      )}`;
}

export const BOT_ATTENTION_LABEL = {
  needs: msg({ context: "a bot is waiting for the person" })`Needs you`,
  failed: msg({ context: "a bot stopped before it was done" })`Didn’t finish`,
  done: msg({ context: "a bot finished work not yet looked at" })`Finished`,
} as const;

const CLEARED_MAX = 200;

export function clearBotAttention(
  cleared: ReadonlyArray<string>,
  keys: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return [...cleared.filter((key) => !keys.includes(key)), ...keys].slice(-CLEARED_MAX);
}
