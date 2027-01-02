import type { ModelCapabilities } from "@t3tools/contracts/model";
import {
  createModelSelection,
  getProviderOptionDescriptors,
  selectableProviderOptionChoices,
} from "@t3tools/shared/model";
import { isReasoningSelect } from "../modelTraits.ts";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ReadAloudSettings,
  SpeechSynthesisCatalog,
  SpeechSynthesisProvider,
} from "@t3tools/contracts/readAloud";
import type { VoiceChatSpeech } from "@t3tools/contracts/voiceChat";

/** Calm male voices that start fast on any computer, best first. */
const PREFERRED_VOICES = [
  { model: "pocket-tts-english", voice: "George" },
  { model: "kokoro-82m", voice: "bm_george" },
] as const;
export const FIRST_VOICE_MODEL = PREFERRED_VOICES[0].model;

const VOICE_BASE = { speed: 1, language: "auto" } as const;

/** The voice a bot speaks in until one is picked, or null when none is downloaded. */
export function defaultVoice(
  catalog: SpeechSynthesisCatalog,
  readAloud: Pick<ReadAloudSettings, "provider" | "model" | "voice">,
): VoiceChatSpeech | null {
  const installed = catalog.models.filter((model) => model.install?.state === "installed");
  const preferred = PREFERRED_VOICES.find(({ model, voice }) =>
    installed.some((entry) => entry.id === model && entry.voices.includes(voice)),
  );
  if (preferred !== undefined) return { provider: "local", ...preferred, ...VOICE_BASE };
  const own = installed.find(({ id }) => readAloud.provider === "local" && id === readAloud.model);
  const model = own ?? installed[0];
  if (model === undefined) return null;
  const voice = own !== undefined && readAloud.voice !== "" ? readAloud.voice : model.voices[0];
  return { provider: "local", model: model.id, voice: voice ?? "", ...VOICE_BASE };
}

type SpeechModel = SpeechSynthesisCatalog["models"][number];

/** A calm male voice for each model that has one; ElevenLabs' is its premade George. */
const FIRST_VOICES = new Set([
  ...PREFERRED_VOICES.map(({ voice }) => voice),
  "JBFqnCBsd6RMkjVDRZzb",
  "leo",
]);

/** Speech in `model`, in the voice to start with until another is picked. */
export const speechWith = (
  provider: SpeechSynthesisProvider,
  { id, voices }: Pick<SpeechModel, "id" | "voices">,
): VoiceChatSpeech => ({
  provider,
  model: id,
  voice: voices.find((voice) => FIRST_VOICES.has(voice)) ?? voices[0] ?? "",
  ...VOICE_BASE,
});

/** Hosted models with the ones made for live talk first, since a slow one delays every reply. */
export const hostedTalkModels = ({ models, defaultModel }: SpeechSynthesisCatalog) => {
  const rank = ({ id }: SpeechModel) =>
    id.includes("flash") ? 0 : /turbo|conversational/u.test(id) ? 1 : id === defaultModel ? 2 : 3;
  return [...models].sort((left, right) => rank(left) - rank(right));
};

const QUICK_MODELS = new Set([
  "kokoro-82m",
  "supertonic-3",
  "kitten-tts-mini",
  "kale-tts-1-tiny",
  "kale-tts-1-nano",
  "chotu-tts-0.3",
  "piper-lessac",
  "inflect-micro-v2",
  "moss-tts-nano",
  "gradium-phonon-multilingual",
  "gradium-phonon-french",
]);
/** Starts a sentence within about 0.4 s on an M4 MacBook Air, where larger models leave a pause. */
export const talksQuickly = (modelId: string) =>
  QUICK_MODELS.has(modelId) || modelId.startsWith("pocket-tts-");

/** Downloaded models first, then quick ones, each with those that speak `language` ahead. */
export const localTalkModels = ({ models }: SpeechSynthesisCatalog, language: string) => {
  const rank = ({ id, install, languages, recommended }: SpeechModel) =>
    (install?.state === "installed" ? 0 : 8) +
    (languages === undefined || languages.includes(language) ? 0 : 4) +
    (talksQuickly(id) ? 0 : 2) +
    (recommended === true ? 0 : 1);
  return [...models].sort((left, right) => rank(left) - rank(right));
};

/** Voice can send native effort options, but cannot inject instructions into a spoken prompt. */
export function voiceReasoning(selection: ModelSelection, caps: ModelCapabilities | undefined) {
  if (!caps) return;
  const descriptor = getProviderOptionDescriptors({ caps, selections: selection.options }).find(
    isReasoningSelect,
  );
  if (!descriptor) return;
  const choices = selectableProviderOptionChoices(descriptor);
  if (choices.length < 2) return;
  const saved = selection.options?.find((option) => option.id === descriptor.id);
  const current =
    choices.find((option) => option.id === saved?.value) ??
    ["low", "minimal", "none"]
      .map((level) =>
        choices.find(
          (option) => option.id.toLowerCase() === level || option.label.toLowerCase() === level,
        ),
      )
      .find(Boolean) ??
    choices.find((option) => option.id === descriptor.currentValue || option.isDefault);
  const choose = (value: string) =>
    createModelSelection(selection.instanceId, selection.model, [
      ...(selection.options?.filter((option) => option.id !== descriptor.id) ?? []),
      { id: descriptor.id, value },
    ]);
  return { choices, current, choose };
}

interface Instance {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: string;
  readonly enabled: boolean;
  readonly isAvailable: boolean;
  readonly models: ReadonlyArray<{ readonly slug: string }>;
}

/** Claude's small model, whose session stays open between replies, else `fallback`. */
export function defaultVoiceModel(
  instances: ReadonlyArray<Instance>,
  fallback: ModelSelection,
): ModelSelection {
  for (const { instanceId, driverKind, enabled, isAvailable, models } of instances) {
    if (driverKind !== "claudeAgent" || !enabled || !isAvailable) continue;
    const model = models.find(({ slug }) => slug.includes("haiku"));
    if (model !== undefined) return { instanceId, model: model.slug };
  }
  return fallback;
}
