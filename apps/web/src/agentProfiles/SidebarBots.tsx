import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  botActivity,
  botRowMeta,
  frontDeskBot,
  sidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { part, plural, useGT } from "gt-react";
import { PinIcon, PlusIcon } from "lucide-react";
import { useContext, useState } from "react";

import { Button } from "../components/ui/button";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { agentProfilesUpdateCommand, refreshAgentProfiles } from "../state/agentProfiles";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { BotAvatar } from "./BotAvatar";
import { useBotConversation } from "./useBotConversation";

function BotRow(props: {
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
  readonly activeThreadKey: string | null;
  readonly frontDesk: boolean;
  readonly onOpenBot: (
    bot: AgentProfileSummary,
    conversation: EnvironmentThreadShell | null,
  ) => void;
  readonly onToggleFrontDesk: (bot: AgentProfileSummary, next: boolean) => void;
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
    <li className="flex items-center gap-px">
      <SidebarMenuButton
        type="button"
        isActive={threadKey !== null && threadKey === props.activeThreadKey}
        data-bot-row={props.bot.id}
        data-bot-activity={activity}
        data-bot-front-desk={props.frontDesk ? "true" : undefined}
        onClick={() => props.onOpenBot(props.bot, conversation.thread)}
        className="h-auto min-w-0 flex-1 items-center"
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
            {props.frontDesk ? (
              <span className="shrink-0 font-medium text-sidebar-foreground">{gt`Front desk`}</span>
            ) : null}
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
      <Button
        type="button"
        variant="ghost-muted"
        size="icon-micro"
        aria-label={
          props.frontDesk
            ? gt`Stop using ${{ name: props.bot.name }} as the front desk`
            : gt`Use ${{ name: props.bot.name }} as the front desk`
        }
        aria-pressed={props.frontDesk}
        onClick={() => props.onToggleFrontDesk(props.bot, !props.frontDesk)}
      >
        <PinIcon className={props.frontDesk ? "fill-current" : undefined} />
      </Button>
    </li>
  );
}

/**
 * The bots above the thread lists: each is a person-like row for one ongoing conversation, with
 * New bot at the end. Rows are ordinary sidebar rows, so spacing and hover match the thread list.
 * One root bot may be pinned as the optional Front desk lead; its row moves to the top and keeps
 * opening its own conversation, and every other bot stays directly openable.
 */
export function SidebarBots(props: {
  readonly environmentId: EnvironmentId | null;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
  readonly activeThreadKey: string | null;
  readonly onOpenBot: (
    bot: AgentProfileSummary,
    conversation: EnvironmentThreadShell | null,
  ) => void;
  readonly onNewBot: () => void;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const [frontDeskError, setFrontDeskError] = useState<string | null>(null);
  const environmentId = props.environmentId;
  const lead = frontDeskBot(props.profiles);
  const bots = sidebarBots(props.profiles).filter((bot) => bot.id !== lead?.id);
  if (environmentId === null) return null;

  const toggleFrontDesk = (bot: AgentProfileSummary, next: boolean) => {
    void runAtomCommand(
      registry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId: bot.id, frontDesk: next } },
      { reportFailure: false, reportDefect: false },
    ).then(
      (result) => {
        if (result._tag !== "Success") {
          setFrontDeskError(thrownErrorMessage(squashAtomCommandFailure(result)));
          return;
        }
        setFrontDeskError(null);
        refreshAgentProfiles(environmentId);
      },
      (cause: unknown) => setFrontDeskError(thrownErrorMessage(cause)),
    );
  };

  return (
    <ul aria-label={gt`Bots`} className="mb-3 flex flex-col gap-px">
      {lead === null ? null : (
        <BotRow
          key={lead.id}
          bot={lead}
          profiles={props.profiles}
          environmentId={environmentId}
          projectIds={props.projectIds}
          activeThreadKey={props.activeThreadKey}
          frontDesk
          onOpenBot={props.onOpenBot}
          onToggleFrontDesk={toggleFrontDesk}
        />
      )}
      {bots.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          profiles={props.profiles}
          environmentId={environmentId}
          projectIds={props.projectIds}
          activeThreadKey={props.activeThreadKey}
          frontDesk={false}
          onOpenBot={props.onOpenBot}
          onToggleFrontDesk={toggleFrontDesk}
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
      {frontDeskError === null ? null : (
        <li className="px-2 text-2xs text-destructive" role="status">
          {frontDeskError}
        </li>
      )}
    </ul>
  );
}
