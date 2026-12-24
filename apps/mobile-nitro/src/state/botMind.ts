import { createBotMindAtoms } from "@t3tools/client-runtime/state/bot-mind";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const botMindAtoms = createBotMindAtoms(connectionAtomRuntime);
