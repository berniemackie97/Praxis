import {
  botActivity,
  botRowMeta,
  groupedSidebarBots,
  filterSidebarBotsForProjects,
  sidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { part, plural, useGT, useMessages } from "gt-react";
import { PlusIcon, StarIcon, UsersIcon } from "lucide-react";

import { SidebarMenuButton } from "../components/ui/sidebar";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { BotAvatar } from "./BotAvatar";
import { botChatThread, botHomeProjectId } from "@t3tools/client-runtime/state/bot-chats";
import { Button } from "../components/ui/button";
import { openTeams } from "./BotDirectory";

function BotRow(props: {
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly listedProjectId: ProjectId | null;
  readonly defaultProjectId: ProjectId | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (bot: AgentProfileSummary, projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const threads = useQuietThreadShells();
  const projectId =
    props.listedProjectId ??
    botHomeProjectId({
      environmentId: props.environmentId,
      profileId: props.bot.id,
      threads,
      projects: props.projects,
      currentProjectId: props.defaultProjectId,
    });
  const chatProject =
    props.listedProjectId === null
      ? props.projects.find((project) => project.id === projectId && !project.isScratch)?.title
      : undefined;
  const thread =
    projectId === null
      ? null
      : botChatThread({
          threads,
          environmentId: props.environmentId,
          profileId: props.bot.id,
          projectId,
        });
  const meta = botRowMeta({
    profile: props.bot,
    profiles: props.profiles,
    thread,
  });
  const activity = botActivity(thread);
  const threadKey =
    thread === null ? null : scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  const preview =
    meta.lastMessage === null
      ? (meta.title ?? gt`Direct chat`)
      : meta.lastMessage.role === "user"
        ? gt`You: ${{ message: meta.lastMessage.text }}`
        : meta.lastMessage.text;
  return (
    <li className="flex items-center gap-px">
      <SidebarMenuButton
        type="button"
        isActive={threadKey !== null && threadKey === props.activeThreadKey}
        data-bot-row={props.bot.id}
        data-bot-activity={activity}
        data-bot-orchestration={props.bot.orchestration}
        title={gt`Message ${{ name: props.bot.name }}`}
        disabled={projectId === null}
        onClick={() => {
          if (projectId !== null) props.onOpenBot(props.bot, projectId);
        }}
        className="h-auto min-w-0 flex-1 items-center"
      >
        <BotAvatar profile={props.bot} activity={activity} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 truncate font-medium">{props.bot.name}</span>
              {props.bot.orchestration === "preferred" ? (
                <StarIcon
                  aria-label={gt`Prefers orchestration`}
                  className="size-3 shrink-0 fill-current text-sidebar-foreground"
                />
              ) : null}
            </span>
            {meta.updatedAt === null ? null : (
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                {formatRelativeTimeLabel(meta.updatedAt, messages)}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs text-sidebar-muted-foreground">
            <span className="min-w-0 truncate">
              {chatProject ? <>{chatProject} · </> : null}
              {preview}
            </span>
            {meta.helperCount === 0 ? null : (
              <span className="shrink-0">
                {gt`${plural(
                  { count: meta.helperCount },
                  {
                    one: part`${{ count: meta.helperCount }} helper`,
                    other: part`${{ count: meta.helperCount }} helpers`,
                  },
                )}`}
              </span>
            )}
          </span>
        </span>
      </SidebarMenuButton>
    </li>
  );
}

export function SidebarBots(props: {
  readonly environmentId: EnvironmentId | null;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (bot: AgentProfileSummary, projectId: ProjectId) => void;
  readonly defaultProjectId: ProjectId | null;
  readonly onNewBot: () => void;
}) {
  const gt = useGT();
  const allProjects = useProjects();
  const environmentId = props.environmentId;
  if (environmentId === null) return null;
  const ownProjects = allProjects.filter((project) => project.environmentId === environmentId);
  const environmentProjects = ownProjects.map(({ id, title }) => ({ id, name: title }));
  const projectNames = new Map(
    environmentProjects.map((project) => [project.id, project.name] as const),
  );
  const bots = sidebarBots(filterSidebarBotsForProjects(props.profiles, props.projectIds));
  const roster = () => {
    const groups = groupedSidebarBots(bots, environmentProjects, props.projectIds);
    return (
      <ul aria-label={gt`Bots`} className="flex flex-col gap-px">
        {groups.map((group) => (
          <li key={group.projectId ?? "unassigned"} className="contents">
            {group.projectId === null && groups.length === 1 ? null : (
              <div
                data-bot-group={group.projectId ?? "unassigned"}
                className="px-2 pt-2 pb-0.5 text-2xs font-medium text-sidebar-muted-foreground"
              >
                {group.projectId === null
                  ? gt`Unassigned`
                  : (projectNames.get(group.projectId) ?? group.projectId)}
              </div>
            )}
            <ul className="flex flex-col gap-px">
              {group.bots.map((bot) => (
                <BotRow
                  key={bot.id}
                  bot={bot}
                  profiles={props.profiles}
                  environmentId={environmentId}
                  listedProjectId={group.projectId}
                  defaultProjectId={props.defaultProjectId}
                  projects={ownProjects}
                  activeThreadKey={props.activeThreadKey}
                  onOpenBot={props.onOpenBot}
                />
              ))}
            </ul>
          </li>
        ))}
      </ul>
    );
  };
  return (
    <div className="mb-2">
      <div className="flex items-center">
        <SidebarMenuButton
          type="button"
          onClick={() =>
            openTeams({
              environmentId,
              defaultProjectId: props.defaultProjectId,
              projectIds: props.projectIds,
              onOpenBot: props.onOpenBot,
              onNewBot: props.onNewBot,
            })
          }
          aria-haspopup="dialog"
        >
          <UsersIcon />
          <span>{gt`Teams`}</span>
          <span className="ms-auto text-xs text-sidebar-muted-foreground">{bots.length}</span>
        </SidebarMenuButton>
        <Button
          size="icon-sm"
          variant="ghost"
          data-bot-row="new"
          aria-label={gt`New bot`}
          title={gt`New bot`}
          onClick={() => props.onNewBot()}
        >
          <PlusIcon />
        </Button>
      </div>
      {bots.reduce((count, bot) => count + Math.max(1, bot.projectIds.length), 0) <= 4
        ? roster()
        : null}
    </div>
  );
}
