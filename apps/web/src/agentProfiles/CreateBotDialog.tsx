import { BotModelField } from "./BotModelField";
import { type DraftId, useComposerDraftStore } from "../composerDraftStore";
import { requestConfirmDialog } from "../confirmDialog";
import { departBot } from "./botFlights";
import {
  BOT_STARTERS,
  starterDraft,
  sameBotLook,
  type BotStarter,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_ROLE_MAX_CHARS,
  type BotRoleDraft,
  botCreation,
  BOT_RESPONSIBILITY_MAX_CHARS,
  EMPTY_BOT_ROLE_DRAFT,
  sameBotRoleDraft,
} from "@t3tools/client-runtime/state/bot-conversations";
import {
  AGENT_PROFILE_NAME_MAX_LENGTH,
  type AgentProfileSummary,
  type BotAppearance,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, MessageCircleIcon, PaletteIcon, PlusIcon, PlayIcon } from "lucide-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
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
import { useProjects } from "../state/entities";
import { useAgentProfiles } from "./useAgentProfiles";
import { type BotCharacterHandle } from "./BotCharacter";
import { portraitSource } from "./BotAvatar";
import { BotStage } from "./BotStage";
import { CharacterGrid, Customize, useCanCreateBot } from "./BotStudio";
import { useBotPickerStore } from "./botPickerStore";
import { useBotDirectMessage } from "./useBotDirectMessage";

interface Request {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly starter?: BotStarter | undefined;
  readonly returnTarget?: string;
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
    <Button
      size="sm"
      variant="outline"
      onClick={() => openCreateBot({ environmentId, projectId: null })}
    >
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
  const { environmentId, starter, returnTarget } = request;
  const allowed = useCanCreateBot(environmentId);
  const { create, update, error, profiles } = useAgentProfiles(environmentId);
  const message = useBotDirectMessage();
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && p.archivedAt == null,
  );
  const [projectId, setProjectId] = useState(request.projectId);
  const [chatId, setChatId] = useState(request.projectId ?? projects[0]?.id ?? null);
  const chatProjectId = request.legacy ? null : (projectId ?? chatId);
  const initial: BotRoleDraft = starter
    ? starterDraft(starter, m)
    : { ...EMPTY_BOT_ROLE_DRAFT, name: request.legacy?.name ?? "" };
  const [preset, setPreset] = useState<string>(starter?.name ?? "");
  const [edits, setEdits] = useState<
    Record<string, { draft: typeof initial; look: BotAppearance }>
  >({});
  const [draft, setDraft] = useState(initial);
  const [look, setLook] = useState<BotAppearance>(starter?.look ?? BOT_STARTERS[0].look);
  const [customizing, setCustomizing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<AgentProfileSummary | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const stage = useRef<BotCharacterHandle>(null);
  const creation = botCreation({
    draft,
    projectId,
    projects,
    profiles,
    created,
    fromStarter: preset !== "",
  });
  const { name, role, duplicate } = creation;
  const valid = allowed && creation.valid;
  const dismiss = async () => {
    if (busy) return;
    const changed =
      projectId !== request.projectId ||
      Object.entries({ ...edits, [preset]: { draft, look } }).some(([key, value]) => {
        const item = BOT_STARTERS.find((s) => s.name === key);
        return (
          !sameBotRoleDraft(
            value.draft,
            item
              ? starterDraft(item, m)
              : { ...EMPTY_BOT_ROLE_DRAFT, name: request.legacy?.name ?? "" },
          ) || !sameBotLook(value.look, item?.look ?? BOT_STARTERS[0].look)
        );
      });
    if (
      !created &&
      changed &&
      !(await requestConfirmDialog(gt`Discard this bot draft?`, { variant: "destructive" }))
    )
      return;
    close();
  };
  const choose = (next: BotAppearance) => {
    setLook(next);
    requestAnimationFrame(() => stage.current?.play());
  };
  const switchPreset = (next: string) => {
    if (next === preset) return;
    const item = BOT_STARTERS.find((s) => s.name === next);
    setEdits({ ...edits, [preset]: { draft, look } });
    setPreset(next);
    setDraft({
      ...(edits[next]?.draft ??
        (item
          ? starterDraft(item, m)
          : { ...EMPTY_BOT_ROLE_DRAFT, name: request.legacy?.name ?? "" })),
      modelPreference: draft.modelPreference ?? null,
    });
    choose(edits[next]?.look ?? item?.look ?? BOT_STARTERS[0].look);
  };
  const [chatAfterSave, setChatAfterSave] = useState(false);
  const save = async (chat: boolean) => {
    if (!valid || busy) return;
    setBusy(true);
    setChatAfterSave(chat);
    const bot = created ?? (await create(creation.profile));
    if (!bot) {
      setBusy(false);
      return;
    }
    // The profile already exists if only the second write failed. A retry must never clone it.
    setCreated(bot);
    if (request.legacy)
      useComposerDraftStore
        .getState()
        .setDraftBot(request.legacy.draftId, { agentProfileId: bot.id });
    const styled = await update({ profileId: bot.id, appearance: look });
    setBusy(false);
    if (!styled) return;
    if (chat && chatProjectId) departBot(styled.id, stage.current?.element() ?? null);
    close();
    if (chat && chatProjectId) {
      await message(styled, scopeProjectRef(environmentId, chatProjectId));
    } else if (returnTarget && (!projectId || projectId === request.projectId)) {
      useBotPickerStore.getState().show({ target: returnTarget, profileId: styled.id });
    } else {
      toastManager.add({ type: "success", title: gt`${{ name }} is ready` });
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
        className="max-w-3xl"
        initialFocus={(type) => (type === "touch" ? true : (nameInput.current ?? true))}
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pe-8">
            <DialogTitle>
              <T>Create bot</T>
            </DialogTitle>
            <Select<string>
              value={preset}
              disabled={busy || !!created}
              onValueChange={(value) => switchPreset(value ?? "")}
              items={[
                { value: "", label: gt`Custom` },
                ...BOT_STARTERS.map((item) => ({ value: item.name, label: item.name })),
              ]}
            >
              <div className="max-w-36">
                <SelectTrigger variant="ghost" size="sm" aria-label={gt`Explore bots`}>
                  <SelectValue />
                </SelectTrigger>
              </div>
              <SelectPopup>
                <SelectItem value="">
                  <PlusIcon className="size-4" />
                  <T>Custom</T>
                </SelectItem>
                {BOT_STARTERS.map((item) => (
                  <SelectItem key={item.name} value={item.name}>
                    <img alt="" className="size-6" src={portraitSource(item.look)} />
                    {item.name} · {m(item.role)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </DialogHeader>
        <DialogPanel>
          <div
            className="grid min-w-0 items-start gap-4 text-sm sm:grid-cols-[minmax(0,4fr)_minmax(0,5fr)] sm:gap-6"
            inert={busy}
          >
            <div className="grid min-w-0 content-start gap-2 sm:gap-3">
              <div className="relative">
                <BotStage
                  ref={stage}
                  look={look}
                  name={name || look.character}
                  compact
                  identity="create-bot"
                />
                {name ? (
                  <div className="pointer-events-none absolute inset-x-2 bottom-1.5 flex justify-center">
                    <span className="flex max-w-full items-baseline gap-1.5 rounded-full bg-background/85 px-3 py-0.5 text-xs shadow-sm backdrop-blur">
                      <strong className="truncate">{name}</strong>
                      {role ? <span className="truncate text-muted-foreground">{role}</span> : null}
                    </span>
                  </div>
                ) : null}
              </div>
              <CharacterGrid look={look} choose={choose} />
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-pressed={customizing}
                  onClick={() => setCustomizing(!customizing)}
                >
                  {customizing ? (
                    <>
                      <ArrowLeftIcon />
                      <T>Back</T>
                    </>
                  ) : (
                    <>
                      <PaletteIcon />
                      <T>Customize</T>
                    </>
                  )}
                </Button>
                <Button variant="ghost-muted" size="sm" onClick={() => stage.current?.play()}>
                  <PlayIcon />
                  <T context="play an animation">Play</T>
                </Button>
              </div>
            </div>
            <div className="grid min-w-0 content-start gap-4">
              {customizing ? (
                <Customize look={look} choose={choose} hideCharacters />
              ) : (
                <form
                  id="bot-create"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(chatAfterSave && created !== null);
                  }}
                >
                  <fieldset className="grid min-w-0 gap-3 sm:gap-4" disabled={!!created}>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="new-bot-name">
                          <T>Name</T>
                        </Label>
                        <Input
                          ref={nameInput}
                          id="new-bot-name"
                          placeholder={gt`Nova`}
                          required
                          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
                          value={draft.name}
                          aria-invalid={duplicate}
                          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        />
                        {duplicate ? (
                          <p role="alert" className="text-xs text-destructive">
                            <T>Choose a different name.</T>
                          </p>
                        ) : null}
                      </div>
                      <div className="grid min-w-0 content-start gap-1.5">
                        <Label htmlFor="new-bot-role">
                          <T>Role</T>
                        </Label>
                        <Input
                          id="new-bot-role"
                          required
                          maxLength={BOT_ROLE_MAX_CHARS}
                          placeholder={gt`Reviewer`}
                          value={draft.role}
                          onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="new-bot-job">
                        <T>Ongoing responsibility</T>
                      </Label>
                      <Textarea
                        id="new-bot-job"
                        required
                        rows={3}
                        maxLength={BOT_RESPONSIBILITY_MAX_CHARS}
                        placeholder={gt`Looks for edge cases and missing tests.`}
                        value={draft.instructions}
                        onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        <T>This guides every new chat. Give it a task when you’re ready.</T>
                      </p>
                    </div>
                    <div className="grid min-w-0 gap-1.5">
                      <Label htmlFor="new-bot-project">
                        <T>Project</T>
                      </Label>
                      <Select<ProjectId | "">
                        value={projectId ?? ""}
                        disabled={!!created || !!request.legacy}
                        onValueChange={(value) => setProjectId(value || null)}
                        items={[
                          { value: "", label: gt`All projects` },
                          ...projects.map((p) => ({ value: p.id, label: p.title })),
                        ]}
                      >
                        <SelectTrigger id="new-bot-project">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="">
                            <T>All projects</T>
                          </SelectItem>
                          {projects.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.title}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                    <BotModelField
                      environmentId={environmentId}
                      projectId={projectId}
                      value={draft.modelPreference}
                      onChange={(modelPreference) => setDraft({ ...draft, modelPreference })}
                      disabled={!!created || busy}
                    />
                    {!projectId && projects.length > 0 ? (
                      <div className="grid min-w-0 gap-1.5">
                        <Label htmlFor="new-bot-chat">
                          <T>Chat in</T>
                        </Label>
                        <Select<ProjectId>
                          value={chatId}
                          disabled={!!created}
                          onValueChange={(value) => setChatId(value)}
                          items={projects.map((p) => ({ value: p.id, label: p.title }))}
                        >
                          <SelectTrigger id="new-bot-chat">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectPopup>
                            {projects.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.title}
                              </SelectItem>
                            ))}
                          </SelectPopup>
                        </Select>
                      </div>
                    ) : null}
                  </fieldset>
                </form>
              )}
              {error || !allowed ? (
                <p role="alert" className="text-sm text-destructive">
                  {created ? <T>Couldn’t save the look. Edit the bot to try again.</T> : null}{" "}
                  {error ?? gt`You don’t have permission to create bots.`}
                </p>
              ) : null}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:justify-end">
          <Button
            variant="ghost"
            className="max-sm:hidden sm:me-auto"
            disabled={busy}
            onClick={() => void dismiss()}
          >
            {created ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          {customizing ? (
            <Button onClick={() => setCustomizing(false)}>
              <T>Done</T>
            </Button>
          ) : (
            <>
              <Button
                variant={chatProjectId ? "outline" : "default"}
                type="submit"
                form="bot-create"
                disabled={!valid || busy}
              >
                {created ? <T>Retry</T> : <T>Create bot</T>}
              </Button>
              {chatProjectId && !created ? (
                <Button disabled={!valid || busy} onClick={() => void save(true)}>
                  <MessageCircleIcon />
                  <T>Create and chat</T>
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
