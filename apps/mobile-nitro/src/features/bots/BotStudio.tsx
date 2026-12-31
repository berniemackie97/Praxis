import { useAtomValue } from "@effect/atom-react";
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
  runAtomCommand,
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
import { msg } from "gt-i18n";
import { Text, type TextInputRef, View } from "nitro-ui-renderer";
import { Fragment, type ReactNode, useRef, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { copyText } from "../../platform/native.ts";
import {
  agentProfileAtoms,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles.ts";
import { projectEnvironment } from "../../state/projects.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentProjects } from "../../state/threads.ts";
import { BotLookPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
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
import { RUNTIME_MODE_CHOICES } from "../modelPicker/ModelPicker.tsx";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";
import { BotBackRow, BotNote, BotPage, BotTextField, focusInput } from "./BotPage.tsx";
import { BotMindButton, BotMindView, LearningSwitch, useBotProviderName } from "./BotMind.tsx";
import { BotSpendNotice } from "./BotSpendNotice.tsx";
import { BotStage, type BotStageHandle } from "./BotStage.tsx";
import { CustomLooks, DesignRequest } from "./CustomLooks.tsx";
import { Field } from "./Field.tsx";
import { MoreRow } from "./MoreRow.tsx";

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
  const [previous, setPrevious] = useState<BotLook | null | undefined>(undefined);
  const [pickingModel, setPickingModel] = useState(false);
  const [showingMind, setShowingMind] = useState(false);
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
          ...(lookChanged ? botLookInput(look) : {}),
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
      { environmentId, input: { profileId: profile.id, ...botLookInput(previous) } },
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

  const bot = { environmentId, profileId: profile.id, name: profile.name };

  if (showingMind) {
    const showStudio = () => setShowingMind(false);
    return (
      <BotMindView
        bot={bot}
        back={
          <BotBackRow
            key="mind-back"
            title={m(msg`What ${{ name: profile.name }} knows`)}
            onPress={showStudio}
          />
        }
        onDone={showStudio}
      />
    );
  }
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
                disabled={busy || (roleChanged && !isBotRoleReady(draft))}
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
          <BotSpendNotice key="spending" bot={bot} environmentId={environmentId} />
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
            <View key="customize" layout={{ gap: 20 }}>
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
                <BotNote>
                  {m(msg("This character is a picture, with its own colors and reactions."))}
                </BotNote>
              )}
            </View>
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
            <Fragment key="role">
              <BotRoleFields
                environmentId={environmentId}
                projectId={profile.projectIds[0] ?? null}
                draft={draft}
                change={(patch) =>
                  setDraft((latest) => (latest === null ? latest : { ...latest, ...patch }))
                }
                onPickModel={() => setPickingModel(true)}
              />
              <BotMindButton {...bot} onPress={() => setShowingMind(true)} />
            </Fragment>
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

export function useCanCreateBot(environmentId: EnvironmentId): boolean {
  const canCreate = useAtomValue(agentProfileAtoms.meet.permissionAtom(environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  return canCreate && canUpdate;
}

export function StarterBots(props: {
  readonly canCreate: boolean;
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
      <View key="starters" layout={{ flexDirection: "row", gap: 4 }}>
        {BOT_STARTERS.map((item) => (
          <Pressable
            key={item.name}
            layout={{ flex: 1, alignItems: "center", gap: 4, paddingTop: 8, paddingBottom: 8 }}
            style={{ cornerRadius: 16, background: selected === item ? theme.subtle : undefined }}
            onPress={() => setSelected(item)}
          >
            <BotLookPortrait look={item.look} size={40} />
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

export function BotCreateForm(props: {
  readonly environmentId: EnvironmentId;
  readonly initialStarter?: BotStarter;
  readonly onCancel?: () => void;
  readonly onCreated: (bot: Pick<AgentProfileSummary, "id">, chatProjectId: ProjectId) => void;
}) {
  const { environmentId } = props;
  const m = useMessages();
  const theme = useTheme();
  const stage = useRef<BotStageHandle>(null);
  const briefInput = useRef<TextInputRef>(null);
  const [openBrief] = useState(() => {
    let focused = false;
    return (input: TextInputRef | null) => {
      briefInput.current = input;
      // The field also comes back after a failed try, when the error needs the attention.
      if (!focused) focusInput(input);
      focused = true;
    };
  });
  const allowed = useCanCreateBot(environmentId);
  const profiles = agentProfileSummariesOf(useAtomValue(agentProfileAtoms.profiles(environmentId)));
  const projects = useAtomValue(environmentProjects.projectsAtom)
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
  const ready = allowed && meeting.valid && !busy;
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
    void confirmAlert({
      title: m(msg("Discard this bot draft?")),
      message: "",
      confirmTitle: m(msg("Discard")),
      destructive: true,
    }).then((ok) => {
      if (ok) props.onCancel?.();
    });
  };
  const meet = async () => {
    if (!ready) return;
    setProblem(null);
    setProgress("busy");
    const slow = setTimeout(() => setProgress("slow"), BOT_MEETING_SLOW_MS);
    const result = await meetBot(
      appAtomRegistry,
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
      <BotPage
        footer={
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Button
              tone="text"
              label={m(msg("Pick for me"))}
              onPress={() => {
                edit({ look: null });
                setPicking(null);
              }}
            />
            <View layout={{ flex: 1 }}>
              <Button
                tone="primary"
                fullWidth
                label={m(msg("Done"))}
                onPress={() => setPicking(null)}
              />
            </View>
          </View>
        }
      >
        <BotBackRow
          key="look-back"
          title={m(msg("Choose a look"))}
          onPress={() => setPicking(null)}
        />
        <BotStage key="stage" ref={stage} look={look} />
        <CharacterGrid key="characters" look={look} choose={chooseLook} />
        <Customize key="customize" look={look} choose={chooseLook} />
      </BotPage>
    );
  }
  if (picking === "model") {
    return (
      <BotPage
        footer={
          <Button
            tone="primary"
            fullWidth
            label={m(msg("Done"))}
            onPress={() => setPicking(null)}
          />
        }
      >
        <BotBackRow key="model-back" title={m(msg("Model"))} onPress={() => setPicking(null)} />
        <BotModelPickerView
          key="model-picker"
          environmentId={environmentId}
          projectId={draft.projectId}
          value={draft.modelPreference}
          onSelect={(modelPreference) => {
            edit({ modelPreference });
            setPicking(null);
          }}
        />
      </BotPage>
    );
  }
  const message = !allowed
    ? m(msg("You don’t have permission to create bots."))
    : problem === null || problem === "name"
      ? null
      : problem.message;
  return (
    <BotPage
      footer={
        <Button
          tone="primary"
          fullWidth
          icon="bubble.left"
          disabled={!ready}
          label={progress === "slow" ? m(msg("Meeting your bot…")) : m(msg("Start chatting"))}
          onPress={() => void meet()}
        />
      }
    >
      {props.onCancel ? (
        <BotBackRow key="back" title={m(msg("Create bot"))} onPress={goBack} />
      ) : null}
      <View key="brief" layout={{ gap: 12 }}>
        <Text fontSize={18} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
          {m(msg("Who would you like to talk to?"))}
        </Text>
        {busy ? (
          // A field would take edits that the request misses.
          <BotNote>{draft.brief}</BotNote>
        ) : (
          <BotTextField
            inputRef={openBrief}
            defaultValue={draft.brief}
            maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
            minHeight={96}
            placeholder={m(msg("Describe them in a sentence"))}
            onChange={(brief) => edit({ brief })}
            onSubmit={() => void meet()}
          />
        )}
        {draft.brief === "" ? (
          <View layout={{ gap: 8 }}>
            {BOT_BRIEF_EXAMPLES.map((example) => (
              <Pressable
                key={m(example)}
                layout={{
                  minHeight: 44,
                  justifyContent: "center",
                  paddingLeft: 14,
                  paddingRight: 14,
                  paddingTop: 8,
                  paddingBottom: 8,
                }}
                style={{ background: theme.subtle, cornerRadius: 16 }}
                onPress={() => {
                  edit({ brief: m(example) });
                  briefInput.current?.setText(m(example));
                  briefInput.current?.focus();
                }}
              >
                <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
                  {m(example)}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
      <LearningSwitch
        key="learning"
        checked={draft.learnsFromChats}
        disabled={busy}
        onChange={(learnsFromChats) => edit({ learnsFromChats })}
        promise={botLearningPromise({ name: draft.name.trim(), provider }, m)}
      />
      <MoreRow key="more" open={more} onToggle={() => setMore(!more)} label={m(msg("More"))} />
      {more && !busy ? (
        <View key="controls" layout={{ gap: 16 }}>
          <Field label={m(msg("Name"))}>
            <BotTextField
              defaultValue={draft.name}
              placeholder={m(msg("Picked for you"))}
              maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
              onChange={(name) => edit({ name })}
            />
            {meeting.nameTaken || problem === "name" ? (
              <BotNote tone="danger">{m(msg("You already have a bot with this name."))}</BotNote>
            ) : null}
          </Field>
          <Field label={m(msg({ context: "what the bot looks like" })`Look`)}>
            <Pressable
              onPress={() => setPicking("look")}
              layout={{
                minHeight: 44,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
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
              {draft.look === null ? null : <BotLookPortrait look={draft.look} size={24} />}
              <Text fontSize={14} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
                {draft.look?.character ?? m(msg("Picked for you"))}
              </Text>
              <Icon name="chevron.right" size={12} color={theme.muted} />
            </Pressable>
          </Field>
          <BotModelField
            environmentId={environmentId}
            projectId={draft.projectId}
            value={draft.modelPreference}
            mode="create"
            onPress={() => setPicking("model")}
          />
          {projects.length > 0 ? (
            <ProjectField
              label={m(msg("Project"))}
              none={m(msg("All projects"))}
              projects={projects}
              selected={draft.projectId}
              onSelect={(projectId) => edit({ projectId })}
            />
          ) : null}
          {projects.length > 0 && draft.projectId === null ? (
            <ProjectField
              label={m(msg("Chat in"))}
              none={m(msg("No project"))}
              projects={projects}
              selected={meeting.chatProjectId}
              onSelect={(chatProjectId) => edit({ chatProjectId })}
            />
          ) : null}
        </View>
      ) : null}
      {message === null ? null : (
        <BotNote key="error" tone="danger">
          {message}
        </BotNote>
      )}
    </BotPage>
  );
}

function ProjectField(props: {
  readonly label: string;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly selected: ProjectId | null;
  readonly none: string;
  readonly onSelect: (projectId: ProjectId | null) => void;
}) {
  const theme = useTheme();
  const { projects, selected } = props;
  const title = projects.find((project) => project.id === selected)?.title ?? props.none;
  const options = [
    { id: null, title: props.none },
    ...projects.map(({ id, title }) => ({ id, title })),
  ];
  return (
    <Field label={props.label} value={title}>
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
        <Text fontSize={14} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
          {title}
        </Text>
        <Icon name="chevron.down" size={12} color={theme.muted} />
        <MenuOverlay
          accessibilityTitle={props.label}
          items={options.map((option) => ({
            id: option.id ?? "",
            title: option.title,
            group: "",
            on: option.id === selected,
          }))}
          onSelect={(picked) =>
            props.onSelect(projects.find(({ id }) => id === picked)?.id ?? null)
          }
        />
      </View>
    </Field>
  );
}

function CompareButton(props: {
  readonly look: BotLook;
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
      <BotLookPortrait look={props.look} size={24} />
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

const WRAP = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

function CharacterGrid(props: {
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
}) {
  const { look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  const wearsCharacter = botWears(look, "character");
  return (
    <Field label={m(msg("Character"))} value={wearsCharacter ? m(msg("Custom")) : look.character}>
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
              borderColor:
                look.character === character && !wearsCharacter ? theme.primary : "transparent",
            }}
          >
            <BotLookPortrait look={botCharacterPreview(look, character)} size={36} />
          </Pressable>
        ))}
      </View>
    </Field>
  );
}

function Customize(props: { readonly look: BotLook; readonly choose: (look: BotLook) => void }) {
  const { look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  const wearsReaction = botWears(look, "tap");
  return (
    <View layout={{ gap: 20 }}>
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
      <Field
        label={m(msg("Reaction, up to three in order"))}
        value={wearsReaction ? m(msg("Custom")) : look.gesture.join(" + ")}
      >
        <View layout={WRAP}>
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              disabled={false}
              selected={!wearsReaction && look.gesture.includes(gesture)}
              onPress={() => choose(toggleBotLookGesture(look, gesture))}
            />
          ))}
        </View>
      </Field>
    </View>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotLook;
  readonly look: BotLook;
  readonly choose: (look: BotLook) => void;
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
      <DesignRequest name={profile.name} ask={props.onAskBot} />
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
              <BotLookPortrait look={idea.look} size={44} />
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
      <MoreRow
        open={advanced}
        onToggle={() => setAdvanced(!advanced)}
        label={m(msg("Use a design from any model"))}
      />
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
            placeholder={JSON.stringify(botLookInput(look).appearance)}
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
  const theme = useTheme();
  const { draft, change } = props;
  // Bots made before `brief` existed have only instructions, so those start open.
  const [more, setMore] = useState(draft.brief === "" && draft.instructions !== "");
  return (
    <View layout={{ gap: 16 }}>
      <Field label={m(msg("Name"))}>
        <BotTextField
          defaultValue={draft.name}
          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
          onChange={(name) => change({ name })}
        />
      </Field>
      <Field label={m(msg("Job title"))}>
        <BotTextField
          defaultValue={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={m(msg("Reviewer"))}
          onChange={(role) => change({ role })}
        />
      </Field>
      <Field label={m(msg("Who they are"))}>
        <BotTextField
          defaultValue={draft.brief}
          maxLength={AGENT_PROFILE_BRIEF_MAX_LENGTH}
          minHeight={96}
          placeholder={m(msg("Describe them in a sentence"))}
          onChange={(brief) => change({ brief })}
        />
        <BotNote>{m(msg("Existing chats keep their model and instructions."))}</BotNote>
      </Field>
      <MoreRow open={more} onToggle={() => setMore(!more)} label={m(msg("More"))} />
      {more ? (
        <>
          <Field label={m(msg("Longer instructions"))}>
            <BotTextField
              defaultValue={draft.instructions}
              maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
              minHeight={128}
              onChange={(instructions) => change({ instructions })}
            />
          </Field>
          <Field label={m(msg("About, shown in lists"))}>
            <BotTextField
              defaultValue={draft.about}
              maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
              minHeight={72}
              placeholder={m(msg("Looks for edge cases and missing tests."))}
              onChange={(about) => change({ about })}
            />
          </Field>
          <BotModelField
            environmentId={props.environmentId}
            projectId={props.projectId}
            value={draft.modelPreference ?? null}
            mode="edit"
            onPress={props.onPickModel}
          />
          <Field label={m(msg("Permissions in new chats"))}>
            <GroupedSection>
              <View>
                <GroupedRow
                  title={m(msg("Permissions"))}
                  detail={(() => {
                    const chosen = RUNTIME_MODE_CHOICES.find(
                      (choice) => choice.mode === draft.runtimeModeCeiling,
                    );
                    return chosen === undefined ? draft.runtimeModeCeiling : m(chosen.label);
                  })()}
                  accessory={<Icon name="chevron.up.chevron.down" size={12} color={theme.muted} />}
                />
                <MenuOverlay
                  accessibilityTitle={m(msg("Permissions in new chats"))}
                  items={RUNTIME_MODE_CHOICES.map((choice) => ({
                    id: choice.mode,
                    title: m(choice.label),
                    group: "",
                    on: choice.mode === draft.runtimeModeCeiling,
                  }))}
                  onSelect={(id) => {
                    const picked = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === id);
                    if (picked !== undefined) change({ runtimeModeCeiling: picked.mode });
                  }}
                />
              </View>
            </GroupedSection>
            <BotNote>{m(msg("Existing chats keep theirs."))}</BotNote>
          </Field>
          <Field label={m(msg("Most it may spend a day, in dollars"))}>
            <BotTextField
              defaultValue={draft.dailyLimit}
              maxLength={12}
              placeholder={m(msg("No limit"))}
              onChange={(dailyLimit) => change({ dailyLimit })}
            />
            <BotNote>{botLimitNote(draft.dailyLimit, m)}</BotNote>
          </Field>
        </>
      ) : null}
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
