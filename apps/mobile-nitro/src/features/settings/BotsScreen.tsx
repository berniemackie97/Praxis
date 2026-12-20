import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botConversationScope,
  botConversationThread,
} from "@t3tools/client-runtime/state/bot-conversations";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AGENT_ORCHESTRATION_HINTS,
  type AgentOrchestrationHint,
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
import { readPreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  olderSettledThreads,
  threadFamilies,
} from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { SettingsPage } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";
import {
  botRowPresentation,
  botRowPressAction,
  visibleEnvironmentBots,
} from "./botsScreen.logic.ts";

/**
 * One bot's latest conversation, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
}): EnvironmentThreadShell | null {
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const local = botConversationThread({
    environmentId: input.environmentId,
    profileId: input.profileId,
    threads,
  });
  const scope = botConversationScope({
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

const orchestrationLabel = (hint: AgentOrchestrationHint, m: ReturnType<typeof useMessages>) =>
  hint === "preferred"
    ? m(msg("Prefers orchestration"))
    : hint === "never"
      ? m(msg("Never orchestrates"))
      : m(msg("Can orchestrate"));

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const m = useMessages();
  const thread = useBotConversation({
    environmentId: props.environmentId,
    profileId: props.bot.id,
  });
  const { subtitle, detail } = botRowPresentation(
    { bot: props.bot, profiles: props.profiles, thread },
    m,
  );
  const projectLabel =
    props.bot.projectIds.length === 0
      ? m(msg("Everywhere"))
      : props.bot.projectIds
          .map(
            (projectId) =>
              props.projects.find((project) => project.id === projectId)?.title ?? projectId,
          )
          .join(", ");
  const update = (patch: Omit<AgentProfilesUpdateInput, "profileId">) => {
    void runAtomCommand(appAtomRegistry, agentProfilesUpdateCommand, {
      environmentId: props.environmentId,
      input: { profileId: props.bot.id, ...patch },
    });
  };
  const toggleProject = (projectId: ProjectId) =>
    update({
      projectIds: props.bot.projectIds.includes(projectId)
        ? props.bot.projectIds.filter((id) => id !== projectId)
        : [...props.bot.projectIds, projectId],
    });
  const nextHint =
    AGENT_ORCHESTRATION_HINTS[
      (AGENT_ORCHESTRATION_HINTS.indexOf(props.bot.orchestration) + 1) %
        AGENT_ORCHESTRATION_HINTS.length
    ]!;
  return (
    <>
      <GroupedRow
        icon="robot"
        title={props.bot.name}
        subtitle={subtitle}
        {...(detail === undefined ? {} : { detail })}
        chevron
        onPress={() => props.onPressBot(props.bot, thread)}
      />
      <GroupedRow
        title={m(msg("Projects"))}
        subtitle={projectLabel}
        detail={props.expanded ? "▾" : "▸"}
        onPress={props.onToggleExpanded}
      />
      {props.expanded ? (
        <>
          <GroupedRow
            title={m(msg("No project (global)"))}
            detail={props.bot.projectIds.length === 0 ? "✓" : undefined}
            onPress={() => update({ projectIds: [] })}
          />
          {props.projects.map((project) => (
            <GroupedRow
              key={project.id}
              title={project.title}
              detail={props.bot.projectIds.includes(project.id) ? "✓" : undefined}
              onPress={() => toggleProject(project.id)}
            />
          ))}
          <GroupedRow
            title={m(msg("Orchestration"))}
            subtitle={orchestrationLabel(props.bot.orchestration, m)}
            onPress={() => update({ orchestration: nextHint })}
          />
        </>
      ) : null}
    </>
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const { active, groups } = visibleEnvironmentBots(
    agentProfileSummariesOf(live),
    props.projects.map((project) => ({ id: project.id, name: project.title })),
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  if (groups.length === 0) {
    return <GroupedRow title={m(msg("No bots"))} disabled />;
  }
  return groups.map((group) => (
    <GroupedSection
      key={group.projectId ?? "unassigned"}
      title={
        group.projectId === null
          ? m(msg("Unassigned"))
          : (props.projects.find((project) => project.id === group.projectId)?.title ??
            group.projectId)
      }
    >
      {group.bots.map((bot) => {
        const key = `${group.projectId ?? "unassigned"}:${bot.id}`;
        return (
          <BotRow
            key={key}
            environmentId={props.environmentId}
            bot={bot}
            profiles={active}
            projects={props.projects}
            expanded={expanded === key}
            onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
            onPressBot={props.onPressBot}
          />
        );
      })}
    </GroupedSection>
  ));
}

/**
 * The bots of each connected environment, grouped by the projects they work in (unassigned
 * first), with a tap into their latest conversation and an inline editor for project membership
 * and the orchestration hint. The list updates live from the server's profile stream.
 */
export function BotsScreen() {
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes & DetailRoutes>>();
  const role = useSplitRole();
  const { selectedTargets } = useSettingsScopeFilter();
  const projects = useAtomValue(environmentProjects.projectsAtom);

  const openBot = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    thread: EnvironmentThreadShell | null,
  ) => {
    const last = readPreferences().lastThreadProject;
    const preferredProjectId =
      last?.environmentId === environmentId ? ProjectId.make(last.projectId) : null;
    const action = botRowPressAction({
      environmentId,
      bot,
      thread,
      projects,
      threads: appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
      preferredProjectId,
      scratchWorkspaceRoot: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))
        ?.scratchWorkspaceRoot,
    });
    if (action.kind === "open-thread") {
      selectSplitDetail(navigation, role, "Thread", {
        environmentId: action.thread.environmentId,
        threadId: action.thread.id,
        title: action.thread.title,
        subtitle: "",
      });
      return;
    }
    beginNewChatWithBot({
      environmentId: action.environmentId,
      projectId: action.projectId,
      agentProfileId: action.agentProfileId,
      modelPreference: action.modelPreference,
    });
    selectSplitDetail(navigation, role, "NewChat", undefined);
  };

  return (
    <SettingsPage>
      {selectedTargets.map((target) => (
        <GroupedSection key={target.environmentId} title={target.label}>
          <BotRows
            environmentId={target.environmentId}
            projects={projects
              .filter((project) => project.environmentId === target.environmentId)
              .map((project) => ({ id: project.id, title: project.title }))
              .toSorted((left, right) => left.title.localeCompare(right.title))}
            onPressBot={(bot, thread) => openBot(target.environmentId, bot, thread)}
          />
        </GroupedSection>
      ))}
    </SettingsPage>
  );
}
