import { botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botConversationScope,
  botLaunchProjectId,
  botOrchestrationLabel,
  botProjectChoices,
  nextBotOrchestrationHint,
  toggleBotProjectId,
} from "@t3tools/client-runtime/state/bot-conversations";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type AgentProfileSummary,
  type AgentProfilesUpdateInput,
  type EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { useEffect, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { selectSplitDetail } from "../../navigation/splitView.logic.ts";
import { useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes, SettingsRoutes } from "../../routes.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { beginNewChatWithBot } from "../../state/newChat.ts";
import { preferencesAtom, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  olderSettledThreads,
  threadFamilies,
} from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { openBotsSheet } from "../bots/BotsSheet.tsx";
import { useCanCreateBot } from "../bots/BotStudio.tsx";
import { openBotChat } from "../bots/openBotChat.ts";
import { SettingsPage, ToggleRow } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";
import { botRowPresentation, visibleEnvironmentBots } from "./botsScreen.logic.ts";

/**
 * One bot's direct chat in this project, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly projectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
}): EnvironmentThreadShell | null {
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const local =
    input.projectId === null
      ? null
      : botChatThread({
          projectId: input.projectId,
          environmentId: input.environmentId,
          profileId: input.profileId,
          threads,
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
  // Mounting the page merges its rows into the thread family registry until this row unmounts.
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
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly projectNames: ReadonlyMap<ProjectId, string>;
  readonly canUpdate: boolean;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onPressBot: (bot: AgentProfileSummary) => void;
}) {
  const m = useMessages();
  const thread = useBotConversation({
    projectId: props.chatProjectId,
    environmentId: props.environmentId,
    profileId: props.bot.id,
  });
  const { subtitle, detail } = botRowPresentation(
    { bot: props.bot, profiles: props.profiles, thread },
    m,
  );
  const chatProject = props.chatProjectId ? props.projectNames.get(props.chatProjectId) : undefined;
  const projectLabel =
    props.bot.projectIds.length === 0
      ? m(msg("Everywhere"))
      : props.bot.projectIds
          .map((projectId) => props.projectNames.get(projectId) ?? projectId)
          .join(", ");
  const projectChoices = botProjectChoices({
    assignedProjectIds: props.bot.projectIds,
    projects: props.projects,
  });
  const update = (patch: Omit<AgentProfilesUpdateInput, "profileId">) => {
    void runAtomCommand(appAtomRegistry, agentProfilesUpdateCommand, {
      environmentId: props.environmentId,
      input: { profileId: props.bot.id, ...patch },
    });
  };
  return (
    <>
      <GroupedRow
        accessory={<BotPortrait id={props.bot.id} appearance={props.bot.appearance} size={34} />}
        title={props.bot.name}
        subtitle={chatProject ? `${chatProject} · ${subtitle}` : subtitle}
        {...(detail === undefined ? {} : { detail })}
        chevron
        onPress={() => props.onPressBot(props.bot)}
      />
      {props.canUpdate ? (
        <GroupedRow
          title={m(msg("Edit bot"))}
          chevron
          onPress={() =>
            openBotsSheet({
              view: { name: "edit", profileId: props.bot.id },
              environmentId: props.environmentId,
              projectId: props.bot.projectIds[0] ?? null,
            })
          }
        />
      ) : null}
      <GroupedRow
        title={m(msg("Projects"))}
        subtitle={projectLabel}
        detail={props.expanded ? "▾" : "▸"}
        disabled={!props.canUpdate}
        onPress={props.onToggleExpanded}
      />
      {props.expanded && props.canUpdate ? (
        <>
          <GroupedRow
            title={m(msg("No project (global)"))}
            detail={props.bot.projectIds.length === 0 ? "✓" : undefined}
            onPress={() => update({ projectIds: [] })}
          />
          {projectChoices.map((project) => (
            <GroupedRow
              key={project.id}
              title={
                project.missing ? m(msg`${{ project: project.name }} (removed)`) : project.name
              }
              detail={project.assigned ? "✓" : undefined}
              onPress={() =>
                update({ projectIds: toggleBotProjectId(props.bot.projectIds, project.id) })
              }
            />
          ))}
          <GroupedRow
            title={m(msg("Orchestration"))}
            subtitle={m(botOrchestrationLabel(props.bot.orchestration))}
            onPress={() =>
              update({ orchestration: nextBotOrchestrationHint(props.bot.orchestration) })
            }
          />
        </>
      ) : null}
    </>
  );
}

function EnvironmentBotSections(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly prefixEnvironmentLabel: boolean;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly chatProject: (bot: AgentProfileSummary, group: ProjectId | null) => ProjectId | null;
  readonly onPressBot: (bot: AgentProfileSummary, projectId: ProjectId | null) => void;
}) {
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(props.environmentId));
  const canCreate = useCanCreateBot(props.environmentId);
  const projectNames = new Map(
    props.projects.map((project) => [project.id, project.name] as const),
  );
  const { active, groups } = visibleEnvironmentBots(agentProfileSummariesOf(live), props.projects);
  const [expanded, setExpanded] = useState<string | null>(null);
  const create = canCreate ? (
    <GroupedRow
      icon="plus"
      title={m(msg("Create bot"))}
      onPress={() =>
        openBotsSheet({
          view: { name: "create" },
          environmentId: props.environmentId,
          projectId: null,
        })
      }
    />
  ) : null;
  if (groups.length === 0) {
    return (
      <GroupedSection title={props.environmentLabel}>
        <GroupedRow title={m(msg("No bots"))} disabled />
        {create}
      </GroupedSection>
    );
  }
  const sections = groups.map((group) => {
    const groupTitle =
      group.projectId === null
        ? m(msg("Unassigned"))
        : (projectNames.get(group.projectId) ?? group.projectId);
    const title = props.prefixEnvironmentLabel
      ? `${props.environmentLabel} · ${groupTitle}`
      : groupTitle;
    return (
      <GroupedSection
        key={`${props.environmentId}:${group.projectId ?? "unassigned"}`}
        title={title}
      >
        {group.bots.map((bot) => {
          const key = `${group.projectId ?? "unassigned"}:${bot.id}`;
          const chatProjectId = props.chatProject(bot, group.projectId);
          return (
            <BotRow
              chatProjectId={chatProjectId}
              key={key}
              environmentId={props.environmentId}
              bot={bot}
              profiles={active}
              projects={props.projects}
              projectNames={projectNames}
              canUpdate={canUpdate}
              expanded={expanded === key}
              onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
              onPressBot={(selectedBot) => props.onPressBot(selectedBot, chatProjectId)}
            />
          );
        })}
      </GroupedSection>
    );
  });
  return (
    <>
      {sections}
      {create === null ? null : <GroupedSection>{create}</GroupedSection>}
    </>
  );
}

/**
 * The bots of each connected environment, grouped by the projects they work in (unassigned
 * first), with a tap into their direct chat and an inline editor for project membership
 * and the orchestration hint. The list updates live from the server's profile stream.
 */
export function BotsScreen() {
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes & DetailRoutes>>();
  const role = useSplitRole();
  const { selectedTargets } = useSettingsScopeFilter();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const m = useMessages();
  const {
    botsEnabled,
    botCompanionEnabled,
    lastThreadProject: last,
  } = useAtomValue(preferencesAtom);
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);

  const chatProject = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    groupProjectId: ProjectId | null,
  ) => {
    const preferredProjectId =
      groupProjectId ??
      (last?.environmentId === environmentId ? ProjectId.make(last.projectId) : null);
    const scratchWorkspaceRoot = appAtomRegistry.get(
      serverEnvironment.configValueAtom(environmentId),
    )?.scratchWorkspaceRoot;
    return botLaunchProjectId({
      environmentId,
      projects,
      threads,
      preferredProjectId,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot,
    });
  };
  const openBot = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    projectId: ProjectId | null,
  ) => {
    if (projectId !== null) {
      void openBotChat(
        bot,
        { environmentId, projectId },
        {
          openThread: (params) => selectSplitDetail(navigation, role, "Thread", params),
          openDraft: () => selectSplitDetail(navigation, role, "NewChat", undefined),
        },
      );
      return;
    }
    beginNewChatWithBot({
      environmentId,
      projectId: null,
      agentProfileId: bot.id,
      modelPreference: bot.modelPreference,
      botChat: true,
    });
    selectSplitDetail(navigation, role, "NewChat", undefined);
  };

  return (
    <SettingsPage>
      <GroupedSection>
        <ToggleRow
          title={m(msg("Use bots"))}
          description={m(
            msg(
              "Off hides bots, reviews, mentions and the companion. Your threads, drafts and bots stay as they are.",
            ),
          )}
          value={botsEnabled}
          onChange={(next) => void savePreferences({ botsEnabled: next })}
        />
      </GroupedSection>
      {botsEnabled ? (
        <>
          <GroupedSection title={m(msg("Bot companion"))}>
            <ToggleRow
              title={m(msg("Show in threads"))}
              description={m(
                msg("Keep a bot over the conversation. Drag it anywhere, and tap it to play."),
              )}
              value={botCompanionEnabled}
              onChange={(next) => void savePreferences({ botCompanionEnabled: next })}
            />
          </GroupedSection>
          {selectedTargets.map((target) => (
            <EnvironmentBotSections
              key={target.environmentId}
              environmentId={target.environmentId}
              environmentLabel={target.label}
              prefixEnvironmentLabel={selectedTargets.length > 1}
              projects={projects
                .filter((project) => project.environmentId === target.environmentId)
                .map((project) => ({ id: project.id, name: project.title }))
                .toSorted((left, right) => left.name.localeCompare(right.name))}
              chatProject={(bot, group) => chatProject(target.environmentId, bot, group)}
              onPressBot={(bot, groupProjectId) =>
                openBot(target.environmentId, bot, groupProjectId)
              }
            />
          ))}
        </>
      ) : null}
    </SettingsPage>
  );
}
