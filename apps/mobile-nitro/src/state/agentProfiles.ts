import { createAgentProfileAtoms } from "@t3tools/client-runtime/state/agent-profiles";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** The one live agent-profile subscription every bot list in the Nitro client shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);

export const agentProfilesUpdateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-profiles:update",
  tag: WS_METHODS.agentProfilesUpdate,
});
