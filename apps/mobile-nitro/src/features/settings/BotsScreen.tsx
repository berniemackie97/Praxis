import { useAtomValue } from "@effect/atom-react";
import {
  agentProfileSummariesOf,
  botOrganizationOf,
} from "@t3tools/client-runtime/state/agent-profiles";
import { botChatProjectId, botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import {
  botOrchestrationLabel,
  botProjectChoices,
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
import {
  BOT_GROUP_NAME_MAX_LENGTH,
  BOT_ORGANIZATION_MAX_GROUPS,
  type AgentProfileId,
  type AgentProfileSummary,
  type AgentProfilesUpdateInput,
  type BotGroup,
} from "@t3tools/contracts/agentProfile";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg, part, plural } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { Fragment, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { selectSplitDetail } from "../../navigation/splitView.logic.ts";
import { useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes, SettingsRoutes } from "../../routes.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { beginNewChatWithBot } from "../../state/newChat.ts";
import { preferencesAtom, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ButtonChip, ChipRow } from "../../ui/MenuChips.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { BotNote, BotTextField } from "../bots/BotPage.tsx";
import { openBotsSheet } from "../bots/BotsSheet.tsx";
import { useCanCreateBot } from "../bots/BotStudio.tsx";
import { openMoveBotsSheet, openTeamGroupEditorSheet } from "../bots/BotTeamsSheet.tsx";
import { openBotChat } from "../bots/openBotChat.ts";
import { botRowPresentation, groupSummarySubtitle } from "./botsScreen.logic.ts";
import { SettingsPage, ToggleRow } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";

const PAGE_SIZE = 12;

type TeamsViewMode = "teams" | "all";

function BotRow(props: {
  readonly chatProjectId: ProjectId | null;
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
  readonly projectNames: ReadonlyMap<ProjectId, string>;
  readonly teamLabel?: string | undefined;
  readonly canUpdate: boolean;
  readonly canMove: boolean;
  readonly selecting: boolean;
  readonly selected: boolean;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly onToggleSelect: (botId: AgentProfileId) => void;
  readonly onPressBot: (bot: AgentProfileSummary) => void;
  readonly onRequestMove: (bot: AgentProfileSummary) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const thread =
    props.chatProjectId === null
      ? null
      : botChatThread({
          threads,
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
      <GroupedRow
        title={props.bot.name}
        subtitle={[props.teamLabel, projectLabel].filter(Boolean).join(" · ")}
        accessory={
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <BotPortrait id={props.bot.id} appearance={props.bot.appearance} size={30} />
            <Icon
              name={props.selected ? "checkmark.circle.fill" : "circle"}
              size={22}
              color={props.selected ? theme.primary : theme.muted}
            />
          </View>
        }
        onPress={() => props.onToggleSelect(props.bot.id)}
      />
    );
  }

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
      {props.canUpdate && props.expanded ? (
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
        title={
          props.canMove ? [m(msg("Team")), m(msg("Projects"))].join(" · ") : m(msg("Projects"))
        }
        subtitle={[props.teamLabel, projectLabel].filter(Boolean).join(" · ")}
        detail={props.expanded ? "▾" : "▸"}
        disabled={!props.canUpdate && !props.canMove}
        onPress={props.onToggleExpanded}
      />
      {props.expanded ? (
        <>
          {props.canMove ? (
            <GroupedRow
              icon="folder"
              title={m(msg("Move to team"))}
              subtitle={props.teamLabel ?? m(msg("Ungrouped"))}
              chevron
              onPress={() => props.onRequestMove(props.bot)}
            />
          ) : null}
          {props.canUpdate ? (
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
  const theme = useTheme();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const organization = botOrganizationOf(live);
  const canUpdate = useAtomValue(agentProfilesUpdateCommand.permissionAtom(props.environmentId));
  const canOrganize =
    useAtomValue(agentProfileAtoms.organize.permissionAtom(props.environmentId)) &&
    organization !== undefined;
  const canCreate = useCanCreateBot(props.environmentId);
  const projectNames = new Map(
    props.projects.map((project) => [project.id, project.name] as const),
  );
  const profiles = agentProfileSummariesOf(live);
  const active = profiles.filter((bot) => bot.archivedAt == null);
  const roots = sidebarBots(profiles);
  const rootById = new Map(roots.map((bot) => [bot.id, bot]));
  const orgGroups = organization?.groups ?? [];
  const roster = teamRoster(orgGroups, roots);
  const { totals: subtreeCounts, children: childGroupsByParent } = roster;

  const [mode, setMode] = useState<TeamsViewMode>("teams");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [searchKey, setSearchKey] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedBotIds, setSelectedBotIds] = useState<readonly AgentProfileId[]>([]);

  const canCreateTeam = canOrganize && orgGroups.length < BOT_ORGANIZATION_MAX_GROUPS;
  const activeGroup =
    selectedGroupId === null
      ? null
      : (orgGroups.find((group) => group.id === selectedGroupId) ?? null);
  const activeSelection = selectedBotIds.filter((id) => rootById.has(id));
  const selectedSet = new Set(activeSelection);
  const query = search.trim().toLowerCase();
  const isTeamsView = orgGroups.length > 0 && mode === "teams" && query === "";

  const sectionTitle = (title: string) =>
    props.prefixEnvironmentLabel ? `${props.environmentLabel} · ${title}` : title;

  const enterGroup = (groupId: string | null) => {
    setMode("teams");
    setSearch("");
    if (search) setSearchKey((k) => k + 1);
    setSelectedGroupId(groupId);
    setLimit(PAGE_SIZE);
    setExpanded(null);
  };

  const toggleSelect = (botId: AgentProfileId) => {
    setSelectedBotIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    );
  };

  const exitSelect = () => {
    setSelecting(false);
    setSelectedBotIds([]);
  };

  const openEditor = (group: BotGroup | null, initialParentId: string | null = null) => {
    if (organization === undefined) return;
    openTeamGroupEditorSheet({
      environmentId: props.environmentId,
      organization,
      group,
      initialParentId,
      onSaved: (saved) => enterGroup(saved.id),
      onDeleted: (deletedId) => {
        if (selectedGroupId === deletedId) enterGroup(activeGroup?.parentId ?? null);
      },
    });
  };

  const openSingleMove = (bot: AgentProfileSummary) => {
    if (organization === undefined) return;
    const placement = roster.membership.get(bot.id);
    openMoveBotsSheet({
      environmentId: props.environmentId,
      organization,
      botIds: [bot.id],
      title: m(msg`Move ${{ name: bot.name }}`),
      currentLocation: {
        groupId: placement?.group.id ?? null,
        tierId: placement?.tier?.id ?? null,
      },
    });
  };

  const openBulkMove = () => {
    if (organization === undefined || activeSelection.length === 0) return;
    openMoveBotsSheet({
      environmentId: props.environmentId,
      organization,
      botIds: activeSelection,
      title: m(
        msg`${plural(
          { count: activeSelection.length },
          {
            one: part`Move ${{ count: activeSelection.length }} bot`,
            other: part`Move ${{ count: activeSelection.length }} bots`,
          },
        )}`,
      ),
      onMoved: exitSelect,
    });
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
        profiles={active}
        projects={props.projects}
        projectNames={projectNames}
        teamLabel={placement?.path}
        canUpdate={canUpdate}
        canMove={canOrganize}
        selecting={selecting}
        selected={selectedSet.has(bot.id)}
        expanded={expanded === key}
        onToggleExpanded={() => setExpanded((current) => (current === key ? null : key))}
        onToggleSelect={toggleSelect}
        onPressBot={(selectedBot) => props.onPressBot(selectedBot, chatProjectId)}
        onRequestMove={openSingleMove}
      />
    );
  };

  const createRow = canCreate ? (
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

  if (roots.length === 0 && orgGroups.length === 0) {
    return (
      <GroupedSection key={`empty:${props.environmentId}`} title={props.environmentLabel}>
        <GroupedRow title={m(msg("No bots"))} disabled />
        {canCreateTeam ? (
          <GroupedRow
            icon="folder.badge.plus"
            title={m(msg("New team"))}
            onPress={() => openEditor(null, null)}
          />
        ) : null}
        {createRow}
      </GroupedSection>
    );
  }

  const { matchingTeams, matchingBots, ungroupedBots } = teamMatches(roster, roots, query);

  const renderGroupView = (group: BotGroup) => {
    const ancestors = groupAncestors(orgGroups, group.id);
    const subgroups = childGroupsByParent.get(group.id) ?? [];
    const { peerBots, tierEntries, totalGroupBots, shownPeers } = groupPage(group, rootById, limit);
    return (
      <Fragment key={`group-view:${group.id}`}>
        <ChipRow key="breadcrumbs" inset={0}>
          <ButtonChip
            key="root"
            chip={{
              id: "root",
              label: m(msg("Teams")),
              icon: "person.2",
              onPress: () => enterGroup(null),
            }}
          />
          {ancestors.map((ancestor) => (
            <ButtonChip
              key={ancestor.id}
              chip={{
                id: ancestor.id,
                label: ancestor.name,
                active: ancestor.id === group.id,
                icon: "folder",
                onPress: () => enterGroup(ancestor.id),
              }}
            />
          ))}
        </ChipRow>

        {canOrganize && !selecting ? (
          <ChipRow key="group-actions" inset={0}>
            <ButtonChip
              key="edit"
              chip={{
                id: "edit",
                label: m(msg("Edit team")),
                icon: "pencil",
                onPress: () => openEditor(group),
              }}
            />
            {canCreateTeam ? (
              <ButtonChip
                key="subgroup"
                chip={{
                  id: "subgroup",
                  label: m(msg("Add subgroup")),
                  icon: "folder.badge.plus",
                  onPress: () => openEditor(null, group.id),
                }}
              />
            ) : null}
            {totalGroupBots > 0 ? (
              <ButtonChip
                key="select"
                chip={{
                  id: "select",
                  label: m(msg("Select")),
                  icon: "checkmark.circle",
                  onPress: () => setSelecting(true),
                }}
              />
            ) : null}
          </ChipRow>
        ) : null}

        {subgroups.length > 0 ? (
          <GroupedSection key="subgroups" title={sectionTitle(m(msg("Subgroups")))}>
            {subgroups.map((child) => (
              <GroupedRow
                key={child.id}
                icon="folder"
                title={child.name}
                subtitle={groupSummarySubtitle(
                  (childGroupsByParent.get(child.id) ?? []).length,
                  child.tiers.length,
                  m,
                )}
                detail={String(subtreeCounts.get(child.id) ?? 0)}
                chevron
                onPress={() => enterGroup(child.id)}
              />
            ))}
          </GroupedSection>
        ) : null}

        {tierEntries.map(({ tier, bots, shown }) => {
          return (
            <GroupedSection key={`tier:${tier.id}`} title={`${tier.name} · ${bots.length}`}>
              {shown.length === 0 ? (
                bots.length === 0 ? (
                  <GroupedRow title={m(msg("No bots in this tier"))} disabled />
                ) : null
              ) : (
                shown.map((bot) => renderBotRow(bot, `tier:${tier.id}`, null))
              )}
            </GroupedSection>
          );
        })}

        {peerBots.length > 0 ? (
          <GroupedSection
            key={`peers:${group.id}`}
            title={
              tierEntries.length > 0
                ? `${m(msg("Peers"))} · ${peerBots.length}`
                : sectionTitle(group.name)
            }
          >
            {shownPeers.map((bot) => renderBotRow(bot, `peer:${group.id}`, null))}
          </GroupedSection>
        ) : null}

        {subgroups.length === 0 && tierEntries.length === 0 && peerBots.length === 0 ? (
          <BotNote key="empty-group">
            {m(msg("No bots in this team yet. Move bots here or add a subgroup."))}
          </BotNote>
        ) : null}

        {totalGroupBots > limit ? (
          <GroupedSection key="more-group">
            <GroupedRow
              title={m(msg("Show more"))}
              onPress={() => setLimit((n) => n + PAGE_SIZE)}
            />
          </GroupedSection>
        ) : null}
      </Fragment>
    );
  };

  return (
    <Fragment key={`env:${props.environmentId}`}>
      {orgGroups.length > 0 ? (
        <View key="mode" layout={{ paddingLeft: 2, paddingRight: 2 }}>
          <SegmentedControl
            compact
            selected={mode}
            onSelect={(next) => {
              setMode(next);
              setLimit(PAGE_SIZE);
            }}
            options={[
              { value: "teams", label: m(msg("Teams")) },
              { value: "all", label: m(msg("All bots")) },
            ]}
          />
        </View>
      ) : null}

      {roots.length >= 6 || orgGroups.length > 0 ? (
        <BotTextField
          key={`search:${searchKey}`}
          defaultValue=""
          placeholder={m(msg("Search bots and teams"))}
          maxLength={BOT_GROUP_NAME_MAX_LENGTH}
          onChange={(value) => {
            setSearch(value);
            setLimit(PAGE_SIZE);
          }}
        />
      ) : null}

      {selecting && canOrganize ? (
        <View
          key="bulk-bar"
          layout={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 10,
            paddingBottom: 10,
          }}
          style={{ background: theme.groupedCard, cornerRadius: 20 }}
        >
          <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
            {m(
              msg`${plural(
                { count: activeSelection.length },
                {
                  one: part`${{ count: activeSelection.length }} selected`,
                  other: part`${{ count: activeSelection.length }} selected`,
                },
              )}`,
            )}
          </Text>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Button
              compact
              tone="primary"
              icon="folder"
              disabled={activeSelection.length === 0}
              label={m(msg("Move"))}
              onPress={openBulkMove}
            />
            <Button compact tone="text" label={m(msg("Done"))} onPress={exitSelect} />
          </View>
        </View>
      ) : null}

      {isTeamsView ? (
        activeGroup !== null ? (
          renderGroupView(activeGroup)
        ) : (
          <Fragment key="teams-root">
            {canOrganize && !selecting ? (
              <ChipRow key="root-actions" inset={0}>
                {canCreateTeam ? (
                  <ButtonChip
                    key="new-team"
                    chip={{
                      id: "new-team",
                      label: m(msg("New team")),
                      icon: "folder.badge.plus",
                      onPress: () => openEditor(null, null),
                    }}
                  />
                ) : null}
                {ungroupedBots.length > 0 ? (
                  <ButtonChip
                    key="select"
                    chip={{
                      id: "select",
                      label: m(msg("Select")),
                      icon: "checkmark.circle",
                      onPress: () => setSelecting(true),
                    }}
                  />
                ) : null}
              </ChipRow>
            ) : null}

            <GroupedSection key="top-teams" title={sectionTitle(m(msg("Teams")))}>
              {(childGroupsByParent.get(null) ?? []).map((group) => (
                <GroupedRow
                  key={group.id}
                  icon="folder"
                  title={group.name}
                  subtitle={groupSummarySubtitle(
                    (childGroupsByParent.get(group.id) ?? []).length,
                    group.tiers.length,
                    m,
                  )}
                  detail={String(subtreeCounts.get(group.id) ?? 0)}
                  chevron
                  onPress={() => enterGroup(group.id)}
                />
              ))}
            </GroupedSection>

            {ungroupedBots.length > 0 ? (
              <GroupedSection
                key="ungrouped"
                title={sectionTitle(`${m(msg("Ungrouped"))} · ${ungroupedBots.length}`)}
              >
                {ungroupedBots.slice(0, limit).map((bot) => renderBotRow(bot, "ungrouped", null))}
              </GroupedSection>
            ) : null}

            {ungroupedBots.length > limit ? (
              <GroupedSection key="more-ungrouped">
                <GroupedRow
                  title={m(msg("Show more"))}
                  onPress={() => setLimit((n) => n + PAGE_SIZE)}
                />
              </GroupedSection>
            ) : null}
          </Fragment>
        )
      ) : (
        <Fragment key="all-view">
          {canOrganize && !selecting && (orgGroups.length > 0 || roots.length > 1) ? (
            <ChipRow key="all-actions" inset={0}>
              {canCreateTeam ? (
                <ButtonChip
                  key="new-team"
                  chip={{
                    id: "new-team",
                    label: m(msg("New team")),
                    icon: "folder.badge.plus",
                    onPress: () => openEditor(null, null),
                  }}
                />
              ) : null}
              {matchingBots.length > 0 && orgGroups.length > 0 ? (
                <ButtonChip
                  key="select"
                  chip={{
                    id: "select",
                    label: m(msg("Select")),
                    icon: "checkmark.circle",
                    onPress: () => setSelecting(true),
                  }}
                />
              ) : null}
            </ChipRow>
          ) : null}

          {matchingTeams.length > 0 ? (
            <GroupedSection key="matching-teams" title={sectionTitle(m(msg("Teams")))}>
              {matchingTeams.slice(0, limit).map((entry) => (
                <GroupedRow
                  key={entry.group.id}
                  icon="folder"
                  title={entry.group.name}
                  subtitle={entry.depth > 0 ? entry.path : undefined}
                  detail={String(subtreeCounts.get(entry.group.id) ?? 0)}
                  chevron
                  onPress={() => enterGroup(entry.group.id)}
                />
              ))}
            </GroupedSection>
          ) : null}

          {groupedSidebarBots(matchingBots.slice(0, limit), props.projects).map((group) => {
            const groupTitle =
              group.projectId === null
                ? m(msg("Unassigned"))
                : (projectNames.get(group.projectId) ?? group.projectId);
            return (
              <GroupedSection
                key={`project:${props.environmentId}:${group.projectId ?? "unassigned"}`}
                title={sectionTitle(groupTitle)}
              >
                {group.bots.map((bot) =>
                  renderBotRow(bot, `project:${group.projectId ?? "unassigned"}`, group.projectId),
                )}
              </GroupedSection>
            );
          })}

          {matchingBots.length === 0 && matchingTeams.length === 0 ? (
            <GroupedSection key="no-results">
              <GroupedRow title={m(msg("No bots"))} disabled />
            </GroupedSection>
          ) : null}

          {matchingBots.length > limit || matchingTeams.length > limit ? (
            <GroupedSection key="more-all">
              <GroupedRow
                title={m(msg("Show more"))}
                onPress={() => setLimit((n) => n + PAGE_SIZE)}
              />
            </GroupedSection>
          ) : null}
        </Fragment>
      )}

      {createRow !== null || (canCreateTeam && orgGroups.length === 0 && roots.length <= 1) ? (
        <GroupedSection key="footer-actions">
          {canCreateTeam && orgGroups.length === 0 && roots.length <= 1 ? (
            <GroupedRow
              icon="folder.badge.plus"
              title={m(msg("New team"))}
              onPress={() => openEditor(null, null)}
            />
          ) : null}
          {createRow}
        </GroupedSection>
      ) : null}
    </Fragment>
  );
}

/**
 * The bots of each connected environment, with optional nested teams and custom tiers,
 * tap-to-chat, and inline editing for team placement, project membership, and orchestration.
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
    return botChatProjectId({
      environmentId,
      profileId: bot.id,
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
      botChat: true,
    });
    selectSplitDetail(navigation, role, "NewChat", undefined);
  };

  return (
    <SettingsPage lazy>
      <GroupedSection key="use-bots">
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
          <GroupedSection key="companion" title={m(msg("Bot companion"))}>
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
