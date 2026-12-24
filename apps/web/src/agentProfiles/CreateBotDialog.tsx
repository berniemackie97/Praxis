import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  BOT_STARTERS,
  type BotLook,
  type BotStarter,
} from "@t3tools/client-runtime/state/bot-appearance";
import { botLearningPromise } from "@t3tools/client-runtime/state/bot-mind";
import {
  BOT_BRIEF_EXAMPLES,
  BOT_MEETING_SLOW_MS,
  botMeeting,
  type BotMeetingDraft,
  isBotMeetingChanged,
  meetBot,
  newBotMeeting,
} from "@t3tools/client-runtime/state/bot-meeting";
import {
  AGENT_PROFILE_BRIEF_MAX_LENGTH,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { MessageCircleIcon, PlusIcon } from "lucide-react";
import { useContext, useRef, useState } from "react";
import { create } from "zustand";
import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel } from "../components/ui/collapsible";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { requestConfirmDialog } from "../confirmDialog";
import { useOpenBotChat } from "../hooks/useOpenBotChat";
import { agentProfileAtoms } from "../state/agentProfiles";
import { useProjects } from "../state/entities";
import { projectEnvironment } from "../state/projects";
import { BotPortrait } from "./BotPicture";
import { type BotCharacterHandle } from "./BotCharacter";
import { BotModelField, useBotProviderName } from "./BotModelField";
import { BotStage } from "./BotStage";
import { LearningSwitch } from "./BotMind";
import { CharacterGrid, Customize, useCanCreateBot } from "./BotStudio";
import { MoreTrigger } from "./MoreTrigger";

interface Request {
  readonly environmentId: EnvironmentId;
  readonly starter?: BotStarter | undefined;
  /** An old draft that names a bot nobody created. The new bot joins that draft. */
  readonly legacy?: { readonly draftId: DraftId; readonly name: string };
}

const useCreation = create<{ request: Request | null }>(() => ({ request: null }));
export function openCreateBot(request: Request) {
  useCreation.setState({ request });
}

export function CreateBotButton({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useCanCreateBot(environmentId);
  if (!allowed) return null;
  return (
    <Button size="sm" variant="outline" onClick={() => openCreateBot({ environmentId })}>
      <PlusIcon />
      <T>Create bot</T>
    </Button>
  );
}

export function CreateBotDialogHost() {
  const request = useCreation((s) => s.request);
  if (!request) return null;
  // A save that outlives its closed window must not close the editor opened after it.
  const close = () =>
    useCreation.setState((state) => (state.request === request ? { request: null } : state));
  return (
    <DialogWindow onWindowClosed={close}>
      <CreateBotDialog request={request} close={close} />
    </DialogWindow>
  );
}

function CreateBotDialog({
  request,
  close,
}: {
  readonly request: Request;
  readonly close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const { environmentId, legacy } = request;
  const allowed = useCanCreateBot(environmentId);
  const profiles = agentProfileSummariesOf(useAtomValue(agentProfileAtoms.profiles(environmentId)));
  const openChat = useOpenBotChat();
  const projects = useProjects().filter(
    (p) =>
      p.environmentId === environmentId &&
      p.archivedAt == null &&
      p.kind !== "personal" &&
      !p.isScratch,
  );
  const [initial] = useState(() => newBotMeeting(request.starter ?? null, m, legacy?.name));
  const [draft, setDraft] = useState(initial);
  const [more, setMore] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [progress, setProgress] = useState<"idle" | "busy" | "slow">("idle");
  const busy = progress !== "idle";
  const [problem, setProblem] = useState<"name" | { readonly message: string } | null>(null);
  const edit = (patch: Partial<BotMeetingDraft>) => {
    setDraft({ ...draft, ...patch });
    setProblem(null);
  };
  const form = useRef<HTMLFormElement>(null);
  const briefInput = useRef<HTMLTextAreaElement>(null);
  const meeting = botMeeting({ draft, profiles, projects, resolve: m });
  const nameTaken = meeting.nameTaken || problem === "name";
  const provider = useBotProviderName(environmentId, draft.projectId, draft.modelPreference);

  const dismiss = async () => {
    if (busy) return;
    if (
      isBotMeetingChanged(draft, initial) &&
      !(await requestConfirmDialog(gt`Discard this bot draft?`, { variant: "destructive" }))
    )
      return;
    close();
  };
  const meet = async () => {
    if (!allowed || !meeting.valid || busy) return;
    setProblem(null);
    setProgress("busy");
    const slow = setTimeout(() => setProgress("slow"), BOT_MEETING_SLOW_MS);
    const stop = (reason: typeof problem) => {
      clearTimeout(slow);
      setProgress("idle");
      setProblem(reason);
    };
    const result = await meetBot(
      registry,
      { meet: agentProfileAtoms.meet, openScratch: projectEnvironment.openScratch },
      { environmentId, meeting, opensChat: legacy === undefined },
    );
    if ("problem" in result) {
      const { problem } = result;
      if (problem.reason === "name-taken") {
        setMore(true);
        return stop("name");
      }
      return stop({
        message:
          problem.reason === "no-chat"
            ? gt`Couldn’t open the chat. Try again.`
            : (thrownErrorMessage(problem.error, m) ?? gt`Could not create the bot.`),
      });
    }
    clearTimeout(slow);
    close();
    const { bot, chatProjectId } = result;
    if (legacy) {
      useComposerDraftStore.getState().setDraftBot(legacy.draftId, { agentProfileId: bot.id });
      toastManager.add({ type: "success", title: gt`${{ name: bot.name }} is ready` });
    } else if (chatProjectId !== null) {
      await openChat(bot, scopeProjectRef(environmentId, chatProjectId));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void dismiss();
      }}
    >
      <DialogPopup
        className={customizing ? "max-w-xl" : "max-w-lg"}
        initialFocus={() => briefInput.current ?? true}
      >
        <DialogHeader>
          <DialogTitle>
            {customizing ? <T>Choose a look</T> : <T>Who would you like to talk to?</T>}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {customizing ? (
            <LookPicker draft={draft} onChoose={(look) => edit({ look })} />
          ) : (
            <form
              ref={form}
              id="bot-create"
              className="grid min-w-0 gap-3 text-sm"
              inert={busy}
              onSubmit={(event) => {
                event.preventDefault();
                void meet();
              }}
            >
              <Textarea
                ref={briefInput}
                aria-label={gt`Who would you like to talk to?`}
                rows={3}
                maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
                placeholder={gt`Describe them in a sentence`}
                value={draft.brief}
                onChange={(event) => edit({ brief: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
                    return;
                  }
                  event.preventDefault();
                  form.current?.requestSubmit();
                }}
              />
              {draft.brief === "" ? (
                <div className="flex flex-wrap gap-1.5">
                  {BOT_BRIEF_EXAMPLES.map((example) => (
                    <Button
                      key={m(example)}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        edit({ brief: m(example) });
                        briefInput.current?.focus();
                      }}
                    >
                      {m(example)}
                    </Button>
                  ))}
                </div>
              ) : null}
              <LearningSwitch
                checked={draft.learnsFromChats}
                disabled={busy}
                onChange={(learnsFromChats) => edit({ learnsFromChats })}
                promise={botLearningPromise({ name: draft.name.trim(), provider }, m)}
              />
              <Collapsible open={more} onOpenChange={setMore}>
                <MoreTrigger />
                <CollapsiblePanel>
                  <div className="grid gap-4 pt-3">
                    <div className="grid items-start gap-3 sm:grid-cols-2">
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="new-bot-name">
                          <T>Name</T>
                        </Label>
                        <Input
                          id="new-bot-name"
                          placeholder={gt`Picked for you`}
                          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
                          value={draft.name}
                          aria-invalid={nameTaken}
                          onChange={(event) => edit({ name: event.target.value })}
                        />
                        {nameTaken ? (
                          <p role="alert" className="text-xs text-destructive">
                            <T>You already have a bot with this name.</T>
                          </p>
                        ) : null}
                      </div>
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="new-bot-look">
                          <T>Look</T>
                        </Label>
                        <Button
                          id="new-bot-look"
                          type="button"
                          variant="outline"
                          className="justify-start"
                          onClick={() => setCustomizing(true)}
                        >
                          {draft.look === null ? (
                            <T>Picked for you</T>
                          ) : (
                            <>
                              <BotPortrait look={draft.look} className="size-5" />
                              {draft.look.character}
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                    <BotModelField
                      environmentId={environmentId}
                      projectId={draft.projectId}
                      value={draft.modelPreference}
                      onChange={(modelPreference) => edit({ modelPreference })}
                      disabled={busy}
                    />
                    {projects.length > 0 && !legacy ? (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <ProjectSelect
                          id="new-bot-project"
                          label={gt`Project`}
                          none={gt`All projects`}
                          projects={projects}
                          value={draft.projectId}
                          onChange={(projectId) => edit({ projectId })}
                        />
                        {draft.projectId === null ? (
                          <ProjectSelect
                            id="new-bot-chat"
                            label={gt`Chat in`}
                            none={gt`No project`}
                            projects={projects}
                            value={meeting.chatProjectId}
                            onChange={(id) => edit({ chatProjectId: id })}
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </CollapsiblePanel>
              </Collapsible>
              {!allowed || (problem !== null && problem !== "name") ? (
                <p role="alert" className="text-destructive">
                  {allowed && problem !== null && problem !== "name"
                    ? problem.message
                    : gt`You don’t have permission to create bots.`}
                </p>
              ) : null}
            </form>
          )}
        </DialogPanel>
        <DialogFooter>
          {customizing ? (
            <>
              <Button
                variant="ghost"
                className="sm:me-auto"
                onClick={() => {
                  edit({ look: null });
                  setCustomizing(false);
                }}
              >
                <T>Pick for me</T>
              </Button>
              <Button onClick={() => setCustomizing(false)}>
                <T>Done</T>
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              form="bot-create"
              disabled={!allowed || !meeting.valid || busy}
              aria-live="polite"
            >
              <MessageCircleIcon />
              {progress === "slow" ? (
                <T>Meeting your bot…</T>
              ) : legacy ? (
                <T>Create bot</T>
              ) : (
                <T>Start chatting</T>
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function LookPicker({
  draft,
  onChoose,
}: {
  readonly draft: BotMeetingDraft;
  readonly onChoose: (look: BotLook) => void;
}) {
  const stage = useRef<BotCharacterHandle>(null);
  const look = draft.look ?? BOT_STARTERS[0].look;
  const choose = (next: BotLook) => {
    onChoose(next);
    requestAnimationFrame(() => stage.current?.play());
  };
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <BotStage
        ref={stage}
        look={look}
        name={draft.name.trim() || look.character}
        compact
        identity="create-bot"
      />
      <CharacterGrid look={look} choose={choose} />
      <Customize look={look} choose={choose} />
    </div>
  );
}

function ProjectSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly none: string;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly value: ProjectId | null;
  readonly onChange: (projectId: ProjectId | null) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select<ProjectId | "">
        value={props.value ?? ""}
        onValueChange={(value) => props.onChange(value || null)}
        items={[
          { value: "", label: props.none },
          ...props.projects.map((p) => ({ value: p.id, label: p.title })),
        ]}
      >
        <SelectTrigger id={props.id}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value="">{props.none}</SelectItem>
          {props.projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.title}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
