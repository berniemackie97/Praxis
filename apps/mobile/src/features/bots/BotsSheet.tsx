import { useAtomValue } from "@effect/atom-react";
import { botOrganizationOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botAppearance, type BotStarter } from "@t3tools/client-runtime/state/bot-appearance";
import { botCallInProfileIds } from "@t3tools/client-runtime/state/bot-call-ins";
import { botChatProjectId, isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import {
  botLaunchProjectId,
  botRole,
  teamPicker,
} from "@t3tools/client-runtime/state/bot-conversations";
import { botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import { BOT_CALL_IN_MAX } from "@t3tools/contracts/botMention";
import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import {
  agentProfileAtoms,
  agentProfilesUpdateCommand,
  useProjectBots,
} from "../../state/agentProfiles";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { insertBotDraft } from "../threads/insertBotDraft";
import { BotReviewForm, useBotDetail } from "./BotReviewForm";
import { BotSheetBody } from "./BotSheetBody";
import { BotStage } from "./BotStage";
import { BotCreateForm, BotStudio, StarterBots, useCanCreateBot } from "./BotStudio";
import { useOpenBotChat } from "./useOpenBotChat";
import { useStartBotThread } from "./useStartBotThread";

type BotsView =
  | { readonly name: "bots" }
  | { readonly name: "create"; readonly starter?: BotStarter }
  | { readonly name: "review"; readonly reviewer?: AgentProfileId }
  | { readonly name: "edit"; readonly profileId: AgentProfileId };

export type BotsSheetEntry = "bots" | "review";

/** Picks a bot for this thread, messages it directly, changes it, or asks for a review. */
export function BotsSheet(props: {
  readonly entry: BotsSheetEntry;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly runtimeMode: RuntimeMode;
  readonly draftKey: string;
  readonly currentThreadId?: ThreadId;
  readonly currentThreadProfileId?: AgentProfileId | null;
  readonly fileCount?: number;
  readonly files?: readonly string[];
  /** The draft holds a new request. */
  readonly onInserted?: () => void;
  readonly onClose: () => void;
}) {
  const { environmentId, projectId, draftKey, onClose } = props;
  const composerDraft = getComposerDraftSnapshot(draftKey);
  const ownChatProfileId = composerDraft.botChat
    ? composerDraft.agentProfileId
    : props.currentThreadId !== undefined && isBotChatThreadId(props.currentThreadId)
      ? props.currentThreadProfileId
      : null;
  const gt = useGT();
  const profiles = useProjectBots(environmentId, projectId);
  const projects = useProjects();
  const threads = useThreadShells();
  const serverConfigs = useServerConfigs();
  const openBotChat = useOpenBotChat();
  const startThread = useStartBotThread();
  const [view, setView] = useState<BotsView>(
    props.entry === "bots" ? { name: "bots" } : { name: "review" },
  );
  const [selected, setSelected] = useState<AgentProfileId>();
  const editing =
    view.name === "edit" ? profiles.find((profile) => profile.id === view.profileId) : undefined;
  const insert = (text: string) => {
    insertBotDraft(draftKey, text);
    onClose();
    props.onInserted?.();
  };
  const targetProjectFor = (bot: Pick<AgentProfileSummary, "projectIds">): ProjectId | null =>
    projectId ??
    botLaunchProjectId({
      environmentId,
      projects,
      threads,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: serverConfigs.get(environmentId)?.scratchWorkspaceRoot,
    });
  const start = (bot: AgentProfileSummary, prompt?: string) => {
    const targetProjectId = targetProjectFor(bot);
    if (targetProjectId === null) return;
    onClose();
    startThread({ environmentId, projectId: targetProjectId }, bot, prompt);
  };
  const message = (bot: AgentProfileSummary) => {
    const targetProjectId = botChatProjectId({
      environmentId,
      profileId: bot.id,
      projects,
      threads,
      preferredProjectId: projectId,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: serverConfigs.get(environmentId)?.scratchWorkspaceRoot,
    });
    if (targetProjectId === null) return;
    onClose();
    void openBotChat(bot, { environmentId, projectId: targetProjectId });
  };
  const title =
    view.name === "create"
      ? gt`Create bot`
      : view.name === "review"
        ? gt`Review changes`
        : editing !== undefined
          ? gt`Edit ${{ name: editing.name }}`
          : gt`Bots`;
  return (
    <Sheet title={title} onClose={onClose}>
      {view.name === "create" ? (
        <BotCreateForm
          environmentId={environmentId}
          {...(view.starter === undefined ? {} : { initialStarter: view.starter })}
          onCancel={() => setView({ name: "bots" })}
          onCreated={(bot, chatProjectId) => {
            onClose();
            void openBotChat(bot, { environmentId, projectId: chatProjectId });
          }}
        />
      ) : view.name === "review" ? (
        <BotReviewForm
          files={props.files}
          profiles={profiles}
          {...(view.reviewer === undefined ? {} : { reviewer: view.reviewer })}
          runtimeMode={props.runtimeMode}
          {...(props.fileCount === undefined ? {} : { fileCount: props.fileCount })}
          insert={insert}
        />
      ) : editing !== undefined ? (
        <BotStudio
          key={editing.id}
          profile={editing}
          environmentId={environmentId}
          onClose={() => setView({ name: "bots" })}
          {...(targetProjectFor(editing) === null
            ? {}
            : { onAskBot: (prompt: string) => start(editing, prompt) })}
        />
      ) : (
        <Picker
          profiles={profiles}
          environmentId={environmentId}
          runtimeMode={props.runtimeMode}
          invited={botCallInProfileIds(composerDraft.text)}
          ownChatProfileId={ownChatProfileId ?? null}
          canTargetProject={(bot) => targetProjectFor(bot) !== null}
          selected={selected}
          onSelect={setSelected}
          onOpen={setView}
          onClose={onClose}
          onAsk={(bot) => insert(botRequestDraft(bot.id))}
          onMessage={message}
          onStart={start}
        />
      )}
    </Sheet>
  );
}

const SEARCH_FROM = 5;

function Picker(props: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly runtimeMode: RuntimeMode;
  readonly invited: ReadonlyArray<AgentProfileId>;
  /** The bot whose direct chat, sent or still a draft, this picker opened from. */
  readonly ownChatProfileId: AgentProfileId | null;
  readonly canTargetProject: (bot: AgentProfileSummary) => boolean;
  readonly selected: AgentProfileId | undefined;
  readonly onSelect: (profileId: AgentProfileId) => void;
  readonly onOpen: (view: BotsView) => void;
  readonly onClose: () => void;
  readonly onAsk: (bot: AgentProfileSummary) => void;
  readonly onMessage: (bot: AgentProfileSummary) => void;
  readonly onStart: (bot: AgentProfileSummary) => void;
}) {
  const { profiles, environmentId, invited, onOpen } = props;
  const gt = useGT();
  const detail = useBotDetail(props.runtimeMode);
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const organization = botOrganizationOf(live);
  const canEdit = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const canCreate = useCanCreateBot(environmentId);
  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [exploring, setExploring] = useState(false);

  if (profiles.length === 0 || exploring) {
    return (
      <StarterBots
        canCreate={canCreate}
        {...(profiles.length > 0 ? { onBack: () => setExploring(false) } : {})}
        onConfigure={(starter) =>
          onOpen(starter === undefined ? { name: "create" } : { name: "create", starter })
        }
      />
    );
  }

  const { teamChips, activeFilter, ungrouped, membership, matches } = teamPicker(
    organization?.groups ?? [],
    profiles,
    teamFilter,
    query,
  );
  const bot = matches.find((profile) => profile.id === props.selected) ?? matches[0];
  const { role, about } = botRole(bot?.description);
  const botTeamLabel = bot === undefined ? undefined : membership.get(bot.id)?.path;
  const inOwnChat = bot !== undefined && props.ownChatProfileId === bot.id;
  const hasProject = bot !== undefined && props.canTargetProject(bot);
  const create = canCreate ? (
    <Button
      size="compact"
      tone="text"
      icon="plus"
      label={gt`Create bot`}
      onPress={() => onOpen({ name: "create" })}
    />
  ) : null;
  return (
    <BotSheetBody
      footer={
        bot === undefined ? (
          create
        ) : inOwnChat ? (
          <>
            <Button tone="primary" fullWidth label={gt`Back to chat`} onPress={props.onClose} />
            <View className="flex-row justify-center">
              <Button
                size="compact"
                tone="text"
                label={gt`Review changes`}
                onPress={() => onOpen({ name: "review", reviewer: bot.id })}
              />
              {hasProject ? (
                <Button
                  size="compact"
                  tone="text"
                  label={gt`New task`}
                  onPress={() => props.onStart(bot)}
                />
              ) : null}
            </View>
          </>
        ) : (
          <>
            <View className="flex-row gap-2">
              <View className="min-w-0 flex-1">
                <Button
                  tone="primary"
                  fullWidth
                  disabled={invited.includes(bot.id) || invited.length >= BOT_CALL_IN_MAX}
                  label={
                    invited.includes(bot.id)
                      ? gt`In draft`
                      : invited.length > 0
                        ? gt`Add another bot`
                        : gt`Ask here`
                  }
                  onPress={() => props.onAsk(bot)}
                />
              </View>
              {hasProject ? (
                <View className="min-w-0 flex-1">
                  <Button
                    tone="secondary"
                    fullWidth
                    icon="bubble.left"
                    accessibilityLabel={gt`Message ${{ name: bot.name }}`}
                    label={gt`Message`}
                    onPress={() => props.onMessage(bot)}
                  />
                </View>
              ) : null}
            </View>
            <View className="flex-row justify-center">
              <Button
                size="compact"
                tone="text"
                label={gt`Review changes`}
                onPress={() => onOpen({ name: "review", reviewer: bot.id })}
              />
              {hasProject ? (
                <Button
                  size="compact"
                  tone="text"
                  label={gt`New task`}
                  onPress={() => props.onStart(bot)}
                />
              ) : null}
            </View>
          </>
        )
      }
    >
      {profiles.length >= SEARCH_FROM ? (
        <AppTextInput
          accessibilityLabel={gt`Search bots`}
          placeholder={gt`Search names or responsibilities`}
          value={query}
          autoCorrect={false}
          onChangeText={setQuery}
        />
      ) : null}
      {teamChips.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-1.5"
        >
          <Chip
            label={gt`All`}
            selected={activeFilter === null}
            onPress={() => setTeamFilter(null)}
          />
          {teamChips.map((entry) => (
            <Chip
              key={entry.group.id}
              label={entry.depth > 0 ? entry.path : entry.group.name}
              selected={activeFilter === entry.group.id}
              onPress={() => setTeamFilter(entry.group.id)}
            />
          ))}
          {ungrouped > 0 ? (
            <Chip
              label={gt`Ungrouped`}
              selected={activeFilter === ""}
              onPress={() => setTeamFilter("")}
            />
          ) : null}
        </ScrollView>
      ) : null}
      {bot === undefined ? (
        <Text className="py-10 text-center text-sm text-foreground-muted">
          <T>No matching bots</T>
        </Text>
      ) : (
        <>
          {matches.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityRole="radiogroup"
              accessibilityLabel={gt`Choose a bot`}
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-1"
            >
              {matches.map((profile) => (
                <Pressable
                  key={profile.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: profile.id === bot.id }}
                  accessibilityLabel={profile.name}
                  className={cn(
                    "w-20 items-center gap-1 rounded-2xl px-1 py-2 active:opacity-60",
                    profile.id === bot.id && "bg-subtle",
                  )}
                  onPress={() => props.onSelect(profile.id)}
                >
                  <BotPortrait id={profile.id} appearance={profile.appearance} size={44} />
                  <Text className="text-xs text-foreground" numberOfLines={1}>
                    {profile.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <BotStage look={botAppearance(bot)} name={bot.name} identity={bot.id} />
          <View className="gap-1">
            <View className="flex-row items-center gap-2">
              <Text
                accessibilityRole="header"
                className="shrink font-t3-bold text-lg text-foreground"
                numberOfLines={1}
              >
                {bot.name}
              </Text>
              {role === null ? null : (
                <View className="shrink rounded-full bg-subtle px-2.5 py-1">
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {role}
                  </Text>
                </View>
              )}
            </View>
            {botTeamLabel === undefined ? null : (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {botTeamLabel}
              </Text>
            )}
            {about === "" ? null : <Text className="text-sm text-foreground">{about}</Text>}
            <Text className="text-xs text-foreground-muted">{detail(bot)}</Text>
          </View>
          <View className="-ml-5 flex-row flex-wrap">
            {canEdit ? (
              <Button
                size="compact"
                tone="text"
                icon="pencil"
                label={gt`Edit bot`}
                onPress={() => onOpen({ name: "edit", profileId: bot.id })}
              />
            ) : null}
            {create}
            {canCreate ? (
              <Button
                size="compact"
                tone="text"
                label={gt`Explore starters`}
                onPress={() => setExploring(true)}
              />
            ) : null}
          </View>
          <Text className="text-xs text-foreground-muted">
            <T>Ask here also runs your current agent.</T>
          </Text>
        </>
      )}
    </BotSheetBody>
  );
}
