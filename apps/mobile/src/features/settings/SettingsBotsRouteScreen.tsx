import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botActivity,
  botConversationScope,
  botConversationThread,
  botLaunchProjectId,
  botMonogram,
  botRowMeta,
  groupedSidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AGENT_ORCHESTRATION_HINTS,
  type AgentOrchestrationHint,
  type AgentProfileSummary,
  type EnvironmentId,
  type AgentProfilesUpdateInput,
  ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { olderSettledThreads, threadFamilies } from "../../state/threads";
import { createNewTaskDraft, updateComposerDraftSettings } from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

/** A bot's face: its initial in the app's accent, as the web's BotAvatar does with a palette. */
function BotMonogram(props: { readonly profile: Pick<AgentProfileSummary, "name"> }) {
  return (
    <View className="size-6 items-center justify-center rounded-full bg-accent">
      <Text textRole="footnote" className="font-t3-medium text-accent-foreground">
        {botMonogram(props.profile.name)}
      </Text>
    </View>
  );
}

/**
 * One bot's latest conversation, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): EnvironmentThreadShell | null {
  const local = botConversationThread({
    environmentId: input.environmentId,
    profileId: input.profileId,
    threads: input.threads,
  });
  const scope = botConversationScope({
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

const orchestrationLabel = (hint: AgentOrchestrationHint, gt: ReturnType<typeof useGT>): string =>
  hint === "preferred"
    ? gt`Prefers orchestration`
    : hint === "never"
      ? gt`Never orchestrates`
      : gt`Can orchestrate`;

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly expanded: boolean;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
  readonly onToggleExpanded: () => void;
  readonly onUpdate: (patch: Omit<AgentProfilesUpdateInput, "profileId">) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useBotConversation({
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
  const projectLabel =
    props.bot.projectIds.length === 0
      ? gt`Everywhere`
      : props.bot.projectIds
          .map(
            (projectId) =>
              props.projects.find((project) => project.id === projectId)?.title ?? projectId,
          )
          .join(", ");
  const toggleProject = (projectId: ProjectId) => {
    const projectIds = props.bot.projectIds.includes(projectId)
      ? props.bot.projectIds.filter((id) => id !== projectId)
      : [...props.bot.projectIds, projectId];
    props.onUpdate({ projectIds });
  };
  const nextHint =
    AGENT_ORCHESTRATION_HINTS[
      (AGENT_ORCHESTRATION_HINTS.indexOf(props.bot.orchestration) + 1) %
        AGENT_ORCHESTRATION_HINTS.length
    ]!;
  return (
    <>
      <ListActionRow
        label={props.bot.name}
        description={description}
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
        leading={<BotMonogram profile={props.bot} />}
        onPress={() => props.onPressBot(props.bot, thread)}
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
      {props.expanded ? (
        <>
          <ListActionRow
            label={gt`No project (global)`}
            detail={props.bot.projectIds.length === 0 ? "✓" : undefined}
            onPress={() => props.onUpdate({ projectIds: [] })}
          />
          {props.projects.map((project) => (
            <ListActionRow
              key={project.id}
              label={project.title}
              detail={props.bot.projectIds.includes(project.id) ? "✓" : undefined}
              onPress={() => toggleProject(project.id)}
            />
          ))}
          <ListActionRow
            label={gt`Orchestration`}
            description={orchestrationLabel(props.bot.orchestration, gt)}
            onPress={() => props.onUpdate({ orchestration: nextHint })}
          />
        </>
      ) : (
        <ListActionRow
          label={gt`Projects`}
          description={`${projectLabel}${
            props.bot.orchestration === "preferred" ? ` · ${gt`Orchestrator`}` : ""
          }`}
          onPress={() => props.onToggleExpanded()}
        />
      )}
    </>
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const gt = useGT();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const profiles = agentProfileSummariesOf(live).filter((profile) => profile.archivedAt == null);
  const groups = groupedSidebarBots(
    profiles,
    props.projects.map((project) => ({ id: project.id, name: project.title })),
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  if (groups.length === 0) {
    return (
      <ListActionRow
        label={gt`No bots`}
        description={gt`Bots made on this environment appear here.`}
        disabled
        onPress={() => {}}
      />
    );
  }
  const update = (bot: AgentProfileSummary, patch: Omit<AgentProfilesUpdateInput, "profileId">) => {
    void runAtomCommand(appAtomRegistry, agentProfilesUpdateCommand, {
      environmentId: props.environmentId,
      input: { ...patch, profileId: bot.id },
    });
  };
  return groups.map((group) => (
    <View key={group.projectId ?? "unassigned"} className="gap-1">
      <Text textRole="footnote" className="px-4 pt-2 font-t3-medium text-foreground-muted">
        {group.projectId === null
          ? gt`Unassigned`
          : (props.projects.find((project) => project.id === group.projectId)?.title ??
            group.projectId)}
      </Text>
      {group.bots.map((bot) => {
        const key = `${group.projectId ?? "unassigned"}:${bot.id}`;
        return (
          <BotRow
            key={key}
            environmentId={props.environmentId}
            bot={bot}
            profiles={profiles}
            threads={props.threads}
            projects={props.projects}
            expanded={expanded === key}
            onPressBot={props.onPressBot}
            onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
            onUpdate={(patch) => update(bot, patch)}
          />
        );
      })}
    </View>
  ));
}

/**
 * The bots of each connected environment, grouped by the projects they work in (unassigned
 * first), with a tap into their latest conversation and an inline editor for project membership
 * and the orchestration hint. The list updates live from the server's profile stream.
 */
export function SettingsBotsRouteScreen() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const threads = useThreadShells();
  const selectDetail = useSelectWorkspaceDetail();

  const openBot = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    thread: EnvironmentThreadShell | null,
  ) => {
    if (thread !== null) {
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(thread.environmentId),
          threadId: String(thread.id),
        },
      });
      return;
    }
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const last = AsyncResult.isSuccess(preferences)
      ? preferences.value.lastThreadProject
      : undefined;
    const preferredProjectId =
      last?.environmentId === environmentId ? ProjectId.make(last.projectId) : null;
    const projectId = botLaunchProjectId({
      environmentId,
      projects,
      threads,
      preferredProjectId,
      eligibleProjectIds: bot.projectIds,
      scratchWorkspaceRoot: serverConfigs.get(environmentId)?.scratchWorkspaceRoot,
    });
    if (projectId !== null) {
      const draftKey = createNewTaskDraft({ environmentId, projectId });
      updateComposerDraftSettings(draftKey, {
        agentProfileId: bot.id,
        ...(bot.modelPreference !== undefined ? { modelSelection: bot.modelPreference } : {}),
      });
      selectDetail({
        name: "Thread",
        params: {
          draft: {
            draftId: draftKey,
            environmentId: String(environmentId),
            projectId: String(projectId),
          },
        },
      });
      return;
    }
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: `bot:${bot.id}:${Date.now()}`,
          environmentId: String(environmentId),
          agentProfileId: String(bot.id),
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
        {selectedTargets.map((target) => {
          const environmentProjects = projects
            .filter((project) => project.environmentId === target.environmentId)
            .map((project) => ({ id: project.id, title: project.title }))
            .sort((left, right) => left.title.localeCompare(right.title));
          return (
            <SettingsSection key={target.environmentId} title={target.label}>
              <BotRows
                environmentId={target.environmentId}
                threads={threads}
                projects={environmentProjects}
                onPressBot={(bot, thread) => openBot(target.environmentId, bot, thread)}
              />
            </SettingsSection>
          );
        })}
      </ScrollView>
    </SettingsScreen>
  );
}
