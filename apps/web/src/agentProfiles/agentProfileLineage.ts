import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";

/** What the settings row shows about one profile's place in the bot tree. */
export interface AgentProfileLineage {
  readonly parentName: string | undefined;
  readonly depth: number;
  /** Live children first, then archived ones, each by name. */
  readonly children: ReadonlyArray<{
    readonly id: AgentProfileId;
    readonly name: string;
    readonly archived: boolean;
  }>;
}

/**
 * The lineage of one profile among the listed profiles. The server records the parent id and
 * depth; names and children are derived here so a row needs no extra request. A parent that is
 * not in the list (an archived filter, or another environment) keeps its id unknown by name.
 */
export function agentProfileLineage(
  profile: AgentProfileSummary,
  profiles: ReadonlyArray<AgentProfileSummary>,
): AgentProfileLineage {
  const parent =
    profile.parentProfileId === undefined
      ? undefined
      : profiles.find((candidate) => candidate.id === profile.parentProfileId);
  const children = profiles
    .filter((candidate) => candidate.parentProfileId === profile.id)
    .map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      archived: candidate.archivedAt != null,
    }))
    .sort(
      (left, right) =>
        Number(left.archived) - Number(right.archived) || left.name.localeCompare(right.name),
    );
  return {
    parentName: parent?.name,
    depth: profile.depth,
    children,
  };
}
