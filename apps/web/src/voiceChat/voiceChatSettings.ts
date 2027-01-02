import { defaultVoice, defaultVoiceModel } from "@t3tools/client-runtime/voice-chat/defaults";
import { VoiceChatStartError } from "@t3tools/client-runtime/voice-chat/problems";
import { getSpeechSynthesisModels } from "@t3tools/client-runtime/voice-input";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { VoiceChatSettings, VoiceChatSpeech } from "@t3tools/contracts/voiceChat";

import {
  getClientSettings,
  mergeEnvironmentSettings,
  persistClientSettingsUpdate,
} from "../hooks/useSettings";
import { resolveAppModelSelectionState } from "../modelSelection";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { readEnvironmentProviders } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readPreparedConnection } from "../state/session";

export const updateVoiceChat = (change: (current: VoiceChatSettings) => VoiceChatSettings) =>
  persistClientSettingsUpdate((settings) => ({
    ...settings,
    voiceChat: change(settings.voiceChat),
  }));

/** The model a bot talks with: the one picked for it, else a small fast one. */
export function readVoiceModel(
  environmentId: EnvironmentId,
  profileId: AgentProfileId,
): ModelSelection {
  const client = getClientSettings();
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const providers = (readEnvironmentProviders(environmentId) ?? []).filter(
    (provider) => provider.supportsTextGeneration !== false,
  );
  const picked = client.voiceChat.models[profileId];
  if (picked !== undefined) return picked;
  if (config === null) throw new VoiceChatStartError({ reason: "not-connected" });
  return defaultVoiceModel(
    deriveProviderInstanceEntries(providers),
    resolveAppModelSelectionState(mergeEnvironmentSettings(config.settings, client), providers),
  );
}

/** The voice a bot speaks in, or null when this environment has none yet. */
export async function readVoice(
  environmentId: EnvironmentId,
  profileId: AgentProfileId,
): Promise<VoiceChatSpeech | null> {
  const { readAloud, voiceChat } = getClientSettings();
  const picked = voiceChat.voices[profileId];
  if (picked !== undefined) return picked;
  const prepared = readPreparedConnection(environmentId);
  if (prepared === null) return null;
  return runEnvironmentSpeech(getSpeechSynthesisModels(prepared, "local")).then(
    (catalog) => defaultVoice(catalog, readAloud),
    (cause: unknown) => {
      // The words on screen are still worth having.
      console.warn("The voices could not be read, so replies come as text", cause);
      return null;
    },
  );
}
