import { createVoiceChatCommands } from "@t3tools/client-runtime/state/voice-chat";

import { connectionAtomRuntime } from "../connection/runtime";

export const voiceChatCommands = createVoiceChatCommands(connectionAtomRuntime);
