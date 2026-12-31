import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  botAppearance,
  BOT_STARTERS,
  type BotStarter,
  botCharacterPreview,
  botLookBrief,
  botLookIdeas,
  botLookInput,
  type BotLook,
  botLookSummary,
  botPicture,
  botTint,
  botWears,
  parseBotLook,
  sameBotLook,
  toggleBotLookGesture,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_ROLE_MAX_CHARS,
  botRoleDraftOf,
  botRoleInput,
  isBotRoleReady,
  sameBotRoleDraft,
  type BotRoleDraft,
} from "@t3tools/client-runtime/state/bot-conversations";
import { botLimitNote, readBotLimit } from "@t3tools/client-runtime/state/bot-spending";
import {
  AGENT_PROFILE_BRIEF_MAX_LENGTH,
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_ACCESSORIES,
  BOT_GESTURES,
  type AgentProfileSummary,
  type AgentProfilesUpdateInput,
} from "@t3tools/contracts/agentProfile";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState, type ReactNode } from "react";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  PaletteIcon,
  PencilIcon,
  PlayIcon,
  RefreshCwIcon,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { runtimeModeConfig, runtimeModeOptions } from "../components/chat/runtimeModeConfig";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../state/agentProfiles";
import { BotPortrait } from "./BotPicture";
import { type BotCharacterHandle } from "./BotCharacter";
import { BotMindButton } from "./BotMind";
import { BotSpendNotice } from "./BotSpendNotice";
import { BotStage } from "./BotStage";
import { MoreTrigger } from "./MoreTrigger";
import { useAgentProfiles } from "./useAgentProfiles";
import { BotModelField } from "./BotModelField";
import { CustomLooks, DesignRequest } from "./CustomLooks";

interface StudioProps {
  readonly profile: AgentProfileSummary;
  readonly environmentId: EnvironmentId;
  /** Where the bot can be asked to design its own look; without one it is not offered. */
  readonly projectId?: ProjectId | null;
  /** Closes whatever opened the studio when it starts a thread. */
  readonly onLeave?: () => void;
}

export function BotStudio({
  trigger = "look",
  onEdit,
  ...props
}: StudioProps & {
  readonly trigger?: "look" | "edit";
  readonly onEdit?: (profile: AgentProfileSummary, initial: BotRoleDraft | null) => void;
}) {
  const gt = useGT();
  const { profile, environmentId } = props;
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const { get, error } = useAgentProfiles(trigger === "edit" ? environmentId : null);
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState<BotRoleDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const editRole = async (button: HTMLButtonElement) => {
    setLoading(true);
    const full = await get(profile.id);
    setLoading(false);
    if (!full || !button.isConnected) return;
    if (onEdit) return onEdit(profile, botRoleDraftOf(full));
    setInitial(botRoleDraftOf(full));
    setOpen(true);
  };
  if (!allowed) return null;
  return (
    <>
      {trigger === "edit" ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Edit ${{ name: profile.name }}`}
          disabled={loading}
          title={error ?? gt`Edit ${{ name: profile.name }}`}
          onClick={(event) => void editRole(event.currentTarget)}
        >
          <PencilIcon />
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Appearance of ${{ name: profile.name }}`}
          title={gt`Appearance`}
          onClick={() => (onEdit ? onEdit(profile, null) : setOpen(true))}
        >
          <PaletteIcon />
        </Button>
      )}
      {open ? <BotStudioEditor {...props} initial={initial} close={() => setOpen(false)} /> : null}
    </>
  );
}

type Tab = "customize" | "design" | "role";

export function BotStudioEditor({
  profile,
  environmentId,
  projectId,
  onLeave,
  initial,
  close,
}: StudioProps & { readonly initial: BotRoleDraft | null; readonly close: () => void }) {
  const gt = useGT();
  const { get, update, error } = useAgentProfiles(environmentId);
  const stage = useRef<BotCharacterHandle>(null);
  const current = botAppearance(profile);
  const [look, setLook] = useState(current);
  const [comparing, setComparing] = useState(false);
  const [tab, setTab] = useState<Tab>(initial ? "role" : "customize");
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const lookChanged = !sameBotLook(look, current);
  const roleChanged = draft !== null && saved !== null && !sameBotRoleDraft(draft, saved);

  const choose = (next: BotLook, reaction?: BotReaction) => {
    setComparing(false);
    setLook(next);
    requestAnimationFrame(() => stage.current?.play(reaction));
  };
  const openTab = async (next: Tab) => {
    setTab(next);
    if (next !== "role" || draft !== null) return;
    const full = await get(profile.id);
    if (full === undefined) return;
    setSaved(botRoleDraftOf(full));
    setDraft(botRoleDraftOf(full));
  };
  const save = async () => {
    const input: AgentProfilesUpdateInput = {
      profileId: profile.id,
      ...(lookChanged ? botLookInput(look) : {}),
      ...(roleChanged ? botRoleInput(draft, saved) : {}),
    };
    setBusy(true);
    const done = await update(input);
    setBusy(false);
    if (!done) return;
    close();
    if (!lookChanged) return;
    const previous = botLookInput(profile.appearance ?? null);
    toastManager.add({
      type: "success",
      title: gt`${{ name: profile.name }} has a new look`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => void update({ profileId: profile.id, ...previous }),
      },
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogPopup className="max-w-3xl" initialFocus={false}>
        <DialogHeader>
          <DialogTitle>{gt`Edit ${{ name: profile.name }}`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm sm:grid-cols-[17rem_minmax(0,1fr)] sm:gap-6">
            <div className="sticky top-0 z-10 grid content-start gap-2 self-start bg-background pb-1 sm:static sm:bg-transparent">
              <BotStage ref={stage} tall look={comparing ? current : look} name={profile.name} />
              <div className="flex items-center gap-1 text-xs">
                <CompareButton
                  look={current}
                  pressed={comparing}
                  onClick={() => setComparing(true)}
                >
                  <T context="the look a bot has now, next to a preview of a new one">Current</T>
                </CompareButton>
                <ArrowRightIcon aria-hidden className="size-3 text-muted-foreground" />
                <CompareButton look={look} pressed={!comparing} onClick={() => setComparing(false)}>
                  <T>Preview</T>
                </CompareButton>
                <Button
                  size="compact"
                  variant="ghost-muted"
                  className="ms-auto"
                  onClick={() => stage.current?.play()}
                >
                  <PlayIcon />
                  <T context="play an animation">Play</T>
                </Button>
              </div>
            </div>
            <div className="grid min-w-0 content-start gap-4">
              <BotSpendNotice
                bot={{ profileId: profile.id, name: profile.name }}
                environmentId={environmentId}
              />
              <ToggleGroup
                aria-label={gt`What to edit`}
                className="w-full"
                value={[tab]}
                onValueChange={([next]) => {
                  if (next !== undefined) void openTab(next as Tab);
                }}
              >
                <Toggle value="customize" className="flex-1">
                  <T>Customize</T>
                </Toggle>
                <Toggle value="design" className="min-w-0 flex-2">
                  <PaletteIcon />
                  <span className="truncate">{gt`Design with ${{ name: profile.name }}`}</span>
                </Toggle>
                <Toggle value="role" className="flex-1">
                  <T>Role</T>
                </Toggle>
              </ToggleGroup>
              {tab === "customize" ? (
                <>
                  <CharacterGrid look={look} choose={choose} />
                  <CustomLooks
                    environmentId={environmentId}
                    look={look}
                    choose={choose}
                    change={setLook}
                  />
                  {botPicture(look) === null ? (
                    <Customize look={look} choose={choose} />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      <T>This character is a picture, with its own colors and reactions.</T>
                    </p>
                  )}
                </>
              ) : tab === "design" ? (
                <Design
                  profile={profile}
                  environmentId={environmentId}
                  projectId={projectId ?? null}
                  current={current}
                  look={look}
                  choose={choose}
                  leave={() => {
                    close();
                    onLeave?.();
                  }}
                />
              ) : draft === null ? (
                <p className="py-6 text-center text-muted-foreground">
                  {error === null ? <T>Loading…</T> : null}
                </p>
              ) : (
                <div className="grid min-w-0 content-start gap-4">
                  <Role draft={draft} change={(patch) => setDraft({ ...draft, ...patch })}>
                    <BotModelField
                      environmentId={environmentId}
                      projectId={projectId ?? profile.projectIds[0] ?? null}
                      value={draft.modelPreference}
                      onChange={(modelPreference) => setDraft({ ...draft, modelPreference })}
                      disabled={busy}
                    />
                  </Role>
                  <BotMindButton
                    environmentId={environmentId}
                    profileId={profile.id}
                    name={profile.name}
                  />
                </div>
              )}
              {error ? (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          {lookChanged ? (
            <Button
              variant="ghost"
              className="sm:me-auto"
              disabled={busy}
              onClick={() => choose(current)}
            >
              <T>Reset look</T>
            </Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={
              busy || (!lookChanged && !roleChanged) || (roleChanged && !isBotRoleReady(draft))
            }
            onClick={() => void save()}
          >
            {roleChanged || tab === "role" ? <T>Save changes</T> : <T>Apply look</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function CompareButton(props: {
  readonly look: BotLook;
  readonly pressed: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.pressed}
      className="flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-muted-foreground -outline-offset-2 hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
      onClick={props.onClick}
    >
      <BotPortrait look={props.look} className="size-5" />
      {props.children}
    </button>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 flex w-full justify-between gap-3 text-xs">
        <span className="font-medium">{props.label}</span>
        <span className="truncate text-muted-foreground">{props.value}</span>
      </legend>
      {props.children}
    </fieldset>
  );
}

export function CharacterGrid({
  look,
  choose,
}: {
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
}) {
  const gt = useGT();
  const wearsCharacter = botWears(look, "character");
  return (
    <Field label={gt`Character`} value={wearsCharacter ? gt`Custom` : look.character}>
      <div className="flex min-w-0 gap-1 overflow-x-auto sm:grid sm:grid-cols-6">
        {BOT_CHARACTERS.map((character) => (
          <button
            type="button"
            key={character}
            aria-label={character}
            aria-pressed={look.character === character && !wearsCharacter}
            className="grid aspect-square shrink-0 max-sm:size-12 cursor-pointer place-items-center rounded-xl bg-muted/40 transition-colors -outline-offset-2 hover:bg-accent aria-pressed:bg-accent aria-pressed:inset-ring-2 aria-pressed:inset-ring-primary"
            onClick={() => choose(botCharacterPreview(look, character))}
          >
            <BotPortrait className="w-4/5 max-w-12" look={botCharacterPreview(look, character)} />
          </button>
        ))}
      </div>
    </Field>
  );
}

export function Customize({
  look,
  choose,
}: {
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
}) {
  const gt = useGT();
  const wearsReaction = botWears(look, "tap");
  return (
    <>
      <Field label={gt`Color`} value={look.color}>
        <div className="flex items-center justify-between">
          {BOT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              aria-pressed={look.color === color}
              className="grid size-9 cursor-pointer place-items-center rounded-full"
              onClick={() => choose({ ...look, color })}
            >
              <span
                className="grid size-6 place-items-center rounded-full border border-black/10 text-black"
                style={{ backgroundColor: botTint(color) }}
              >
                {look.color === color ? <CheckIcon className="size-4" /> : null}
              </span>
            </button>
          ))}
        </div>
      </Field>
      <Field label={gt`Accessory`} value={look.accessory}>
        <ToggleGroup
          aria-label={gt`Accessory`}
          className="w-full"
          value={[look.accessory]}
          onValueChange={([value]) => {
            const accessory = BOT_ACCESSORIES.find((name) => name === value);
            if (accessory !== undefined) choose({ ...look, accessory });
          }}
        >
          {BOT_ACCESSORIES.map((accessory) => (
            <Toggle key={accessory} value={accessory} className="flex-1">
              {accessory}
            </Toggle>
          ))}
        </ToggleGroup>
      </Field>
      <Field
        label={gt`Reaction, up to three in order`}
        value={wearsReaction ? gt`Custom` : look.gesture.join(" + ")}
      >
        <div className="grid grid-cols-3 gap-1">
          {BOT_GESTURES.map((gesture) => {
            const order = wearsReaction ? -1 : look.gesture.indexOf(gesture);
            return (
              <Button
                key={gesture}
                size="sm"
                variant={order === -1 ? "outline" : "secondary"}
                aria-pressed={order !== -1}
                onClick={() => choose(toggleBotLookGesture(look, gesture))}
              >
                {gesture}
                {order === -1 || look.gesture.length === 1 ? null : (
                  <span className="text-2xs text-muted-foreground tabular-nums">{order + 1}</span>
                )}
              </Button>
            );
          })}
        </div>
      </Field>
    </>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly current: BotLook;
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
  readonly leave: () => void;
}) {
  const { profile, projectId, current, look, choose } = props;
  const gt = useGT();
  const m = useMessages();
  const start = useNewThreadHandler();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [round, setRound] = useState(0);
  const [recipe, setRecipe] = useState("");
  const [invalid, setInvalid] = useState(false);
  return (
    <>
      {projectId === null ? null : (
        <DesignRequest
          name={profile.name}
          ask={(prompt) => {
            props.leave();
            void start(scopeProjectRef(props.environmentId, projectId), {
              bot: { profileId: profile.id },
              prompt,
            });
          }}
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">
          <T>Ready-made looks</T>
        </span>
        <Button size="compact" variant="ghost-muted" onClick={() => setRound(round + 1)}>
          <RefreshCwIcon />
          <T>More</T>
        </Button>
      </div>
      <div className="grid gap-1">
        {botLookIdeas(current, round).map((idea) => {
          const picked = sameBotLook(idea.look, look);
          return (
            <button
              key={botLookSummary(idea.look)}
              type="button"
              aria-pressed={picked}
              className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors -outline-offset-2 hover:bg-accent/60 aria-pressed:bg-accent aria-pressed:inset-ring aria-pressed:inset-ring-primary/50"
              onClick={() => choose(idea.look)}
            >
              <BotPortrait look={idea.look} className="size-11 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{m(idea.name)}</span>
                <span className="block text-xs text-muted-foreground">
                  {botLookSummary(idea.look)}
                </span>
              </span>
              {picked ? <CheckIcon aria-hidden className="size-4 shrink-0" /> : null}
            </button>
          );
        })}
      </div>
      <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground hover:text-foreground">
          <T>Use a design from any model</T>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="mt-2 grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                <T>Copy the brief into any model, then paste the JSON it answers with.</T>
              </p>
              <Button
                size="compact"
                variant="outline"
                onClick={() => copyToClipboard(botLookBrief(profile), undefined)}
              >
                {isCopied ? <CheckIcon /> : <CopyIcon />}
                <T>Copy brief</T>
              </Button>
            </div>
            <Textarea
              rows={3}
              aria-label={gt`Model design`}
              placeholder={JSON.stringify(botLookInput(look).appearance)}
              maxLength={600}
              value={recipe}
              onChange={(event) => {
                setRecipe(event.target.value);
                setInvalid(false);
              }}
            />
            {invalid ? (
              <p role="alert" className="text-xs text-destructive">
                <T>Use a listed character, color and accessory, and one to three reactions.</T>
              </p>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="justify-self-end"
              disabled={recipe.trim() === ""}
              onClick={() => {
                const next = parseBotLook(recipe);
                setInvalid(next === null);
                if (next !== null) choose(next);
              }}
            >
              <T>Preview design</T>
            </Button>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

function Role(props: {
  readonly draft: BotRoleDraft;
  readonly change: (patch: Partial<BotRoleDraft>) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { draft, change } = props;
  // Bots made before `brief` existed have only instructions, so those start open.
  const [more, setMore] = useState(draft.brief === "" && draft.instructions !== "");
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="bot-name">
            <T>Name</T>
          </Label>
          <Input
            id="bot-name"
            value={draft.name}
            maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
            onChange={(event) => change({ name: event.target.value })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="bot-role">
            <T>Job title</T>
          </Label>
          <Input
            id="bot-role"
            value={draft.role}
            maxLength={BOT_ROLE_MAX_CHARS}
            placeholder={gt`Reviewer`}
            onChange={(event) => change({ role: event.target.value })}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="bot-brief">
          <T>Who they are</T>
        </Label>
        <Textarea
          id="bot-brief"
          rows={3}
          value={draft.brief}
          maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
          placeholder={gt`Describe them in a sentence`}
          onChange={(event) => change({ brief: event.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          <T>Existing chats keep their model and instructions.</T>
        </p>
      </div>
      <Collapsible open={more} onOpenChange={setMore}>
        <MoreTrigger />
        <CollapsiblePanel>
          <div className="grid gap-3 pt-3">
            <div className="grid gap-1.5">
              <Label htmlFor="bot-instructions">
                <T>Longer instructions</T>
              </Label>
              <Textarea
                id="bot-instructions"
                rows={6}
                value={draft.instructions}
                maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
                onChange={(event) => change({ instructions: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="bot-about">
                <T>About, shown in lists</T>
              </Label>
              <Textarea
                id="bot-about"
                rows={2}
                value={draft.about}
                maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
                placeholder={gt`Looks for edge cases and missing tests.`}
                onChange={(event) => change({ about: event.target.value })}
              />
            </div>
            {props.children}
            <div className="grid gap-1.5">
              <Label htmlFor="bot-permissions">
                <T>Permissions in new chats</T>
              </Label>
              <Select
                value={draft.runtimeModeCeiling}
                onValueChange={(value) => {
                  const mode = runtimeModeOptions.find((candidate) => candidate === value);
                  if (mode !== undefined) change({ runtimeModeCeiling: mode });
                }}
              >
                <SelectTrigger id="bot-permissions" size="sm" className="w-fit">
                  <SelectValue>{m(runtimeModeConfig[draft.runtimeModeCeiling].label)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {runtimeModeOptions.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {m(runtimeModeConfig[mode].label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-xs text-muted-foreground">
                <T>Existing chats keep theirs.</T>
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="bot-limit">
                <T>Most it may spend a day, in dollars</T>
              </Label>
              <Input
                id="bot-limit"
                inputMode="decimal"
                className="max-w-40"
                value={draft.dailyLimit}
                placeholder={gt`No limit`}
                aria-describedby="bot-limit-note"
                aria-invalid={readBotLimit(draft.dailyLimit) === "invalid"}
                onChange={(event) => change({ dailyLimit: event.target.value })}
              />
              <p id="bot-limit-note" className="text-xs text-muted-foreground">
                {botLimitNote(draft.dailyLimit, m)}
              </p>
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

export function useCanCreateBot(environmentId: EnvironmentId) {
  const canCreate = useAtomValue(agentProfileAtoms.meet.permissionAtom(environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  return canCreate && canUpdate;
}

export function StarterBots({
  onConfigure,
  canCreate,
}: {
  readonly onConfigure: (starter: BotStarter) => void;
  readonly canCreate: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const [selected, setSelected] = useState<BotStarter>(BOT_STARTERS[0]);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid grid-cols-4 gap-1">
        {BOT_STARTERS.map((item) => (
          <button
            key={item.name}
            type="button"
            aria-pressed={item === selected}
            className="flex cursor-pointer flex-col items-center gap-1 rounded-xl p-2 text-xs hover:bg-accent"
            style={
              selected === item
                ? {
                    backgroundColor: botTint(item.look.color) + "22",
                    boxShadow: "inset 0 0 0 1px " + botTint(item.look.color) + "77",
                  }
                : undefined
            }
            onClick={() => setSelected(item)}
          >
            <BotPortrait look={item.look} className="size-10" />
            {item.name}
          </button>
        ))}
      </div>
      <BotStage look={selected.look} name={selected.name} identity={selected.name} />
      <div className="flex items-center gap-2">
        <strong>{selected.name}</strong>
        <span className="text-xs text-muted-foreground">{m(selected.role)}</span>
      </div>
      <p className="text-sm">{m(selected.about)}</p>
      {canCreate ? (
        <Button
          type="button"
          onClick={() => onConfigure(selected)}
        >{gt`Set up ${{ name: selected.name }}`}</Button>
      ) : null}
    </div>
  );
}
