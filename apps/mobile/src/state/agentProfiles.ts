import { createAgentProfileAtoms } from "@t3tools/client-runtime/state/agent-profiles";

import { connectionAtomRuntime } from "../connection/runtime";

/** The one live agent-profile subscription every bot list on mobile shares. */
export const agentProfileAtoms = createAgentProfileAtoms(connectionAtomRuntime);
