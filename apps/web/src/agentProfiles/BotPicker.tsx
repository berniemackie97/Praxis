import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  botAppearance,
  botTint,
  type BotStarter,
} from "@t3tools/client-runtime/state/bot-appearance";
import { botRole, type BotRoleDraft } from "@t3tools/client-runtime/state/bot-conversations";
import { BOT_CALL_IN_MAX } from "@t3tools/contracts/botMention";
import { narrowRuntimeMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import {
  AtSignIcon,
  BotIcon,
  MessageCircleIcon,
  PlusIcon,
  ScanSearchIcon,
  SquarePenIcon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import {
  botCallInProfileIds,
  botCallInMentions,
  invitedBots,
  matchComposerBotItems,
} from "@t3tools/client-runtime/state/bot-call-ins";
import { botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import { isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Popover,
  PopoverTrigger,
  PopoverPopup,
  PopoverTitle,
  PopoverClose,
} from "../components/ui/popover";
import { XIcon, ChevronDownIcon } from "lucide-react";
import { BotCharacter, type BotCharacterHandle } from "./BotCharacter";
import { departBot, registerPerch } from "./botFlights";
import { useBotPickerStore } from "./botPickerStore";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useOpenBotChat } from "../hooks/useOpenBotChat";
import { useQuietThreadShell } from "../state/entities";
import { BotAvatar } from "./BotAvatar";
import { BotReviewDialog } from "./BotReviewDialog";
import { BotStage } from "./BotStage";
import { BotStudio, BotStudioEditor, StarterBots, useCanCreateBot } from "./BotStudio";
import { useBotModelName } from "./BotModelField";
import { openCreateBot } from "./CreateBotDialog";

interface Props {
  readonly threadRef: ScopedThreadRef;
  readonly draftBotId: AgentProfileSummary["id"] | undefined;
  readonly target: string;
  readonly profiles: readonly AgentProfileSummary[];
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly runtimeMode: RuntimeMode;
  readonly prompt: string;
  readonly insert: (text: string) => boolean;
}

export function BotPicker(props: Props) {
  const gt = useGT();
  const [studio, setStudio] = useState<{
    profile: AgentProfileSummary;
    initial: BotRoleDraft | null;
  } | null>(null);
  const request = useBotPickerStore((state) =>
    state.open?.target === props.target ? state.open : null,
  );
  const show = useBotPickerStore((state) => state.show);
  const close = useBotPickerStore((state) => state.close);
  return (
    <>
      <Popover
        open={request !== null && !request.review}
        onOpenChange={(open) => {
          if (open) show({ target: props.target });
          else if (!useBotPickerStore.getState().open?.review) close();
        }}
      >
        <PopoverTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Bots`}
              title={gt`Bots`}
            />
          }
        >
          <BotIcon />
        </PopoverTrigger>
        {request && !request.review ? (
          <PopoverPopup
            side="top"
            align="start"
            sideOffset={10}
            width="lg"
            padding="compact"
            touchBackdrop
          >
            <PickerContent
              {...props}
              initial={request.profileId}
              edit={(profile, initial) => {
                close();
                setStudio({ profile, initial });
              }}
              review={(profileId) => show({ target: props.target, profileId, review: {} })}
              close={close}
            />
          </PopoverPopup>
        ) : null}
      </Popover>
      {studio ? (
        <BotStudioEditor
          {...studio}
          environmentId={props.environmentId}
          projectId={props.projectId}
          close={() => {
            setStudio(null);
            show({ target: props.target, profileId: studio.profile.id });
          }}
          onLeave={close}
        />
      ) : null}
      {request?.review ? (
        <BotReviewDialog
          environmentId={props.environmentId}
          profiles={props.profiles}
          {...(request.profileId ? { reviewer: request.profileId } : {})}
          runtimeMode={props.runtimeMode}
          insert={props.insert}
          close={close}
        />
      ) : null}
    </>
  );
}

export function InvitedBots({
  environmentId,
  profiles,
  prompt,
  target,
  remove,
}: Pick<Props, "profiles" | "prompt" | "target" | "environmentId"> & {
  readonly remove: (start: number, end: number) => void;
}) {
  const gt = useGT();
  const modelName = useBotModelName(environmentId);
  const mentions = botCallInMentions(prompt);
  const invited = invitedBots(prompt, profiles);
  if (!invited.length) return null;
  return (
    <div className="mx-3 min-w-0 border-b border-border py-1.5">
      <div
        ref={(el) => (el ? registerPerch(target, el) : undefined)}
        className="flex min-w-0 items-center gap-2 overflow-x-auto"
      >
        {invited.map((profile) => {
          const mention = mentions.find((item) => item.profileId === profile.id)!;
          return (
            <div
              key={profile.id}
              className="flex min-w-36 flex-1 items-center gap-1"
              data-bot-invited={profile.id}
            >
              <BotCharacter
                name={profile.name}
                look={botAppearance(profile)}
                identity={profile.id}
                landing={profile.id}
                watchComposer
              />
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer text-start"
                onClick={() => useBotPickerStore.getState().show({ target, profileId: profile.id })}
              >
                <span className="flex items-center gap-1 text-sm font-medium">
                  <span className="truncate">@{profile.name}</span>
                  {profile.modelPreference && (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {modelName(profile.modelPreference)}
                    </span>
                  )}
                  <ChevronDownIcon className="size-3" />
                </span>
                {invited.length === 1 ? (
                  <span className="block text-xs text-muted-foreground">
                    <T>One turn · Shares this thread</T>
                  </span>
                ) : null}
              </button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Dismiss ${{ name: profile.name }}`}
                onClick={() => remove(mention.start, mention.end)}
              >
                <XIcon />
              </Button>
            </div>
          );
        })}
      </div>
      {invited.length > 1 ? (
        <p className="text-center text-xs text-muted-foreground">
          <T>One turn · Shares this thread</T>
        </p>
      ) : null}
    </div>
  );
}

const SEARCH_FROM = 5;

function PickerContent({
  threadRef,
  draftBotId,
  initial,
  edit,
  profiles,
  environmentId,
  projectId,
  runtimeMode,
  prompt,
  insert,
  review,
  close,
}: Omit<Props, "target"> & {
  readonly edit: (profile: AgentProfileSummary, initial: BotRoleDraft | null) => void;
  readonly initial: AgentProfileSummary["id"] | undefined;
  readonly review: (reviewer: AgentProfileSummary["id"]) => void;
  readonly close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const start = useNewThreadHandler();
  const openChat = useOpenBotChat();
  const canCreate = useCanCreateBot(environmentId);
  const configure = (starter?: BotStarter) => {
    close();
    openCreateBot({ environmentId, starter });
  };
  const [starters, setStarters] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<AgentProfileSummary["id"] | undefined>(initial);
  const stage = useRef<BotCharacterHandle>(null);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const matches = matchComposerBotItems({ profiles, query, limit: profiles.length });
  const selectedId =
    matches.find((item) => item.profileId === selected)?.profileId ?? matches[0]?.profileId;
  const profile = selectedId === undefined ? undefined : byId.get(selectedId);
  const shell = useQuietThreadShell(threadRef);
  const modelName = useBotModelName(environmentId);
  const ownChat =
    profile &&
    isBotChatThreadId(threadRef.threadId) &&
    (draftBotId ?? shell?.source.agentProfile?.profileId) === profile.id;
  const invited = botCallInProfileIds(prompt);
  const project = projectId === null ? null : scopeProjectRef(environmentId, projectId);
  const { role, about } = botRole(profile?.description);

  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const index = matches.findIndex((item) => item.profileId === selectedId);
    if (by === 0 || index === -1) return;
    event.preventDefault();
    const next = (index + by + matches.length) % matches.length;
    setSelected(matches[next]!.profileId);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div className="grid min-w-0 gap-2 py-1">
      <div className="flex flex-wrap items-center gap-1">
        <PopoverTitle className="flex-1">
          <T>Bots</T>
        </PopoverTitle>
        {profiles.length > 0 ? (
          <Button
            type="button"
            size="compact"
            variant="ghost"
            onClick={() => setStarters(!starters)}
          >
            {starters ? <T>Back</T> : <T>Explore bots</T>}
          </Button>
        ) : null}
        {canCreate ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => configure()}>
            <PlusIcon />
            <T>Create bot</T>
          </Button>
        ) : null}
        <PopoverClose
          render={
            <Button type="button" variant="ghost-muted" size="icon-sm" aria-label={gt`Close`} />
          }
        >
          <XIcon />
        </PopoverClose>
      </div>
      {profiles.length === 0 || starters ? (
        <StarterBots canCreate={canCreate} onConfigure={configure} />
      ) : (
        <>
          <div className="grid min-w-0 gap-2.5">
            {profiles.length >= SEARCH_FROM ? (
              <Input
                autoFocus
                aria-label={gt`Search bots`}
                placeholder={gt`Search names or responsibilities`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            ) : null}
            {profile ? (
              <>
                {matches.length > 1 ? (
                  <div
                    role="radiogroup"
                    aria-label={gt`Choose a bot`}
                    className="-my-1 flex min-w-0 gap-1 overflow-x-auto py-1"
                    onKeyDown={step}
                  >
                    {matches.map((item) => {
                      const p = byId.get(item.profileId);
                      return p ? (
                        <button
                          key={p.id}
                          type="button"
                          role="radio"
                          aria-checked={p.id === selectedId}
                          tabIndex={p.id === selectedId ? 0 : -1}
                          className="flex min-w-16 flex-1 shrink-0 cursor-pointer flex-col items-center gap-1 rounded-xl px-1 py-2 text-xs text-muted-foreground transition-colors -outline-offset-2 hover:bg-accent hover:text-foreground aria-checked:bg-accent aria-checked:text-foreground"
                          style={
                            p.id === selectedId
                              ? {
                                  backgroundColor: botTint(botAppearance(p).color) + "22",
                                  boxShadow:
                                    "inset 0 0 0 1px " + botTint(botAppearance(p).color) + "77",
                                }
                              : undefined
                          }
                          onClick={() => setSelected(p.id)}
                        >
                          <BotAvatar profile={p} size="xl" />
                          <span className="w-full truncate">{p.name}</span>
                        </button>
                      ) : null;
                    })}
                  </div>
                ) : null}
                <BotStage
                  ref={stage}
                  look={botAppearance(profile)}
                  name={profile.name}
                  identity={profile.id}
                />
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <strong className="min-w-0 truncate text-base font-semibold">
                      {profile.name}
                    </strong>
                    {role === null ? null : (
                      <Badge variant="secondary" className="min-w-0 shrink">
                        <span className="truncate">{role}</span>
                      </Badge>
                    )}
                    <span className="ms-auto flex items-center">
                      <BotStudio
                        profile={profile}
                        environmentId={environmentId}
                        projectId={projectId}
                        onEdit={edit}
                      />
                      <BotStudio
                        profile={profile}
                        environmentId={environmentId}
                        projectId={projectId}
                        trigger="edit"
                        onEdit={edit}
                      />
                    </span>
                  </div>
                  {about === "" ? null : (
                    <p className="mt-1 max-h-20 overflow-y-auto text-sm break-words text-foreground/80">
                      {about}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span>
                      {profile.modelPreference ? (
                        <>
                          <T>Bot model</T> · {modelName(profile.modelPreference)}
                        </>
                      ) : (
                        gt`Automatic`
                      )}{" "}
                      ·{" "}
                      {m(
                        runtimeModeConfig[
                          narrowRuntimeMode(runtimeMode, profile.runtimeModeCeiling)
                        ].label,
                      )}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  {project ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="compact"
                      onClick={() => {
                        departBot(profile.id, stage.current?.element() ?? null);
                        close();
                        void start(project, {
                          bot: { profileId: profile.id },
                        });
                      }}
                    >
                      <SquarePenIcon />
                      <T>New task</T>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    onClick={() => review(profile.id)}
                  >
                    <ScanSearchIcon />
                    <T>Review changes</T>
                  </Button>
                </div>
              </>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                <T>No matching bots</T>
              </p>
            )}
          </div>
          {ownChat ? (
            <Button onClick={close}>
              <MessageCircleIcon />
              <T>Back to chat</T>
            </Button>
          ) : profile ? (
            <div className="flex min-w-0 flex-wrap gap-2">
              <button
                type="button"
                className="flex min-h-13 min-w-32 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-2 py-1 text-left text-sm font-semibold text-black hover:brightness-105 disabled:cursor-default disabled:opacity-60"
                style={{ backgroundColor: botTint(botAppearance(profile).color) }}
                aria-label={
                  invited.includes(profile.id)
                    ? gt`In draft`
                    : invited.length
                      ? gt`Add another bot`
                      : gt`Ask here`
                }
                disabled={invited.includes(profile.id) || invited.length >= BOT_CALL_IN_MAX}
                onClick={() => {
                  if (insert(botRequestDraft(profile.id))) {
                    departBot(profile.id, stage.current?.element() ?? null);
                    close();
                  }
                }}
              >
                <AtSignIcon className="size-4" />
                <span>
                  <span>
                    {invited.includes(profile.id)
                      ? gt`In draft`
                      : invited.length
                        ? gt`Add another bot`
                        : gt`Ask here`}
                  </span>
                  <span className="block text-xs font-normal">
                    <T>Shares this thread</T>
                  </span>
                </span>
              </button>
              {project ? (
                <button
                  type="button"
                  className="flex min-h-13 min-w-32 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border px-2 py-1 text-left text-sm font-semibold hover:bg-accent"
                  aria-label={gt`Message ${{ name: profile.name }}`}
                  onClick={() => {
                    departBot(profile.id, stage.current?.element() ?? null);
                    close();
                    void openChat(profile, project);
                  }}
                >
                  <MessageCircleIcon className="size-4 shrink-0" />
                  <span>
                    <T>Message</T>
                    <span className="block text-xs font-normal text-muted-foreground">
                      <T>Direct chat</T>
                    </span>
                  </span>
                </button>
              ) : null}
              <span className="w-full text-xs text-muted-foreground">
                <T>Ask here also runs your current agent.</T>
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
