import { useAtomValue } from "@effect/atom-react";
import {
  agentProfileSummariesOf,
  createAgentProfileAtoms,
} from "@t3tools/client-runtime/state/agent-profiles";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  isAgentProfileEligibleInProject,
  WS_METHODS,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { appAtomRegistry } from "./registry.ts";

/** The one live agent-profile subscription every bot list in the Nitro client shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);

export const agentProfilesUpdateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:update",
  tag: WS_METHODS.agentProfilesUpdate,
});

/** The bots a person can ask in this project; archived ones are left out. */
export function useProjectBots(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null | undefined,
): ReadonlyArray<AgentProfileSummary> {
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  return agentProfileSummariesOf(live).filter(
    (profile) => profile.archivedAt == null && isAgentProfileEligibleInProject(profile, projectId),
  );
}

export function readAgentProfiles(
  environmentId: EnvironmentId,
): ReadonlyArray<AgentProfileSummary> {
  return agentProfileSummariesOf(appAtomRegistry.get(agentProfileAtoms.profiles(environmentId)));
}
