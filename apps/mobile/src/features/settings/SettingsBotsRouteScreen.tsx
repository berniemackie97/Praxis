import { useAtomValue } from "@effect/atom-react";
import {
  agentProfileSummariesOf,
  botOrganizationOf,
} from "@t3tools/client-runtime/state/agent-profiles";
import { botChatProjectId, botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import {
  botActivity,
  botOrchestrationLabel,
  botProjectChoices,
  botRowMeta,
  groupedSidebarBots,
  nextBotOrchestrationHint,
  sidebarBots,
  teamRoster,
  groupAncestors,
  groupPage,
  teamMatches,
  toggleBotProjectId,
} from "@t3tools/client-runtime/state/bot-conversations";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  BOT_ORGANIZATION_MAX_GROUPS,
  type AgentProfileId,
  type AgentProfileSummary,
  type AgentProfilesUpdateInput,
  type BotGroup,
} from "@t3tools/contracts/agentProfile";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { ScrollView as HorizontalScrollView, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { appAtomRegistry } from "../../state/atom-registry";
import { useBotsEnabled } from "../../state/botPreferences";
import { useProjects, useServerConfigs, useThreadShells } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotCreateForm, BotStudio, useCanCreateBot } from "../bots/BotStudio";
import { MoveBotsSheet, TeamGroupEditorSheet } from "../bots/BotTeamsSheet";
import { useOpenBotChat } from "../bots/useOpenBotChat";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

const PAGE_SIZE = 12;

type TeamsViewMode = "teams" | "all";

function BotRow(props: {
  readonly chatProjectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly projectNames: ReadonlyMap<ProjectId, string>;
  readonly teamLabel?: string | undefined;
  readonly canUpdate: boolean;
  readonly canMove: boolean;
  readonly selecting: boolean;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly onPressBot: (bot: AgentProfileSummary) => void;
  readonly onToggleSelect: (botId: AgentProfileId) => void;
  readonly onToggleExpanded: () => void;
  readonly onRequestMove: (bot: AgentProfileSummary) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread =
    props.chatProjectId === null
      ? null
      : botChatThread({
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
  const projectChoices = props.expanded
    ? botProjectChoices({
        assignedProjectIds: props.bot.projectIds,
        projects: props.projects,
      })
    : [];
  const update = (patch: Omit<AgentProfilesUpdateInput, "profileId">) => {
    void runAtomCommand(appAtomRegistry, agentProfilesUpdateCommand, {
      environmentId: props.environmentId,
      input: { profileId: props.bot.id, ...patch },
    });
  };

  if (props.selecting) {
    return (
      <ListActionRow
        label={props.bot.name}
        description={[props.teamLabel, projectLabel].filter(Boolean).join(" · ")}
        leading={
          <View className="flex-row items-center gap-2.5">
            <SymbolView
              name={props.selected ? "checkmark.circle.fill" : "circle"}
              size={22}
              tintColorClassName={props.selected ? "accent-primary" : "accent-foreground-muted"}
              type="monochrome"
            />
            <BotPortrait id={props.bot.id} appearance={props.bot.appearance} size={32} />
          </View>
        }
        onPress={() => props.onToggleSelect(props.bot.id)}
      />
    );
  }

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
      {props.canUpdate && props.expanded ? (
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
        label={props.canMove ? [gt`Team`, gt`Projects`].join(" · ") : gt`Projects`}
        description={`${[props.teamLabel, projectLabel].filter(Boolean).join(" · ")}${
          props.bot.orchestration === "preferred" ? ` · ${gt`Orchestrator`}` : ""
        }`}
        detail={props.expanded ? "▾" : "▸"}
        disabled={!props.canUpdate && !props.canMove}
        onPress={() => props.onToggleExpanded()}
      />
      {props.expanded ? (
        <>
          {props.canMove ? (
            <ListActionRow
              icon="folder"
              label={gt`Move to team`}
              description={props.teamLabel ?? gt`Ungrouped`}
              onPress={() => props.onRequestMove(props.bot)}
            />
          ) : null}
          {props.canUpdate ? (
            <>
              <ListActionRow
                label={gt`No project (global)`}
                detail={props.bot.projectIds.length === 0 ? "✓" : undefined}
                onPress={() => update({ projectIds: [] })}
              />
              {projectChoices.map((project) => (
                <ListActionRow
                  key={project.id}
                  label={
                    project.missing ? gt`${{ project: project.name }} (removed)` : project.name
                  }
                  detail={project.assigned ? "✓" : undefined}
                  onPress={() =>
                    update({ projectIds: toggleBotProjectId(props.bot.projectIds, project.id) })
                  }
                />
              ))}
              <ListActionRow
                label={gt`Orchestration`}
                description={m(botOrchestrationLabel(props.bot.orchestration))}
                onPress={() =>
                  update({
                    orchestration: nextBotOrchestrationHint(props.bot.orchestration),
                  })
                }
              />
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function GroupSummaryRow(props: {
  readonly group: BotGroup;
  readonly subgroupCount: number;
  readonly botCount: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const parts = [
    props.subgroupCount > 0
      ? gt`${plural(
          { count: props.subgroupCount },
          {
            one: part`${{ count: props.subgroupCount }} subgroup`,
            other: part`${{ count: props.subgroupCount }} subgroups`,
          },
        )}`
      : null,
    props.group.tiers.length > 0
      ? gt`${plural(
          { count: props.group.tiers.length },
          {
            one: part`${{ count: props.group.tiers.length }} tier`,
            other: part`${{ count: props.group.tiers.length }} tiers`,
          },
        )}`
      : null,
  ].filter((partLabel): partLabel is string => partLabel !== null);

  return (
    <ListActionRow
      icon="folder"
      label={props.group.name}
      description={parts.length > 0 ? parts.join(" · ") : undefined}
      detail={String(props.botCount)}
      onPress={props.onPress}
    />
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly chatProject: (bot: AgentProfileSummary, group: ProjectId | null) => ProjectId | null;
  readonly onPressBot: (bot: AgentProfileSummary, projectId: ProjectId | null) => void;
  readonly onCreated: (bot: Pick<AgentProfileSummary, "id">, chatProjectId: ProjectId) => void;
}) {
  const gt = useGT();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const organization = botOrganizationOf(live);
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(props.environmentId));
  const canOrganize =
    useAtomValue(agentProfileAtoms.organize.permissionAtom(props.environmentId)) &&
    organization !== undefined;
  const profiles = agentProfileSummariesOf(live).filter((profile) => profile.archivedAt == null);
  const projectNames = new Map(
    props.projects.map((project) => [project.id, project.name] as const),
  );

  const roots = sidebarBots(profiles);
  const rootById = new Map(roots.map((bot) => [bot.id, bot]));
  const orgGroups = organization?.groups ?? [];
  const roster = teamRoster(orgGroups, roots);
  const { totals: subtreeCounts, children: childGroupsByParent } = roster;

  const [mode, setMode] = useState<TeamsViewMode>("teams");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedBotIds, setSelectedBotIds] = useState<readonly AgentProfileId[]>([]);
  const [editorState, setEditorState] = useState<
    { readonly group: BotGroup | null; readonly initialParentId?: string | null } | undefined
  >(undefined);
  const [moveRequest, setMoveRequest] = useState<
    | {
        readonly botIds: readonly AgentProfileId[];
        readonly label: string;
        readonly currentLocation?: {
          readonly groupId: string | null;
          readonly tierId: string | null;
        };
      }
    | undefined
  >(undefined);

  const canCreate = useCanCreateBot(props.environmentId);
  const canCreateTeam = canOrganize && orgGroups.length < BOT_ORGANIZATION_MAX_GROUPS;
  const activeGroup =
    selectedGroupId === null
      ? null
      : (orgGroups.find((group) => group.id === selectedGroupId) ?? null);
  const activeSelection = selectedBotIds.filter((id) => rootById.has(id));
  const selectedSet = new Set(activeSelection);
  const query = search.trim().toLowerCase();
  const isTeamsView = orgGroups.length > 0 && mode === "teams" && query === "";

  const toggleSelect = (botId: AgentProfileId) => {
    setSelectedBotIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    );
  };

  const exitSelect = () => {
    setSelecting(false);
    setSelectedBotIds([]);
  };

  const openSingleMove = (bot: AgentProfileSummary) => {
    const placement = roster.membership.get(bot.id);
    setMoveRequest({
      botIds: [bot.id],
      label: gt`Move ${{ name: bot.name }}`,
      currentLocation: {
        groupId: placement?.group.id ?? null,
        tierId: placement?.tier?.id ?? null,
      },
    });
  };

  const openBulkMove = () => {
    if (activeSelection.length === 0) return;
    setMoveRequest({
      botIds: activeSelection,
      label: gt`${plural(
        { count: activeSelection.length },
        {
          one: part`Move ${{ count: activeSelection.length }} bot`,
          other: part`Move ${{ count: activeSelection.length }} bots`,
        },
      )}`,
    });
  };

  const enterGroup = (groupId: string | null) => {
    setMode("teams");
    setSearch("");
    setSelectedGroupId(groupId);
    setLimit(PAGE_SIZE);
    setExpanded(null);
  };

  const renderBotRow = (bot: AgentProfileSummary, keyPrefix: string, groupId: ProjectId | null) => {
    const key = `${keyPrefix}:${bot.id}`;
    const chatProjectId = props.chatProject(bot, groupId);
    const placement = roster.membership.get(bot.id);
    return (
      <BotRow
        key={key}
        chatProjectId={chatProjectId}
        environmentId={props.environmentId}
        bot={bot}
        profiles={profiles}
        threads={props.threads}
        projects={props.projects}
        projectNames={projectNames}
        teamLabel={placement?.path}
        canUpdate={canUpdate}
        canMove={canOrganize}
        selecting={selecting}
        selected={selectedSet.has(bot.id)}
        expanded={expanded === key}
        onPressBot={(selectedBot) => props.onPressBot(selectedBot, chatProjectId)}
        onToggleSelect={toggleSelect}
        onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
        onRequestMove={openSingleMove}
      />
    );
  };

  const create = canCreate ? (
    <>
      <ListActionRow label={gt`Create bot`} icon="plus" onPress={() => setCreating(true)} />
      {creating ? (
        <Sheet title={gt`Create bot`} onClose={() => setCreating(false)}>
          <BotCreateForm
            environmentId={props.environmentId}
            onCreated={(bot, chatProjectId) => {
              setCreating(false);
              props.onCreated(bot, chatProjectId);
            }}
          />
        </Sheet>
      ) : null}
    </>
  ) : null;

  const sheets =
    organization === undefined ? null : (
      <>
        {editorState !== undefined ? (
          <TeamGroupEditorSheet
            environmentId={props.environmentId}
            organization={organization}
            group={editorState.group}
            initialParentId={editorState.initialParentId}
            onClose={() => setEditorState(undefined)}
            onSaved={(saved) => enterGroup(saved.id)}
            onDeleted={(deletedId) => {
              if (selectedGroupId === deletedId) enterGroup(activeGroup?.parentId ?? null);
            }}
          />
        ) : null}
        {moveRequest !== undefined ? (
          <MoveBotsSheet
            environmentId={props.environmentId}
            organization={organization}
            botIds={moveRequest.botIds}
            label={moveRequest.label}
            currentLocation={moveRequest.currentLocation}
            onMoved={exitSelect}
            onClose={() => setMoveRequest(undefined)}
          />
        ) : null}
      </>
    );

  if (roots.length === 0 && orgGroups.length === 0) {
    return (
      <>
        <ListActionRow
          label={gt`No bots`}
          description={gt`Bots made on this environment appear here.`}
          disabled
          onPress={() => {}}
        />
        {canCreateTeam ? (
          <ListActionRow
            icon="folder.badge.plus"
            label={gt`New team`}
            onPress={() => setEditorState({ group: null, initialParentId: null })}
          />
        ) : null}
        {create}
        {sheets}
      </>
    );
  }

  const bulkBar =
    selecting && canOrganize ? (
      <View className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {gt`${plural(
            { count: activeSelection.length },
            {
              one: part`${{ count: activeSelection.length }} selected`,
              other: part`${{ count: activeSelection.length }} selected`,
            },
          )}`}
        </Text>
        <View className="flex-row items-center gap-2">
          <Button
            size="compact"
            tone="primary"
            icon="folder"
            disabled={activeSelection.length === 0}
            label={gt`Move`}
            onPress={openBulkMove}
          />
          <Button size="compact" tone="text" label={gt`Done`} onPress={exitSelect} />
        </View>
      </View>
    ) : null;

  const { matchingTeams, matchingBots, ungroupedBots } = teamMatches(roster, roots, query);

  const renderGroupContents = (group: BotGroup) => {
    const ancestors = groupAncestors(orgGroups, group.id);
    const subgroups = childGroupsByParent.get(group.id) ?? [];
    const { peerBots, tierEntries, totalGroupBots, shownPeers } = groupPage(group, rootById, limit);
    return (
      <>
        <HorizontalScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row items-center gap-1.5 px-4 py-2"
        >
          <Chip label={gt`Teams`} icon="person.2" onPress={() => enterGroup(null)} />
          {ancestors.map((ancestor) => (
            <Chip
              key={ancestor.id}
              label={ancestor.name}
              selected={ancestor.id === group.id}
              onPress={() => enterGroup(ancestor.id)}
            />
          ))}
        </HorizontalScrollView>

        {canOrganize && !selecting ? (
          <HorizontalScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row items-center gap-1.5 px-4 pb-2"
          >
            <Chip label={gt`Edit team`} icon="pencil" onPress={() => setEditorState({ group })} />
            {canCreateTeam ? (
              <Chip
                label={gt`Add subgroup`}
                icon="folder.badge.plus"
                onPress={() => setEditorState({ group: null, initialParentId: group.id })}
              />
            ) : null}
            {totalGroupBots > 0 ? (
              <Chip label={gt`Select`} icon="checkmark.circle" onPress={() => setSelecting(true)} />
            ) : null}
          </HorizontalScrollView>
        ) : null}

        {subgroups.map((child) => (
          <GroupSummaryRow
            key={child.id}
            group={child}
            subgroupCount={(childGroupsByParent.get(child.id) ?? []).length}
            botCount={subtreeCounts.get(child.id) ?? 0}
            onPress={() => enterGroup(child.id)}
          />
        ))}

        {tierEntries.map(({ tier, bots, shown }) => {
          return (
            <View key={tier.id} className="gap-1">
              <View className="flex-row items-center justify-between px-4 pt-2.5 pb-0.5">
                <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {tier.name}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {String(bots.length)}
                </Text>
              </View>
              {shown.length === 0 ? (
                bots.length === 0 ? (
                  <Text textRole="footnote" className="px-4 pb-2 text-foreground-muted">
                    {gt`No bots in this tier`}
                  </Text>
                ) : null
              ) : (
                shown.map((bot) => renderBotRow(bot, `tier:${tier.id}`, null))
              )}
            </View>
          );
        })}

        {peerBots.length > 0 ? (
          <View className="gap-1">
            {tierEntries.length > 0 ? (
              <View className="flex-row items-center justify-between px-4 pt-2.5 pb-0.5">
                <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                  {gt`Peers`}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {String(peerBots.length)}
                </Text>
              </View>
            ) : null}
            {shownPeers.map((bot) => renderBotRow(bot, `peer:${group.id}`, null))}
          </View>
        ) : null}

        {subgroups.length === 0 && tierEntries.length === 0 && peerBots.length === 0 ? (
          <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {gt`No bots in this team yet. Move bots here or add a subgroup.`}
          </Text>
        ) : null}

        {totalGroupBots > limit ? (
          <ListActionRow label={gt`Show more`} onPress={() => setLimit((n) => n + PAGE_SIZE)} />
        ) : null}
      </>
    );
  };

  return (
    <>
      {orgGroups.length > 0 ? (
        <View className="px-4 pt-3 pb-1">
          <SegmentedControl
            size="compact"
            selected={mode}
            onSelect={(next) => {
              setMode(next);
              setLimit(PAGE_SIZE);
            }}
            options={[
              { value: "teams", label: gt`Teams` },
              { value: "all", label: gt`All bots` },
            ]}
          />
        </View>
      ) : null}

      {roots.length >= 6 || orgGroups.length > 0 ? (
        <AppTextInput
          className="mx-4 py-3"
          accessibilityLabel={gt`Search bots and teams`}
          placeholder={gt`Search bots and teams`}
          value={search}
          onChangeText={(value) => {
            setSearch(value);
            setLimit(PAGE_SIZE);
          }}
        />
      ) : null}

      {bulkBar}

      {isTeamsView ? (
        activeGroup !== null ? (
          renderGroupContents(activeGroup)
        ) : (
          <>
            {canOrganize && !selecting ? (
              <HorizontalScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="flex-row items-center gap-1.5 px-4 py-2"
              >
                {canCreateTeam ? (
                  <Chip
                    label={gt`New team`}
                    icon="folder.badge.plus"
                    onPress={() => setEditorState({ group: null, initialParentId: null })}
                  />
                ) : null}
                {ungroupedBots.length > 0 ? (
                  <Chip
                    label={gt`Select`}
                    icon="checkmark.circle"
                    onPress={() => setSelecting(true)}
                  />
                ) : null}
              </HorizontalScrollView>
            ) : null}

            {(childGroupsByParent.get(null) ?? []).map((group) => (
              <GroupSummaryRow
                key={group.id}
                group={group}
                subgroupCount={(childGroupsByParent.get(group.id) ?? []).length}
                botCount={subtreeCounts.get(group.id) ?? 0}
                onPress={() => enterGroup(group.id)}
              />
            ))}

            {ungroupedBots.length > 0 ? (
              <View className="gap-1">
                <View className="flex-row items-center justify-between px-4 pt-3 pb-0.5">
                  <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                    {gt`Ungrouped`}
                  </Text>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {String(ungroupedBots.length)}
                  </Text>
                </View>
                {ungroupedBots.slice(0, limit).map((bot) => renderBotRow(bot, "ungrouped", null))}
                {ungroupedBots.length > limit ? (
                  <ListActionRow
                    label={gt`Show more`}
                    onPress={() => setLimit((n) => n + PAGE_SIZE)}
                  />
                ) : null}
              </View>
            ) : null}
          </>
        )
      ) : (
        <>
          {canOrganize && !selecting && (orgGroups.length > 0 || roots.length > 1) ? (
            <HorizontalScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-1.5 px-4 py-2"
            >
              {canCreateTeam ? (
                <Chip
                  label={gt`New team`}
                  icon="folder.badge.plus"
                  onPress={() => setEditorState({ group: null, initialParentId: null })}
                />
              ) : null}
              {matchingBots.length > 0 && orgGroups.length > 0 ? (
                <Chip
                  label={gt`Select`}
                  icon="checkmark.circle"
                  onPress={() => setSelecting(true)}
                />
              ) : null}
            </HorizontalScrollView>
          ) : null}

          {matchingTeams.length > 0 ? (
            <View className="gap-1">
              <Text textRole="footnote" className="px-4 pt-2 font-t3-medium text-foreground-muted">
                {gt`Teams`}
              </Text>
              {matchingTeams.slice(0, limit).map((entry) => (
                <ListActionRow
                  key={entry.group.id}
                  icon="folder"
                  label={entry.group.name}
                  description={entry.depth > 0 ? entry.path : undefined}
                  detail={String(subtreeCounts.get(entry.group.id) ?? 0)}
                  onPress={() => enterGroup(entry.group.id)}
                />
              ))}
            </View>
          ) : null}

          {groupedSidebarBots(matchingBots.slice(0, limit), props.projects).map((group) => (
            <View key={group.projectId ?? "unassigned"} className="gap-1">
              <Text textRole="footnote" className="px-4 pt-2 font-t3-medium text-foreground-muted">
                {group.projectId === null
                  ? gt`Unassigned`
                  : (projectNames.get(group.projectId) ?? group.projectId)}
              </Text>
              {group.bots.map((bot) =>
                renderBotRow(bot, `project:${group.projectId ?? "unassigned"}`, group.projectId),
              )}
            </View>
          ))}

          {matchingBots.length === 0 && matchingTeams.length === 0 ? (
            <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
              {gt`No bots`}
            </Text>
          ) : null}

          {matchingBots.length > limit || matchingTeams.length > limit ? (
            <ListActionRow label={gt`Show more`} onPress={() => setLimit((n) => n + PAGE_SIZE)} />
          ) : null}

          {canCreateTeam && orgGroups.length === 0 && roots.length <= 1 ? (
            <ListActionRow
              icon="folder.badge.plus"
              label={gt`New team`}
              onPress={() => setEditorState({ group: null, initialParentId: null })}
            />
          ) : null}
        </>
      )}

      {create}
      {sheets}
    </>
  );
}

/**
 * The bots of each connected environment, with optional nested teams and custom tiers,
 * tap-to-chat, and inline editing for team placement, project membership, and orchestration.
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
    return botChatProjectId({
      environmentId,
      profileId: bot.id,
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
                    onCreated={(bot, projectId) =>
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
