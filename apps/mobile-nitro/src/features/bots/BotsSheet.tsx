import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { botAppearance, type BotStarter } from "@t3tools/client-runtime/state/bot-appearance";
import { botCallInProfileIds } from "@t3tools/client-runtime/state/bot-call-ins";
import { botChatProjectId, isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import {
  botLaunchProjectId,
  botRole,
  teamPicker,
} from "@t3tools/client-runtime/state/bot-conversations";
import { botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import {
  agentProfileSummariesOf,
  botOrganizationOf,
} from "@t3tools/client-runtime/state/agent-profiles";
import { BOT_CALL_IN_MAX } from "@t3tools/contracts/botMention";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileId,
  type AgentProfileSummary,
} from "@t3tools/contracts/agentProfile";
import type { BotSkill } from "@t3tools/contracts/botMind";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MemoryId } from "@t3tools/contracts/logosMemory";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T3UIKit } from "app-t3uikit";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { renderRoot, Text, View, ViewController } from "nitro-ui-renderer";
import { useState } from "react";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { openNewChatWithDraft } from "../../navigation/rootNavigation.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { setComposerDraftText } from "../../state/composerDrafts.ts";
import { beginNewChatWithBot, newChatDraftAtom } from "../../state/newChat.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { ButtonChip, ChipRow } from "../../ui/MenuChips.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { useThreadPicks } from "../modelPicker/ModelPicker.tsx";
import { BotChatPage, type ChatBot } from "./BotChatPage.tsx";
import { BotBackRow, BotNote, BotPage, BotTextField } from "./BotPage.tsx";
import { BotReviewForm, useBotDetail } from "./BotReviewForm.tsx";
import { BotMindView, BotWordsForm, type WordsEdit } from "./BotMind.tsx";
import { BotSkillForm } from "./BotSkills.tsx";
import { BotStage } from "./BotStage.tsx";
import { BotCreateForm, BotStudio, StarterBots, useCanCreateBot } from "./BotStudio.tsx";
import { openBotChat } from "./openBotChat.ts";

type BotsView =
  | { readonly name: "bots" }
  | { readonly name: "create"; readonly starter?: BotStarter }
  | { readonly name: "review"; readonly reviewer?: AgentProfileId }
  | { readonly name: "edit"; readonly profileId: AgentProfileId }
  | { readonly name: "chat"; readonly threadRef: ScopedThreadRef; readonly bot: ChatBot }
  | { readonly name: "words"; readonly edit: WordsEdit }
  | {
      readonly name: "skill";
      readonly bot: Pick<ChatBot, "profileId" | "name">;
      readonly skill: BotSkill;
    }
  | {
      readonly name: "mind";
      readonly bot: Pick<ChatBot, "profileId" | "name">;
      readonly used?: ReadonlyArray<MemoryId>;
    };

interface SheetInput {
  readonly view: BotsView;
  readonly environmentId: EnvironmentId;
  /** Where a new thread with a bot starts; null lets the person choose. */
  readonly projectId: ProjectId | null;
  /** The thread whose composer takes a request, and how it takes one. */
  readonly thread?: {
    readonly ref: ScopedThreadRef;
    /** The bots its draft already names. */
    readonly draft: string;
    readonly insert: (text: string) => void;
  };
  readonly fileCount?: number;
  readonly files?: readonly string[];
}
interface SheetTarget extends SheetInput {
  readonly session: number;
}

const sheetTargetAtom = Atom.make<SheetTarget | null>(null).pipe(Atom.keepAlive);
let sheet: ViewController | undefined;
let native: T3UIKit | undefined;
let sessions = 0;
const uikit = () => (native ??= new T3UIKit());

const VIEW_TITLE: Record<Exclude<BotsView["name"], "chat">, string> = {
  bots: msg("Bots"),
  create: msg("Create bot"),
  review: msg("Review changes"),
  edit: msg("Edit bot"),
  words: msg("Remember this"),
  mind: msg("Memory"),
  skill: msg("Skill"),
};

/** apps/mobile's BotsSheet: picks a bot for a thread, changes it, or asks for a review. */
export function openBotsSheet(input: SheetInput): void {
  const target = { ...input, session: ++sessions };
  appAtomRegistry.set(sheetTargetAtom, target);
  if (sheet === undefined) {
    sheet = new ViewController();
    renderRoot(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SheetHost />
      </RegistryContext.Provider>,
      sheet,
    );
  }
  uikit().presentSheet(
    sheet,
    input.view.name === "chat" ? input.view.bot.name : mNow(VIEW_TITLE[input.view.name]),
    "",
    false,
    () => {},
    () => {
      const then = afterClose;
      afterClose = undefined;
      then?.();
      if (appAtomRegistry.get(sheetTargetAtom)?.session === target.session) {
        appAtomRegistry.set(sheetTargetAtom, null);
      }
    },
  );
}

let afterClose: (() => void) | undefined;

function closeSheet(): void {
  appAtomRegistry.set(sheetTargetAtom, null);
  uikit().dismissSheet();
}

/** A page opened while the sheet is still closing would be dismissed with it. */
function leaveSheet(then: () => void): void {
  afterClose = then;
  closeSheet();
}

function SheetHost() {
  const target = useAtomValue(sheetTargetAtom);
  return target === null ? null : <SheetContent key={target.session} target={target} />;
}

function SheetContent(props: { readonly target: SheetTarget }) {
  const { environmentId, projectId, thread, fileCount, view: first } = props.target;
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const allProjects = useAtomValue(environmentProjects.projectsAtom);
  const allThreads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const { runtimeMode } = useThreadPicks(thread?.ref ?? null);
  const [view, setView] = useState(first);
  const [selected, setSelected] = useState<AgentProfileId>();
  const all = agentProfileSummariesOf(live);
  const profiles = all.filter(
    (profile) => profile.archivedAt == null && isAgentProfileEligibleInProject(profile, projectId),
  );
  // Settings edits a bot of any project.
  const editing =
    view.name === "edit" ? all.find((profile) => profile.id === view.profileId) : undefined;
  const nested = view !== first;
  const toFirst = () =>
    setView(first.name === "bots" || first.name === "chat" ? first : { name: "bots" });
  const backRow = (title: string) =>
    nested ? <BotBackRow key="back" title={title} onPress={toFirst} /> : null;
  const newChatDraft = useAtomValue(newChatDraftAtom);
  const ownChatProfileId = ((): AgentProfileId | null => {
    if (thread === undefined || !isBotChatThreadId(thread.ref.threadId)) return null;
    const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread.ref));
    if (shell !== null) return shell.source.agentProfile?.profileId ?? null;
    return newChatDraft?.botChat === true &&
      newChatDraft.threadId === thread.ref.threadId &&
      newChatDraft.environmentId === thread.ref.environmentId
      ? (newChatDraft.agentProfileId ?? null)
      : null;
  })();
  const targetProjectFor = (bot: Pick<AgentProfileSummary, "projectIds">): ProjectId | null =>
    projectId ??
    botLaunchProjectId({
      environmentId,
      projects: allProjects,
      threads: allThreads,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))
        ?.scratchWorkspaceRoot,
    });
  const insert = (text: string) => {
    closeSheet();
    thread?.insert(text);
  };
  const start = (bot: AgentProfileSummary, prompt = "") => {
    closeSheet();
    const draft = beginNewChatWithBot({
      environmentId,
      projectId: targetProjectFor(bot),
      agentProfileId: bot.id,
    });
    if (prompt !== "") setComposerDraftText(`${environmentId}:${draft.threadId}`, prompt);
    openNewChatWithDraft();
  };
  const message = (bot: AgentProfileSummary) => {
    const targetProjectId = botChatProjectId({
      environmentId,
      profileId: bot.id,
      projects: allProjects,
      threads: allThreads,
      preferredProjectId: projectId,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))
        ?.scratchWorkspaceRoot,
    });
    if (targetProjectId === null) return;
    closeSheet();
    void openBotChat(bot, { environmentId, projectId: targetProjectId });
  };

  if (view.name === "create") {
    return (
      <BotCreateForm
        environmentId={environmentId}
        {...(view.starter === undefined ? {} : { initialStarter: view.starter })}
        {...(nested ? { onCancel: toFirst } : {})}
        onCreated={(bot, chatProjectId) => {
          closeSheet();
          void openBotChat(bot, { environmentId, projectId: chatProjectId });
        }}
      />
    );
  }
  if (view.name === "review") {
    return (
      <BotReviewForm
        files={props.target.files}
        profiles={profiles}
        {...(view.reviewer === undefined ? {} : { reviewer: view.reviewer })}
        {...(fileCount === undefined ? {} : { fileCount })}
        runtimeMode={runtimeMode}
        back={backRow(m(msg("Review changes")))}
        insert={insert}
      />
    );
  }
  if (view.name === "words") return <BotWordsForm {...view.edit} onClose={closeSheet} />;
  if (view.name === "skill") {
    return (
      <BotSkillForm bot={{ ...view.bot, environmentId }} skill={view.skill} onClose={closeSheet} />
    );
  }
  if (view.name === "mind") {
    return (
      <BotMindView
        bot={{ ...view.bot, environmentId }}
        back={backRow(m(msg`What ${{ name: view.bot.name }} knows`))}
        used={view.used}
        onDone={nested ? toFirst : closeSheet}
      />
    );
  }
  if (view.name === "chat") {
    return (
      <BotChatPage
        threadRef={view.threadRef}
        bot={view.bot}
        onEdit={() => setView({ name: "edit", profileId: view.bot.profileId })}
        onMind={() => setView({ name: "mind", bot: view.bot })}
        onLeave={leaveSheet}
      />
    );
  }
  if (editing !== undefined) {
    return (
      <BotStudio
        key={editing.id}
        profile={editing}
        environmentId={environmentId}
        back={backRow(m(msg`Edit ${{ name: editing.name }}`))}
        onClose={nested ? toFirst : closeSheet}
        onAskBot={(prompt) => start(editing, prompt)}
      />
    );
  }
  // Only a thread has a composer to ask into; Settings opens one bot.
  if (thread === undefined) return null;
  return (
    <Picker
      profiles={profiles}
      environmentId={environmentId}
      runtimeMode={runtimeMode}
      invited={botCallInProfileIds(thread.draft)}
      ownChatProfileId={ownChatProfileId}
      canTargetProject={(bot) => targetProjectFor(bot) !== null}
      selected={selected}
      onSelect={setSelected}
      onOpen={setView}
      onClose={closeSheet}
      onAsk={(bot) => insert(botRequestDraft(bot.id))}
      onMessage={message}
      onStart={start}
    />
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
  const theme = useTheme();
  const m = useMessages();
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
      compact
      tone="text"
      icon="plus"
      label={m(msg("Create bot"))}
      onPress={() => onOpen({ name: "create" })}
    />
  ) : null;
  return (
    <BotPage
      footer={
        bot === undefined ? (
          create
        ) : inOwnChat ? (
          <>
            <Button
              tone="primary"
              fullWidth
              label={m(msg("Back to chat"))}
              onPress={props.onClose}
            />
            <View layout={{ flexDirection: "row", justifyContent: "center" }}>
              <Button
                compact
                tone="text"
                label={m(msg("Review changes"))}
                onPress={() => onOpen({ name: "review", reviewer: bot.id })}
              />
              {hasProject ? (
                <Button
                  compact
                  tone="text"
                  label={m(msg("New task"))}
                  onPress={() => props.onStart(bot)}
                />
              ) : null}
            </View>
          </>
        ) : (
          <>
            <View layout={{ flexDirection: "row", gap: 8 }}>
              <View layout={{ flex: 1 }}>
                <Button
                  tone="primary"
                  fullWidth
                  disabled={invited.includes(bot.id) || invited.length >= BOT_CALL_IN_MAX}
                  label={
                    invited.includes(bot.id)
                      ? m(msg("In draft"))
                      : invited.length > 0
                        ? m(msg("Add another bot"))
                        : m(msg("Ask here"))
                  }
                  onPress={() => props.onAsk(bot)}
                />
              </View>
              {hasProject ? (
                <View layout={{ flex: 1 }}>
                  <Button
                    tone="secondary"
                    fullWidth
                    icon="bubble.left"
                    label={m(msg("Message"))}
                    onPress={() => props.onMessage(bot)}
                  />
                </View>
              ) : null}
            </View>
            <View layout={{ flexDirection: "row", justifyContent: "center" }}>
              <Button
                compact
                tone="text"
                label={m(msg("Review changes"))}
                onPress={() => onOpen({ name: "review", reviewer: bot.id })}
              />
              {hasProject ? (
                <Button
                  compact
                  tone="text"
                  label={m(msg("New task"))}
                  onPress={() => props.onStart(bot)}
                />
              ) : null}
            </View>
          </>
        )
      }
    >
      {profiles.length >= SEARCH_FROM ? (
        <BotTextField
          key="search"
          defaultValue={query}
          placeholder={m(msg("Search names or responsibilities"))}
          maxLength={80}
          onChange={setQuery}
        />
      ) : null}
      {teamChips.length > 0 ? (
        <ChipRow key="team-filter" inset={0}>
          <ButtonChip
            key="all"
            chip={{
              id: "all",
              label: m(msg("All")),
              active: activeFilter === null,
              icon: "person.2",
              onPress: () => setTeamFilter(null),
            }}
          />
          {teamChips.map((entry) => (
            <ButtonChip
              key={entry.group.id}
              chip={{
                id: entry.group.id,
                label: entry.depth > 0 ? entry.path : entry.group.name,
                active: activeFilter === entry.group.id,
                icon: "folder",
                onPress: () => setTeamFilter(entry.group.id),
              }}
            />
          ))}
          {ungrouped > 0 ? (
            <ButtonChip
              key="ungrouped"
              chip={{
                id: "ungrouped",
                label: m(msg("Ungrouped")),
                active: activeFilter === "",
                icon: "circle",
                onPress: () => setTeamFilter(""),
              }}
            />
          ) : null}
        </ChipRow>
      ) : null}
      {bot === undefined ? (
        <BotNote key="empty">{m(msg("No matching bots"))}</BotNote>
      ) : (
        <>
          {matches.length > 1 ? (
            <View key="bots" layout={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {matches.map((profile) => (
                <Pressable
                  key={profile.id}
                  onPress={() => props.onSelect(profile.id)}
                  layout={{
                    width: 76,
                    alignItems: "center",
                    gap: 4,
                    paddingTop: 8,
                    paddingBottom: 8,
                  }}
                  style={{
                    background: profile.id === bot.id ? theme.subtle : undefined,
                    cornerRadius: 16,
                  }}
                >
                  <BotPortrait id={profile.id} appearance={profile.appearance} size={44} />
                  <Text fontSize={12} color={theme.foreground} numberOfLines={1}>
                    {profile.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <BotStage key="stage" look={botAppearance(bot)} />
          <View key="about" layout={{ gap: 4 }}>
            <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text
                fontSize={18}
                fontWeight="bold"
                color={theme.foreground}
                numberOfLines={1}
                layout={{ flexShrink: 1 }}
              >
                {bot.name}
              </Text>
              {role === null ? null : (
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
                    {role}
                  </Text>
                </View>
              )}
            </View>
            {botTeamLabel === undefined ? null : <BotNote>{botTeamLabel}</BotNote>}
            {about === "" ? null : (
              <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
                {about}
              </Text>
            )}
            <BotNote>{detail(bot)}</BotNote>
          </View>
          <View key="manage" layout={{ flexDirection: "row", flexWrap: "wrap", marginLeft: -20 }}>
            {canEdit ? (
              <Button
                compact
                tone="text"
                icon="pencil"
                label={m(msg("Edit bot"))}
                onPress={() => onOpen({ name: "edit", profileId: bot.id })}
              />
            ) : null}
            {create}
            {canCreate ? (
              <Button
                compact
                tone="text"
                label={m(msg("Explore starters"))}
                onPress={() => setExploring(true)}
              />
            ) : null}
          </View>
          <BotNote key="note">{m(msg("Ask here also runs your current agent."))}</BotNote>
        </>
      )}
    </BotPage>
  );
}
