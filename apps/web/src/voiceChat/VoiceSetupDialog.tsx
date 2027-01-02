import type { VoiceConversationState } from "@t3tools/client-runtime/voice-chat";
import { type VoiceSetupStep, voiceSetupSteps } from "@t3tools/client-runtime/voice-chat/setup";
import type { DesktopVoiceEarsAccess } from "@t3tools/contracts/ipc";
import { PRAXIS_BOT } from "@t3tools/contracts/praxisBot";
import type { CloudSpeechSynthesisProvider } from "@t3tools/contracts/readAloud";
import type { VoiceChatListening } from "@t3tools/contracts/voiceChat";
import { msg, T, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, CircleCheckIcon, MicIcon, Volume2Icon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { VoiceLevelLine } from "../components/chat/VoiceLevelLine";
import {
  PermissionChecklist,
  PermissionContinueButton,
} from "../components/permissions/PermissionChecklist";
import { usePermissionStatus } from "../components/permissions/usePermissionStatus";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Dialog, DialogDescription } from "../components/ui/dialog";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import {
  WizardFooter,
  WizardHeader,
  WizardPanel,
  WizardPopup,
  WizardSteps,
} from "../components/ui/wizard";
import { CopyDetailsButton } from "./CopyDetailsButton";
import { useVoiceChatProfile } from "./useVoiceChatProfile";
import { FirstVoice } from "./VoiceChatNotices";
import {
  HostedVoiceKeyDialog,
  VoiceChatModelPicker,
  VoiceChatVoicePicker,
} from "./VoiceChatPickers";
import {
  closeVoiceSetup,
  continueVoiceSetup,
  playVoiceSample,
  returnToVoiceSetup,
  setVoiceListening,
  stopVoiceChat,
} from "./voiceChatSession";
import {
  subscribeVoiceLevel,
  useVoiceChat,
  type VoiceChatTarget,
  voiceLevels,
} from "./voiceChatStore";

const STEP_LABELS = {
  basics: msg("How you talk"),
  access: msg("Access"),
  voice: msg("Your voice"),
} as const satisfies Record<VoiceSetupStep, unknown>;

const LISTENING = [
  {
    value: "always",
    title: msg("Say “Hey Praxis”"),
    description: msg("Hands-free. Talk until you say bye, and call again when you need more."),
  },
  {
    value: "toggle",
    title: msg("Press a button"),
    description: msg("Listens from one press to the next."),
  },
  {
    value: "hold",
    title: msg("Hold a button"),
    description: msg("Listens only while you hold it, so your voice need not be learned."),
  },
] as const satisfies ReadonlyArray<{
  readonly value: VoiceChatListening;
  readonly title: unknown;
  readonly description: unknown;
}>;

function Intro({ title, children }: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <div className="space-y-2" aria-live="polite">
      <h3 className="font-medium">{title}</h3>
      <DialogDescription>{children}</DialogDescription>
    </div>
  );
}

function Basics({ target, name }: { readonly target: VoiceChatTarget; readonly name: string }) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const { listening, voice } = useVoiceChat();
  const [keyFor, setKeyFor] = useState<CloudSpeechSynthesisProvider | null>(null);
  return (
    <div className="space-y-5 text-sm">
      <Intro title={gt`Talk out loud with ${{ name }}`}>
        <T>
          You get an answer at once, and real work goes to the chat. Nothing listens while voice
          mode is off. You can change all of this later.
        </T>
      </Intro>
      <div className="space-y-2">
        <p id={`${id}-listening`} className="font-medium">{gt`How talking starts`}</p>
        <RadioGroup
          aria-labelledby={`${id}-listening`}
          value={listening}
          onValueChange={(next) => setVoiceListening(next as VoiceChatListening)}
        >
          {LISTENING.map(({ value, title, description }) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2"
            >
              <Radio value={value} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block font-medium">{m(title)}</span>
                <span className="block text-xs text-muted-foreground">{m(description)}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <div className="flex h-6 items-center justify-between gap-2">
            <p className="font-medium">{gt`Voice`}</p>
            {voice === null ? null : (
              <Button size="xs" variant="ghost" onClick={playVoiceSample}>
                <Volume2Icon />
                <T context="play a sample of the chosen voice">Hear it</T>
              </Button>
            )}
          </div>
          <VoiceChatVoicePicker bot={target} onKeyNeeded={setKeyFor} />
          {voice === null ? <FirstVoice target={target} name={name} /> : null}
        </div>
        <div className="min-w-0 space-y-2">
          <p className="flex h-6 items-center font-medium">{gt`Model for talking`}</p>
          <VoiceChatModelPicker bot={target} triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME} />
          <p className="text-xs text-muted-foreground">
            <T>
              Runs on the subscription you type with. A small, fast one feels best; work uses the
              chat’s own model.
            </T>
          </p>
        </div>
      </div>
      {keyFor === null ? null : (
        <HostedVoiceKeyDialog bot={target} provider={keyFor} close={() => setKeyFor(null)} />
      )}
    </div>
  );
}

const readAccess = async () => {
  const inPlace = await window.desktopBridge?.voiceEars?.setup();
  return { microphone: inPlace?.microphone === true, macSound: inPlace?.macSound === true };
};

function Access({
  name,
  access,
}: {
  readonly name: string;
  readonly access: ReturnType<typeof usePermissionStatus<"microphone" | "macSound">>;
}) {
  const gt = useGT();
  const [asking, setAsking] = useState(false);
  const allow = (which: DesktopVoiceEarsAccess) => {
    setAsking(true);
    void window.desktopBridge?.voiceEars
      ?.allow(which)
      .catch((cause: unknown) => console.error("macOS could not be asked", cause))
      .finally(() => setAsking(false));
  };
  const icon = (Icon: typeof MicIcon) => (
    <Icon className="size-8 shrink-0 p-1 text-muted-foreground" aria-hidden="true" />
  );
  return (
    <div className="space-y-4 text-sm">
      <Intro title={gt`Let ${{ name }} hear you`}>
        <T>Allow both, then continue. No sound is kept, and none of it leaves this computer.</T>
      </Intro>
      <PermissionChecklist
        busy={asking}
        permissions={[
          {
            id: "microphone",
            icon: icon(MicIcon),
            title: gt`Microphone`,
            description: gt`Hear what you say.`,
            granted: access.status.microphone,
            onAllow: () => allow("microphone"),
          },
          {
            id: "macSound",
            icon: icon(Volume2Icon),
            title: gt`System audio`,
            description: gt`Tell your voice from a video or music, and turn them down while you talk.`,
            granted: access.status.macSound,
            onAllow: () => allow("mac-sound"),
          },
        ]}
      />
      {access.error === null ? null : (
        <p role="status" className="text-xs text-muted-foreground">
          {access.error}
        </p>
      )}
    </div>
  );
}

function Progress({
  label,
  text,
  share,
}: {
  readonly label: string;
  readonly text: string;
  /** From 0 to 1; absent while it is unknown. */
  readonly share?: number | undefined;
}) {
  const percent = share === undefined ? undefined : Math.round(share * 100);
  return (
    <div className="space-y-1.5">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 overflow-hidden rounded-full bg-muted forced-colors:border"
      >
        <div
          className="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
          style={{ width: `${percent ?? 0}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">{text}</p>
    </div>
  );
}

function isLearned(conversation: VoiceConversationState | null) {
  return !["starting", "fetching", "learning"].includes(conversation?.phase ?? "starting");
}

function YourVoice({
  name,
  conversation,
}: {
  readonly name: string;
  readonly conversation: VoiceConversationState | null;
}) {
  const gt = useGT();
  const { listening } = useVoiceChat();
  if (isLearned(conversation))
    return (
      <div className="space-y-4 text-sm">
        <Intro
          title={
            <span className="flex items-center gap-2">
              <CircleCheckIcon className="size-4 text-success" aria-hidden="true" />
              {gt`${{ name }} knows your voice`}
            </span>
          }
        >
          {listening !== "always"
            ? gt`Ask something out loud. Talk over the answer to interrupt it.`
            : name === PRAXIS_BOT.name
              ? gt`Say “Hey Praxis”, wait for “Yes?”, and talk until you say bye. Talk over the answer to interrupt it.`
              : gt`Say “Hey Praxis” to talk with ${{ name }}, wait for “Yes?”, and talk until you say bye. Talk over the answer to interrupt it.`}
        </Intro>
        <VoiceLevelLine
          subscribe={subscribeVoiceLevel}
          history={voiceLevels}
          fadeEdges="symmetric"
          className="h-8 w-full text-muted-foreground"
        />
      </div>
    );
  const percent = Math.round((conversation?.share ?? 0) * 100);
  return (
    <div className="space-y-4 text-sm">
      <Intro title={gt`Teach ${{ name }} your voice`}>
        {conversation?.phase === "learning" ? (
          <T>
            Read this out loud, or say anything you like, until the bar is full. It takes about 20
            seconds.
          </T>
        ) : (
          <T>So only you are answered, and not a video or the people around you.</T>
        )}
      </Intro>
      {conversation?.phase === "learning" ? (
        <>
          <blockquote className="rounded-lg border border-border/70 bg-card/60 p-4 text-base leading-relaxed">
            {gt`I am teaching this computer the sound of my voice. It should answer me, and not the television or the people next to me. On quiet mornings I make coffee, open the window, and plan what I want to build today.`}
          </blockquote>
          <VoiceLevelLine
            subscribe={subscribeVoiceLevel}
            history={voiceLevels}
            fadeEdges="symmetric"
            className="h-8 w-full"
          />
          <Progress
            label={gt`Learning your voice`}
            share={conversation.share}
            text={
              conversation.learningAgain
                ? gt`I heard more than one voice, so I started over. Keep talking, just you.`
                : gt`${{ percent }}% learned`
            }
          />
        </>
      ) : conversation?.phase === "fetching" && percent < 100 ? (
        <Progress
          label={gt`Download progress`}
          share={conversation.share}
          text={gt`Downloading what listening needs, once. ${{ percent }}%`}
        />
      ) : (
        <Progress label={gt`Getting ready`} text={gt`Getting ready…`} />
      )}
    </div>
  );
}

/** First use of voice mode, and whatever it lacks later: a permission, or the person's voice. */
export function VoiceSetupDialog() {
  const gt = useGT();
  const m = useMessages();
  const { target, listening, conversation, setup, ended } = useVoiceChat();
  const { name } = useVoiceChatProfile(target);
  const access = usePermissionStatus(
    readAccess,
    { microphone: false, macSound: false },
    setup === "access",
  );
  if (setup === null || target === null) return null;
  const steps = voiceSetupSteps(listening);
  const at = steps.indexOf(setup);
  const learned = setup === "voice" && ended === null && isLearned(conversation);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (learned) closeVoiceSetup();
        else stopVoiceChat();
      }}
    >
      <WizardPopup>
        <WizardHeader title={gt`Set up voice mode`}>
          <WizardSteps
            steps={steps.map((step) => m(STEP_LABELS[step]))}
            currentStep={learned ? steps.length : at}
            isStepDisabled={(index) => index > at}
            onStepChange={(index) => {
              const step = steps[index];
              if (step !== undefined && step !== setup) returnToVoiceSetup(step);
            }}
          />
        </WizardHeader>
        <WizardPanel>
          {setup === "basics" ? (
            <Basics target={target} name={name} />
          ) : setup === "access" ? (
            <Access name={name} access={access} />
          ) : ended === null ? (
            <YourVoice name={name} conversation={conversation} />
          ) : null}
          {ended === null ? null : (
            <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
              <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 wrap-anywhere">{m(ended.text)}</span>
              {ended.detail === undefined ? null : <CopyDetailsButton detail={ended.detail} />}
            </div>
          )}
        </WizardPanel>
        <WizardFooter>
          {learned ? (
            <Button onClick={closeVoiceSetup}>
              <T>Done</T>
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => stopVoiceChat()}>
                <T>Cancel</T>
              </Button>
              {setup === "basics" ? (
                <Button onClick={() => void continueVoiceSetup()}>
                  <T>Continue</T>
                </Button>
              ) : setup === "access" ? (
                <PermissionContinueButton
                  ready={access.isReady(["microphone", "macSound"])}
                  onClick={() => void continueVoiceSetup()}
                />
              ) : ended === null ? null : (
                <Button onClick={() => void continueVoiceSetup()}>
                  <T>Try again</T>
                </Button>
              )}
            </>
          )}
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
