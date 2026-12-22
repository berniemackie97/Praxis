import {
  botActivity,
  botRowMeta,
  groupedSidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import type { AgentProfileSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { part, plural, useGT, useMessages } from "gt-react";
import { PlusIcon, StarIcon } from "lucide-react";

import { SidebarMenuButton } from "../components/ui/sidebar";
import { useProjects } from "../state/entities";
import { BotAvatar } from "./BotAvatar";
import { useBotConversation } from "./useBotConversation";

function BotRow(props: {
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly chatProject: string | undefined;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (bot: AgentProfileSummary, projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const conversation = useBotConversation({
    environmentId: props.environmentId,
    profileId: props.bot.id,
    projectId: props.projectId,
  });
  const meta = botRowMeta({
    profile: props.bot,
    profiles: props.profiles,
    thread: conversation.thread,
  });
  const activity = botActivity(conversation.thread);
  const threadKey =
    conversation.thread === null
      ? null
      : scopedThreadKey(scopeThreadRef(conversation.thread.environmentId, conversation.thread.id));
  const preview =
    meta.lastMessage === null
      ? (meta.title ?? (conversation.pending ? gt`Looking for its conversation…` : gt`Direct chat`))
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
        disabled={props.projectId === null}
        onClick={() => {
          if (props.projectId !== null) props.onOpenBot(props.bot, props.projectId);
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
              {props.chatProject ? <>{props.chatProject} · </> : null}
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

/**
 * The bots above the thread lists: each is a person-like row for one ongoing conversation, with
 * New bot at the end. Rows are ordinary sidebar rows, so spacing and hover match the thread list.
 * They are grouped by the projects they work in, unassigned first; there is no lead bot.
 */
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
  const environmentProjects = allProjects
    .filter((project) => project.environmentId === environmentId)
    .map((project) => ({ id: project.id, name: project.title }));
  const projectNames = new Map(
    environmentProjects.map((project) => [project.id, project.name] as const),
  );
  const groups = groupedSidebarBots(props.profiles, environmentProjects, props.projectIds);

  return (
    <ul aria-label={gt`Bots`} className="mb-3 flex flex-col gap-px">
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
                projectId={group.projectId ?? props.defaultProjectId}
                chatProject={
                  group.projectId === null && props.defaultProjectId
                    ? projectNames.get(props.defaultProjectId)
                    : undefined
                }
                activeThreadKey={props.activeThreadKey}
                onOpenBot={props.onOpenBot}
              />
            ))}
          </ul>
        </li>
      ))}
      <li>
        <SidebarMenuButton
          type="button"
          data-bot-row="new"
          onClick={props.onNewBot}
          className="h-auto items-center"
        >
          <span className="inline-grid size-7 shrink-0 place-items-center rounded-full border border-sidebar-border border-dashed">
            <PlusIcon aria-hidden className="size-3.5" />
          </span>
          <span className="font-medium text-sidebar-muted-foreground">{gt`New bot`}</span>
        </SidebarMenuButton>
      </li>
    </ul>
  );
}
