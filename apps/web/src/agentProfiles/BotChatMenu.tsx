import type { BotRoleDraft } from "@t3tools/client-runtime/state/bot-conversations";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import {
  type AgentProfileIdentity,
  type AgentProfileSummary,
  sameModelSelection,
} from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, T, useGT } from "gt-react";
import {
  BookOpenTextIcon,
  ChevronDownIcon,
  FilesIcon,
  PanelBottomIcon,
  SquareMenuIcon,
} from "lucide-react";
import { type ComponentProps, useState } from "react";

import { ComposerContextPermissions } from "../components/ComposerContextPermissions";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel } from "../components/ui/collapsible";
import {
  Popover,
  PopoverClose,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "../components/ui/popover";
import { useQuietThreadShellSelector } from "../state/entities";
import { BotCharacter } from "./BotCharacter";
import { useBotModelName } from "./BotModelField";
import { BotMindButton, BotMindDialog } from "./BotMind";
import { BotStage } from "./BotStage";
import { BotStudio, BotStudioEditor } from "./BotStudio";
import { MoreTrigger } from "./MoreTrigger";

export interface BotChatControls {
  readonly permissions: Omit<
    ComponentProps<typeof ComposerContextPermissions>,
    "environmentId"
  > | null;
  readonly workspace: {
    /** Null when this chat has no such tool. */
    readonly toggleFiles: (() => void) | null;
    readonly toggleTerminal: (() => void) | null;
    readonly toggleDetails: () => void;
    readonly openKnowledge: () => void;
  } | null;
}

export function BotChatMenu(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly binding: AgentProfileIdentity | null;
  /** Undefined once the bot is deleted. */
  readonly profile: AgentProfileSummary | undefined;
  readonly childCount: number;
  readonly directChat: boolean;
  readonly controls: BotChatControls;
}) {
  const gt = useGT();
  const [view, setView] = useState<"closed" | "menu" | "mind" | { role: BotRoleDraft | null }>(
    "closed",
  );
  const close = () => setView("closed");
  const { binding, profile, controls } = props;
  const { environmentId } = props.threadRef;
  const id = binding?.profileId ?? profile?.id;
  const name = binding?.name ?? profile?.name;
  if (id === undefined || name === undefined) return null;
  const look = botAppearance(profile ?? { id });
  const depth = binding?.depth ?? profile?.depth ?? 0;
  const tools = (binding ?? profile)?.toolAccess?.tools.length;
  return (
    <span
      data-bot-identity
      className="me-2 flex min-w-0 shrink items-center gap-1.5 text-foreground"
    >
      <BotCharacter size="sm" inline key={id} name={name} look={look} />
      <Popover open={view === "menu"} onOpenChange={(open) => setView(open ? "menu" : "closed")}>
        <PopoverTrigger className="min-w-0 cursor-pointer">
          <span className="flex min-w-0 items-center gap-1 font-medium">
            <span className="truncate">{name}</span>
            {props.directChat && controls.workspace === null ? (
              <Badge variant="secondary" size="sm">{gt`Direct chat`}</Badge>
            ) : null}
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
          </span>
        </PopoverTrigger>
        <PopoverPopup align="start" width="md">
          <div className="grid min-w-0 gap-3">
            <div className="grid min-w-0 gap-2">
              <BotStage look={look} name={name} />
              <div className="flex min-w-0 items-center justify-between gap-2">
                <PopoverTitle>
                  <span className="block truncate">{name}</span>
                </PopoverTitle>
                {profile && (
                  <BotStudio
                    environmentId={environmentId}
                    profile={profile}
                    projectId={props.projectId}
                    trigger="edit"
                    onEdit={(_, role) => setView({ role })}
                  />
                )}
              </div>
              {profile?.description ? (
                <p className="text-sm break-words text-muted-foreground">{profile.description}</p>
              ) : null}
            </div>
            <BotMindButton
              environmentId={environmentId}
              profileId={id}
              name={name}
              onOpen={() => setView("mind")}
            />
            {controls.permissions === null ? null : (
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="text-xs font-medium">
                  <T>Permissions</T>
                </span>
                <ComposerContextPermissions
                  environmentId={environmentId}
                  {...controls.permissions}
                />
              </div>
            )}
            <Collapsible>
              <MoreTrigger />
              <CollapsiblePanel>
                <div className="grid gap-2 pt-2">
                  {controls.workspace === null ? null : (
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: gt`Files`, Icon: FilesIcon, open: controls.workspace.toggleFiles },
                        {
                          label: gt`Terminal`,
                          Icon: PanelBottomIcon,
                          open: controls.workspace.toggleTerminal,
                        },
                        {
                          label: gt`Details`,
                          Icon: SquareMenuIcon,
                          open: controls.workspace.toggleDetails,
                        },
                        {
                          label: gt`Knowledge`,
                          Icon: BookOpenTextIcon,
                          open: controls.workspace.openKnowledge,
                        },
                      ].map(({ label, Icon, open }) =>
                        open === null ? null : (
                          <PopoverClose
                            key={label}
                            render={<Button size="sm" variant="outline" />}
                            onClick={open}
                          >
                            <Icon />
                            {label}
                          </PopoverClose>
                        ),
                      )}
                    </div>
                  )}
                  {profile && <BotChatModels threadRef={props.threadRef} profile={profile} />}
                  <div className="flex flex-wrap gap-1.5">
                    {depth > 0 && (
                      <Badge variant="outline" size="sm">
                        {gt`Depth ${{ number: depth }}`}
                      </Badge>
                    )}
                    <Badge variant="outline" size="sm">
                      {tools === undefined
                        ? gt`All tools`
                        : gt`${plural(
                            { count: tools },
                            {
                              one: part`${{ count: tools }} tool`,
                              other: part`${{ count: tools }} tools`,
                            },
                          )}`}
                    </Badge>
                    {props.childCount > 0 && (
                      <Badge variant="outline" size="sm">
                        {gt`${plural(
                          { count: props.childCount },
                          {
                            one: part`${{ count: props.childCount }} child`,
                            other: part`${{ count: props.childCount }} children`,
                          },
                        )}`}
                      </Badge>
                    )}
                  </div>
                </div>
              </CollapsiblePanel>
            </Collapsible>
          </div>
        </PopoverPopup>
      </Popover>
      {view === "mind" ? (
        <BotMindDialog bot={{ environmentId, profileId: id, name }} close={close} />
      ) : null}
      {typeof view === "object" && profile ? (
        <BotStudioEditor
          environmentId={environmentId}
          profile={profile}
          projectId={props.projectId}
          initial={view.role}
          close={close}
        />
      ) : null}
    </span>
  );
}

function BotChatModels({
  threadRef,
  profile,
}: {
  threadRef: ScopedThreadRef;
  profile: AgentProfileSummary;
}) {
  const current = useQuietThreadShellSelector(threadRef, (shell) => shell?.modelSelection);
  const display = useBotModelName(threadRef.environmentId);
  const preference = profile.modelPreference;
  if (!current) return null;
  return (
    <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 border-y py-2 text-xs">
      {(!preference || !sameModelSelection(current, preference)) && (
        <>
          <dt className="text-muted-foreground">
            <T>This chat</T>
          </dt>
          <dd className="text-end wrap-anywhere">{display(current, true)}</dd>
        </>
      )}
      <dt className="text-muted-foreground">
        <T>Bot model</T>
      </dt>
      <dd className="text-end wrap-anywhere">
        {preference ? display(preference, true) : <T>Automatic</T>}
      </dd>
    </dl>
  );
}
