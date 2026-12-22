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
  runAtomCommand,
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
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { Fragment, type ReactNode, useRef, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { copyText } from "../../platform/native.ts";
import {
  agentProfileAtoms,
  agentProfilesCreateCommand,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { Chip } from "../thread/AgentRequestCards.tsx";
import { confirmAlert } from "../../ui/uikit.ts";
import {
  buildModelOptions,
  findModelOption,
  groupByProvider,
} from "../modelPicker/modelOptions.ts";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { BotBackRow, BotNote, BotPage, BotTextField } from "./BotPage.tsx";
import { BotImage, BotStage, type BotStageHandle } from "./BotStage.tsx";

type Tab = "customize" | "design" | "role";

const quiet = { reportFailure: false } as const;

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
  readonly back: ReactNode;
  readonly onClose: () => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const { profile, environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const stage = useRef<BotStageHandle>(null);
  const current = botAppearance(profile);
  const [look, setLook] = useState(current);
  const [comparing, setComparing] = useState(false);
  const [tab, setTab] = useState<Tab>("customize");
  const [saved, setSaved] = useState<BotRoleDraft | null>(null);
  const [draft, setDraft] = useState<BotRoleDraft | null>(null);
  const [previous, setPrevious] = useState<BotAppearance | null | undefined>(undefined);
  const [pickingModel, setPickingModel] = useState(false);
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
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesGetCommand,
      { environmentId, input: { profileId: profile.id } },
      quiet,
    );
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t load this bot."))));
      return;
    }
    setSaved(botRoleDraftOf(result.value));
    setDraft(botRoleDraftOf(result.value));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const before = profile.appearance ?? null;
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      {
        environmentId,
        input: {
          profileId: profile.id,
          ...(lookChanged ? { appearance: look } : {}),
          ...(roleChanged ? botRoleInput(draft, saved) : {}),
        },
      },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t save this bot."))));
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
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId: profile.id, appearance: previous } },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t undo the new look."))));
      return;
    }
    setPrevious(undefined);
    setLook(
      botAppearance({ id: profile.id, ...(previous === null ? {} : { appearance: previous }) }),
    );
  };

  return (
    <BotPage
      footer={
        pickingModel ? (
          <Button
            tone="primary"
            fullWidth
            label={m(msg("Done"))}
            onPress={() => setPickingModel(false)}
          />
        ) : lookChanged || roleChanged ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View layout={{ flex: 1 }}>
              <Button
                tone="primary"
                fullWidth
                disabled={busy || (roleChanged && draft.name.trim() === "")}
                label={roleChanged ? m(msg("Save changes")) : m(msg("Apply look"))}
                onPress={() => void save()}
              />
            </View>
            {lookChanged ? (
              <Button
                compact
                tone="text"
                disabled={busy}
                label={m(msg("Reset look"))}
                onPress={() => choose(current)}
              />
            ) : null}
          </View>
        ) : previous === undefined ? (
          <Button fullWidth label={m(msg("Done"))} onPress={props.onClose} />
        ) : (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text fontSize={14} color={theme.muted} numberOfLines={2} layout={{ flex: 1 }}>
              {m(msg`${{ name: profile.name }} has a new look`)}
            </Text>
            <Button
              compact
              tone="text"
              disabled={busy}
              label={m(msg("Undo"))}
              onPress={() => void undo()}
            />
            <Button compact label={m(msg("Done"))} onPress={props.onClose} />
          </View>
        )
      }
    >
      {pickingModel && draft !== null ? (
        <>
          <BotBackRow
            key="model-back"
            title={m(msg("Model"))}
            onPress={() => setPickingModel(false)}
          />
          <BotModelPickerView
            key="model-picker"
            environmentId={environmentId}
            projectId={profile.projectIds[0] ?? null}
            value={draft.modelPreference ?? null}
            onSelect={(modelPreference) => {
              setDraft((latest) => (latest === null ? latest : { ...latest, modelPreference }));
              setPickingModel(false);
            }}
          />
        </>
      ) : (
        <>
          {props.back}
          <BotStage key="stage" ref={stage} look={comparing ? current : look} />
          <View key="compare" layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <CompareButton
              look={current}
              selected={comparing}
              label={m(
                msg({ context: "the look a bot has now, next to a preview of a new one" })`Current`,
              )}
              onPress={() => setComparing(true)}
            />
            <Icon name="arrow.right" size={12} color={theme.muted} />
            <CompareButton
              look={look}
              selected={!comparing}
              label={m(msg("Preview"))}
              onPress={() => setComparing(false)}
            />
            <View layout={{ flex: 1 }} />
            <Button
              compact
              tone="text"
              icon="play"
              label={m(msg({ context: "play an animation" })`Play`)}
              onPress={() => stage.current?.play()}
            />
          </View>
          <SegmentedControl
            key="tabs"
            selected={tab}
            onSelect={(next) => void openTab(next)}
            options={[
              { value: "customize", label: m(msg("Customize")) },
              { value: "design", label: m(msg("Design")) },
              { value: "role", label: m(msg("Role")) },
            ]}
          />
          {tab === "customize" ? (
            <Customize key="customize" look={look} choose={choose} />
          ) : tab === "design" ? (
            <Design
              key="design"
              profile={profile}
              current={current}
              look={look}
              choose={choose}
              onAskBot={props.onAskBot}
            />
          ) : draft === null ? (
            error === null ? (
              <BotNote key="loading">{m(msg("Loading…"))}</BotNote>
            ) : null
          ) : (
            <BotRoleFields
              key="role"
              environmentId={environmentId}
              projectId={profile.projectIds[0] ?? null}
              draft={draft}
              change={(patch) =>
                setDraft((latest) => (latest === null ? latest : { ...latest, ...patch }))
              }
              onPickModel={() => setPickingModel(true)}
            />
          )}
          {error === null ? null : (
            <BotNote key="error" tone="danger">
              {error}
            </BotNote>
          )}
        </>
      )}
    </BotPage>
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
  readonly back?: ReactNode;
  readonly onBack?: () => void;
  readonly onConfigure: (starter?: BotStarter) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const [selected, setSelected] = useState<BotStarter>(BOT_STARTERS[0]);
  return (
    <BotPage
      footer={
        props.canCreate || props.onBack !== undefined ? (
          <>
            {props.canCreate ? (
              <Button
                tone="primary"
                fullWidth
                label={m(msg`Set up ${{ name: selected.name }}`)}
                onPress={() => props.onConfigure(selected)}
              />
            ) : null}
            <View layout={{ flexDirection: "row", justifyContent: "center" }}>
              {props.onBack !== undefined ? (
                <Button
                  compact
                  tone="text"
                  icon="arrow.left"
                  label={m(msg("Back"))}
                  onPress={props.onBack}
                />
              ) : null}
              {props.canCreate ? (
                <Button
                  compact
                  tone="text"
                  icon="plus"
                  label={m(msg("Create custom bot"))}
                  onPress={() => props.onConfigure(undefined)}
                />
              ) : null}
            </View>
          </>
        ) : undefined
      }
    >
      {props.back}
      <View key="starters" layout={{ flexDirection: "row", gap: 4 }}>
        {BOT_STARTERS.map((item) => (
          <Pressable
            key={item.name}
            layout={{ flex: 1, alignItems: "center", gap: 4, paddingTop: 8, paddingBottom: 8 }}
            style={{ cornerRadius: 16, background: selected === item ? theme.subtle : undefined }}
            onPress={() => setSelected(item)}
          >
            <BotImage svg={botPortrait(item.look)} size={40} />
            <Text color={theme.foreground} fontSize={12} numberOfLines={1}>
              {item.name}
            </Text>
          </Pressable>
        ))}
      </View>
      <BotStage key="stage" look={selected.look} />
      <View key="about" layout={{ gap: 4 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={18}
            fontWeight="bold"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flexShrink: 1 }}
          >
            {selected.name}
          </Text>
          <View
            layout={{
              flexShrink: 1,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 4,
              paddingBottom: 4,
            }}
            style={{ background: theme.subtle, cornerRadius: 12 }}
          >
            <Text fontSize={12} color={theme.muted} numberOfLines={1}>
              {m(selected.role)}
            </Text>
          </View>
        </View>
        <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
          {m(selected.about)}
        </Text>
      </View>
    </BotPage>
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
  const m = useMessages();
  const theme = useTheme();
  const stage = useRef<BotStageHandle>(null);
  const allowed = useCanCreateBot(environmentId);
  const liveProfiles = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const profiles = agentProfileSummariesOf(liveProfiles);
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const projects = allProjects
    .filter((project) => project.environmentId === environmentId && project.archivedAt == null)
    .sort((left, right) => left.title.localeCompare(right.title));
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);

  const [starter, setStarter] = useState<BotStarter | null>(initialStarter ?? null);
  const [presetVersion, setPresetVersion] = useState(0);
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
      scratchWorkspaceRoot: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))
        ?.scratchWorkspaceRoot,
    });
  const selectedProjectLabel =
    projectId === null
      ? m(msg("All projects"))
      : (projects.find((project) => project.id === projectId)?.title ?? m(msg("All projects")));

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
    setPresetVersion((v) => v + 1);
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
    void confirmAlert({
      title: m(msg("Discard this bot draft?")),
      message: "",
      confirmTitle: m(msg("Discard")),
      destructive: true,
    }).then((ok) => {
      if (ok) props.onCancel?.();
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
      const result = await runAtomCommand(
        appAtomRegistry,
        agentProfilesCreateCommand,
        {
          environmentId,
          input: creation.profile,
        },
        quiet,
      );
      if (result._tag === "Failure") {
        setBusy(false);
        setError(failureOf(result, m(msg("Couldn’t create the bot."))));
        return;
      }
      bot = result.value;
      // The profile exists now; retrying only updates appearance so it never clones the bot.
      setCreated(bot);
    }
    const styled = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      {
        environmentId,
        input: { profileId: bot.id, appearance: look },
      },
      quiet,
    );
    setBusy(false);
    if (styled._tag === "Failure") {
      setError(
        failureOf(styled, m(msg("Couldn’t save the look. Retry or edit the bot to try again."))),
      );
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
    <BotPage
      footer={
        pickingModel ? (
          <Button
            tone="primary"
            fullWidth
            label={m(msg("Done"))}
            onPress={() => setPickingModel(false)}
          />
        ) : customizing ? (
          <Button
            tone="primary"
            fullWidth
            label={m(msg("Done"))}
            onPress={() => setCustomizing(false)}
          />
        ) : canChat ? (
          <>
            <Button
              tone="primary"
              fullWidth
              icon="bubble.left"
              disabled={!valid || busy}
              label={m(msg("Create and chat"))}
              onPress={() => void save(true)}
            />
            <View layout={{ flexDirection: "row", justifyContent: "center" }}>
              <Button
                compact
                tone="text"
                disabled={!valid || busy}
                label={m(msg("Create bot"))}
                onPress={() => void save(chatAfterSave && created !== null)}
              />
            </View>
          </>
        ) : (
          <Button
            tone="primary"
            fullWidth
            disabled={!valid || busy}
            label={created !== null ? m(msg("Retry")) : m(msg("Create bot"))}
            onPress={() => void save(chatAfterSave && created !== null)}
          />
        )
      }
    >
      {pickingModel ? (
        <>
          <BotBackRow
            key="model-back"
            title={m(msg("Model"))}
            onPress={() => setPickingModel(false)}
          />
          <BotModelPickerView
            key="model-picker"
            environmentId={environmentId}
            projectId={projectId ?? chatProjectId}
            value={draft.modelPreference ?? null}
            onSelect={(modelPreference) => {
              setDraft((latest) => ({ ...latest, modelPreference }));
              setPickingModel(false);
            }}
          />
        </>
      ) : (
        <>
          {props.onCancel ? (
            <BotBackRow key="back" title={m(msg("Create bot"))} onPress={goBack} />
          ) : null}
          {created === null ? (
            <View key="presets" layout={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              <Pressable
                onPress={() => selectPreset(null)}
                layout={{
                  width: 64,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 4,
                  paddingTop: 6,
                  paddingBottom: 6,
                }}
                style={{
                  cornerRadius: 14,
                  background: starter === null ? theme.subtle : undefined,
                }}
              >
                <View
                  layout={{
                    width: 40,
                    height: 40,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                  }}
                  style={{ borderColor: theme.border, cornerRadius: 20 }}
                >
                  <Icon name="plus" size={16} color={theme.muted} />
                </View>
                <Text color={theme.foreground} fontSize={12} numberOfLines={1}>
                  {m(msg("Custom"))}
                </Text>
              </Pressable>
              {BOT_STARTERS.map((item) => (
                <Pressable
                  key={item.name}
                  layout={{
                    width: 64,
                    alignItems: "center",
                    gap: 4,
                    paddingTop: 6,
                    paddingBottom: 6,
                  }}
                  style={{
                    cornerRadius: 14,
                    background: starter === item ? theme.subtle : undefined,
                  }}
                  onPress={() => selectPreset(item)}
                >
                  <BotImage svg={botPortrait(item.look)} size={40} />
                  <Text color={theme.foreground} fontSize={12} numberOfLines={1}>
                    {item.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <BotStage key="stage" ref={stage} look={look} />
          {name ? (
            <Text key="identity" fontSize={16} color={theme.foreground} numberOfLines={1}>
              {[name, role].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
          <View
            key="look-controls"
            layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
          >
            <Button
              compact
              tone="text"
              icon={customizing ? "arrow.left" : "paintbrush"}
              label={customizing ? m(msg("Back to details")) : m(msg("Customize look"))}
              onPress={() => setCustomizing(!customizing)}
            />
            <Button
              compact
              tone="text"
              icon="play"
              label={m(msg({ context: "play an animation" })`Play`)}
              onPress={() => stage.current?.play()}
            />
          </View>
          <CharacterGrid key="characters" look={look} choose={chooseLook} />
          {customizing ? (
            <Customize key="customize" look={look} choose={chooseLook} hideCharacters />
          ) : created !== null || busy ? (
            // Shown while saving too: the fields must not take edits the save has already missed.
            <View
              key="created-summary"
              layout={{
                gap: 6,
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 12,
                paddingBottom: 12,
              }}
              style={{ background: theme.subtle, cornerRadius: 16 }}
            >
              <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                {`${name} · ${role}`}
              </Text>
              <Text fontSize={14} color={theme.muted} numberOfLines={0}>
                {creation.profile.instructions}
              </Text>
              <BotNote>{selectedProjectLabel}</BotNote>
            </View>
          ) : (
            <View key={`fields:${presetVersion}`} layout={{ gap: 16 }}>
              <Field label={m(msg("Name"))}>
                <BotTextField
                  defaultValue={draft.name}
                  placeholder={m(msg("Nova"))}
                  maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
                  onChange={(nextName) => setDraft((latest) => ({ ...latest, name: nextName }))}
                />
                {duplicate ? (
                  <BotNote tone="danger">{m(msg("Choose a different name."))}</BotNote>
                ) : null}
              </Field>
              <Field label={m(msg("Role"))}>
                <BotTextField
                  defaultValue={draft.role}
                  maxLength={BOT_ROLE_MAX_CHARS}
                  placeholder={m(msg("Reviewer"))}
                  onChange={(nextRole) => setDraft((latest) => ({ ...latest, role: nextRole }))}
                />
              </Field>
              <Field label={m(msg("Ongoing responsibility"))}>
                <BotTextField
                  defaultValue={draft.instructions}
                  maxLength={BOT_RESPONSIBILITY_MAX_CHARS}
                  minHeight={96}
                  placeholder={m(msg("Looks for edge cases and missing tests."))}
                  onChange={(instructions) =>
                    setDraft((latest) => ({ ...latest, about: instructions, instructions }))
                  }
                />
                <BotNote>
                  {m(msg("This guides every new chat. Give it a task when you’re ready."))}
                </BotNote>
              </Field>
              <BotModelField
                environmentId={environmentId}
                projectId={projectId ?? chatProjectId}
                value={draft.modelPreference ?? null}
                mode="create"
                onPress={() => setPickingModel(true)}
              />
              {([false, true] as const).map((chat) => {
                if (chat && (projectId !== null || !canChat)) return null;
                const selectedId = chat ? chatProjectId : projectId;
                const selectedLabel = chat
                  ? (projects.find((p) => p.id === chatProjectId)?.title ?? selectedProjectLabel)
                  : selectedProjectLabel;
                const fieldLabel = chat ? m(msg("Chat in")) : m(msg("Project"));
                return (
                  <Field key={chat ? "chat" : "access"} label={fieldLabel} value={selectedLabel}>
                    {projects.length > 0 ? (
                      <View
                        layout={{
                          minHeight: 44,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingLeft: 14,
                          paddingRight: 14,
                          borderWidth: 1,
                        }}
                        style={{
                          background: theme.inputBackground,
                          borderColor: theme.inputBorder,
                          cornerRadius: 16,
                        }}
                      >
                        <Text
                          fontSize={14}
                          color={theme.foreground}
                          numberOfLines={1}
                          layout={{ flex: 1 }}
                        >
                          {selectedLabel}
                        </Text>
                        <Icon name="chevron.down" size={12} color={theme.muted} />
                        <MenuOverlay
                          accessibilityTitle={fieldLabel}
                          items={[
                            ...(chat
                              ? []
                              : [
                                  {
                                    id: "",
                                    title: m(msg("All projects")),
                                    group: "",
                                    on: projectId === null,
                                  },
                                ]),
                            ...projects.map((project) => ({
                              id: project.id,
                              title: project.title,
                              group: "",
                              on: project.id === selectedId,
                            })),
                          ]}
                          onSelect={(id) => {
                            const picked = projects.find((project) => project.id === id);
                            if (chat) setChatId(picked?.id ?? null);
                            else setProjectId(picked?.id ?? null);
                          }}
                        />
                      </View>
                    ) : null}
                  </Field>
                );
              })}
            </View>
          )}
          {error !== null || !allowed ? (
            <BotNote key="error" tone="danger">
              {error ?? m(msg("You don’t have permission to create bots."))}
            </BotNote>
          ) : null}
        </>
      )}
    </BotPage>
  );
}

function CompareButton(props: {
  readonly look: BotAppearance;
  readonly selected: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 10,
        paddingRight: 10,
      }}
      style={{ background: props.selected ? theme.subtle : undefined, cornerRadius: 12 }}
    >
      <BotImage svg={botPortrait(props.look)} size={24} />
      <Text
        fontSize={14}
        fontWeight="medium"
        color={props.selected ? theme.foreground : theme.muted}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 8 }}>
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
          {props.label}
        </Text>
        {props.value === undefined ? null : (
          <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}

const WRAP = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

export function CharacterGrid(props: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
}) {
  const { look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  return (
    <Field label={m(msg("Character"))} value={look.character}>
      <View layout={WRAP}>
        {BOT_CHARACTERS.map((character) => (
          <Pressable
            key={character}
            onPress={() => choose(botCharacterPreview(look, character))}
            layout={{
              width: 48,
              height: 48,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 2,
            }}
            style={{
              background: theme.subtle,
              cornerRadius: 12,
              borderColor: look.character === character ? theme.primary : "transparent",
            }}
          >
            <BotImage svg={botPortrait(botCharacterPreview(look, character))} size={36} />
          </Pressable>
        ))}
      </View>
    </Field>
  );
}

function Customize(props: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
  readonly hideCharacters?: boolean;
}) {
  const { look, choose, hideCharacters = false } = props;
  const theme = useTheme();
  const m = useMessages();
  return (
    <View layout={{ gap: 20 }}>
      {hideCharacters ? null : <CharacterGrid look={look} choose={choose} />}
      <Field label={m(msg("Color"))} value={look.color}>
        <View layout={WRAP}>
          {BOT_COLORS.map((color) => (
            <Pressable
              key={color}
              onPress={() => choose({ ...look, color })}
              layout={{
                width: 40,
                height: 40,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 2,
              }}
              style={{
                cornerRadius: 20,
                borderColor: look.color === color ? theme.foreground : "transparent",
              }}
            >
              <View
                layout={{ width: 26, height: 26 }}
                style={{ background: botTint(color), cornerRadius: 13 }}
              />
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label={m(msg("Accessory"))} value={look.accessory}>
        <View layout={WRAP}>
          {BOT_ACCESSORIES.map((accessory) => (
            <Chip
              key={accessory}
              label={accessory}
              disabled={false}
              selected={look.accessory === accessory}
              onPress={() => choose({ ...look, accessory })}
            />
          ))}
        </View>
      </Field>
      <Field label={m(msg("Reaction, up to three in order"))} value={look.gesture.join(" + ")}>
        <View layout={WRAP}>
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              disabled={false}
              selected={look.gesture.includes(gesture)}
              onPress={() => choose({ ...look, gesture: toggleBotGesture(look.gesture, gesture) })}
            />
          ))}
        </View>
      </Field>
    </View>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotAppearance;
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const { profile, current, look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  const [round, setRound] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [recipe, setRecipe] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <View layout={{ gap: 16 }}>
      <View layout={{ gap: 4 }}>
        <View
          layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
            {m(msg("Ready-made looks"))}
          </Text>
          <Button
            compact
            tone="text"
            icon="arrow.clockwise"
            label={m(msg("More"))}
            onPress={() => setRound(round + 1)}
          />
        </View>
        {botLookIdeas(current, round).map((idea) => {
          const picked = sameBotLook(idea.look, look);
          const summary = botLookSummary(idea.look);
          return (
            <Pressable
              key={summary}
              onPress={() => choose(idea.look)}
              layout={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 8,
                paddingBottom: 8,
              }}
              style={{ background: picked ? theme.subtle : undefined, cornerRadius: 16 }}
            >
              <BotImage svg={botPortrait(idea.look)} size={44} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                  {m(idea.name)}
                </Text>
                <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                  {summary}
                </Text>
              </View>
              {picked ? <Icon name="checkmark" size={14} color={theme.foreground} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text fontSize={12} color={theme.muted} numberOfLines={0} layout={{ flex: 1 }}>
          {m(msg`${{ name: profile.name }} can also choose its own look in a new thread.`)}
        </Text>
        <Button
          compact
          label={m(msg`Ask ${{ name: profile.name }}`)}
          onPress={() => props.onAskBot(m(msg("Design a look that suits you and set it.")))}
        />
      </View>
      <Pressable
        onPress={() => setAdvanced(!advanced)}
        layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Icon name={advanced ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Use a design from any model"))}
        </Text>
      </Pressable>
      {advanced ? (
        <View layout={{ gap: 12 }}>
          <BotNote>
            {m(msg("Copy the brief into any model, then paste the JSON it answers with."))}
          </BotNote>
          <Button
            compact
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={m(msg("Copy brief"))}
            onPress={() => {
              copyText(botLookBrief(profile));
              setCopied(true);
            }}
          />
          <BotTextField
            defaultValue={recipe}
            placeholder={JSON.stringify(look)}
            maxLength={600}
            minHeight={88}
            onChange={(text) => {
              setRecipe(text);
              setInvalid(false);
            }}
          />
          {invalid ? (
            <BotNote tone="danger">
              {m(msg("Use a listed character, color and accessory, and one to three reactions."))}
            </BotNote>
          ) : null}
          <Button
            compact
            disabled={recipe.trim() === ""}
            label={m(msg("Preview design"))}
            onPress={() => {
              const next = parseBotLook(recipe);
              setInvalid(next === null);
              if (next !== null) choose(next);
            }}
          />
        </View>
      ) : null}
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
  const m = useMessages();
  const { draft, change } = props;
  return (
    <View layout={{ gap: 16 }}>
      <Field label={m(msg("Name"))}>
        <BotTextField
          defaultValue={draft.name}
          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
          onChange={(name) => change({ name })}
        />
      </Field>
      <Field label={m(msg("Role"))}>
        <BotTextField
          defaultValue={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={m(msg("Reviewer"))}
          onChange={(role) => change({ role })}
        />
      </Field>
      <BotModelField
        environmentId={props.environmentId}
        projectId={props.projectId}
        value={draft.modelPreference ?? null}
        mode="edit"
        onPress={props.onPickModel}
      />
      <Field label={m(msg("About"))}>
        <BotTextField
          defaultValue={draft.about}
          maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
          minHeight={72}
          placeholder={m(msg("Looks for edge cases and missing tests."))}
          onChange={(about) => change({ about })}
        />
      </Field>
      <Field label={m(msg("Instructions"))}>
        <BotTextField
          defaultValue={draft.instructions}
          maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
          minHeight={128}
          onChange={(instructions) => change({ instructions })}
        />
        <BotNote>
          {m(msg("Threads that already started keep the instructions they began with."))}
        </BotNote>
      </Field>
    </View>
  );
}

function BotModelField(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly value: ModelSelection | null;
  readonly mode: "create" | "edit";
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const options = buildModelOptions(config, props.value, props.projectId);
  const matched = findModelOption(config, options, props.value);
  const label =
    props.value === null ? m(msg("Automatic")) : matched ? matched.shortName : props.value.model;
  const note =
    props.value === null
      ? m(msg("Uses the chat’s model or your default for new chats."))
      : props.mode === "edit"
        ? m(msg("Existing chats keep their model."))
        : m(msg("Used for new chats, tasks and mentions."));

  return (
    <Field label={m(msg("Bot model"))}>
      <Pressable
        onPress={props.onPress}
        layout={{
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingLeft: 14,
          paddingRight: 14,
          borderWidth: 1,
        }}
        style={{
          background: theme.inputBackground,
          borderColor: theme.inputBorder,
          cornerRadius: 16,
        }}
      >
        <View layout={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
          {matched ? <ProviderIcon driver={matched.driver} size={14} /> : null}
          <Text fontSize={14} color={theme.foreground} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {label}
          </Text>
          {matched ? (
            <Text fontSize={12} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
              {matched.providerLabel}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron.right" size={12} color={theme.muted} />
      </Pressable>
      <BotNote>{note}</BotNote>
    </Field>
  );
}

function BotModelPickerView(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly value: ModelSelection | null;
  readonly onSelect: (next: ModelSelection | null) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const options = buildModelOptions(config, props.value, props.projectId);
  const matched = findModelOption(config, options, props.value);
  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(normalized) ||
          option.shortName.toLowerCase().includes(normalized) ||
          option.providerLabel.toLowerCase().includes(normalized) ||
          option.selection.model.toLowerCase().includes(normalized),
      )
    : options;
  const groups = groupByProvider(filtered);
  const showAutomatic = normalized === "" || m(msg("Automatic")).toLowerCase().includes(normalized);

  return (
    <View layout={{ gap: 16 }}>
      {options.length >= 6 ? (
        <BotTextField
          defaultValue={query}
          maxLength={120}
          placeholder={m(msg("Search models"))}
          onChange={setQuery}
        />
      ) : null}
      {showAutomatic ? (
        <Pressable
          onPress={() => props.onSelect(null)}
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 12,
            paddingBottom: 12,
            borderWidth: 1,
          }}
          style={{
            background: props.value === null ? theme.subtle : theme.inputBackground,
            borderColor: props.value === null ? theme.primary : theme.border,
            cornerRadius: 16,
          }}
        >
          <View layout={{ flex: 1, gap: 2 }}>
            <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
              {m(msg("Automatic"))}
            </Text>
            <Text fontSize={12} color={theme.muted} numberOfLines={0}>
              {m(msg("Uses the chat’s model or your default for new chats."))}
            </Text>
          </View>
          {props.value === null ? (
            <Icon name="checkmark" size={14} color={theme.foreground} />
          ) : null}
        </Pressable>
      ) : null}
      {groups.map((group) => (
        <View key={group.providerKey} layout={{ gap: 6 }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4 }}>
            <ProviderIcon driver={group.driver} size={14} />
            <Text fontSize={12} fontWeight="medium" color={theme.muted} numberOfLines={1}>
              {group.providerLabel}
            </Text>
          </View>
          <View
            layout={{ borderWidth: 1 }}
            style={{
              background: theme.inputBackground,
              borderColor: theme.border,
              cornerRadius: 16,
            }}
          >
            {group.models.map((model, index) => {
              const selected =
                (matched !== null && matched.key === model.key) ||
                sameBotModel(props.value, model.selection);
              return (
                <Fragment key={model.key}>
                  {index > 0 ? (
                    <View
                      layout={{ height: 1, marginLeft: 14 }}
                      style={{ background: theme.border }}
                    />
                  ) : null}
                  <Pressable
                    onPress={() => props.onSelect(model.selection)}
                    layout={{
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingLeft: 14,
                      paddingRight: 14,
                      paddingTop: 10,
                      paddingBottom: 10,
                    }}
                    style={{
                      background: selected ? theme.subtle : undefined,
                    }}
                  >
                    <Text
                      fontSize={14}
                      {...(selected ? { fontWeight: "medium" as const } : {})}
                      color={theme.foreground}
                      numberOfLines={1}
                      layout={{ flex: 1 }}
                    >
                      {model.label}
                    </Text>
                    {selected ? <Icon name="checkmark" size={14} color={theme.foreground} /> : null}
                  </Pressable>
                </Fragment>
              );
            })}
          </View>
        </View>
      ))}
      {groups.length === 0 ? (
        <BotNote>
          {normalized ? m(msg("No matching models")) : m(msg("No models are available right now."))}
        </BotNote>
      ) : null}
    </View>
  );
}
