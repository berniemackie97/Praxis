import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { agentProfileAtoms } from "../state/agentProfiles";
import { useBotsEnabled } from "./botPreferences";

/** The bots to offer in the app: none while Bots are off. */
export function useOfferedBots(
  environmentId: EnvironmentId | null,
): ReadonlyArray<AgentProfileSummary> {
  const [enabled] = useBotsEnabled();
  return useAgentProfilesList(enabled ? environmentId : null);
}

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
