import { RegistryContext, useAtomValue } from "@effect/atom-react";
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
  sameBotModel,
  sameBotRoleDraft,
  type BotRoleDraft,
} from "@t3tools/client-runtime/state/bot-conversations";
import { botLimitNote } from "@t3tools/client-runtime/state/bot-spending";
import { botLearningPromise } from "@t3tools/client-runtime/state/bot-mind";
import {
  BOT_BRIEF_EXAMPLES,
  BOT_MEETING_SLOW_MS,
  botMeeting,
  type BotMeetingDraft,
  type BotMeetingProblem,
  isBotMeetingChanged,
  meetBot,
  newBotMeeting,
} from "@t3tools/client-runtime/state/bot-meeting";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  AGENT_PROFILE_BRIEF_MAX_LENGTH,
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  BOT_ACCESSORIES,
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_GESTURES,
  type AgentProfileSummary,
} from "@t3tools/contracts/agentProfile";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useContext, useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { BotLookPortrait } from "../../components/BotPicture";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { OptionMenu } from "../threads/OptionMenu";
import { RUNTIME_MODE_CHOICES } from "../threads/thread-settings-options";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import {
  agentProfileAtoms,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotMindButton, BotMindView, LearningSwitch, useBotProviderName } from "./BotMind";
import { BotSheetBody } from "./BotSheetBody";
import { BotSpendNotice } from "./BotSpendNotice";
import { BotStage, type BotStageHandle } from "./BotStage";
import { CustomLooks, DesignRequest } from "./CustomLooks";
import { Field } from "./Field";
import { MoreRow } from "./MoreRow";

type Tab = "customize" | "design" | "role";

/** Turns a failed profile command into the sentence to show, or null when it was interrupted. */
function failureOf(result: AtomCommandResult<unknown, unknown>, fallback: string): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

/** How a bot looks and what it is for, with the look it has now one tap away from the new one. */
export function BotStudio(props: {
  readonly profile: AgentProfileSummary;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
  /** Starts a thread as this bot; without a project to start it in, asking is not offered. */
  readonly onAskBot?: (prompt: string) => void;
}) {
  const { profile, environmentId } = props;
  const gt = useGT();
  const stage = useRef<BotStageHandle>(null);
  const get = useAtomCommand(agentProfilesGetCommand, { reportFailure: false });
  const update = useAtomCommand(agentProfilesUpdateCommand, { reportFailure: false });
  const current = botAppearance(profile);
  const [look, setLook] = useState(current);
  const [comparing, setComparing] = useState(false);
  const [tab, setTab] = useState<Tab>("customize");
  const [saved, setSaved] = useState<BotRoleDraft | null>(null);
  const [draft, setDraft] = useState<BotRoleDraft | null>(null);
  const [pickingModel, setPickingModel] = useState(false);
  const [showingMind, setShowingMind] = useState(false);
  const [previous, setPrevious] = useState<BotLook | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lookChanged = !sameBotLook(look, current);
  const roleChanged = draft !== null && saved !== null && !sameBotRoleDraft(draft, saved);

  const choose = (next: BotLook, reaction?: BotReaction) => {
    setComparing(false);
    setPrevious(undefined);
    setLook(next);
    if (reaction !== undefined) requestAnimationFrame(() => stage.current?.play(reaction));
  };
  const openTab = async (next: Tab) => {
    setPickingModel(false);
    setTab(next);
    if (next !== "role" || draft !== null) return;
    setError(null);
    const result = await get({ environmentId, input: { profileId: profile.id } });
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t load this bot.`));
      return;
    }
    setSaved(botRoleDraftOf(result.value));
    setDraft(botRoleDraftOf(result.value));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const before = profile.appearance ?? null;
    const result = await update({
      environmentId,
      input: {
        profileId: profile.id,
        ...(lookChanged ? botLookInput(look) : {}),
        ...(roleChanged ? botRoleInput(draft, saved) : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t save this bot.`));
      return;
    }
    if (roleChanged) setSaved(draft);
    if (lookChanged) {
      setPrevious(before);
      stage.current?.play();
    }
  };
  const undo = async () => {
    if (previous === undefined) return;
    setBusy(true);
    const result = await update({
      environmentId,
      input: { profileId: profile.id, ...botLookInput(previous) },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t undo the new look.`));
      return;
    }
    setPrevious(undefined);
    setLook(
      botAppearance({ id: profile.id, ...(previous === null ? {} : { appearance: previous }) }),
    );
  };
  const changed = lookChanged || roleChanged;
  const bot = { environmentId, profileId: profile.id, name: profile.name };

  if (showingMind) return <BotMindView bot={bot} onDone={() => setShowingMind(false)} />;
  return (
    <BotSheetBody
      footer={
        pickingModel ? (
          <Button
            tone="primary"
            fullWidth
            label={gt`Done`}
            onPress={() => setPickingModel(false)}
          />
        ) : (
          <View className="flex-row items-center gap-2">
            {changed ? (
              <>
                <View className="min-w-0 flex-1">
                  <Button
                    tone="primary"
                    fullWidth
                    loading={busy}
                    disabled={roleChanged && !isBotRoleReady(draft)}
                    label={roleChanged ? gt`Save changes` : gt`Apply look`}
                    onPress={() => void save()}
                  />
                </View>
                {lookChanged ? (
                  <Button
                    tone="text"
                    disabled={busy}
                    label={gt`Reset look`}
                    onPress={() => choose(current)}
                  />
                ) : null}
              </>
            ) : previous === undefined ? (
              <View className="min-w-0 flex-1">
                <Button fullWidth label={gt`Done`} onPress={props.onClose} />
              </View>
            ) : (
              <>
                <Text
                  accessibilityLiveRegion="polite"
                  className="min-w-0 flex-1 text-sm text-foreground-muted"
                  numberOfLines={2}
                >
                  {gt`${{ name: profile.name }} has a new look`}
                </Text>
                <Button tone="text" disabled={busy} label={gt`Undo`} onPress={() => void undo()} />
                <Button label={gt`Done`} onPress={props.onClose} />
              </>
            )}
          </View>
        )
      }
    >
      {pickingModel && draft !== null ? (
        <BotModelPickerView
          environmentId={environmentId}
          projectId={profile.projectIds[0] ?? null}
          value={draft.modelPreference ?? null}
          onSelect={(modelPreference) => {
            setDraft({ ...draft, modelPreference });
            setPickingModel(false);
          }}
        />
      ) : (
        <>
          <BotStage ref={stage} look={comparing ? current : look} name={profile.name} />
          <View className="flex-row items-center gap-1">
            <CompareButton look={current} selected={comparing} onPress={() => setComparing(true)}>
              <T context="the look a bot has now, next to a preview of a new one">Current</T>
            </CompareButton>
            <SymbolView
              name="arrow.right"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <CompareButton look={look} selected={!comparing} onPress={() => setComparing(false)}>
              <T>Preview</T>
            </CompareButton>
            <View className="flex-1" />
            <Button
              size="compact"
              tone="text"
              icon="play"
              label={gt({ context: "play an animation" })`Play`}
              onPress={() => stage.current?.play()}
            />
          </View>
          <BotSpendNotice bot={bot} environmentId={environmentId} />
          <SegmentedControl
            selected={tab}
            onSelect={(next) => void openTab(next)}
            options={[
              { value: "customize", label: gt`Customize` },
              {
                value: "design",
                label: gt`Design`,
                accessibilityLabel: gt`Design with ${{ name: profile.name }}`,
              },
              { value: "role", label: gt`Role` },
            ]}
          />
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
                <Text className="text-xs text-foreground-muted">
                  <T>This character is a picture, with its own colors and reactions.</T>
                </Text>
              )}
            </>
          ) : tab === "design" ? (
            <Design
              profile={profile}
              current={current}
              look={look}
              choose={choose}
              onAskBot={props.onAskBot}
            />
          ) : draft === null ? (
            error === null ? (
              <Text className="py-6 text-center text-sm text-foreground-muted">
                <T>Loading…</T>
              </Text>
            ) : null
          ) : (
            <>
              <BotRoleFields
                environmentId={environmentId}
                projectId={profile.projectIds[0] ?? null}
                draft={draft}
                change={(patch) => setDraft({ ...draft, ...patch })}
                onPickModel={() => setPickingModel(true)}
              />
              <BotMindButton {...bot} onPress={() => setShowingMind(true)} />
            </>
          )}
        </>
      )}
      <Failure message={error} />
    </BotSheetBody>
  );
}

export function useCanCreateBot(environmentId: EnvironmentId): boolean {
  const canCreate = useAtomValue(agentProfileAtoms.meet.permissionAtom(environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  return canCreate && canUpdate;
}

export function StarterBots(props: {
  readonly canCreate: boolean;
  readonly onConfigure: (starter?: BotStarter) => void;
  readonly onBack?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [selected, setSelected] = useState<BotStarter>(BOT_STARTERS[0]);
  return (
    <BotSheetBody
      footer={
        props.canCreate || props.onBack !== undefined ? (
          <>
            {props.canCreate ? (
              <Button
                tone="primary"
                fullWidth
                label={gt`Set up ${{ name: selected.name }}`}
                onPress={() => props.onConfigure(selected)}
              />
            ) : null}
            <View className="flex-row justify-center">
              {props.onBack !== undefined ? (
                <Button
                  size="compact"
                  tone="text"
                  icon="arrow.left"
                  label={gt`Back`}
                  onPress={props.onBack}
                />
              ) : null}
              {props.canCreate ? (
                <Button
                  size="compact"
                  tone="text"
                  icon="plus"
                  label={gt`Create custom bot`}
                  onPress={() => props.onConfigure(undefined)}
                />
              ) : null}
            </View>
          </>
        ) : null
      }
    >
      <View className="flex-row gap-1">
        {BOT_STARTERS.map((item) => {
          const picked = item === selected;
          return (
            <Pressable
              key={item.name}
              accessibilityRole="button"
              accessibilityState={{ selected: picked }}
              className={cn(
                "flex-1 items-center gap-1 rounded-2xl py-2 active:opacity-60",
                picked && "bg-subtle",
              )}
              onPress={() => setSelected(item)}
            >
              <BotLookPortrait look={item.look} size={40} />
              <Text className="text-xs text-foreground" numberOfLines={1}>
                {item.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <BotStage look={selected.look} name={selected.name} identity={selected.name} />
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          <Text
            accessibilityRole="header"
            className="shrink font-t3-bold text-lg text-foreground"
            numberOfLines={1}
          >
            {selected.name}
          </Text>
          <View className="shrink rounded-full bg-subtle px-2.5 py-1">
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {m(selected.role)}
            </Text>
          </View>
        </View>
        <Text className="text-sm text-foreground">{m(selected.about)}</Text>
      </View>
    </BotSheetBody>
  );
}

export function BotCreateForm(props: {
  readonly environmentId: EnvironmentId;
  readonly initialStarter?: BotStarter;
  readonly onCancel?: () => void;
  readonly onCreated: (bot: Pick<AgentProfileSummary, "id">, chatProjectId: ProjectId) => void;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const stage = useRef<BotStageHandle>(null);
  const briefInput = useRef<TextInputInstance>(null);
  const allowed = useCanCreateBot(environmentId);
  const profiles = agentProfileSummariesOf(useAtomValue(agentProfileAtoms.profiles(environmentId)));
  const projects = useProjects()
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.archivedAt == null &&
        project.kind !== "personal" &&
        !project.isScratch,
    )
    .sort((left, right) => left.title.localeCompare(right.title));

  const [initial] = useState(() => newBotMeeting(props.initialStarter ?? null, m));
  const [draft, setDraft] = useState(initial);
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState<"look" | "model" | null>(null);
  const [progress, setProgress] = useState<"idle" | "busy" | "slow">("idle");
  const busy = progress !== "idle";
  const [problem, setProblem] = useState<BotMeetingProblem | null>(null);
  const edit = (patch: Partial<BotMeetingDraft>) => {
    setDraft((latest) => ({ ...latest, ...patch }));
    setProblem(null);
  };
  const meeting = botMeeting({ draft, profiles, projects, resolve: m });
  const ready = allowed && meeting.valid;
  const provider = useBotProviderName(environmentId, draft.projectId, draft.modelPreference);
  const chooseLook = (look: BotLook) => {
    edit({ look });
    requestAnimationFrame(() => stage.current?.play());
  };

  const goBack = () => {
    if (busy || !props.onCancel) return;
    if (!isBotMeetingChanged(draft, initial)) {
      props.onCancel();
      return;
    }
    void Dialog.confirm({
      title: gt`Discard this bot draft?`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: props.onCancel,
    });
  };
  const meet = async () => {
    if (!ready || busy) return;
    setProblem(null);
    setProgress("busy");
    const slow = setTimeout(() => setProgress("slow"), BOT_MEETING_SLOW_MS);
    const result = await meetBot(
      registry,
      { meet: agentProfileAtoms.meet, openScratch: projectEnvironment.openScratch },
      { environmentId, meeting, opensChat: true, resolve: m },
    );
    clearTimeout(slow);
    if (!("problem" in result)) {
      if (result.chatProjectId !== null) props.onCreated(result.bot, result.chatProjectId);
      return;
    }
    setProgress("idle");
    setProblem(result.problem);
    if (result.problem === "name") setMore(true);
  };

  if (picking === "look") {
    const look = draft.look ?? BOT_STARTERS[0].look;
    return (
      <BotSheetBody
        footer={
          <View className="flex-row items-center gap-2">
            <Button
              tone="text"
              label={gt`Pick for me`}
              onPress={() => {
                edit({ look: null });
                setPicking(null);
              }}
            />
            <View className="min-w-0 flex-1">
              <Button tone="primary" fullWidth label={gt`Done`} onPress={() => setPicking(null)} />
            </View>
          </View>
        }
      >
        <BotStage
          ref={stage}
          look={look}
          name={draft.name.trim() || look.character}
          identity="create-bot"
        />
        <CharacterGrid look={look} choose={chooseLook} />
        <Customize look={look} choose={chooseLook} />
      </BotSheetBody>
    );
  }
  if (picking === "model") {
    return (
      <BotSheetBody
        footer={
          <Button tone="primary" fullWidth label={gt`Done`} onPress={() => setPicking(null)} />
        }
      >
        <BotModelPickerView
          environmentId={environmentId}
          projectId={draft.projectId}
          value={draft.modelPreference}
          onSelect={(modelPreference) => {
            edit({ modelPreference });
            setPicking(null);
          }}
        />
      </BotSheetBody>
    );
  }
  return (
    <BotSheetBody
      footer={
        <>
          <Button
            tone="primary"
            fullWidth
            icon="bubble.left"
            loading={busy}
            disabled={!ready}
            label={progress === "slow" ? gt`Meeting your bot…` : gt`Start chatting`}
            onPress={() => void meet()}
          />
          {props.onCancel !== undefined ? (
            <View className="flex-row justify-center">
              <Button
                size="compact"
                tone="text"
                disabled={busy}
                label={gt`Back`}
                onPress={goBack}
              />
            </View>
          ) : null}
        </>
      }
    >
      <Text accessibilityRole="header" className="font-t3-bold text-lg text-foreground">
        <T>Who would you like to talk to?</T>
      </Text>
      <AppTextInput
        ref={briefInput}
        autoFocus
        multiline
        className="min-h-24"
        textAlignVertical="top"
        accessibilityLabel={gt`Who would you like to talk to?`}
        editable={!busy}
        placeholder={gt`Describe them in a sentence`}
        value={draft.brief}
        maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
        returnKeyType="go"
        submitBehavior="submit"
        onSubmitEditing={() => void meet()}
        onChangeText={(brief) => edit({ brief })}
      />
      {draft.brief === "" ? (
        <View className="gap-2">
          {BOT_BRIEF_EXAMPLES.map((example) => (
            <Pressable
              key={m(example)}
              accessibilityRole="button"
              className="min-h-11 justify-center rounded-2xl bg-subtle px-3.5 py-2 active:opacity-70"
              onPress={() => {
                edit({ brief: m(example) });
                briefInput.current?.focus();
              }}
            >
              <Text className="text-sm text-foreground">{m(example)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <LearningSwitch
        checked={draft.learnsFromChats}
        disabled={busy}
        onChange={(learnsFromChats) => edit({ learnsFromChats })}
        promise={botLearningPromise({ name: draft.name.trim(), provider }, m)}
      />
      <MoreRow open={more} onToggle={() => setMore(!more)} label={gt`More`} />
      {more ? (
        <>
          <Field label={gt`Name`}>
            <AppTextInput
              accessibilityLabel={gt`Name`}
              editable={!busy}
              placeholder={gt`Picked for you`}
              value={draft.name}
              maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
              onChangeText={(name) => edit({ name })}
            />
            {meeting.nameTaken || problem === "name" ? (
              <Failure message={gt`You already have a bot with this name.`} />
            ) : null}
          </Field>
          <Field label={gt({ context: "what the bot looks like" })`Look`}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Choose a look`}
              disabled={busy}
              className="min-h-11 flex-row items-center gap-2 rounded-2xl border border-input-border bg-input-background px-3.5 active:opacity-70"
              onPress={() => setPicking("look")}
            >
              {draft.look === null ? null : <BotLookPortrait look={draft.look} size={24} />}
              <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
                {draft.look?.character ?? gt`Picked for you`}
              </Text>
              <SymbolView
                name="chevron.right"
                size={12}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          </Field>
          <BotModelField
            environmentId={environmentId}
            projectId={draft.projectId}
            value={draft.modelPreference}
            mode="create"
            disabled={busy}
            onPress={() => setPicking("model")}
          />
          {projects.length > 0 ? (
            <ProjectField
              label={gt`Project`}
              none={gt`All projects`}
              projects={projects}
              selected={draft.projectId}
              disabled={busy}
              onSelect={(projectId) => edit({ projectId })}
            />
          ) : null}
          {projects.length > 0 && draft.projectId === null ? (
            <ProjectField
              label={gt`Chat in`}
              none={gt`No project`}
              projects={projects}
              selected={meeting.chatProjectId}
              disabled={busy}
              onSelect={(chatProjectId) => edit({ chatProjectId })}
            />
          ) : null}
        </>
      ) : null}
      <Failure
        message={
          !allowed
            ? gt`You don’t have permission to create bots.`
            : problem === null || problem === "name"
              ? null
              : problem.message
        }
      />
    </BotSheetBody>
  );
}

function ProjectField(props: {
  readonly label: string;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly selected: ProjectId | null;
  readonly none: string;
  readonly disabled: boolean;
  readonly onSelect: (projectId: ProjectId | null) => void;
}) {
  const { projects, selected } = props;
  const title = projects.find((project) => project.id === selected)?.title ?? props.none;
  const options = [
    { id: null, title: props.none },
    ...projects.map(({ id, title }) => ({ id, title })),
  ];
  return (
    <Field label={props.label} value={title}>
      {props.disabled ? null : (
        <Menu
          accessible
          accessibilityLabel={props.label}
          accessibilityRole="button"
          actions={options.map((option) => ({
            id: option.id ?? "",
            title: option.title,
            state: option.id === selected ? "on" : "off",
          }))}
          onPressAction={({ nativeEvent }) =>
            props.onSelect(projects.find(({ id }) => id === nativeEvent.event)?.id ?? null)
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={title}
            className="min-h-11 flex-row items-center justify-between rounded-2xl border border-input-border bg-input-background px-3.5 active:opacity-70"
          >
            <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
              {title}
            </Text>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      )}
    </Field>
  );
}

function Failure({ message }: { readonly message: string | null }) {
  return message === null ? null : (
    <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
      {message}
    </Text>
  );
}

function CompareButton(props: {
  readonly look: BotLook;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      className={cn(
        "min-h-11 flex-row items-center gap-1.5 rounded-xl px-2.5 active:opacity-60",
        props.selected && "bg-subtle",
      )}
      onPress={props.onPress}
    >
      <BotLookPortrait look={props.look} size={24} />
      <Text
        className={cn(
          "font-t3-medium text-sm",
          props.selected ? "text-foreground" : "text-foreground-muted",
        )}
      >
        {props.children}
      </Text>
    </Pressable>
  );
}

function CharacterGrid({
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
      <View className="-m-0.5 flex-row flex-wrap">
        {BOT_CHARACTERS.map((character) => {
          const picked = look.character === character && !wearsCharacter;
          return (
            <View key={character} className="w-1/6 p-0.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={character}
                accessibilityState={{ selected: picked }}
                className={cn(
                  "aspect-square items-center justify-center rounded-xl border-2 bg-subtle active:opacity-60",
                  picked ? "border-primary" : "border-transparent",
                )}
                onPress={() => choose(botCharacterPreview(look, character))}
              >
                <BotLookPortrait look={botCharacterPreview(look, character)} size={38} />
              </Pressable>
            </View>
          );
        })}
      </View>
    </Field>
  );
}

function Customize({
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
        <View className="flex-row justify-between">
          {BOT_COLORS.map((color) => (
            <Pressable
              key={color}
              accessibilityRole="button"
              accessibilityLabel={color}
              accessibilityState={{ selected: look.color === color }}
              hitSlop={4}
              className={cn(
                "size-9 items-center justify-center rounded-full border-2 active:opacity-60",
                look.color === color ? "border-foreground" : "border-transparent",
              )}
              onPress={() => choose({ ...look, color })}
            >
              <View className="size-6 rounded-full" style={{ backgroundColor: botTint(color) }} />
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label={gt`Accessory`} value={look.accessory}>
        <View className="flex-row flex-wrap gap-2">
          {BOT_ACCESSORIES.map((accessory) => (
            <Chip
              key={accessory}
              label={accessory}
              selected={look.accessory === accessory}
              onPress={() => choose({ ...look, accessory })}
            />
          ))}
        </View>
      </Field>
      <Field
        label={gt`Reaction, up to three in order`}
        value={wearsReaction ? gt`Custom` : look.gesture.join(" + ")}
      >
        <View className="flex-row flex-wrap gap-2">
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              selected={!wearsReaction && look.gesture.includes(gesture)}
              onPress={() => choose(toggleBotLookGesture(look, gesture))}
            />
          ))}
        </View>
      </Field>
    </>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotLook;
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
  readonly onAskBot: ((prompt: string) => void) | undefined;
}) {
  const { profile, current, look, choose, onAskBot } = props;
  const gt = useGT();
  const m = useMessages();
  const [round, setRound] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [recipe, setRecipe] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <>
      {onAskBot === undefined ? null : <DesignRequest name={profile.name} ask={onAskBot} />}
      <View className="gap-1">
        <View className="flex-row items-center justify-between">
          <Text className="font-t3-medium text-sm text-foreground">
            <T>Ready-made looks</T>
          </Text>
          <Button
            size="compact"
            tone="text"
            icon="arrow.clockwise"
            label={gt`More`}
            onPress={() => setRound(round + 1)}
          />
        </View>
        {botLookIdeas(current, round).map((idea) => {
          const picked = sameBotLook(idea.look, look);
          return (
            <Pressable
              key={botLookSummary(idea.look)}
              accessibilityRole="button"
              accessibilityState={{ selected: picked }}
              className={cn(
                "flex-row items-center gap-3 rounded-2xl px-3 py-2 active:opacity-60",
                picked && "bg-subtle",
              )}
              onPress={() => choose(idea.look)}
            >
              <BotLookPortrait look={idea.look} size={44} />
              <View className="min-w-0 flex-1">
                <Text className="font-t3-medium text-base text-foreground">{m(idea.name)}</Text>
                <Text className="text-xs text-foreground-muted">{botLookSummary(idea.look)}</Text>
              </View>
              {picked ? (
                <SymbolView
                  name="checkmark"
                  size={14}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <MoreRow
        open={advanced}
        onToggle={() => setAdvanced(!advanced)}
        label={gt`Use a design from any model`}
      />
      {advanced ? (
        <View className="gap-3">
          <Text className="text-xs text-foreground-muted">
            <T>Copy the brief into any model, then paste the JSON it answers with.</T>
          </Text>
          <Button
            size="compact"
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={gt`Copy brief`}
            onPress={() => void tryCopyTextWithHaptic(botLookBrief(profile)).then(setCopied)}
          />
          <AppTextInput
            multiline
            accessibilityLabel={gt`Model design`}
            placeholder={JSON.stringify(botLookInput(look).appearance)}
            maxLength={600}
            value={recipe}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(text) => {
              setRecipe(text);
              setInvalid(false);
            }}
          />
          <Failure
            message={
              invalid
                ? gt`Use a listed character, color and accessory, and one to three reactions.`
                : null
            }
          />
          <Button
            size="compact"
            disabled={recipe.trim() === ""}
            label={gt`Preview design`}
            onPress={() => {
              const next = parseBotLook(recipe);
              setInvalid(next === null);
              if (next !== null) choose(next);
            }}
          />
        </View>
      ) : null}
    </>
  );
}

function BotModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly value: ModelSelection | null;
  readonly mode: "create" | "edit";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  const options = buildModelOptions(serverConfig, props.value, undefined, props.projectId);
  const selected =
    props.value === null
      ? null
      : (options.find((option) => sameBotModel(option.selection, props.value)) ?? null);
  const label = props.value === null ? gt`Automatic` : (selected?.label ?? props.value.model);
  return (
    <Field label={gt`Bot model`} value={label}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Model: ${{ model: label }}`}
        disabled={props.disabled}
        onPress={props.onPress}
        className={cn(
          "min-h-11 flex-row items-center gap-2 rounded-2xl border border-input-border bg-input-background px-3.5 active:opacity-70",
          props.disabled && "opacity-50",
        )}
      >
        {selected ? (
          <ProviderIcon
            provider={selected.providerDriver}
            iconUrl={selected.providerIconUrl}
            size={16}
          />
        ) : null}
        <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
          {label}
        </Text>
        <SymbolView
          name="chevron.right"
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
      <Text className="text-xs text-foreground-muted">
        {props.value === null ? (
          <T>Uses the chat’s model or your default for new chats.</T>
        ) : props.mode === "edit" ? (
          <T>Existing chats keep their model.</T>
        ) : (
          <T>Used for new chats, tasks and mentions.</T>
        )}
      </Text>
    </Field>
  );
}

function BotModelPickerView(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly value: ModelSelection | null;
  readonly onSelect: (selection: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  const options = buildModelOptions(serverConfig, props.value, undefined, props.projectId);
  const [query, setQuery] = useState("");
  const lowered = query.trim().toLowerCase();
  const filtered =
    lowered === ""
      ? options
      : options.filter(
          (option) =>
            option.label.toLowerCase().includes(lowered) ||
            option.slug.toLowerCase().includes(lowered) ||
            option.providerLabel.toLowerCase().includes(lowered),
        );
  const groups = groupByProvider(filtered);
  return (
    <View className="gap-3">
      {options.length >= 6 ? (
        <AppTextInput
          accessibilityLabel={gt`Search models`}
          placeholder={gt`Find a model`}
          value={query}
          autoCorrect={false}
          onChangeText={setQuery}
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: props.value === null }}
        onPress={() => props.onSelect(null)}
        className={cn(
          "flex-row items-center gap-3 rounded-2xl px-3.5 py-3 active:opacity-60",
          props.value === null && "bg-subtle",
        )}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-t3-medium text-sm text-foreground">
            <T>Automatic</T>
          </Text>
          <Text className="text-xs text-foreground-muted">
            <T>Uses the chat’s model or your default for new chats.</T>
          </Text>
        </View>
        {props.value === null ? (
          <SymbolView
            name="checkmark"
            size={14}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        ) : null}
      </Pressable>
      {groups.length === 0 ? (
        <Text className="py-4 text-center text-sm text-foreground-muted">
          {options.length === 0 ? (
            <T>No models are available right now.</T>
          ) : (
            <T>No matching models</T>
          )}
        </Text>
      ) : (
        groups.map((group) => (
          <View key={group.providerKey} className="gap-1">
            <View className="flex-row items-center gap-1.5 px-1 pt-1">
              {group.models[0] ? (
                <ProviderIcon
                  provider={group.models[0].providerDriver}
                  iconUrl={group.models[0].providerIconUrl}
                  size={14}
                />
              ) : null}
              <Text className="font-t3-medium text-xs text-foreground-muted">
                {group.providerLabel}
              </Text>
            </View>
            {group.models.map((option) => {
              const selected = sameBotModel(option.selection, props.value);
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => props.onSelect(option.selection)}
                  className={cn(
                    "min-h-11 flex-row items-center gap-3 rounded-2xl px-3.5 py-2.5 active:opacity-60",
                    selected && "bg-subtle",
                  )}
                >
                  <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
                    {option.label}
                  </Text>
                  {selected ? (
                    <SymbolView
                      name="checkmark"
                      size={14}
                      tintColorClassName="accent-foreground"
                      type="monochrome"
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ))
      )}
    </View>
  );
}

function BotRoleFields(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly draft: BotRoleDraft;
  readonly change: (patch: Partial<BotRoleDraft>) => void;
  readonly onPickModel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { draft, change } = props;
  // Bots made before `brief` existed have only instructions, so those start open.
  const [more, setMore] = useState(draft.brief === "" && draft.instructions !== "");
  return (
    <>
      <Field label={gt`Name`}>
        <AppTextInput
          accessibilityLabel={gt`Name`}
          value={draft.name}
          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
          onChangeText={(name) => change({ name })}
        />
      </Field>
      <Field label={gt`Job title`}>
        <AppTextInput
          accessibilityLabel={gt`Job title`}
          value={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={gt`Reviewer`}
          onChangeText={(role) => change({ role })}
        />
      </Field>
      <Field label={gt`Who they are`}>
        <AppTextInput
          multiline
          className="min-h-24"
          textAlignVertical="top"
          accessibilityLabel={gt`Who they are`}
          value={draft.brief}
          maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
          placeholder={gt`Describe them in a sentence`}
          onChangeText={(brief) => change({ brief })}
        />
        <Text className="text-xs text-foreground-muted">
          <T>Existing chats keep their model and instructions.</T>
        </Text>
      </Field>
      <MoreRow open={more} onToggle={() => setMore(!more)} label={gt`More`} />
      {more ? (
        <>
          <Field label={gt`Longer instructions`}>
            <AppTextInput
              multiline
              className="min-h-32"
              textAlignVertical="top"
              accessibilityLabel={gt`Longer instructions`}
              value={draft.instructions}
              maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
              onChangeText={(instructions) => change({ instructions })}
            />
          </Field>
          <Field label={gt`About, shown in lists`}>
            <AppTextInput
              multiline
              accessibilityLabel={gt`About, shown in lists`}
              value={draft.about}
              maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
              placeholder={gt`Looks for edge cases and missing tests.`}
              onChangeText={(about) => change({ about })}
            />
          </Field>
          <BotModelField
            environmentId={props.environmentId}
            projectId={props.projectId}
            value={draft.modelPreference ?? null}
            mode="edit"
            onPress={props.onPickModel}
          />
          <Field label={gt`Permissions in new chats`}>
            <View className="overflow-hidden rounded-2xl bg-card">
              <OptionMenu
                isLast
                label={gt`Permissions`}
                value={(() => {
                  const chosen = RUNTIME_MODE_CHOICES.find(
                    (choice) => choice.mode === draft.runtimeModeCeiling,
                  );
                  return chosen === undefined ? draft.runtimeModeCeiling : m(chosen.label);
                })()}
                choices={RUNTIME_MODE_CHOICES.map((choice) => ({
                  id: choice.mode,
                  label: m(choice.label),
                  description: m(choice.description),
                  selected: choice.mode === draft.runtimeModeCeiling,
                  onPress: () => change({ runtimeModeCeiling: choice.mode }),
                }))}
              />
            </View>
            <Text className="text-xs text-foreground-muted">
              <T>Existing chats keep theirs.</T>
            </Text>
          </Field>
          <Field label={gt`Most it may spend a day, in dollars`}>
            <AppTextInput
              accessibilityLabel={gt`Most it may spend a day, in dollars`}
              keyboardType="decimal-pad"
              value={draft.dailyLimit}
              placeholder={gt`No limit`}
              onChangeText={(dailyLimit) => change({ dailyLimit })}
            />
            <Text className="text-xs text-foreground-muted">
              {botLimitNote(draft.dailyLimit, m)}
            </Text>
          </Field>
        </>
      ) : null}
    </>
  );
}
