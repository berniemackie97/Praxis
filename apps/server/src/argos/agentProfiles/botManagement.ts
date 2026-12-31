import {
  type AgentProfile,
  type AgentProfileBinding,
  type AgentProfileId,
  type AgentSpawnPolicy,
  BOT_ORGANIZATION_MAX_GROUPS,
  type BotGroup,
  type BotPlace,
  isAgentToolAccessSubset,
  sameModelSelection,
} from "@t3tools/contracts/agentProfile";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { BotPartId } from "@t3tools/contracts/botLooks";
import {
  isRuntimeModeAbove,
  narrowRuntimeMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type {
  OrchestratorMcpBotLearning,
  OrchestratorMcpBotOrganizeInput,
  OrchestratorMcpBotSaveInput,
} from "@t3tools/contracts/orchestratorMcp";
import {
  moveBots,
  removeGroup,
  saveGroup,
  teamChildren,
  teamStanding,
} from "@t3tools/shared/botTeams";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

interface Place {
  readonly group: BotGroup;
  readonly tierId: string | null;
}

/**
 * Default permission ceiling for a newly created root bot when the caller omits one.
 * Unscoped bots start supervised; project-scoped bots take the narrowest of their projects'
 * defaults (already clamped to managed policy by `serverSettings.getSettings`).
 */
export const newBotRuntimeModeCeiling = (
  settings: ServerSettings | null,
  projectIds: ReadonlyArray<ProjectId> = [],
): RuntimeMode =>
  projectIds.length === 0 || settings === null
    ? "approval-required"
    : projectIds
        .map((id) => resolveProjectSettings(settings, id).settings.defaultRuntimeMode)
        .reduce((mode, next) => narrowRuntimeMode(mode, next));

/** Where each grouped bot sits. */
export function placesOf(groups: ReadonlyArray<BotGroup>): ReadonlyMap<AgentProfileId, Place> {
  const places = new Map<AgentProfileId, Place>();
  for (const group of groups) {
    for (const id of group.botIds) places.set(id, { group, tierId: null });
    for (const tier of group.tiers) {
      for (const id of tier.botIds) places.set(id, { group, tierId: tier.id });
    }
  }
  return places;
}

const LEARNING_REACH: Record<OrchestratorMcpBotLearning, number> = {
  off: 0,
  work: 1,
  everything: 2,
};

export const isLearningAbove = (
  learning: OrchestratorMcpBotLearning,
  { learns, learnsFromChats }: Pick<AgentProfile, "learns" | "learnsFromChats">,
): boolean =>
  LEARNING_REACH[learning] >
  LEARNING_REACH[learnsFromChats === true ? (learns ?? "everything") : "off"];

/** Who is changing bots. An ordinary thread has no `bot` and is limited only by its mode. */
export interface BotManager {
  /** What the calling thread runs in, already within the managed ceiling. */
  readonly runtimeMode: RuntimeMode;
  readonly maxRuntimeMode?: RuntimeMode | undefined;
  readonly bot?: ManagingBot | undefined;
}

export interface ManagingBot {
  readonly binding: AgentProfileBinding;
  readonly standing: ReturnType<typeof teamStanding>;
  /** The bots that answer to it. */
  readonly led: ReadonlySet<AgentProfileId>;
}

/**
 * A bot leads the bots below it in the teams and, until someone gives them a place there, the
 * ones it or its unplaced helpers created. `profiles` are those it may work with, so it leads none outside its project.
 */
export function ledBots(
  profileId: AgentProfileId,
  profiles: ReadonlyArray<AgentProfile>,
  groups: ReadonlyArray<BotGroup>,
): ReadonlySet<AgentProfileId> {
  const standing = teamStanding(groups, profileId);
  const placed = placesOf(groups);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const isCreatedByIt = (profile: AgentProfile) => {
    const seen = new Set<AgentProfileId>();
    let parentId = profile.parentProfileId;
    while (parentId !== undefined && !seen.has(parentId)) {
      if (parentId === profileId) return true;
      // Whoever leads a placed bot leads the helpers it makes.
      if (placed.has(parentId) && standing?.relations.get(parentId) !== "below") return false;
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentProfileId;
    }
    return false;
  };
  const led = profiles.filter(
    (profile) =>
      profile.id !== profileId &&
      (standing?.relations.get(profile.id) === "below" ||
        (!placed.has(profile.id) && isCreatedByIt(profile))),
  );
  return new Set(led.map((profile) => profile.id));
}

export const managingBot = (
  binding: AgentProfileBinding,
  profiles: ReadonlyArray<AgentProfile>,
  groups: ReadonlyArray<BotGroup>,
): ManagingBot => ({
  binding,
  standing: teamStanding(groups, binding.profileId),
  led: ledBots(binding.profileId, profiles, groups),
});

export interface BotRelations {
  /** Direct leads first. */
  readonly above: ReadonlyArray<ReadonlyArray<AgentProfileId>>;
  readonly below: ReadonlyArray<AgentProfileId>;
  readonly equals: ReadonlyArray<AgentProfileId>;
  /** Its own group first, then the ones above. */
  readonly groupIds: ReadonlyArray<string>;
}

/**
 * A bot in no group stands under the bot that created it. `profiles` are the ones it may work with.
 */
export function botRelations(
  profileId: AgentProfileId,
  profiles: ReadonlyArray<AgentProfile>,
  groups: ReadonlyArray<BotGroup>,
): BotRelations {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const childGroups = teamChildren(groups);
  const placed = placesOf(groups);

  /** Ranks from the top. Members without a tier join the `untiered` end. */
  const ranksOf = (group: BotGroup, untiered: "top" | "bottom") => {
    const known = (ids: ReadonlyArray<AgentProfileId>) => ids.filter((id) => byId.has(id));
    const ranks = group.tiers.map((tier) => known(tier.botIds)).filter((ids) => ids.length > 0);
    const loose = known(group.botIds);
    if (loose.length === 0) return ranks;
    if (ranks.length === 0) return [loose];
    return ranks.with(untiered === "top" ? 0 : -1, [
      ...(ranks.at(untiered === "top" ? 0 : -1) ?? []),
      ...loose,
    ]);
  };
  const topsUnder = (groupId: string): ReadonlyArray<AgentProfileId> =>
    (childGroups.get(groupId) ?? []).flatMap(
      (group) => ranksOf(group, "top")[0] ?? topsUnder(group.id),
    );
  const helpersOf = (id: AgentProfileId) =>
    profiles
      .filter((profile) => profile.parentProfileId === id && !placed.has(profile.id))
      .map((profile) => profile.id);

  const above: Array<ReadonlyArray<AgentProfileId>> = [];
  const seen = new Set([profileId]);
  let at = profileId;
  while (!placed.has(at)) {
    const creator = byId.get(at)?.parentProfileId;
    if (creator === undefined || !byId.has(creator) || seen.has(creator)) break;
    seen.add(creator);
    above.push([creator]);
    at = creator;
  }
  const below = helpersOf(profileId);
  const equals: Array<AgentProfileId> = [];
  const groupIds: Array<string> = [];
  const home = placed.get(at);
  if (home !== undefined) {
    const { group, tierId } = home;
    groupIds.push(group.id);
    const tierOf = (id: AgentProfileId) => placed.get(id)?.tierId ?? null;
    const ranks = group.tiers
      .map(({ id, botIds }) => ({ id, botIds: botIds.filter((botId) => byId.has(botId)) }))
      .filter(({ id, botIds }) => id === tierId || botIds.length > 0);
    const rank = ranks.findIndex(({ id }) => id === tierId);
    above.push(
      ...ranks
        .slice(0, Math.max(rank, 0))
        .map(({ botIds }) => botIds)
        .toReversed(),
    );
    let parentId = group.parentId;
    while (parentId !== null) {
      const parent = groupById.get(parentId);
      if (parent === undefined) break;
      groupIds.push(parent.id);
      above.push(...ranksOf(parent, "bottom").toReversed());
      parentId = parent.parentId;
    }
    if (at === profileId) {
      const beside = [...group.botIds, ...group.tiers.flatMap((tier) => tier.botIds)].filter(
        (id) =>
          id !== profileId &&
          byId.has(id) &&
          (tierId === null || tierOf(id) === null || tierOf(id) === tierId),
      );
      equals.push(...beside);
      const next = rank === -1 ? undefined : ranks[rank + 1];
      below.push(...(next?.botIds ?? topsUnder(group.id)));
    }
  }
  return { above, below, equals, groupIds };
}

export function botPlace(
  { profileId }: Pick<AgentProfileBinding, "profileId">,
  profiles: ReadonlyArray<AgentProfile>,
  groups: ReadonlyArray<BotGroup>,
): BotPlace | null {
  const { above, below, equals } = botRelations(profileId, profiles, groups);
  if (above.length + below.length + equals.length === 0) return null;
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const entries = (ids: ReadonlyArray<AgentProfileId>) =>
    ids.flatMap((id) => {
      const profile = byId.get(id);
      return profile === undefined ? [] : [{ name: profile.name, job: profile.description }];
    });
  return { above: above.map(entries), below: entries(below), equals: entries(equals) };
}

const isSpawnPolicyWithin = (next: AgentSpawnPolicy, current: AgentSpawnPolicy) =>
  (current.canCreateAgents || !next.canCreateAgents) &&
  next.maxChildDepth <= current.maxChildDepth &&
  next.maxChildren <= current.maxChildren;

/**
 * Why a bot may not redraw or remove a part of the shared library, or null when it may: that would
 * change the look of every bot wearing it, archived ones included.
 */
export function botPartRefusal(
  bot: ManagingBot | undefined,
  partId: BotPartId,
  profiles: ReadonlyArray<AgentProfile>,
): string | null {
  if (bot === undefined) return null;
  const isShared = profiles.some(
    ({ id, customLook }) =>
      customLook?.includes(partId) === true && id !== bot.binding.profileId && !bot.led.has(id),
  );
  return isShared
    ? `A bot that does not answer to you wears part ${partId}. Draw your own copy without its \`id\`.`
    : null;
}

/** Why `manager` may not make this change to `target`, or null when it may. */
export function botUpdateRefusal(
  manager: BotManager,
  target: AgentProfile,
  {
    appearance: _appearance,
    wear: _wear,
    draw: _draw,
    removeParts: _removeParts,
    ...change
  }: Omit<OrchestratorMcpBotSaveInput, "botId" | "clientRequestId">,
): string | null {
  const { bot, runtimeMode } = manager;
  const name = `Bot "${target.name}"`;
  const isSelf = bot?.binding.profileId === target.id;
  if (bot !== undefined && !isSelf && !bot.led.has(target.id)) {
    return `${name} does not answer to you. You may change yourself, bots you created and bots below you in your teams.`;
  }
  if (Object.values(change).every((value) => value === undefined)) return null;

  // New instructions run at the bot's own ceiling, so a narrower thread must not write them.
  if (
    isRuntimeModeAbove(
      narrowRuntimeMode(target.runtimeModeCeiling, manager.maxRuntimeMode),
      runtimeMode,
    )
  ) {
    return `${name} may run in ${target.runtimeModeCeiling}, above this thread's ${runtimeMode}. Only its look can change from here. Ask the user to edit it in Settings → Bots, or work from a thread in that mode.`;
  }
  if (
    change.runtimeModeCeiling !== undefined &&
    isRuntimeModeAbove(change.runtimeModeCeiling, runtimeMode)
  ) {
    return `The ceiling ${change.runtimeModeCeiling} is above this thread's ${runtimeMode}.`;
  }
  if (bot === undefined) return null;

  if (change.archived === false) return "Only the user or an ordinary thread may restore a bot.";
  if (change.archived === true && isSelf) return "You may not archive yourself.";
  if (change.projectIds !== undefined) return "A bot may not change which projects a bot works in.";
  if (change.learning !== undefined && isLearningAbove(change.learning, target)) {
    return `Only the user may let ${name} learn more, in "What ${target.name} knows".`;
  }
  if (
    change.runtimeModeCeiling !== undefined &&
    isRuntimeModeAbove(change.runtimeModeCeiling, target.runtimeModeCeiling)
  ) {
    return `A bot may only lower a ceiling, and ${name} has ${target.runtimeModeCeiling}.`;
  }
  if (
    change.spawnPolicy !== undefined &&
    !isSpawnPolicyWithin(change.spawnPolicy, target.spawnPolicy)
  ) {
    return `A bot may only narrow a spawn policy, and this one is broader than ${name} has now.`;
  }
  // As with the mode: the result must not hold a tool this thread lacks.
  const toolAccess =
    change.toolAccess === undefined ? target.toolAccess : (change.toolAccess ?? undefined);
  if (
    !isAgentToolAccessSubset(toolAccess, target.toolAccess) ||
    !isAgentToolAccessSubset(toolAccess, bot.binding.toolAccess)
  ) {
    return `${name} would have tools or skills that you, or it, lack now. Change only its look, or narrow its \`toolAccess\` in the same call.`;
  }
  const pin = bot.binding.modelPreference;
  if (
    pin !== undefined &&
    change.modelPreference !== undefined &&
    (change.modelPreference === null || !sameModelSelection(change.modelPreference, pin))
  ) {
    return `You are pinned to ${pin.model}, so you may not give a bot another model.`;
  }
  return null;
}

type Edited<A> =
  | { readonly ok: true; readonly groups: A }
  | { readonly ok: false; readonly detail: string };

/**
 * The teams after a request: groups first, then moves, then deletions. Members a dropped tier
 * held stay in its group. Structure such as cycles is the store's to refuse.
 */
export function editTeams(
  current: ReadonlyArray<BotGroup>,
  input: OrchestratorMcpBotOrganizeInput,
  knownBots: ReadonlySet<AgentProfileId>,
): Edited<ReadonlyArray<BotGroup>> {
  const refuse = (detail: string) => ({ ok: false, detail }) as const;
  let groups = current;
  for (const { id, name, parentId, tiers } of input.groups ?? []) {
    const old = groups.find((group) => group.id === id);
    const nextName = name ?? old?.name;
    if (nextName === undefined) return refuse(`New group "${id}" needs a name.`);
    const kept = new Set((tiers ?? old?.tiers ?? []).map((tier) => tier.id));
    groups = saveGroup(groups, {
      id,
      name: nextName,
      parentId: parentId === undefined ? (old?.parentId ?? null) : parentId,
      botIds: [
        ...(old?.botIds ?? []),
        ...(old?.tiers ?? []).flatMap((tier) => (kept.has(tier.id) ? [] : tier.botIds)),
      ],
      tiers:
        tiers?.map((tier) => ({
          ...tier,
          botIds: old?.tiers.find((previous) => previous.id === tier.id)?.botIds ?? [],
        })) ??
        old?.tiers ??
        [],
    });
  }
  for (const { botIds, groupId, tierId = null } of input.moves ?? []) {
    const unknown = botIds.find((id) => !knownBots.has(id));
    if (unknown !== undefined) return refuse(`Bot ${unknown} was not found.`);
    const group = groups.find(({ id }) => id === groupId);
    if (groupId !== null && group === undefined) {
      return refuse(`Group "${groupId}" was not found. List it in \`groups\` to create it.`);
    }
    if (tierId !== null && !group?.tiers.some((tier) => tier.id === tierId)) {
      return refuse(`Tier "${tierId}" is not in group "${groupId}".`);
    }
    groups = moveBots(groups, botIds, groupId, tierId);
  }
  for (const id of input.deleteGroupIds ?? []) {
    if (!groups.some((group) => group.id === id)) return refuse(`Group "${id}" was not found.`);
    groups = removeGroup(groups, id);
  }
  return groups.length > BOT_ORGANIZATION_MAX_GROUPS
    ? refuse(`There can be at most ${BOT_ORGANIZATION_MAX_GROUPS} groups.`)
    : { ok: true, groups };
}

const shapeOf = (group: BotGroup) =>
  JSON.stringify([group.name, group.parentId, group.tiers.map((tier) => [tier.id, tier.name])]);

/**
 * Why a bot may not turn `before` into `after`, or null when it may. It shapes the groups under
 * its own, and places the bots it leads there or in a lower tier of its own group. Judging the
 * result, not the steps, keeps any mix of steps from adding up to more.
 */
export function botTeamsRefusal(
  { standing, led }: ManagingBot,
  before: ReadonlyArray<BotGroup>,
  after: ReadonlyArray<BotGroup>,
): string | null {
  if (standing === null) {
    return "You are in no team, so you lead none. Ask the user to place you in one.";
  }
  const { home, rank, ledGroupIds } = standing;
  const previous = new Map(before.map((group) => [group.id, group]));
  const next = new Map(after.map((group) => [group.id, group]));
  const isMine = (id: string) => !previous.has(id) || ledGroupIds.has(id);

  for (const old of before) {
    const group = next.get(old.id);
    if (!isMine(old.id) && (group === undefined || shapeOf(group) !== shapeOf(old))) {
      return `You do not lead group "${old.name}", so you may not change it.`;
    }
  }
  for (const { id, name, parentId } of after) {
    if (isMine(id) && (parentId === null || (parentId !== home.id && !isMine(parentId)))) {
      return `Group "${name}" must sit under your own group "${home.id}" or one you lead.`;
    }
  }

  const places = placesOf(after);
  const oldPlaces = placesOf(before);
  for (const botId of new Set([...oldPlaces.keys(), ...places.keys()])) {
    const place = places.get(botId);
    const old = oldPlaces.get(botId);
    if (place?.group.id === old?.group.id && place?.tierId === old?.tierId) continue;
    if (!led.has(botId)) return `Bot ${botId} does not answer to you in this project.`;
    if (place === undefined || isMine(place.group.id)) continue;
    const tier = place.group.tiers.findIndex(({ id }) => id === place.tierId);
    if (place.group.id !== home.id || rank === -1 || tier <= rank) {
      return `You may place bots only in groups under "${home.name}" or in its tiers below yours.`;
    }
  }
  return null;
}
