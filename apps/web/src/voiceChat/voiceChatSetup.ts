import { modelByName } from "@t3tools/client-runtime/voice-chat/commands";
import { VoiceChatStartError } from "@t3tools/client-runtime/voice-chat/problems";
import type { VoiceChatDraft } from "@t3tools/client-runtime/state/voice-chat";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { pickModelSelection } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { useComposerDraftStore } from "../composerDraftStore";
import { getClientSettings, mergeEnvironmentSettings } from "../hooks/useSettings";
import {
  getTextGenerationModelOptionsByInstance,
  resolveEffectiveDefaultModelSelection,
} from "../modelSelection";
import {
  resolveDefaultProviderModelSelection,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { agentProfileAtoms } from "../state/agentProfiles";
import { readEnvironmentProviders } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readVoiceModel } from "./voiceChatSettings";
import type { VoiceChatBotRef } from "./voiceChatStore";

/** Waits for the list, since without it Praxis would look like he was never made. */
export const readBots = (environmentId: EnvironmentId) => {
  const atom = agentProfileAtoms.profiles(environmentId);
  return Effect.runPromise(
    Effect.scoped(
      AtomRegistry.mount(appAtomRegistry, atom).pipe(
        Effect.andThen(AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: false })),
        Effect.map(({ profiles }) => profiles),
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.fail(new VoiceChatStartError({ reason: "not-connected" })),
        }),
      ),
    ),
  );
};

/** What a chat made for voice mode does its work with, as a new thread would. */
export function readNewChatDefaults(environmentId: EnvironmentId, projectId: ProjectId) {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (config === null) throw new VoiceChatStartError({ reason: "not-connected" });
  const { settings } = resolveProjectSettings(config.settings, projectId);
  const providers = readEnvironmentProviders(environmentId) ?? [];
  const selection =
    settings.defaultModelSelection === null
      ? resolveProjectDefaultProviderModelSelection(providers, settings, projectId)
      : resolveDefaultProviderModelSelection(providers, settings.defaultModelSelection);
  if (selection === null) throw new VoiceChatStartError({ reason: "no-provider" });
  return {
    modelSelection: resolveEffectiveDefaultModelSelection(
      mergeEnvironmentSettings(settings, getClientSettings()),
      providers,
      selection,
    ),
    runtimeMode: settings.defaultRuntimeMode,
  };
}

/** What was picked in a chat that was not sent yet. */
export function readDraftChoices(
  chat: ScopedThreadRef,
): Pick<VoiceChatDraft, "modelSelection" | "runtimeMode"> {
  const store = useComposerDraftStore.getState();
  const id = store.getDraftIdByRef(chat);
  const draft = id === null ? null : store.getComposerDraft(id);
  return {
    modelSelection:
      draft?.activeProvider == null
        ? undefined
        : draft.modelSelectionByProvider[draft.activeProvider],
    runtimeMode: draft?.runtimeMode ?? undefined,
  };
}

/** The model a bot can talk with that the person called by this name. */
export function findVoiceModel(
  { environmentId, profileId }: VoiceChatBotRef,
  name: string,
): { readonly name: string; readonly selection: ModelSelection } | undefined {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (config === null) return undefined;
  const current = readVoiceModel(environmentId, profileId);
  const options = getTextGenerationModelOptionsByInstance(
    mergeEnvironmentSettings(config.settings, getClientSettings()),
    (readEnvironmentProviders(environmentId) ?? []).filter(
      (provider) => provider.enabled && provider.supportsTextGeneration !== false,
    ),
    current.instanceId,
    current.model,
  );
  const models = [...options].flatMap(([instanceId, entries]) =>
    entries.map((entry) => ({ instanceId, name: entry.name, model: entry.slug })),
  );
  // The provider in use wins when two offer the same model.
  const own = models.filter(({ instanceId }) => instanceId === current.instanceId);
  const found = modelByName(name, own) ?? modelByName(name, models);
  return found === undefined
    ? undefined
    : { name: found.name, selection: pickModelSelection(current, found.instanceId, found.model) };
}
