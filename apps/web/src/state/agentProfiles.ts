import { WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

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
