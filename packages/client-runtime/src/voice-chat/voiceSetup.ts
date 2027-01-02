import type { DesktopVoiceEarsSetup } from "@t3tools/contracts/ipc";
import type { VoiceChatListening } from "@t3tools/contracts/voiceChat";

import type { VoiceConversationState } from "./voiceConversation.ts";

/** `basics`: how he sounds and when he listens. `access`: what macOS must allow. `voice`: learning theirs. */
export type VoiceSetupStep = "basics" | "access" | "voice";

export const voiceSetupSteps = (listening: VoiceChatListening): readonly VoiceSetupStep[] =>
  // Holding a button says who is talking.
  listening === "hold" ? ["basics", "access"] : ["basics", "access", "voice"];

/** What still has to be done before voice mode can listen, or null when nothing is. */
export function nextVoiceSetupStep(
  { microphone, macSound, knowsVoice }: DesktopVoiceEarsSetup,
  {
    listening,
    learn,
    basicsDone,
  }: {
    readonly listening: VoiceChatListening;
    /** They asked for their voice to be learned anew. */
    readonly learn: boolean;
    readonly basicsDone: boolean;
  },
): VoiceSetupStep | null {
  const allowed = microphone && macSound;
  const mustLearn = listening !== "hold" && (learn || !knowsVoice);
  if (allowed && !mustLearn) return null;
  // Someone it knows has been through them, and only took a permission back.
  if (!basicsDone && !knowsVoice) return "basics";
  return allowed ? "voice" : "access";
}

/** Whether a talk that was started got past learning the person's voice. */
export const knowsVoiceNow = (phase: VoiceConversationState["phase"] = "starting") =>
  phase !== "starting" && phase !== "fetching" && phase !== "learning";
