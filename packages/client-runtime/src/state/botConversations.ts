import {
  AGENT_ORCHESTRATION_HINTS,
  agentOrchestrationRank,
  isListedThreadLineage,
  type AgentOrchestrationHint,
  type AgentProfile,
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

/**
 * The older-settled scope that finds one bot's conversation when the loaded shell list has left
 * it out: the bot's own threads, in one environment, across every project unless scoped.
 */
export function botConversationScope(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly projectIds?: ReadonlySet<ProjectId> | undefined;
}): {
  readonly environmentId: EnvironmentId;
  readonly projectIds: ReadonlyArray<ProjectId> | null;
  readonly agentProfileId: AgentProfileId;
} {
  return {
    environmentId: input.environmentId,
    projectIds: input.projectIds === undefined ? null : [...input.projectIds].sort(),
    agentProfileId: input.profileId,
  };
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
  projects: readonly Pick<EnvironmentProject, "id" | "environmentId" | "archivedAt">[],
): ScopedProjectRef | null {
  if (environmentId === null) return null;
  const active = projects
    .filter((project) => project.environmentId === environmentId && project.archivedAt == null)
    .map((project) => project.id);
  const scoped = scope
    .filter((ref) => ref.environmentId === environmentId && active.includes(ref.projectId))
    .map((ref) => ref.projectId);
  const allowed = scoped.length > 0 ? scoped : active;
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
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot"> &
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
