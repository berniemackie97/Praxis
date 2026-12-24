import { createBotMindAtoms } from "@t3tools/client-runtime/state/bot-mind";

import { connectionAtomRuntime } from "../connection/runtime";

export const botMindAtoms = createBotMindAtoms(connectionAtomRuntime);
