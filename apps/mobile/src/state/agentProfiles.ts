import { useAtomValue } from "@effect/atom-react";
import {
  agentProfileSummariesOf,
  createAgentProfileAtoms,
} from "@t3tools/client-runtime/state/agent-profiles";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  isAgentProfileEligibleInProject,
  WS_METHODS,
  type AgentProfileId,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { useBotsEnabled } from "./botPreferences";

/** The one live agent-profile subscription every bot list on mobile shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);

export const agentProfilesGetCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:get",
  tag: WS_METHODS.agentProfilesGet,
});

export const agentProfilesCreateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:create",
  tag: WS_METHODS.agentProfilesCreate,
});

export const agentProfilesUpdateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:update",
  tag: WS_METHODS.agentProfilesUpdate,
});

const NO_BOTS: ReadonlyArray<AgentProfileSummary> = [];

/** The bots a person can ask in this project: none while bots are off, and no archived ones. */
export function useProjectBots(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null | undefined,
): ReadonlyArray<AgentProfileSummary> {
  const enabled = useBotsEnabled();
  const live = useAtomValue(agentProfileAtoms.profiles(enabled ? environmentId : null));
  if (!enabled) return NO_BOTS;
  return agentProfileSummariesOf(live).filter(
    (profile) => profile.archivedAt == null && isAgentProfileEligibleInProject(profile, projectId),
  );
}

/** One bot of an environment, or null while the list loads and once it is archived or gone. */
export function useBotProfile(
  environmentId: EnvironmentId | null,
  profileId: AgentProfileId | undefined,
): AgentProfileSummary | null {
  const live = useAtomValue(
    agentProfileAtoms.profiles(profileId === undefined ? null : environmentId),
  );
  return (
    agentProfileSummariesOf(live).find(
      (profile) => profile.id === profileId && profile.archivedAt == null,
    ) ?? null
  );
}

export function readAgentProfiles(
  environmentId: EnvironmentId,
): ReadonlyArray<AgentProfileSummary> {
  return agentProfileSummariesOf(appAtomRegistry.get(agentProfileAtoms.profiles(environmentId)));
}
