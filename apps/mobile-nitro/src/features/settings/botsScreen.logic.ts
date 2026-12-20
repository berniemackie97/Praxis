import {
  botActivity,
  botLaunchProjectId,
  botRowMeta,
  groupedSidebarBots,
  type BotProjectGroup,
} from "@t3tools/client-runtime/state/bot-conversations";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type {
  AgentProfileSummary,
  EnvironmentId,
  ModelSelection,
  ProjectId,
} from "@t3tools/contracts";
import { msg, part, plural } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

export interface BotRowPresentation {
  readonly subtitle: string;
  readonly detail: string | undefined;
}

export type BotRowAction =
  | { readonly kind: "open-thread"; readonly thread: EnvironmentThreadShell }
  | {
      readonly kind: "start-new";
      readonly environmentId: EnvironmentId;
      readonly projectId: ProjectId | null;
      readonly agentProfileId: AgentProfileSummary["id"];
      readonly modelPreference: ModelSelection | undefined;
    };

/** Active root bots for one environment, grouped by project with unassigned first. */
export function visibleEnvironmentBots(
  profiles: ReadonlyArray<AgentProfileSummary>,
  projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>,
): {
  readonly active: ReadonlyArray<AgentProfileSummary>;
  readonly groups: ReadonlyArray<BotProjectGroup>;
} {
  const active = profiles.filter((profile) => profile.archivedAt == null);
  return { active, groups: groupedSidebarBots(active, projects) };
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

/** What tapping a bot row does: open its latest conversation, or start a new bot draft. */
export function botRowPressAction(input: {
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly thread: EnvironmentThreadShell | null;
  readonly projects: ReadonlyArray<
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot">
  >;
  readonly threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "archivedAt" | "updatedAt">
  >;
  readonly preferredProjectId?: ProjectId | null | undefined;
  readonly scratchWorkspaceRoot?: string | null | undefined;
}): BotRowAction {
  if (input.thread !== null) {
    return { kind: "open-thread", thread: input.thread };
  }
  return {
    kind: "start-new",
    environmentId: input.environmentId,
    projectId: botLaunchProjectId({
      environmentId: input.environmentId,
      projects: input.projects,
      threads: input.threads,
      preferredProjectId: input.preferredProjectId,
      eligibleProjectIds: input.bot.projectIds,
      scratchWorkspaceRoot: input.scratchWorkspaceRoot,
    }),
    agentProfileId: input.bot.id,
    modelPreference: input.bot.modelPreference,
  };
}
