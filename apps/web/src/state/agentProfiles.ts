import { WS_METHODS } from "@t3tools/contracts";
import { createAgentProfileAtoms } from "@t3tools/client-runtime/state/agent-profiles";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

/** The one live profile subscription every bot list on this client shares. */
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

export const agentProfilesArchiveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:archive",
  tag: WS_METHODS.agentProfilesArchive,
});

export const agentProfilesUnarchiveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:unarchive",
  tag: WS_METHODS.agentProfilesUnarchive,
});
