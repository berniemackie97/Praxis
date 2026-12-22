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

import { connectionAtomRuntime } from "../connection/runtime.ts";
import { preferencesAtom } from "./preferences.ts";
import { appAtomRegistry } from "./registry.ts";

/** The one live agent-profile subscription every bot list in the Nitro client shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);

export const agentProfilesUpdateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:update",
  tag: WS_METHODS.agentProfilesUpdate,
});

export const agentProfilesGetCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:get",
  tag: WS_METHODS.agentProfilesGet,
});

export const agentProfilesCreateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:create",
  tag: WS_METHODS.agentProfilesCreate,
});

/** The bots a person can ask in this project, or none while bots are off; archived ones are left out. */
export function useProjectBots(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null | undefined,
): ReadonlyArray<AgentProfileSummary> {
  const { botsEnabled } = useAtomValue(preferencesAtom);
  const live = useAtomValue(agentProfileAtoms.profiles(botsEnabled ? environmentId : null));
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
