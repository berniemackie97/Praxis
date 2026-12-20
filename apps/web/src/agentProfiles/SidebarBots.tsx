import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  botActivity,
  botRowMeta,
  sidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import type { AgentProfile, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { part, plural, useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

import { SidebarMenuButton } from "../components/ui/sidebar";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { BotAvatar } from "./BotAvatar";
import { useBotConversation } from "./useBotConversation";

function BotRow(props: {
  readonly bot: AgentProfile;
  readonly profiles: ReadonlyArray<AgentProfile>;
  readonly environmentId: EnvironmentId;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (bot: AgentProfile, conversation: EnvironmentThreadShell | null) => void;
}) {
  const gt = useGT();
  const conversation = useBotConversation({
    environmentId: props.environmentId,
    profileId: props.bot.id,
    projectIds: props.projectIds,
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
      ? (meta.title ??
        (conversation.pending ? gt`Looking for its conversation…` : gt`No messages yet`))
      : meta.lastMessage.role === "user"
        ? gt`You: ${{ message: meta.lastMessage.text }}`
        : meta.lastMessage.text;
  return (
    <li>
      <SidebarMenuButton
        type="button"
        isActive={threadKey !== null && threadKey === props.activeThreadKey}
        data-bot-row={props.bot.id}
        data-bot-activity={activity}
        onClick={() => props.onOpenBot(props.bot, conversation.thread)}
        className="h-auto items-center"
      >
        <BotAvatar profile={props.bot} activity={activity} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate font-medium">{props.bot.name}</span>
            {meta.updatedAt === null ? null : (
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                {formatRelativeTimeLabel(meta.updatedAt)}
              </span>
            )}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs text-sidebar-muted-foreground">
            <span className="min-w-0 truncate">{preview}</span>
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
 */
export function SidebarBots(props: {
  readonly environmentId: EnvironmentId | null;
  readonly profiles: ReadonlyArray<AgentProfile>;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (bot: AgentProfile, conversation: EnvironmentThreadShell | null) => void;
  readonly onNewBot: () => void;
}) {
  const gt = useGT();
  const environmentId = props.environmentId;
  const bots = sidebarBots(props.profiles);
  if (environmentId === null) return null;
  return (
    <ul aria-label={gt`Bots`} className="mb-3 flex flex-col gap-px">
      {bots.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          profiles={props.profiles}
          environmentId={environmentId}
          projectIds={props.projectIds}
          activeThreadKey={props.activeThreadKey}
          onOpenBot={props.onOpenBot}
        />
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
