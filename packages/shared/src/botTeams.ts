import type { AgentProfileId, BotGroup } from "@t3tools/contracts/agentProfile";

export function teamChildren(groups: readonly BotGroup[]) {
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

export function saveGroup(groups: readonly BotGroup[], group: BotGroup) {
  return groups.some((g) => g.id === group.id)
    ? groups.map((g) => (g.id === group.id ? group : g))
    : [...groups, group];
}

export function removeGroup(groups: readonly BotGroup[], id: string) {
  const parentId = groups.find((g) => g.id === id)?.parentId ?? null;
  return groups.filter((g) => g.id !== id).map((g) => (g.parentId === id ? { ...g, parentId } : g));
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

const groupMembers = (group: BotGroup) => [
  ...group.botIds,
  ...group.tiers.flatMap((tier) => tier.botIds),
];

export type TeamRelation = "above" | "peer" | "below";

/**
 * Who a bot leads and answers to, or null when it is ungrouped. A group is above its subgroups,
 * and a higher tier above a lower one. A member without a tier has no rank inside its group.
 */
export function teamStanding(groups: readonly BotGroup[], botId: AgentProfileId) {
  const home = groups.find((group) => groupMembers(group).includes(botId));
  if (home === undefined) return null;
  const relations = new Map<AgentProfileId, TeamRelation>();
  const relate = (ids: readonly AgentProfileId[], relation: TeamRelation) => {
    for (const id of ids) if (id !== botId) relations.set(id, relation);
  };

  const byId = new Map(groups.map((group) => [group.id, group]));
  let ancestor = home.parentId === null ? undefined : byId.get(home.parentId);
  while (ancestor !== undefined) {
    relate(groupMembers(ancestor), "above");
    ancestor = ancestor.parentId === null ? undefined : byId.get(ancestor.parentId);
  }

  const rank = home.tiers.findIndex((tier) => tier.botIds.includes(botId));
  relate(home.botIds, "peer");
  home.tiers.forEach((tier, index) =>
    relate(tier.botIds, rank === -1 || index === rank ? "peer" : index < rank ? "above" : "below"),
  );

  const ledGroupIds = new Set<string>();
  for (const { group } of teamTree(groups)) {
    if (group.parentId !== home.id && !ledGroupIds.has(group.parentId ?? "")) continue;
    ledGroupIds.add(group.id);
    relate(groupMembers(group), "below");
  }
  return { home, rank, ledGroupIds, relations };
}
