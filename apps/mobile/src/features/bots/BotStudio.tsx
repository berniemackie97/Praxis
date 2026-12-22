import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botAppearance,
  BOT_STARTERS,
  starterDraft,
  type BotStarter,
  botCharacterPreview,
  botLookBrief,
  botLookIdeas,
  botLookSummary,
  botPortrait,
  botTint,
  parseBotLook,
  sameBotLook,
  toggleBotGesture,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_ROLE_MAX_CHARS,
  botCreation,
  BOT_RESPONSIBILITY_MAX_CHARS,
  botLaunchProjectId,
  botRoleDraftOf,
  botRoleInput,
  EMPTY_BOT_ROLE_DRAFT,
  sameBotModel,
  sameBotRoleDraft,
  type BotRoleDraft,
} from "@t3tools/client-runtime/state/bot-conversations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  BOT_ACCESSORIES,
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_GESTURES,
  type AgentProfileSummary,
  type BotAppearance,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { SvgXml } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import {
  agentProfileAtoms,
  agentProfilesCreateCommand,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles";
import {
  useEnvironmentServerConfig,
  useProjects,
  useServerConfigs,
  useThreadShells,
} from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotSheetBody } from "./BotSheetBody";
import { BotStage, type BotStageHandle } from "./BotStage";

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
  const [previous, setPrevious] = useState<BotAppearance | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lookChanged = !sameBotLook(look, current);
  const roleChanged = draft !== null && saved !== null && !sameBotRoleDraft(draft, saved);

  const choose = (next: BotAppearance) => {
    setComparing(false);
    setPrevious(undefined);
    setLook(next);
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
        ...(lookChanged ? { appearance: look } : {}),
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
      input: { profileId: profile.id, appearance: previous },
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
                    disabled={roleChanged && draft.name.trim() === ""}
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
            <Customize look={look} choose={choose} />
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
            <BotRoleFields
              environmentId={environmentId}
              projectId={profile.projectIds[0] ?? null}
              draft={draft}
              change={(patch) => setDraft({ ...draft, ...patch })}
              onPickModel={() => setPickingModel(true)}
            />
          )}
        </>
      )}
      <Failure message={error} />
    </BotSheetBody>
  );
}

/** Creating a bot with a chosen look performs create then update appearance. */
export function useCanCreateBot(environmentId: EnvironmentId): boolean {
  const canCreate = useAtomValue(agentProfilesCreateCommand.permissionAtom(environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  return canCreate && canUpdate;
}

/** Preview the four starter bots on a live stage before entering full creation. */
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
              <SvgXml xml={botPortrait(item.look)} width={40} height={40} />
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

/**
 * Native bot creation: pick a starter or start custom, edit the live portrait right in place,
 * define ongoing responsibility separately from your first chat message, and either create or
 * create and jump straight into its direct chat.
 */
export function BotCreateForm(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null;
  readonly initialStarter?: BotStarter;
  readonly onCancel?: () => void;
  readonly onCreated: (profile: AgentProfileSummary, projectId: ProjectId | null) => void;
  readonly onCreatedAndChat?: (profile: AgentProfileSummary, projectId: ProjectId) => void;
}) {
  const { environmentId, initialStarter } = props;
  const gt = useGT();
  const m = useMessages();
  const stage = useRef<BotStageHandle>(null);
  const allowed = useCanCreateBot(environmentId);
  const liveProfiles = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const profiles = agentProfileSummariesOf(liveProfiles);
  const allProjects = useProjects();
  const projects = allProjects
    .filter((project) => project.environmentId === environmentId && project.archivedAt == null)
    .sort((left, right) => left.title.localeCompare(right.title));
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const create = useAtomCommand(agentProfilesCreateCommand, { reportFailure: false });
  const update = useAtomCommand(agentProfilesUpdateCommand, { reportFailure: false });

  const [starter, setStarter] = useState<BotStarter | null>(initialStarter ?? null);
  const [draft, setDraft] = useState<BotRoleDraft>(() =>
    initialStarter ? starterDraft(initialStarter, m) : EMPTY_BOT_ROLE_DRAFT,
  );
  const [look, setLook] = useState<BotAppearance>(initialStarter?.look ?? BOT_STARTERS[0].look);
  const [projectId, setProjectId] = useState<ProjectId | null>(props.projectId ?? null);
  const [customizing, setCustomizing] = useState(false);
  const [pickingModel, setPickingModel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<AgentProfileSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const creation = botCreation({
    draft,
    projectId,
    projects,
    profiles,
    created,
    fromStarter: starter !== null,
  });
  const { name, role, duplicate } = creation;
  const valid = allowed && creation.valid;
  const [chatId, setChatId] = useState<ProjectId | null>(props.projectId ?? null);
  const chatProjectId =
    projectId ??
    projects.find((p) => p.id === chatId)?.id ??
    botLaunchProjectId({
      environmentId,
      projects,
      threads,
      eligibleProjectIds: [],
      scratchWorkspaceRoot: serverConfigs.get(environmentId)?.scratchWorkspaceRoot,
    });
  const selectedProjectLabel =
    projectId === null
      ? gt`All projects`
      : (projects.find((project) => project.id === projectId)?.title ?? gt`All projects`);

  const chooseLook = (next: BotAppearance) => {
    if (busy) return;
    setLook(next);
    stage.current?.play();
  };

  const [edits, setEdits] = useState<Record<string, { draft: BotRoleDraft; look: BotAppearance }>>(
    {},
  );
  const selectPreset = (next: BotStarter | null) => {
    if (busy || created !== null || next === starter) return;
    setError(null);
    const currentKey = starter?.name ?? "";
    setEdits({ ...edits, [currentKey]: { draft, look } });
    const cached = edits[next?.name ?? ""];
    setStarter(next);
    setDraft({
      ...(cached?.draft ?? (next ? starterDraft(next, m) : EMPTY_BOT_ROLE_DRAFT)),
      modelPreference: draft.modelPreference ?? null,
    });
    setLook(cached?.look ?? next?.look ?? BOT_STARTERS[0].look);
  };

  const goBack = () => {
    if (busy || !props.onCancel) return;
    const initial = initialStarter ? starterDraft(initialStarter, m) : EMPTY_BOT_ROLE_DRAFT;
    if (
      created ||
      (!Object.keys(edits).length &&
        sameBotRoleDraft(draft, initial) &&
        sameBotLook(look, initialStarter?.look ?? BOT_STARTERS[0].look))
    ) {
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

  const [chatAfterSave, setChatAfterSave] = useState(false);
  const save = async (chat: boolean) => {
    if (!valid || busy) return;
    setBusy(true);
    setChatAfterSave(chat);
    setError(null);
    let bot = created;
    if (bot === null) {
      const result = await create({
        environmentId,
        input: creation.profile,
      });
      if (result._tag === "Failure") {
        setBusy(false);
        setError(failureOf(result, gt`Couldn’t create the bot.`));
        return;
      }
      bot = result.value;
      // The profile exists now; retrying only updates appearance so it never clones the bot.
      setCreated(bot);
    }
    const styled = await update({
      environmentId,
      input: { profileId: bot.id, appearance: look },
    });
    setBusy(false);
    if (styled._tag === "Failure") {
      setError(failureOf(styled, gt`Couldn’t save the look. Retry or edit the bot to try again.`));
      return;
    }
    if (chat && chatProjectId !== null && props.onCreatedAndChat !== undefined) {
      props.onCreatedAndChat(styled.value, chatProjectId);
    } else {
      props.onCreated(styled.value, projectId);
    }
  };

  const canChat =
    created === null && chatProjectId !== null && props.onCreatedAndChat !== undefined;
  return (
    <BotSheetBody
      footer={
        customizing || pickingModel ? (
          <Button
            tone="primary"
            fullWidth
            label={gt`Done`}
            onPress={() => {
              setCustomizing(false);
              setPickingModel(false);
            }}
          />
        ) : canChat ? (
          <>
            <Button
              tone="primary"
              fullWidth
              icon="bubble.left"
              loading={busy}
              disabled={!valid}
              label={gt`Create and chat`}
              onPress={() => void save(true)}
            />
            <View className="flex-row justify-center">
              {props.onCancel !== undefined ? (
                <Button
                  size="compact"
                  tone="text"
                  disabled={busy}
                  label={gt`Back`}
                  onPress={goBack}
                />
              ) : null}
              <Button
                size="compact"
                tone="text"
                disabled={!valid || busy}
                label={gt`Create bot`}
                onPress={() => void save(chatAfterSave && created !== null)}
              />
            </View>
          </>
        ) : (
          <>
            <Button
              tone="primary"
              fullWidth
              loading={busy}
              disabled={!valid}
              label={created !== null ? gt`Retry` : gt`Create bot`}
              onPress={() => void save(chatAfterSave && created !== null)}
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
        )
      }
    >
      {pickingModel ? (
        <BotModelPickerView
          environmentId={environmentId}
          projectId={projectId}
          value={draft.modelPreference ?? null}
          onSelect={(modelPreference) => {
            setDraft({ ...draft, modelPreference });
            setPickingModel(false);
          }}
        />
      ) : (
        <>
          {created === null ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-1.5"
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: starter === null }}
                className={cn(
                  "w-20 items-center justify-center gap-1 rounded-2xl px-1 py-2 active:opacity-60",
                  starter === null && "bg-subtle",
                )}
                onPress={() => selectPreset(null)}
              >
                <View className="size-10 items-center justify-center rounded-full border border-dashed border-border">
                  <SymbolView
                    name="plus"
                    size={18}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </View>
                <Text className="text-xs text-foreground" numberOfLines={1}>
                  <T>Custom</T>
                </Text>
              </Pressable>
              {BOT_STARTERS.map((item) => (
                <Pressable
                  key={item.name}
                  accessibilityRole="button"
                  accessibilityState={{ selected: starter === item }}
                  className={cn(
                    "w-20 items-center gap-1 rounded-2xl px-1 py-2 active:opacity-60",
                    starter === item && "bg-subtle",
                  )}
                  onPress={() => selectPreset(item)}
                >
                  <SvgXml xml={botPortrait(item.look)} width={40} height={40} />
                  <Text className="text-xs text-foreground" numberOfLines={1}>
                    {item.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <BotStage ref={stage} look={look} name={name || look.character} identity="create-bot" />
          {name ? (
            <Text numberOfLines={1} className="text-center font-semibold text-foreground">
              {[name, role].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
          <View className="flex-row items-center justify-between gap-2">
            <Button
              size="compact"
              tone="text"
              icon={customizing ? "arrow.left" : "paintbrush"}
              label={customizing ? gt`Back to details` : gt`Customize look`}
              onPress={() => setCustomizing(!customizing)}
            />
            <Button
              size="compact"
              tone="text"
              icon="play"
              label={gt({ context: "play an animation" })`Play`}
              onPress={() => stage.current?.play()}
            />
          </View>
          <CharacterGrid look={look} choose={chooseLook} />
          {customizing ? (
            <Customize look={look} choose={chooseLook} hideCharacters />
          ) : (
            <>
              <Field label={gt`Name`}>
                <AppTextInput
                  accessibilityLabel={gt`Name`}
                  editable={created === null && !busy}
                  placeholder={gt`Nova`}
                  value={draft.name}
                  maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
                  onChangeText={(nextName) => setDraft({ ...draft, name: nextName })}
                />
                {duplicate ? <Failure message={gt`Choose a different name.`} /> : null}
              </Field>
              <Field label={gt`Role`}>
                <AppTextInput
                  accessibilityLabel={gt`Role`}
                  editable={created === null && !busy}
                  value={draft.role}
                  maxLength={BOT_ROLE_MAX_CHARS}
                  placeholder={gt`Reviewer`}
                  onChangeText={(nextRole) => setDraft({ ...draft, role: nextRole })}
                />
              </Field>
              <Field label={gt`Ongoing responsibility`}>
                <AppTextInput
                  multiline
                  className="min-h-24"
                  textAlignVertical="top"
                  accessibilityLabel={gt`Ongoing responsibility`}
                  editable={created === null && !busy}
                  value={draft.instructions}
                  maxLength={BOT_RESPONSIBILITY_MAX_CHARS}
                  placeholder={gt`Looks for edge cases and missing tests.`}
                  onChangeText={(instructions) =>
                    setDraft({ ...draft, about: instructions, instructions })
                  }
                />
                <Text className="text-xs text-foreground-muted">
                  <T>This guides every new chat. Give it a task when you’re ready.</T>
                </Text>
              </Field>
              <BotModelField
                environmentId={environmentId}
                projectId={projectId}
                value={draft.modelPreference ?? null}
                mode="create"
                disabled={created !== null || busy}
                onPress={() => setPickingModel(true)}
              />
              {([false, true] as const).map((chat) => {
                if (chat && (projectId !== null || !canChat)) return null;
                const selectedId = chat ? chatProjectId : projectId;
                const selectedLabel = chat
                  ? (projects.find((p) => p.id === chatProjectId)?.title ?? selectedProjectLabel)
                  : selectedProjectLabel;
                const fieldLabel = chat ? gt`Chat in` : gt`Project`;
                return (
                  <Field key={chat ? "chat" : "access"} label={fieldLabel} value={selectedLabel}>
                    {projects.length > 0 && created === null && !busy ? (
                      <Menu
                        accessible
                        accessibilityLabel={fieldLabel}
                        accessibilityRole="button"
                        actions={[
                          ...(chat
                            ? []
                            : [
                                {
                                  id: "",
                                  title: gt`All projects`,
                                  state: projectId === null ? ("on" as const) : ("off" as const),
                                },
                              ]),
                          ...projects.map((project) => ({
                            id: project.id,
                            title: project.title,
                            state: project.id === selectedId ? ("on" as const) : ("off" as const),
                          })),
                        ]}
                        onPressAction={({ nativeEvent }) => {
                          const picked = projects.find(
                            (project) => project.id === nativeEvent.event,
                          );
                          if (chat) setChatId(picked?.id ?? null);
                          else setProjectId(picked?.id ?? null);
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={selectedLabel}
                          className="min-h-11 flex-row items-center justify-between rounded-2xl border border-input-border bg-input-background px-3.5 active:opacity-70"
                        >
                          <Text
                            className="min-w-0 flex-1 text-sm text-foreground"
                            numberOfLines={1}
                          >
                            {selectedLabel}
                          </Text>
                          <SymbolView
                            name="chevron.down"
                            size={12}
                            tintColorClassName="accent-foreground-muted"
                            type="monochrome"
                          />
                        </Pressable>
                      </Menu>
                    ) : null}
                  </Field>
                );
              })}
            </>
          )}
        </>
      )}
      <Failure
        message={error ?? (allowed ? null : gt`You don’t have permission to create bots.`)}
      />
    </BotSheetBody>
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
  readonly look: BotAppearance;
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
      <SvgXml xml={botPortrait(props.look)} width={24} height={24} />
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

function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row justify-between gap-3">
        <Text className="font-t3-medium text-sm text-foreground">{props.label}</Text>
        {props.value === undefined ? null : (
          <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}

export function CharacterGrid({
  look,
  choose,
}: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
}) {
  const gt = useGT();
  return (
    <Field label={gt`Character`} value={look.character}>
      <View className="-m-0.5 flex-row flex-wrap">
        {BOT_CHARACTERS.map((character) => (
          <View key={character} className="w-1/6 p-0.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={character}
              accessibilityState={{ selected: look.character === character }}
              className={cn(
                "aspect-square items-center justify-center rounded-xl border-2 bg-subtle active:opacity-60",
                look.character === character ? "border-primary" : "border-transparent",
              )}
              onPress={() => choose(botCharacterPreview(look, character))}
            >
              <SvgXml
                xml={botPortrait(botCharacterPreview(look, character))}
                width={38}
                height={38}
              />
            </Pressable>
          </View>
        ))}
      </View>
    </Field>
  );
}

function Customize({
  look,
  choose,
  hideCharacters = false,
}: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
  readonly hideCharacters?: boolean;
}) {
  const gt = useGT();
  return (
    <>
      {hideCharacters ? null : <CharacterGrid look={look} choose={choose} />}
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
      <Field label={gt`Reaction, up to three in order`} value={look.gesture.join(" + ")}>
        <View className="flex-row flex-wrap gap-2">
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              selected={look.gesture.includes(gesture)}
              onPress={() => choose({ ...look, gesture: toggleBotGesture(look.gesture, gesture) })}
            />
          ))}
        </View>
      </Field>
    </>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotAppearance;
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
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
              <SvgXml xml={botPortrait(idea.look)} width={44} height={44} />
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
      {onAskBot === undefined ? null : (
        <View className="flex-row items-center gap-3 border-t border-border-subtle pt-4">
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            {gt`${{ name: profile.name }} can also choose its own look in a new thread.`}
          </Text>
          <Button
            size="compact"
            label={gt`Ask ${{ name: profile.name }}`}
            onPress={() => onAskBot(gt`Design a look that suits you and set it.`)}
          />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: advanced }}
        className="min-h-11 flex-row items-center gap-1.5 active:opacity-60"
        onPress={() => setAdvanced(!advanced)}
      >
        <SymbolView
          name={advanced ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <Text className="text-sm text-foreground-muted">
          <T>Use a design from any model</T>
        </Text>
      </Pressable>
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
            placeholder={JSON.stringify(look)}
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
  const { draft, change } = props;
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
      <Field label={gt`Role`}>
        <AppTextInput
          accessibilityLabel={gt`Role`}
          value={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={gt`Reviewer`}
          onChangeText={(role) => change({ role })}
        />
      </Field>
      <BotModelField
        environmentId={props.environmentId}
        projectId={props.projectId}
        value={draft.modelPreference ?? null}
        mode="edit"
        onPress={props.onPickModel}
      />
      <Field label={gt`About`}>
        <AppTextInput
          multiline
          accessibilityLabel={gt`About`}
          value={draft.about}
          maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
          placeholder={gt`Looks for edge cases and missing tests.`}
          onChangeText={(about) => change({ about })}
        />
      </Field>
      <Field label={gt`Instructions`}>
        <AppTextInput
          multiline
          className="min-h-32"
          textAlignVertical="top"
          accessibilityLabel={gt`Instructions`}
          value={draft.instructions}
          maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
          onChangeText={(instructions) => change({ instructions })}
        />
        <Text className="text-xs text-foreground-muted">
          <T>Threads that already started keep the instructions they began with.</T>
        </Text>
      </Field>
    </>
  );
}
