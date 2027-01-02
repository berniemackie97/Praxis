import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import type { VoiceConversationState } from "@t3tools/client-runtime/voice-chat";
import { PRAXIS_BOT } from "@t3tools/contracts/praxisBot";
import type { CloudSpeechSynthesisProvider } from "@t3tools/contracts/readAloud";
import type { VoiceChatListening } from "@t3tools/contracts/voiceChat";
import { useParams, useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  MessageSquareTextIcon,
  MicIcon,
  MoonIcon,
  SettingsIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { BotPortrait } from "../agentProfiles/BotPicture";
import { VOICE_LEVEL_PILL_SURFACE } from "../components/chat/VoiceInputPill";
import { VoiceLevelLine } from "../components/chat/VoiceLevelLine";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useClientSettings } from "../hooks/useSettings";
import { cn } from "../lib/utils";
import { agentProfileAtoms } from "../state/agentProfiles";
import { buildThreadRouteParams, resolveThreadRouteRef } from "../threadRoutes";
import { useCardDrag } from "./useCardDrag";
import { VoiceChatNotices } from "./VoiceChatNotices";
import {
  HostedVoiceKeyDialog,
  VoiceChatListeningPicker,
  VoiceChatLookPicker,
  VoiceChatModelPicker,
  VoiceChatVoicePicker,
} from "./VoiceChatPickers";
import { relearnVoice, retryVoiceChat, stopVoiceChat } from "./voiceChatSession";
import {
  subscribeVoiceLevel,
  useVoiceChat,
  type VoiceChatTarget,
  voiceLevels,
  withVoiceConversation,
} from "./voiceChatStore";

function useStatus(
  name: string,
  listening: VoiceChatListening,
  conversation: VoiceConversationState | null,
) {
  const gt = useGT();
  if (conversation === null) return gt`Getting ready…`;
  const percent = Math.round(conversation.share * 100);
  switch (conversation.phase) {
    case "starting":
      return gt`Getting ready…`;
    case "fetching":
      return gt`Getting ready for the first time… ${{ percent }}%`;
    case "learning":
      return conversation.learningAgain
        ? gt`I heard more than one voice. Keep talking, just you… ${{ percent }}%`
        : gt`Learning your voice… ${{ percent }}%`;
    case "waiting":
      return listening !== "always"
        ? gt`Waiting`
        : name === PRAXIS_BOT.name
          ? gt`Say “Hey Praxis”`
          : gt`Say “Hey Praxis” to talk with ${{ name }}`;
    case "listening":
      return listening === "hold" ? gt`Hold to talk` : gt`Listening`;
    case "hearing":
      return gt`Hearing you`;
    case "thinking":
      return gt`Thinking`;
    case "speaking":
      return gt`${{ name }} is talking`;
  }
}

function IconButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm-pill"
          variant="ghost"
          aria-label={props.label}
          onClick={props.onClick}
          className="shrink-0"
        />
      }
      label={props.label}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

/** Talks while held, by pointer or with a key that presses buttons. */
function HoldButton() {
  const gt = useGT();
  const [down, setDown] = useState(false);
  const hold = (next: boolean) => {
    if (next === down) return;
    setDown(next);
    withVoiceConversation((conversation) => conversation.hold(next));
  };
  return (
    <Button
      type="button"
      size="sm-pill"
      variant="secondary"
      aria-pressed={down}
      className="touch-none select-none"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        hold(true);
      }}
      onPointerUp={() => hold(false)}
      onPointerCancel={() => hold(false)}
      onKeyDown={(event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        hold(true);
      }}
      onKeyUp={(event) => {
        if (event.key === " " || event.key === "Enter") hold(false);
      }}
      onBlur={() => hold(false)}
    >
      <MicIcon />
      {gt`Hold to talk`}
    </Button>
  );
}

function Settings({
  target,
  listening,
  showModel,
}: {
  readonly target: VoiceChatTarget;
  readonly listening: VoiceChatListening;
  /** Only the pill has no room for the model itself. */
  readonly showModel: boolean;
}) {
  const gt = useGT();
  const label = gt`Voice mode settings`;
  const row = (title: string, control: ReactNode) => (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-2 text-sm">
      <span className="text-muted-foreground">{title}</span>
      <div className="flex min-w-0 justify-end">{control}</div>
    </div>
  );
  const [open, setOpen] = useState(false);
  const [keyFor, setKeyFor] = useState<CloudSpeechSynthesisProvider | null>(null);
  const content = useRef<HTMLDivElement>(null);
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm-pill"
                  variant="ghost"
                  aria-label={label}
                  className="shrink-0"
                />
              }
            />
          }
          label={label}
        >
          <SettingsIcon />
        </SharedTooltipTrigger>
        {/* Focus in the first search box would open its list. */}
        <PopoverPopup width="md" align="end" initialFocus={content}>
          <div ref={content} tabIndex={-1} className="grid gap-3 outline-none">
            {showModel ? row(gt`Model`, <VoiceChatModelPicker bot={target} />) : null}
            {row(
              gt`Voice`,
              <VoiceChatVoicePicker
                bot={target}
                onKeyNeeded={(provider) => {
                  setOpen(false);
                  setKeyFor(provider);
                }}
              />,
            )}
            {row(gt`Talking starts`, <VoiceChatListeningPicker />)}
            {row(gt`Look`, <VoiceChatLookPicker />)}
            {listening === "hold" ? null : (
              <Button size="sm" variant="outline" onClick={() => void relearnVoice()}>
                <T>Learn my voice again</T>
              </Button>
            )}
          </div>
        </PopoverPopup>
      </Popover>
      {keyFor === null ? null : (
        <HostedVoiceKeyDialog bot={target} provider={keyFor} close={() => setKeyFor(null)} />
      )}
    </>
  );
}

function Captions({
  name,
  isSpoken,
  conversation: { heard, said, job },
}: {
  readonly name: string;
  /** Out loud too, so a screen reader must not talk over it. */
  readonly isSpoken: boolean;
  readonly conversation: VoiceConversationState;
}) {
  const gt = useGT();
  // A job that waits for a click shows their words itself.
  if (job?.status === "asking" || (heard === "" && said === "")) return null;
  // Both heights are whole lines, so none is cut in half.
  return (
    <div
      className="flex max-h-15 min-w-0 flex-col-reverse overflow-y-auto text-start text-sm [@media(min-height:56rem)]:max-h-40"
      role={isSpoken ? "group" : "log"}
      aria-label={gt`What was said`}
    >
      <div>
        {heard === "" ? null : (
          <p dir="auto" className="text-muted-foreground">
            {heard}
          </p>
        )}
        {said === "" ? null : (
          <p dir="auto">
            <span className="sr-only">{gt`${{ name }} said`}: </span>
            {said}
          </p>
        )}
      </div>
    </div>
  );
}

function ChatButton({ target }: { readonly target: VoiceChatTarget }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <IconButton
      label={gt`Open the chat`}
      onClick={() =>
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(scopeThreadRef(target.environmentId, target.threadId)),
        })
      }
    >
      <MessageSquareTextIcon />
    </IconButton>
  );
}

/** The one thing to do with the conversation as it is now. */
function TalkButton({
  phase,
  listening,
}: {
  readonly phase: VoiceConversationState["phase"];
  readonly listening: VoiceChatListening;
}) {
  const gt = useGT();
  const setAwake = (on: boolean) =>
    withVoiceConversation((conversation) => conversation.setAwake(on));
  switch (phase) {
    case "starting":
    case "fetching":
    case "learning":
      return null;
    case "speaking":
    case "thinking":
      return (
        <IconButton
          label={gt`Stop talking`}
          onClick={() => withVoiceConversation((conversation) => conversation.hush())}
        >
          <SquareIcon className="fill-current" />
        </IconButton>
      );
    case "waiting":
      return listening !== "always" ? null : (
        <IconButton label={gt`Talk now`} onClick={() => setAwake(true)}>
          <MicIcon />
        </IconButton>
      );
    case "listening":
    case "hearing":
      return listening !== "always" ? null : (
        <IconButton label={gt`End this conversation`} onClick={() => setAwake(false)}>
          <MoonIcon />
        </IconButton>
      );
  }
}

export function VoiceChatCard({ compact }: { readonly compact: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const { target, listening, conversation, voice, ended } = useVoiceChat();
  const chosenLook = useClientSettings((settings) => settings.voiceChat.look);
  const openThread = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params)?.threadId,
  });
  const inItsChat = target !== null && openThread === target.threadId;
  const profile = agentProfileSummariesOf(
    useAtomValue(agentProfileAtoms.profiles(target?.environmentId ?? null)),
  ).find(({ id }) => id === target?.profileId);
  const name = profile?.name ?? PRAXIS_BOT.name;
  const status = useStatus(name, listening, conversation);
  const drag = useCardDrag();
  // Over a page that covers the window it stays in the strip below.
  const { card, style, handle } = compact
    ? { card: drag.card, style: undefined, handle: undefined }
    : drag;

  const floating = (children: ReactNode) => (
    <section
      ref={card}
      aria-label={gt`Voice mode`}
      style={style}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented)
          withVoiceConversation((current) => current.hush());
      }}
      className={cn(
        VOICE_LEVEL_PILL_SURFACE,
        "fixed end-4 z-40 max-w-[calc(100vw-2rem)] rounded-2xl shadow-lg [-webkit-app-region:no-drag]",
        compact ? "bottom-1" : "top-14",
        "transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none",
      )}
    >
      {children}
    </section>
  );

  if (ended !== null)
    return floating(
      <div
        className="flex max-w-sm items-center gap-2 p-1 ps-3 text-sm"
        role={ended.isError ? "alert" : "status"}
      >
        <span
          className={cn("min-w-0 flex-1 py-1 wrap-anywhere", ended.isError && "text-destructive")}
        >
          {m(ended.text)}
        </span>
        <Button size="sm-pill" variant="ghost" onClick={() => void retryVoiceChat()}>
          {ended.isError ? <T>Try again</T> : <T>Turn on</T>}
        </Button>
        <IconButton label={gt`Dismiss`} onClick={() => stopVoiceChat()}>
          <XIcon />
        </IconButton>
      </div>,
    );

  const phase = conversation?.phase ?? "starting";
  const inTalk = phase !== "waiting" && phase !== "starting";
  // The chat already shows the bot, and the portrait would cover what is being said.
  const look = compact ? "none" : inItsChat && chosenLook === "portrait" ? "captions" : chosenLook;
  // Its percentage would be read out at every step.
  const statusRole = phase === "fetching" || phase === "learning" ? undefined : "status";
  const isSpoken = voice !== null && conversation?.trouble === undefined;
  const controls = (
    <>
      <TalkButton phase={phase} listening={listening} />
      {target === null ? null : (
        <>
          {inItsChat ? null : <ChatButton target={target} />}
          <Settings target={target} listening={listening} showModel={look === "none"} />
        </>
      )}
      <IconButton label={gt`Turn off voice mode`} onClick={() => stopVoiceChat()}>
        <XIcon />
      </IconButton>
    </>
  );
  const wave = (className: string) => (
    <VoiceLevelLine
      subscribe={subscribeVoiceLevel}
      history={voiceLevels}
      fadeEdges="symmetric"
      className={cn(className, inTalk ? "text-foreground" : "text-muted-foreground")}
    />
  );
  const portrait = (size: string) =>
    profile === undefined ? null : (
      <BotPortrait look={botAppearance(profile)} className={cn(size, !inTalk && "opacity-60")} />
    );
  const canHold =
    listening === "hold" && !(phase === "starting" || phase === "fetching" || phase === "learning");
  const notices =
    target === null || conversation === null ? null : (
      <VoiceChatNotices target={target} name={name} conversation={conversation} />
    );

  if (look === "none")
    return floating(
      <div className="grid">
        <div className="flex items-center gap-1 p-0.5 ps-1.5">
          <div
            {...handle}
            className={cn("flex touch-none items-center gap-2", !compact && "cursor-grab")}
          >
            {portrait("size-6")}
            {wave("h-[22px] w-20")}
          </div>
          {/* The button next to it says the same. */}
          {canHold && phase === "listening" ? null : (
            <span role={statusRole} className="min-w-0 flex-1 truncate px-1 text-sm">
              {status}
            </span>
          )}
          {canHold ? <HoldButton /> : null}
          {controls}
        </div>
        <div className="grid w-0 min-w-full gap-2 px-3 not-has-[>:not(:empty)]:hidden *:first:mt-1 *:last:mb-3">
          {/* Without a voice, or when it failed, the words have to be seen. */}
          {!isSpoken && conversation !== null ? (
            <Captions name={name} isSpoken={false} conversation={conversation} />
          ) : null}
          {notices}
        </div>
      </div>,
    );

  return floating(
    <div className="grid w-80 max-w-full gap-2 p-3">
      <div className="-mt-1 -me-1 flex items-center gap-0.5">
        <div {...handle} className="min-w-0 flex-1 cursor-grab touch-none">
          <p className="truncate text-sm font-medium">{name}</p>
          <p role={statusRole} className="truncate text-xs text-muted-foreground">
            {status}
          </p>
        </div>
        {controls}
      </div>
      {look === "portrait" ? (
        <div {...handle} className="flex cursor-grab touch-none flex-col items-center gap-2">
          {/* In a short window the card ends above the message box of a new chat. */}
          {portrait("size-16 [@media(min-height:56rem)]:size-24")}
          {wave("h-6 w-full")}
        </div>
      ) : (
        wave("h-6 w-full")
      )}
      {conversation === null ? null : (
        <Captions name={name} isSpoken={isSpoken} conversation={conversation} />
      )}
      {notices}
      <div className="flex items-center justify-between gap-2">
        {target === null ? null : (
          <div className="flex min-w-0 items-center text-xs text-muted-foreground">
            <span className="shrink-0">{gt`Talks with`}</span>
            <VoiceChatModelPicker bot={target} />
          </div>
        )}
        {canHold ? <HoldButton /> : null}
      </div>
    </div>,
  );
}
