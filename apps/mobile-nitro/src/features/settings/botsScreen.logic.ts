import { botActivity, botRowMeta } from "@t3tools/client-runtime/state/bot-conversations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { msg, part, plural } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

export interface BotRowPresentation {
  readonly subtitle: string;
  readonly detail: string | undefined;
}

/** Subtitle and helper-count detail for one bot row in the Nitro Settings → Bots list. */
export function botRowPresentation(
  input: {
    readonly bot: AgentProfileSummary;
    readonly profiles: ReadonlyArray<AgentProfileSummary>;
    readonly thread: EnvironmentThreadShell | null;
  },
  resolve: MessageResolver,
): BotRowPresentation {
  const meta = botRowMeta({
    profile: input.bot,
    profiles: input.profiles,
    thread: input.thread,
  });
  const activity = botActivity(input.thread);
  const subtitle =
    activity === "working"
      ? resolve(msg("Working"))
      : activity === "needs"
        ? resolve(msg("Needs you"))
        : input.thread === null
          ? resolve(msg("Start a conversation"))
          : (meta.lastMessage?.text ?? meta.title ?? resolve(msg("Conversation")));
  const details = [
    input.bot.orchestration === "preferred" ? resolve(msg("Prefers orchestration")) : undefined,
    meta.helperCount === 0
      ? undefined
      : resolve(
          msg`${plural(
            { count: meta.helperCount },
            {
              one: part`${{ count: meta.helperCount }} helper`,
              other: part`${{ count: meta.helperCount }} helpers`,
            },
          )}`,
        ),
  ].filter((detail): detail is string => detail !== undefined);
  return { subtitle, detail: details.length === 0 ? undefined : details.join(" · ") };
}

export function groupSummarySubtitle(
  subgroupCount: number,
  tierCount: number,
  resolve: MessageResolver,
): string | undefined {
  const parts = [
    subgroupCount > 0
      ? resolve(
          msg`${plural(
            { count: subgroupCount },
            {
              one: part`${{ count: subgroupCount }} subgroup`,
              other: part`${{ count: subgroupCount }} subgroups`,
            },
          )}`,
        )
      : undefined,
    tierCount > 0
      ? resolve(
          msg`${plural(
            { count: tierCount },
            {
              one: part`${{ count: tierCount }} tier`,
              other: part`${{ count: tierCount }} tiers`,
            },
          )}`,
        )
      : undefined,
  ].filter((label): label is string => label !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}
