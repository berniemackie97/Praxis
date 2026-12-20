import type { AgentProfile, EnvironmentId } from "@t3tools/contracts";

import { useAgentProfiles } from "./useAgentProfiles";

/**
 * One environment's live profiles, for bot rows, the chat header and the command palette.
 * Archived bots stay listed in Settings, where they can be reviewed, not here.
 */
export function useAgentProfilesList(
  environmentId: EnvironmentId | null,
): ReadonlyArray<AgentProfile> {
  const { profiles } = useAgentProfiles(environmentId);
  return profiles.filter((profile) => profile.archivedAt == null);
}
