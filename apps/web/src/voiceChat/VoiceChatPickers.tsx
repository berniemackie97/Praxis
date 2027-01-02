import { useAtomValue } from "@effect/atom-react";
import { getCloudSpeechKeys, getSpeechSynthesisModels } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import {
  type CloudSpeechSynthesisProvider,
  READ_ALOUD_LABELS,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisProvider,
} from "@t3tools/contracts/readAloud";
import type { VoiceChatListening, VoiceChatLook } from "@t3tools/contracts/voiceChat";
import {
  defaultVoice,
  hostedTalkModels,
  localTalkModels,
  speechWith,
  talksQuickly,
} from "@t3tools/client-runtime/voice-chat/defaults";
import { pickModelSelection } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { XIcon } from "lucide-react";

import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { CatalogCombobox } from "../components/settings/CatalogCombobox";
import { useCloudRead } from "../components/settings/CloudVoiceConfiguration";
import { ReadAloudKeyDialog } from "../components/settings/ReadAloudKeyDialog";
import { useSpeechModelSizeFormatter } from "../components/settings/SpeechModelComparison";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useClientSettings, useMergedSettings } from "../hooks/useSettings";
import { getTextGenerationModelOptionsByInstance } from "../modelSelection";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useEnvironments } from "../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../state/session";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { setVoice, setVoiceListening, setVoiceModel } from "./voiceChatSession";
import { resolveVoiceModel, updateVoiceChat } from "./voiceChatSettings";
import type { VoiceChatBotRef } from "./voiceChatStore";
import { cancelVoiceDownload, downloadVoice, useVoiceDownload } from "./voiceDownload";

/** The same picker typed messages use, for the model this bot talks with. */
export function VoiceChatModelPicker({
  bot,
  triggerClassName,
}: {
  readonly bot: VoiceChatBotRef;
  readonly triggerClassName?: string;
}) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(bot.environmentId));
  const settings = useMergedSettings(config?.settings ?? DEFAULT_SERVER_SETTINGS);
  const picked = useClientSettings((client) => client.voiceChat.models[bot.profileId]);
  const catalog = useEnvironmentProvidersIgnoringCheckedAt().get(bot.environmentId);
  if (config === null) return null;
  const { providers, entries, selection, effort } = resolveVoiceModel(
    picked,
    settings,
    catalog ?? config.providers,
  );
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
      <ProviderModelPicker
        environmentId={bot.environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getTextGenerationModelOptionsByInstance(
          settings,
          providers,
          selection.instanceId,
          selection.model,
        )}
        triggerClassName={triggerClassName ?? ""}
        settingLabel={gt`Voice mode model`}
        onInstanceModelChange={(instanceId, model) =>
          setVoiceModel(pickModelSelection(selection, instanceId, model), bot.profileId)
        }
      />
      {effort ? (
        <Select
          value={effort.current?.id ?? ""}
          onValueChange={(id) => {
            if (id && id !== effort.current?.id) setVoiceModel(effort.choose(id), bot.profileId);
          }}
        >
          <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Reasoning effort`}>
            <SelectValue>{effort.current?.label ?? gt`Reasoning effort`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {effort.choices.map(({ id, label }) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
    </div>
  );
}

/** Best known for its voices first. */
const HOSTED = [
  "elevenlabs",
  "xai",
  "openrouter",
] as const satisfies ReadonlyArray<CloudSpeechSynthesisProvider>;

/** Every speech model this environment offers, and the hosted providers it has no key for. */
const readVoices = Effect.fn("VoiceChat.readVoices")(function* (prepared: PreparedConnection) {
  const keys = yield* getCloudSpeechKeys(prepared).pipe(Effect.orElseSucceed(() => null));
  const read = (provider: SpeechSynthesisProvider) =>
    getSpeechSynthesisModels(prepared, provider).pipe(
      Effect.map((catalog) => [{ provider, catalog }]),
      Effect.orElseSucceed(() => []),
    );
  const [local, hosted] = yield* Effect.all(
    [
      read("local"),
      Effect.forEach(
        HOSTED.filter((provider) => keys?.[provider] === true),
        read,
        { concurrency: "unbounded" },
      ),
    ],
    { concurrency: "unbounded" },
  );
  return {
    local: local[0]?.catalog,
    hosted: hosted.flat(),
    keyless: HOSTED.filter((provider) => keys?.[provider] === false),
  };
});

const pairKey = (provider: SpeechSynthesisProvider, id: string) => `${provider}:${id}`;

/** Kokoro names voices by accent and gender, as in `bm_george` for a British man. */
const KOKORO_ACCENTS: Record<string, string> = {
  a: "en-US",
  b: "en-GB",
  e: "es",
  f: "fr",
  h: "hi",
  i: "it",
  j: "ja",
  p: "pt-BR",
  z: "zh",
};
function voiceEntry(model: SpeechSynthesisCatalog["models"][number], id: string, locale: string) {
  const name = model.voiceNames?.[id];
  if (name !== undefined) return { id, name };
  const [, accent, rest] = /^([a-z])[fm]_(.+)$/u.exec(id) ?? [];
  const language = accent === undefined ? undefined : KOKORO_ACCENTS[accent];
  return {
    id,
    name: (rest ?? id).replace(/^./u, (first) => first.toUpperCase()),
    detail:
      language === undefined
        ? undefined
        : new Intl.DisplayNames([locale], { type: "language" }).of(language),
  };
}

/** Any voice for this bot: a model first, downloaded when it is not here yet, then who speaks. */
export function VoiceChatVoicePicker({
  bot,
  onKeyNeeded,
}: {
  readonly bot: VoiceChatBotRef;
  /** Opens `HostedVoiceKeyDialog`, which must outlive a popover this picker is in. */
  readonly onKeyNeeded: (provider: CloudSpeechSynthesisProvider) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const formatSize = useSpeechModelSizeFormatter();
  const picked = useClientSettings((settings) => settings.voiceChat.voices[bot.profileId]);
  const readAloud = useClientSettings((settings) => settings.readAloud);
  const prepared = Option.getOrNull(usePreparedConnection(bot.environmentId));
  const canManage = useEnvironmentScope(bot.environmentId, AuthSettingsWriteScope);
  const [result, refresh] = useCloudRead(prepared, readVoices);
  const download = useVoiceDownload(({ current }) =>
    current?.environmentId === bot.environmentId ? current : null,
  );
  const found = AsyncResult.getOrElse(result, () => null);
  const local = found?.local;
  const value = picked ?? (local === undefined ? null : defaultVoice(local, readAloud));

  const localEntries = (local === undefined ? [] : localTalkModels(local, locale.split("-")[0]!))
    .filter((model) => canManage || model.install?.state === "installed")
    .map((model) => ({
      id: pairKey("local", model.id),
      name: model.name,
      installed: model.install?.state === "installed",
      detail: [
        model.install?.state === "installed"
          ? gt`On this computer.`
          : gt`Download ${{ size: formatSize(model.install?.size ?? 0) }}.`,
        model.description,
        talksQuickly(model.id) ? undefined : gt`May pause before it talks.`,
      ]
        .filter((part) => part !== undefined)
        .join(" "),
      choose: () =>
        model.install?.state === "installed"
          ? setVoice(speechWith("local", model), bot.profileId)
          : void downloadVoice(bot, model.id).then(refresh),
    }));
  const engines = [
    ...localEntries.filter(({ installed }) => installed),
    ...(found?.hosted ?? []).flatMap(({ provider, catalog }) =>
      hostedTalkModels(catalog).map((model) => ({
        id: pairKey(provider, model.id),
        name: model.name,
        detail: gt`${{ provider: READ_ALOUD_LABELS[provider] }}, paid with your key`,
        choose: () => setVoice(speechWith(provider, model), bot.profileId),
      })),
    ),
    ...(canManage ? (found?.keyless ?? []) : []).map((provider) => ({
      id: pairKey(provider, ""),
      name: READ_ALOUD_LABELS[provider],
      detail: gt`Add your API key to use its voices`,
      choose: () => onKeyNeeded(provider),
    })),
    ...localEntries.filter(({ installed }) => !installed),
  ];
  const engine = value === null ? "" : pairKey(value.provider, value.model);
  const model = (
    value?.provider === "local"
      ? local
      : found?.hosted.find(({ provider }) => provider === value?.provider)?.catalog
  )?.models.find(({ id }) => id === value?.model);
  const downloading = local?.models.find(({ id }) => id === download?.modelId);

  return (
    <div className="grid w-full min-w-0 gap-1.5">
      <CatalogCombobox
        items={engines}
        value={engine}
        onChange={(id) => {
          if (id !== engine) engines.find((entry) => entry.id === id)?.choose();
        }}
        label={gt`Voice model`}
        placeholder={gt`Search voice models`}
        empty={<T>No voice model matches.</T>}
        showIds={false}
      />
      {value !== null && model !== undefined && model.voices.length > 1 ? (
        <CatalogCombobox
          items={model.voices.map((id) => voiceEntry(model, id, locale))}
          value={value.voice}
          onChange={(voice) => {
            if (voice !== "" && voice !== value.voice) setVoice({ ...value, voice }, bot.profileId);
          }}
          label={gt`Voice`}
          placeholder={gt`Search voices`}
          empty={<T>No voice matches.</T>}
          showIds={false}
        />
      ) : null}
      {download === null ? null : download.problem === null ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span role="status" className="min-w-0 flex-1 tabular-nums">
            {gt`Downloading ${{ name: downloading?.name ?? "" }}… ${{ percent: Math.round(download.share * 100) }}%`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Stop the download`}
            onClick={cancelVoiceDownload}
          >
            <XIcon />
          </Button>
        </div>
      ) : (
        <p role="alert" className="text-xs text-destructive">
          {m(download.problem)}
        </p>
      )}
    </div>
  );
}

/** Takes a hosted provider's key, then speaks with its quickest model. */
export function HostedVoiceKeyDialog({
  bot,
  provider,
  close,
}: {
  readonly bot: VoiceChatBotRef;
  readonly provider: CloudSpeechSynthesisProvider;
  readonly close: () => void;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(bot.environmentId));
  const environment = useEnvironments().environments.find(
    ({ environmentId }) => environmentId === bot.environmentId,
  );
  if (environment === undefined) return null;
  const enable = async () => {
    if (prepared === null) return;
    const [first] = hostedTalkModels(
      await runEnvironmentSpeech(getSpeechSynthesisModels(prepared, provider)),
    );
    if (first !== undefined) setVoice(speechWith(provider, first), bot.profileId);
  };
  return (
    <ReadAloudKeyDialog
      environment={environment}
      provider={provider}
      title={gt`Talk with ${{ provider: READ_ALOUD_LABELS[provider] }} voices?`}
      active={false}
      onEnable={() =>
        void enable().catch((cause) => console.error("Hosted voices could not be read", cause))
      }
      close={close}
    />
  );
}

const LISTENING = {
  always: msg("Say “Hey Praxis”"),
  toggle: msg("Press a button"),
  hold: msg("Hold a button"),
} as const satisfies Record<VoiceChatListening, unknown>;
const LOOKS = {
  portrait: msg("Portrait"),
  captions: msg("Captions only"),
  none: msg("Small pill"),
} as const satisfies Record<VoiceChatLook, unknown>;

export function VoiceChatListeningPicker() {
  const gt = useGT();
  const m = useMessages();
  const value = useClientSettings((settings) => settings.voiceChat.listening);
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next && next !== value) setVoiceListening(next);
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`How talking starts`}>
        <SelectValue>{m(LISTENING[value])}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {(["always", "toggle", "hold"] as const).map((option) => (
          <SelectItem key={option} value={option}>
            {m(LISTENING[option])}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function VoiceChatLookPicker() {
  const gt = useGT();
  const m = useMessages();
  const value = useClientSettings((settings) => settings.voiceChat.look);
  return (
    <Select
      value={value}
      onValueChange={(look) => {
        if (look) void updateVoiceChat((current) => ({ ...current, look }));
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Voice mode look`}>
        <SelectValue>{m(LOOKS[value])}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {(["portrait", "captions", "none"] as const).map((option) => (
          <SelectItem key={option} value={option}>
            {m(LOOKS[option])}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

const DAILY_REPLIES = [50, 100, 200, 500, 1_000];

/** How many replies a day voice mode may ask of a model. */
export function VoiceChatDailyRepliesPicker() {
  const gt = useGT();
  const value = useClientSettings((settings) => settings.voiceChat.dailyReplies);
  const label = (limit: number | null) =>
    limit === null ? gt`No limit` : gt`${{ limit }} replies a day`;
  return (
    <Select
      value={value ?? 0}
      onValueChange={(next) => {
        if (next !== null)
          void updateVoiceChat((current) => ({
            ...current,
            dailyReplies: next === 0 ? null : next,
          }));
      }}
    >
      <SelectTrigger size="sm" aria-label={gt`Daily limit for talking`}>
        <SelectValue>{label(value)}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {DAILY_REPLIES.map((limit) => (
          <SelectItem key={limit} value={limit}>
            {label(limit)}
          </SelectItem>
        ))}
        <SelectItem value={0}>{label(null)}</SelectItem>
      </SelectPopup>
    </Select>
  );
}
