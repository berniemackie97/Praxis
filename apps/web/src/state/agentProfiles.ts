import { WS_METHODS, type EnvironmentId } from "@t3tools/contracts";
import { createAgentProfileAtoms } from "@t3tools/client-runtime/state/agent-profiles";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

/** The one live profile subscription every bot list on this client shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);

export const agentProfilesListCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:list",
  tag: WS_METHODS.agentProfilesList,
});

export const agentProfilesCreateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:create",
  tag: WS_METHODS.agentProfilesCreate,
});

export const agentProfilesUpdateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:update",
  tag: WS_METHODS.agentProfilesUpdate,
});

export const agentProfilesArchiveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:archive",
  tag: WS_METHODS.agentProfilesArchive,
});

export const agentProfilesUnarchiveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:unarchive",
  tag: WS_METHODS.agentProfilesUnarchive,
});

// Profiles have no subscription, so every mounted list refetches when one changes anywhere.
const listVersions = new Map<EnvironmentId, number>();
const listListeners = new Set<() => void>();

export const agentProfilesListVersion = (environmentId: EnvironmentId | null): number =>
  environmentId === null ? 0 : (listVersions.get(environmentId) ?? 0);

/** Tells every list of this environment to read again after a write. */
export function refreshAgentProfiles(environmentId: EnvironmentId): void {
  listVersions.set(environmentId, agentProfilesListVersion(environmentId) + 1);
  for (const listener of listListeners) listener();
}

export function subscribeToAgentProfiles(listener: () => void): () => void {
  listListeners.add(listener);
  return () => {
    listListeners.delete(listener);
  };
}
