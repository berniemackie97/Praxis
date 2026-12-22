import {
  AGENT_ORCHESTRATION_HINTS,
  agentOrchestrationRank,
  isListedThreadLineage,
  type AgentOrchestrationHint,
  type AgentProfile,
  type BotGroup,
  type BotTier,
  type AgentProfileId,
  type AgentProfileSummary,
  type AgentProfilesCreateInput,
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  type EnvironmentId,
  type ModelSelection,
  sameModelSelection,
  type ScopedProjectRef,
  type ProjectId,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { rankBots } from "./botCallIns.ts";
import type { EnvironmentProject, EnvironmentThreadShell } from "./models.ts";
import { isScratchProject } from "./projects.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

/**
 * The sidebar's bot rows. A bot's conversation is derived, never stored: the newest listed thread
 * a person started whose profile binding names the bot. Threads the bot starts inherit that
 * binding, so without the creator check its workers would take over its row.
 */

/** One list order everywhere: a preferred orchestrator first, then name, then id. */
function compareBotsForList(left: AgentProfileSummary, right: AgentProfileSummary): number {
  return (
    agentOrchestrationRank(left.orchestration) - agentOrchestrationRank(right.orchestration) ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

/** Bots a person made and can still talk to: roots only, never helpers or archived ones. */
export function sidebarBots(
  profiles: ReadonlyArray<AgentProfileSummary>,
): ReadonlyArray<AgentProfileSummary> {
  return profiles
    .filter((profile) => profile.depth === 0 && profile.archivedAt == null)
    .sort(compareBotsForList);
}

function teamChildren(groups: readonly BotGroup[]) {
  const children = new Map<string | null, BotGroup[]>();
  for (const group of groups) {
    const list = children.get(group.parentId) ?? [];
    list.push(group);
    children.set(group.parentId, list);
  }
  return children;
}

export function teamTree(groups: readonly BotGroup[], children = teamChildren(groups)) {
  const rows: { group: BotGroup; depth: number; path: string }[] = [];
  function visit(parent: string | null, depth: number, prefix: string) {
    for (const group of children.get(parent) ?? []) {
      const path = prefix + group.name;
      rows.push({ group, depth, path });
      visit(group.id, depth + 1, path + " / ");
    }
  }
  visit(null, 0, "");
  return rows;
}

export function parentChoices(groups: readonly BotGroup[], id: string) {
  const excluded = new Set([id]);
  return teamTree(groups).filter(({ group }) => {
    if (group.parentId !== null && excluded.has(group.parentId)) excluded.add(group.id);
    return !excluded.has(group.id);
  });
}

export function groupDraft(groups: readonly BotGroup[], draft: BotGroup) {
  const name = draft.name.trim();
  const tiers = draft.tiers.map((t) => ({ ...t, name: t.name.trim() }));
  const names = tiers.map((t) => t.name.toLowerCase()).filter(Boolean);
  const conflict =
    groups.some(
      (g) =>
        g.id !== draft.id &&
        g.parentId === draft.parentId &&
        g.name.toLowerCase() === name.toLowerCase(),
    ) || new Set(names).size !== names.length;
  const valid = !!name && names.length === tiers.length && !conflict;
  return { group: { ...draft, name, tiers }, valid, conflict };
}

export function saveGroup(groups: readonly BotGroup[], group: BotGroup) {
  return groups.some((g) => g.id === group.id)
    ? groups.map((g) => (g.id === group.id ? group : g))
    : [...groups, group];
}

export function removeGroup(groups: readonly BotGroup[], id: string) {
  const parentId = groups.find((g) => g.id === id)?.parentId ?? null;
  return groups.filter((g) => g.id !== id).map((g) => (g.parentId === id ? { ...g, parentId } : g));
}

export function removeTier(group: BotGroup, id: string): BotGroup {
  const tier = group.tiers.find((t) => t.id === id);
  return tier
    ? {
        ...group,
        tiers: group.tiers.filter((t) => t.id !== id),
        botIds: [...group.botIds, ...tier.botIds],
      }
    : group;
}

export function reorderTier(group: BotGroup, id: string, direction: 1 | -1): BotGroup {
  const tiers = [...group.tiers];
  const index = tiers.findIndex((t) => t.id === id);
  if (index < 0 || !tiers[index + direction]) return group;
  tiers.splice(index + direction, 0, ...tiers.splice(index, 1));
  return { ...group, tiers };
}

export function moveBots(
  groups: readonly BotGroup[],
  ids: readonly AgentProfileId[],
  groupId: string | null,
  tierId: string | null = null,
) {
  const target = groups.find((g) => g.id === groupId);
  if (
    (groupId !== null && !target) ||
    (tierId !== null && !target?.tiers.some((t) => t.id === tierId))
  )
    return groups;
  const moving = new Set(ids);
  function assign(current: readonly AgentProfileId[], destination: boolean) {
    const remaining = current.filter((id) => !moving.has(id));
    return destination ? [...remaining, ...moving] : remaining;
  }
  return groups.map((g) => ({
    ...g,
    botIds: assign(g.botIds, g.id === groupId && tierId === null),
    tiers: g.tiers.map((t) => ({
      ...t,
      botIds: assign(t.botIds, g.id === groupId && t.id === tierId),
    })),
  }));
}

export function teamRoster(groups: readonly BotGroup[], bots: readonly AgentProfileSummary[]) {
  const membership = new Map<
    AgentProfileId,
    { group: BotGroup; tier: BotTier | null; path: string }
  >();
  const children = teamChildren(groups);
  const tree = teamTree(groups, children);
  for (const { group, path } of tree) {
    for (const id of group.botIds) membership.set(id, { group, tier: null, path });
    for (const tier of group.tiers)
      for (const id of tier.botIds)
        membership.set(id, { group, tier, path: path + " / " + tier.name });
  }
  const counts = new Map<string | null, number>();
  for (const bot of bots) {
    const id = membership.get(bot.id)?.group.id ?? null;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const totals = new Map(counts);
  for (const { group } of [...tree].reverse()) {
    if (group.parentId !== null)
      totals.set(group.parentId, (totals.get(group.parentId) ?? 0) + (totals.get(group.id) ?? 0));
  }
  return { tree, membership, counts, totals, children };
}

export function teamPicker(
  groups: readonly BotGroup[],
  profiles: readonly AgentProfileSummary[],
  filter: string | null,
  query: string,
) {
  const { membership, tree, totals, counts } = teamRoster(groups, profiles);
  const teamChips = tree.filter(({ group }) => (totals.get(group.id) ?? 0) > 0);
  const ungrouped = counts.get(null) ?? 0;
  const activeFilter =
    teamChips.length && (filter === "" ? ungrouped : totals.get(filter)) ? filter : null;
  const included = new Set([activeFilter]);
  if (activeFilter) {
    for (const { group } of teamChips) {
      if (included.has(group.parentId)) included.add(group.id);
    }
  }
  const scoped =
    activeFilter === null
      ? profiles
      : profiles.filter((bot) => included.has(membership.get(bot.id)?.group.id ?? ""));
  return {
    teamChips,
    activeFilter,
    ungrouped,
    membership,
    matches: rankBots(scoped, query, membership).map(({ profile }) => profile),
  };
}

export function groupAncestors(groups: readonly BotGroup[], groupId: string): BotGroup[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const chain: BotGroup[] = [];
  const seen = new Set<string>();
  let current = byId.get(groupId);
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parentId === null ? undefined : byId.get(current.parentId);
  }
  return chain.reverse();
}

export function teamMatches(
  roster: ReturnType<typeof teamRoster>,
  roots: readonly AgentProfileSummary[],
  query: string,
) {
  const matchingTeams = query
    ? roster.tree.filter(
        ({ path, group }) =>
          path.toLowerCase().includes(query) ||
          group.tiers.some((t) => t.name.toLowerCase().includes(query)),
      )
    : [];
  const matchingBots = query
    ? roots.filter((bot) => matchesBot(bot, roster.membership.get(bot.id)?.path, query))
    : roots;
  const ungroupedBots = roots.filter((bot) => !roster.membership.has(bot.id));
  return { matchingTeams, matchingBots, ungroupedBots };
}

function matchesBot(bot: AgentProfileSummary, path: string | undefined, query: string) {
  return [bot.name, bot.description, path].some((v) => v?.toLowerCase().includes(query));
}

export function groupPage(
  group: BotGroup,
  byId: ReadonlyMap<AgentProfileId, AgentProfileSummary>,
  limit: number,
) {
  const members = (ids: readonly AgentProfileId[]) =>
    ids.map((id) => byId.get(id)).filter((bot) => bot !== undefined);
  let totalGroupBots = 0;
  const tierEntries = group.tiers.map((tier) => {
    const bots = members(tier.botIds);
    const shown = bots.slice(0, Math.max(0, limit - totalGroupBots));
    totalGroupBots += bots.length;
    return { tier, bots, shown };
  });
  const peerBots = members(group.botIds);
  const shownPeers = peerBots.slice(0, Math.max(0, limit - totalGroupBots));
  return { peerBots, tierEntries, shownPeers, totalGroupBots: totalGroupBots + peerBots.length };
}

export function teamView(
  groups: readonly BotGroup[],
  bots: readonly AgentProfileSummary[],
  active: string | null,
  query: string,
) {
  const { tree, membership, counts, totals } = teamRoster(groups, bots);
  const current = tree.find((row) => row.group.id === active);
  const group = current?.group;
  const scope = group?.id ?? (active === "" ? "" : null);
  const search = query.trim().toLowerCase();
  const tiered = group && group.tiers.length > 0 && !search;
  const buckets = new Map<string | null, AgentProfileSummary[]>();
  let count = 0;
  for (const bot of bots) {
    const place = membership.get(bot.id);
    if (
      search
        ? !matchesBot(bot, place?.path, search)
        : scope !== null && (place?.group.id ?? "") !== scope
    )
      continue;
    const id = tiered ? (place?.tier?.id ?? null) : null;
    const bucket = buckets.get(id) ?? [];
    bucket.push(bot);
    buckets.set(id, bucket);
    count++;
  }
  return {
    membership,
    tree,
    counts,
    totals,
    current,
    group,
    search,
    scope,
    tiered,
    buckets,
    count,
  };
}

/** Bots in one project group; `projectId` null is the unassigned (global) group. */
export interface BotProjectGroup {
  readonly projectId: ProjectId | null;
  readonly bots: ReadonlyArray<AgentProfileSummary>;
}

/**
 * The bot list grouped by project, unassigned first, then projects by name. A bot assigned to
 * several projects appears in each: the groups say where it may work, not what it is. A
 * membership naming a project this client does not know still gets a group, keyed by its id.
 */
export function groupBotsByProject(input: {
  readonly bots: ReadonlyArray<AgentProfileSummary>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
}): ReadonlyArray<BotProjectGroup> {
  const projectNames = new Map(
    input.projects.map((project) => [project.id, project.name] as const),
  );
  const unassigned = input.bots
    .filter((bot) => bot.projectIds.length === 0)
    .sort(compareBotsForList);
  const byProject = new Map<ProjectId, AgentProfileSummary[]>();
  for (const bot of input.bots) {
    for (const projectId of bot.projectIds) {
      const list = byProject.get(projectId) ?? [];
      list.push(bot);
      byProject.set(projectId, list);
    }
  }
  const groups: BotProjectGroup[] =
    unassigned.length === 0 ? [] : [{ projectId: null, bots: unassigned }];
  const projectIds = [...byProject.keys()].sort((left, right) => {
    const leftName = projectNames.get(left) ?? left;
    const rightName = projectNames.get(right) ?? right;
    return leftName.localeCompare(rightName) || left.localeCompare(right);
  });
  for (const projectId of projectIds) {
    groups.push({
      projectId,
      bots: (byProject.get(projectId) ?? []).sort(compareBotsForList),
    });
  }
  return groups;
}

export interface BotProjectScope {
  /** Environment the bot belongs to; absent matches any environment. */
  readonly environmentId?: EnvironmentId | undefined;
  /** Projects the sidebar is filtered to; absent means every project. */
  readonly projectIds?: ReadonlySet<ProjectId> | undefined;
}

function isConversationThread(thread: EnvironmentThreadShell, scope: BotProjectScope): boolean {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.source.createdBy === "user" &&
    isListedThreadLineage(thread.lineage) &&
    (scope.environmentId === undefined || thread.environmentId === scope.environmentId) &&
    (scope.projectIds === undefined || scope.projectIds.has(thread.projectId))
  );
}

/** Newest first: last activity, then creation, then id so equal rows are stable. */
function conversationOrder(thread: EnvironmentThreadShell): string {
  return `${thread.updatedAt}\u0000${thread.createdAt}\u0000${thread.id}`;
}

/** The bot's current conversation in scope, or null when it has none there. */
export function botConversationThread(
  input: {
    readonly profileId: AgentProfileId;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  } & BotProjectScope,
): EnvironmentThreadShell | null {
  let newest: EnvironmentThreadShell | null = null;
  for (const thread of input.threads) {
    if (thread.source.agentProfile?.profileId !== input.profileId) continue;
    if (!isConversationThread(thread, input)) continue;
    if (newest === null || conversationOrder(thread) > conversationOrder(newest)) {
      newest = thread;
    }
  }
  return newest;
}

/** What a bot's dot says: at work, needs you, or nothing to say. */
export type BotActivity = "working" | "needs" | "idle";

export function botActivity(thread: EnvironmentThreadShell | null | undefined): BotActivity {
  if (thread == null) return "idle";
  const status = resolveThreadListStatus(thread);
  switch (status) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "failed":
    case "limited":
      return "needs";
    case "preparing":
    case "working":
      return "working";
    default:
      return "idle";
  }
}

/**
 * A stable index into a palette for a profile id: FNV-1a, so every client gives the same bot the
 * same colour and a new bot needs no stored field.
 */
export function botColorIndex(profileId: string, paletteSize: number): number {
  if (paletteSize <= 0) return 0;
  let hash = 0x811c9dc5;
  for (const character of profileId) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % paletteSize;
}

export interface BotRowMeta {
  /** Live helpers under this bot, from the same profile list. */
  readonly helperCount: number;
  readonly updatedAt: string | null;
  /** The conversation's title, for a row with no visible message yet. */
  readonly title: string | null;
  /** The newest visible message, untranslated so the row can say "You:" in its own language. */
  readonly lastMessage: { readonly role: string; readonly text: string } | null;
}

export function botRowMeta(input: {
  readonly profile: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly thread: EnvironmentThreadShell | null;
}): BotRowMeta {
  const last = input.thread?.source.latestVisibleMessage ?? null;
  return {
    helperCount: input.profiles.filter(
      (candidate) => candidate.parentProfileId === input.profile.id && candidate.archivedAt == null,
    ).length,
    updatedAt: input.thread?.updatedAt ?? null,
    title: input.thread?.title ?? null,
    lastMessage: last === null ? null : { role: last.role, text: last.text },
  };
}

const ROLE_MAX_CHARS = 32;

/**
 * A description that opens with a short sentence reads as a role and the rest about it, so a bot
 * needs no separate role field: "Reviewer. Looks for edge cases."
 */
export function botRole(description: string | undefined): {
  readonly role: string | null;
  readonly about: string;
} {
  const text = (description ?? "").trim();
  const end = text.search(/[.。]/u);
  const role = (end === -1 ? text : text.slice(0, end)).trim();
  if (role === "" || role.length > ROLE_MAX_CHARS || role.includes("\n")) {
    return { role: null, about: text };
  }
  return { role, about: end === -1 ? "" : text.slice(end + 1).trim() };
}

function botDescriptionOf(role: string, about: string): string {
  const title = role.trim().replace(/[.。]+$/u, "");
  const rest = about.trim();
  return title === "" ? rest : rest === "" ? title : `${title}. ${rest}`;
}

/** A bot's name, job and instructions while someone edits them. */
export interface BotRoleDraft {
  readonly modelPreference?: ModelSelection | null;
  readonly name: string;
  readonly role: string;
  readonly about: string;
  readonly instructions: string;
}

export const EMPTY_BOT_ROLE_DRAFT: BotRoleDraft = {
  name: "",
  role: "",
  about: "",
  instructions: "",
};

export const BOT_ROLE_MAX_CHARS = ROLE_MAX_CHARS;

export const BOT_RESPONSIBILITY_MAX_CHARS =
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - BOT_ROLE_MAX_CHARS - 2;

export function botCreation(input: {
  readonly fromStarter: boolean;
  readonly draft: BotRoleDraft;
  readonly projectId: ProjectId | null;
  readonly projects: readonly { readonly id: ProjectId }[];
  readonly profiles: readonly AgentProfileSummary[];
  readonly created: AgentProfileSummary | null;
}) {
  const { draft, projectId, projects, profiles, created } = input;
  const name = draft.name.trim();
  const role = draft.role.trim();
  const job = draft.instructions.trim();
  const duplicate =
    created === null &&
    name !== "" &&
    profiles.some(
      (profile) => profile.archivedAt === null && profile.name.toLowerCase() === name.toLowerCase(),
    );
  const valid =
    !!name &&
    !!role &&
    !!job &&
    !duplicate &&
    (projectId === null || projects.some((project) => project.id === projectId));
  const profile: AgentProfilesCreateInput = {
    name,
    description: botDescriptionOf(role, job),
    instructions: job,
    ...(draft.modelPreference ? { modelPreference: draft.modelPreference } : {}),
    projectIds: projectId === null ? [] : [projectId],
    spawnPolicy: input.fromStarter
      ? { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 }
      : { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  };
  return { name, role, duplicate, valid, profile };
}

export function botRoleDraftOf(
  profile: Pick<AgentProfile, "name" | "description" | "instructions" | "modelPreference">,
): BotRoleDraft {
  const { role, about } = botRole(profile.description);
  return {
    modelPreference: profile.modelPreference ?? null,
    name: profile.name,
    role: role ?? "",
    about,
    instructions: profile.instructions,
  };
}

export function sameBotModel(
  left: ModelSelection | null | undefined,
  right: ModelSelection | null | undefined,
) {
  return left && right ? sameModelSelection(left, right) : !left && !right;
}

export function sameBotRoleDraft(left: BotRoleDraft, right: BotRoleDraft): boolean {
  return (
    sameBotModel(left.modelPreference, right.modelPreference) &&
    left.name === right.name &&
    left.role === right.role &&
    left.about === right.about &&
    left.instructions === right.instructions
  );
}

/** The part of a profile update that saves a role draft. */
export function botRoleInput(draft: BotRoleDraft, saved: BotRoleDraft) {
  const description = botDescriptionOf(draft.role, draft.about);
  return {
    ...(sameBotModel(draft.modelPreference, saved.modelPreference)
      ? {}
      : { modelPreference: draft.modelPreference ?? null }),
    ...(draft.name !== saved.name ? { name: draft.name.trim() } : {}),
    ...(draft.role !== saved.role || draft.about !== saved.about
      ? { description: description || null }
      : {}),
    ...(draft.instructions !== saved.instructions ? { instructions: draft.instructions } : {}),
  };
}

/** Translatable label for an orchestration hint, shared across web and mobile clients. */
export function botOrchestrationLabel(hint: AgentOrchestrationHint): string {
  switch (hint) {
    case "preferred":
      return msg("Preferred orchestrator");
    case "never":
      return msg("Never orchestrates");
    case "capable":
      return msg("Can orchestrate");
  }
}

/** Next orchestration hint in picker/cycle order. */
export function nextBotOrchestrationHint(hint: AgentOrchestrationHint): AgentOrchestrationHint {
  const index = AGENT_ORCHESTRATION_HINTS.indexOf(hint);
  return AGENT_ORCHESTRATION_HINTS[(index + 1) % AGENT_ORCHESTRATION_HINTS.length]!;
}

/** Toggle one project in a bot's membership list; omitting `assigned` flips the current state. */
export function toggleBotProjectId(
  projectIds: ReadonlyArray<ProjectId>,
  projectId: ProjectId,
  assigned?: boolean,
): ReadonlyArray<ProjectId> {
  const currentlyAssigned = projectIds.includes(projectId);
  const nextAssigned = assigned ?? !currentlyAssigned;
  const without = projectIds.filter((id) => id !== projectId);
  return nextAssigned ? [...without, projectId] : without;
}

export interface BotProjectChoice {
  readonly id: ProjectId;
  readonly name: string;
  readonly assigned: boolean;
  /** True when the bot is still assigned to a project id this client does not have loaded. */
  readonly missing: boolean;
}

/**
 * Known projects plus any assigned project ids missing from the client (e.g. a removed project),
 * so a user can always see and unassign a stale membership instead of hitting a one-way door.
 */
export function botProjectChoices(input: {
  readonly assignedProjectIds: ReadonlyArray<ProjectId>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>;
}): ReadonlyArray<BotProjectChoice> {
  const assigned = new Set(input.assignedProjectIds);
  const known = new Set<ProjectId>();
  const choices: BotProjectChoice[] = [];
  for (const project of input.projects) {
    known.add(project.id);
    choices.push({
      id: project.id,
      name: project.name,
      assigned: assigned.has(project.id),
      missing: false,
    });
  }
  for (const projectId of assigned) {
    if (known.has(projectId)) continue;
    choices.push({
      id: projectId,
      name: projectId,
      assigned: true,
      missing: true,
    });
  }
  return choices;
}

/**
 * Narrows a sidebar's bot list when a project filter is active: unassigned bots stay visible,
 * and project-scoped bots appear only when at least one of their projects is in the filter.
 */
export function filterSidebarBotsForProjects(
  profiles: ReadonlyArray<AgentProfileSummary>,
  projectIds: ReadonlySet<ProjectId> | undefined,
): ReadonlyArray<AgentProfileSummary> {
  if (projectIds === undefined) return profiles;
  return profiles.filter(
    (profile) =>
      profile.projectIds.length === 0 ||
      profile.projectIds.some((projectId) => projectIds.has(projectId)),
  );
}

/**
 * Live root bots grouped for a list: unassigned first, then one group per project, each sorted
 * by orchestration hint and name. Any bot may orchestrate a task; the hint only orders them.
 */
export function groupedSidebarBots(
  profiles: ReadonlyArray<AgentProfileSummary>,
  projects: ReadonlyArray<{ readonly id: ProjectId; readonly name: string }>,
  filterProjectIds?: ReadonlySet<ProjectId> | undefined,
): ReadonlyArray<BotProjectGroup> {
  const groups = groupBotsByProject({
    bots: sidebarBots(filterSidebarBotsForProjects(profiles, filterProjectIds)),
    projects,
  });
  return filterProjectIds === undefined
    ? groups
    : groups.filter((group) => group.projectId === null || filterProjectIds.has(group.projectId));
}

/** The project a bot opens in: `preferred` when the scope allows it, else the first allowed one. */
export function botDefaultProjectRef(
  environmentId: EnvironmentId | null,
  preferred: ScopedProjectRef | null,
  scope: readonly ScopedProjectRef[],
  projects: readonly Pick<EnvironmentProject, "id" | "environmentId" | "archivedAt" | "kind">[],
): ScopedProjectRef | null {
  if (environmentId === null) return null;
  const active = projects
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        project.archivedAt == null &&
        project.kind !== "personal",
    )
    .map((project) => project.id);
  const scoped = scope
    .filter((ref) => ref.environmentId === environmentId && active.includes(ref.projectId))
    .map((ref) => ref.projectId);
  const allowed = scope.length > 0 ? scoped : active;
  const projectId =
    preferred?.environmentId === environmentId && allowed.includes(preferred.projectId)
      ? preferred.projectId
      : allowed[0];
  return projectId === undefined ? null : { environmentId, projectId };
}

/**
 * Project to start a new bot conversation in: the preferred project when it belongs to this
 * environment, else the project of this environment's most recently active thread, else its
 * first regular project, else its scratch project. A bot's own project set narrows the choices,
 * so a launch lands where the bot may work; an empty set means every project.
 */
export function botLaunchProjectId(input: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot" | "kind"> &
      Partial<Pick<EnvironmentProject, "archivedAt">>
  >;
  readonly threads: ReadonlyArray<
    Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "archivedAt" | "updatedAt">
  >;
  readonly preferredProjectId?: ProjectId | null | undefined;
  readonly eligibleProjectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly scratchWorkspaceRoot?: string | null | undefined;
}): ProjectId | null {
  const eligible =
    input.eligibleProjectIds === undefined || input.eligibleProjectIds.length === 0
      ? null
      : new Set(input.eligibleProjectIds);
  const envProjects = input.projects.filter(
    (project) =>
      project.environmentId === input.environmentId &&
      project.archivedAt == null &&
      (project.kind !== "personal" || eligible !== null) &&
      (eligible === null || eligible.has(project.id)),
  );
  if (envProjects.length === 0) return null;
  const projectIds = new Set(envProjects.map((project) => project.id));
  if (input.preferredProjectId != null && projectIds.has(input.preferredProjectId)) {
    return input.preferredProjectId;
  }
  const regularProjects = envProjects.filter(
    (project) => !isScratchProject(project, input.scratchWorkspaceRoot),
  );
  const regularIds = new Set(regularProjects.map((project) => project.id));
  let latestThread: Pick<EnvironmentThreadShell, "projectId" | "updatedAt"> | null = null;
  for (const thread of input.threads) {
    if (
      thread.environmentId !== input.environmentId ||
      thread.archivedAt !== null ||
      !regularIds.has(thread.projectId)
    ) {
      continue;
    }
    if (latestThread === null || thread.updatedAt > latestThread.updatedAt) {
      latestThread = thread;
    }
  }
  return latestThread?.projectId ?? regularProjects[0]?.id ?? envProjects[0]?.id ?? null;
}
