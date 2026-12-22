import {
  botAppearance,
  botPortrait,
  cycleBotAppearance,
} from "@t3tools/client-runtime/state/bot-appearance";
import type { BotAppearance } from "@t3tools/contracts";
import { Image } from "nitro-ui-renderer";
import { svgImageLoaderFor } from "../../ui/RemoteImage.tsx";
import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botConversationScope,
  botConversationThread,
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
import { preferencesAtom, savePreferences, readPreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  olderSettledThreads,
  threadFamilies,
} from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { SettingsPage, ToggleRow } from "./controls.tsx";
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

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly projectNames: ReadonlyMap<ProjectId, string>;
  readonly canUpdate: boolean;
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
  const [preview, setPreview] = useState<BotAppearance | null>(null);
  const look = preview ?? botAppearance(props.bot);
  const cycle = (field: keyof BotAppearance) => setPreview(cycleBotAppearance(look, field));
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
        accessory={
          <Image
            image={svgImageLoaderFor(
              "data:image/svg+xml," + encodeURIComponent(botPortrait(look)),
              102,
            )}
            layout={{ width: 34, height: 34 }}
          />
        }
        title={props.bot.name}
        subtitle={subtitle}
        {...(detail === undefined ? {} : { detail })}
        chevron
        onPress={() => props.onPressBot(props.bot, thread)}
      />
      {props.canUpdate ? (
        <>
          <GroupedRow
            title={m(msg("Appearance"))}
            detail={preview ? "▾" : "▸"}
            onPress={() => {
              setPreview(preview ? null : botAppearance(props.bot));
            }}
          />
          {preview ? (
            <>
              <GroupedRow
                title={m(msg("Character"))}
                detail={look.character}
                onPress={() => {
                  cycle("character");
                }}
              />
              <GroupedRow
                title={m(msg("Color"))}
                detail={look.color}
                onPress={() => {
                  cycle("color");
                }}
              />
              <GroupedRow
                title={m(msg("Accessory"))}
                detail={look.accessory}
                onPress={() => {
                  cycle("accessory");
                }}
              />
              <GroupedRow
                title={m(msg("Reaction"))}
                detail={look.gesture.join(" + ")}
                onPress={() => {
                  cycle("gesture");
                }}
              />
              <GroupedRow
                title={m(msg("Apply look"))}
                onPress={() => {
                  update({ appearance: preview });
                  setPreview(null);
                }}
              />
              <GroupedRow
                title={m(msg("Cancel"))}
                onPress={() => {
                  setPreview(null);
                }}
              />
            </>
          ) : null}
        </>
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
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(props.environmentId));
  const projectNames = new Map(
    props.projects.map((project) => [project.id, project.name] as const),
  );
  const { active, groups } = visibleEnvironmentBots(agentProfileSummariesOf(live), props.projects);
  const [expanded, setExpanded] = useState<string | null>(null);
  if (groups.length === 0) {
    return (
      <GroupedSection title={props.environmentLabel}>
        <GroupedRow title={m(msg("No bots"))} disabled />
      </GroupedSection>
    );
  }
  return groups.map((group) => {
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
          return (
            <BotRow
              key={key}
              environmentId={props.environmentId}
              bot={bot}
              profiles={active}
              projects={props.projects}
              projectNames={projectNames}
              canUpdate={canUpdate}
              expanded={expanded === key}
              onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
              onPressBot={props.onPressBot}
            />
          );
        })}
      </GroupedSection>
    );
  });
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
  const m = useMessages();
  const companionEnabled = useAtomValue(preferencesAtom).botCompanionEnabled;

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
      <GroupedSection title={m(msg("Bot companion"))}>
        <ToggleRow
          title={m(msg("Show in threads"))}
          description={m(
            msg("Keep a bot over the conversation. Drag it anywhere, and tap it to play."),
          )}
          value={companionEnabled}
          onChange={(botCompanionEnabled) => void savePreferences({ botCompanionEnabled })}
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
          onPressBot={(bot, thread) => openBot(target.environmentId, bot, thread)}
        />
      ))}
    </SettingsPage>
  );
}
