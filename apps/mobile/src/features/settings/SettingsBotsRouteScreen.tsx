import { botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botActivity,
  botConversationScope,
  botLaunchProjectId,
  botOrchestrationLabel,
  botProjectChoices,
  botRowMeta,
  groupedSidebarBots,
  nextBotOrchestrationHint,
  toggleBotProjectId,
} from "@t3tools/client-runtime/state/bot-conversations";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type AgentProfileSummary,
  type EnvironmentId,
  type AgentProfilesUpdateInput,
  ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { useBotsEnabled } from "../../state/botPreferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { olderSettledThreads, threadFamilies } from "../../state/threads";
import { BotCreateForm, BotStudio, useCanCreateBot } from "../bots/BotStudio";
import { useOpenBotChat } from "../bots/useOpenBotChat";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

/**
 * One bot's direct chat in this project, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly projectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): EnvironmentThreadShell | null {
  const local =
    input.projectId === null
      ? null
      : botChatThread({
          projectId: input.projectId,
          environmentId: input.environmentId,
          profileId: input.profileId,
          threads: input.threads,
        });
  const scope = botConversationScope({
    projectIds: input.projectId === null ? undefined : new Set([input.projectId]),
    environmentId: input.environmentId,
    profileId: input.profileId,
  });
  const pages = useAtomValue(olderSettledThreads.pagesAtom(scope, 1));
  const rows = olderSettledThreads.pageRowsAtom(scope, 1);
  const rowsKey = olderSettledThreads.rowsKey(scope, 1);
  const reads = pages.reads.length;
  // Mounting the page merges its rows into the shell family registry until this row unmounts.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds one older-settled page per bot row
  useEffect(() => {
    if (reads === 0) return;
    return threadFamilies.mountRows(appAtomRegistry, input.environmentId, rowsKey, rows);
  }, [reads, rowsKey, rows, input.environmentId]);
  return local;
}

function BotRow(props: {
  readonly chatProjectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly projectNames: ReadonlyMap<ProjectId, string>;
  readonly canUpdate: boolean;
  readonly expanded: boolean;
  readonly onPressBot: (bot: AgentProfileSummary) => void;
  readonly onToggleExpanded: () => void;
  readonly onUpdate: (patch: Omit<AgentProfilesUpdateInput, "profileId">) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useBotConversation({
    projectId: props.chatProjectId,
    environmentId: props.environmentId,
    profileId: props.bot.id,
    threads: props.threads,
  });
  const meta = botRowMeta({ profile: props.bot, profiles: props.profiles, thread });
  const activity = botActivity(thread);
  const description =
    thread === null
      ? gt`Start a conversation`
      : (meta.lastMessage?.text ?? meta.title ?? gt`Conversation`);
  const [editing, setEditing] = useState(false);
  const chatProject = props.chatProjectId ? props.projectNames.get(props.chatProjectId) : undefined;
  const projectLabel =
    props.bot.projectIds.length === 0
      ? gt`Everywhere`
      : props.bot.projectIds
          .map((projectId) => props.projectNames.get(projectId) ?? projectId)
          .join(", ");
  const projectChoices = botProjectChoices({
    assignedProjectIds: props.bot.projectIds,
    projects: props.projects,
  });
  return (
    <>
      <ListActionRow
        label={props.bot.name}
        description={chatProject ? `${chatProject} · ${description}` : description}
        {...(meta.helperCount === 0
          ? {}
          : {
              detail: gt`${plural(
                { count: meta.helperCount },
                {
                  one: part`${{ count: meta.helperCount }} helper`,
                  other: part`${{ count: meta.helperCount }} helpers`,
                },
              )}`,
            })}
        leading={<BotPortrait id={props.bot.id} appearance={props.bot.appearance} size={34} />}
        onPress={() => props.onPressBot(props.bot)}
        {...(activity === "idle"
          ? {}
          : {
              meta: (
                <Text textRole="footnote" className="text-foreground-muted">
                  {activity === "working" ? m(msg`Working`) : m(msg`Needs you`)}
                </Text>
              ),
            })}
      />
      {props.canUpdate ? (
        <>
          <ListActionRow
            label={gt`Edit bot`}
            description={gt`Look, role and instructions`}
            onPress={() => setEditing(true)}
          />
          {editing ? (
            <Sheet title={gt`Edit ${{ name: props.bot.name }}`} onClose={() => setEditing(false)}>
              <BotStudio
                profile={props.bot}
                environmentId={props.environmentId}
                onClose={() => setEditing(false)}
              />
            </Sheet>
          ) : null}
        </>
      ) : null}
      <ListActionRow
        label={gt`Projects`}
        description={`${projectLabel}${
          props.bot.orchestration === "preferred" ? ` · ${gt`Orchestrator`}` : ""
        }`}
        detail={props.expanded ? "▾" : "▸"}
        disabled={!props.canUpdate}
        onPress={() => props.onToggleExpanded()}
      />
      {props.expanded && props.canUpdate ? (
        <>
          <ListActionRow
            label={gt`No project (global)`}
            detail={props.bot.projectIds.length === 0 ? "✓" : undefined}
            onPress={() => props.onUpdate({ projectIds: [] })}
          />
          {projectChoices.map((project) => (
            <ListActionRow
              key={project.id}
              label={project.missing ? gt`${{ project: project.name }} (removed)` : project.name}
              detail={project.assigned ? "✓" : undefined}
              onPress={() =>
                props.onUpdate({ projectIds: toggleBotProjectId(props.bot.projectIds, project.id) })
              }
            />
          ))}
          <ListActionRow
            label={gt`Orchestration`}
            description={m(botOrchestrationLabel(props.bot.orchestration))}
            onPress={() =>
              props.onUpdate({
                orchestration: nextBotOrchestrationHint(props.bot.orchestration),
              })
            }
          />
        </>
      ) : null}
    </>
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly chatProject: (bot: AgentProfileSummary, group: ProjectId | null) => ProjectId | null;
  readonly onPressBot: (bot: AgentProfileSummary, projectId: ProjectId | null) => void;
  readonly onCreatedAndChat: (bot: AgentProfileSummary, projectId: ProjectId) => void;
}) {
  const gt = useGT();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(props.environmentId));
  const profiles = agentProfileSummariesOf(live).filter((profile) => profile.archivedAt == null);
  const projectNames = new Map(
    props.projects.map((project) => [project.id, project.name] as const),
  );
  const groups = groupedSidebarBots(profiles, props.projects);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const canCreate = useCanCreateBot(props.environmentId);
  const create = canCreate ? (
    <>
      <ListActionRow label={gt`Create bot`} icon="plus" onPress={() => setCreating(true)} />
      {creating ? (
        <Sheet title={gt`Create bot`} onClose={() => setCreating(false)}>
          <BotCreateForm
            environmentId={props.environmentId}
            onCreated={() => setCreating(false)}
            onCreatedAndChat={(bot, projectId) => {
              setCreating(false);
              props.onCreatedAndChat(bot, projectId);
            }}
          />
        </Sheet>
      ) : null}
    </>
  ) : null;
  if (groups.length === 0) {
    return (
      <>
        <ListActionRow
          label={gt`No bots`}
          description={gt`Bots made on this environment appear here.`}
          disabled
          onPress={() => {}}
        />
        {create}
      </>
    );
  }
  const update = (bot: AgentProfileSummary, patch: Omit<AgentProfilesUpdateInput, "profileId">) => {
    void runAtomCommand(appAtomRegistry, agentProfilesUpdateCommand, {
      environmentId: props.environmentId,
      input: { ...patch, profileId: bot.id },
    });
  };
  return (
    <>
      {groups.map((group) => (
        <View key={group.projectId ?? "unassigned"} className="gap-1">
          <Text textRole="footnote" className="px-4 pt-2 font-t3-medium text-foreground-muted">
            {group.projectId === null
              ? gt`Unassigned`
              : (projectNames.get(group.projectId) ?? group.projectId)}
          </Text>
          {group.bots.map((bot) => {
            const key = `${group.projectId ?? "unassigned"}:${bot.id}`;
            const chatProjectId = props.chatProject(bot, group.projectId);
            return (
              <BotRow
                chatProjectId={chatProjectId}
                key={key}
                environmentId={props.environmentId}
                bot={bot}
                profiles={profiles}
                threads={props.threads}
                projects={props.projects}
                projectNames={projectNames}
                canUpdate={canUpdate}
                expanded={expanded === key}
                onPressBot={(selectedBot) => props.onPressBot(selectedBot, chatProjectId)}
                onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
                onUpdate={(patch) => update(bot, patch)}
              />
            );
          })}
        </View>
      ))}
      {create}
    </>
  );
}

/**
 * The bots of each connected environment, grouped by the projects they work in (unassigned
 * first), with a tap into their direct chat and an inline editor for project membership
 * and the orchestration hint. The list updates live from the server's profile stream.
 */
export function SettingsBotsRouteScreen() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();
  const selectDetail = useSelectWorkspaceDetail();
  const openBotChat = useOpenBotChat();
  const botsEnabled = useBotsEnabled();

  const chatProject = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    groupProjectId: ProjectId | null,
  ) => {
    const last = AsyncResult.isSuccess(preferences)
      ? preferences.value.lastThreadProject
      : undefined;
    const preferredProjectId =
      groupProjectId ??
      (last?.environmentId === environmentId ? ProjectId.make(last.projectId) : null);
    return botLaunchProjectId({
      environmentId,
      projects,
      threads,
      preferredProjectId,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: serverConfigs.get(environmentId)?.scratchWorkspaceRoot,
    });
  };
  const openBot = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    projectId: ProjectId | null,
  ) => {
    if (projectId !== null) {
      void openBotChat(bot, { environmentId, projectId });
      return;
    }
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: `bot:${bot.id}:${Date.now()}`,
          environmentId: String(environmentId),
          agentProfileId: String(bot.id),
          botChat: true,
        },
      },
    });
  };

  return (
    <SettingsScreen title={gt`Bots`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4 pb-8"
      >
        <SettingsSection title={gt`Bots`}>
          <SettingsSwitchRow
            label={gt`Use bots`}
            subtitle={gt`Off hides bots, reviews, mentions and the companion. Your threads, drafts and bots stay as they are.`}
            value={botsEnabled}
            onValueChange={(value) => void savePreferences({ botsEnabled: value })}
          />
        </SettingsSection>
        {botsEnabled ? (
          <>
            <SettingsSection title={gt`Bot companion`}>
              <SettingsSwitchRow
                label={gt`Show in threads`}
                subtitle={gt`Keep a bot over the conversation. Drag it anywhere, and tap it to play.`}
                value={
                  AsyncResult.isSuccess(preferences) &&
                  preferences.value.botCompanionEnabled === true
                }
                onValueChange={(botCompanionEnabled) =>
                  void savePreferences({ botCompanionEnabled })
                }
              />
            </SettingsSection>
            {selectedTargets.map((target) => {
              const environmentProjects = projects
                .filter((project) => project.environmentId === target.environmentId)
                .map((project) => ({ id: project.id, name: project.title }))
                .sort((left, right) => left.name.localeCompare(right.name));
              return (
                <SettingsSection key={target.environmentId} title={target.label}>
                  <BotRows
                    environmentId={target.environmentId}
                    threads={threads}
                    projects={environmentProjects}
                    chatProject={(bot, group) => chatProject(target.environmentId, bot, group)}
                    onPressBot={(bot, groupProjectId) =>
                      openBot(target.environmentId, bot, groupProjectId)
                    }
                    onCreatedAndChat={(bot, projectId) =>
                      void openBotChat(bot, { environmentId: target.environmentId, projectId })
                    }
                  />
                </SettingsSection>
              );
            })}
          </>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}
