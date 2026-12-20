import { createAgentProfileAtoms } from "@t3tools/client-runtime/state/agent-profiles";

import { connectionAtomRuntime } from "../connection/runtime.ts";

/** The one live agent-profile subscription every bot list in the Nitro client shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);
