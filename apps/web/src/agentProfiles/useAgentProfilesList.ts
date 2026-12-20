import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import type { AgentProfileSummary, EnvironmentId } from "@t3tools/contracts";

import { agentProfileAtoms } from "../state/agentProfiles";

/**
 * One environment's live profiles, for bot rows, the chat header and the command palette.
 * Archived bots stay listed in Settings, where they can be reviewed, not here.
 */
export function useAgentProfilesList(
  environmentId: EnvironmentId | null,
): ReadonlyArray<AgentProfileSummary> {
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  return agentProfileSummariesOf(live).filter((profile) => profile.archivedAt == null);
}
