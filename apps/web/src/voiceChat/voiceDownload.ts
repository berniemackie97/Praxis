import { speechWith } from "@t3tools/client-runtime/voice-chat/defaults";
import {
  cancelSpeechSynthesisModelDownload,
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
  isSpeechModelBusyError,
  speechModelDownloadErrorDetail,
} from "@t3tools/client-runtime/voice-input";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SpeechSynthesisCatalog } from "@t3tools/contracts/readAloud";
import { type Msg, msg } from "gt-react";
import { create } from "zustand";

import { getClientSettings } from "../hooks/useSettings";
import { runEnvironmentSpeech } from "../speech/runEnvironmentSpeech";
import { readPreparedConnection } from "../state/session";
import { setVoice } from "./voiceChatSession";

interface VoiceDownload {
  readonly environmentId: EnvironmentId;
  readonly modelId: string;
  /** From 0 to 1. */
  readonly share: number;
  readonly problem: string | Msg | null;
}

/** The voice being fetched, kept here so it goes on while its picker is closed. */
export const useVoiceDownload = create<{ readonly current: VoiceDownload | null }>(() => ({
  current: null,
}));

const installOf = (catalog: SpeechSynthesisCatalog, modelId: string) =>
  catalog.models.find(({ id }) => id === modelId);

/** Downloads a model and then speaks with it, unless another voice was picked meanwhile. */
export async function downloadVoice(
  {
    environmentId,
    profileId,
  }: {
    readonly environmentId: EnvironmentId;
    readonly profileId: AgentProfileId;
  },
  modelId: string,
) {
  const prepared = readPreparedConnection(environmentId);
  if (prepared === null) return;
  const own: VoiceDownload = { environmentId, modelId, share: 0, problem: null };
  let shown = own;
  const show = (change: Partial<VoiceDownload>) => {
    if (useVoiceDownload.getState().current !== shown) return;
    shown = { ...shown, ...change };
    useVoiceDownload.setState({ current: shown });
  };
  useVoiceDownload.setState({ current: own });
  const before = getClientSettings().voiceChat.voices[profileId];
  const progress = window.setInterval(() => {
    void runEnvironmentSpeech(getSpeechSynthesisModels(prepared, "local")).then(
      (catalog) => {
        const install = installOf(catalog, modelId)?.install;
        if (install?.downloaded !== undefined && install.size > 0)
          show({ share: Math.min(1, install.downloaded / install.size) });
      },
      () => undefined,
    );
  }, 1_000);
  try {
    const model = installOf(
      await runEnvironmentSpeech(downloadSpeechSynthesisModel(prepared, modelId)),
      modelId,
    );
    if (useVoiceDownload.getState().current === shown) useVoiceDownload.setState({ current: null });
    // A cancelled download also resolves, with the model still not installed.
    if (
      model?.install?.state === "installed" &&
      getClientSettings().voiceChat.voices[profileId] === before
    )
      setVoice(speechWith("local", model), profileId);
  } catch (cause) {
    console.error("The voice could not be downloaded", cause);
    show({
      problem: isSpeechModelBusyError(cause)
        ? msg("Another download is still running. Try again when it is done.")
        : (speechModelDownloadErrorDetail(cause) ??
          msg("The voice could not be downloaded. Check the connection and disk space.")),
    });
  } finally {
    window.clearInterval(progress);
  }
}

export function cancelVoiceDownload() {
  const { current } = useVoiceDownload.getState();
  const prepared = current === null ? null : readPreparedConnection(current.environmentId);
  if (current === null || prepared === null) return;
  void runEnvironmentSpeech(cancelSpeechSynthesisModelDownload(prepared, current.modelId)).catch(
    (cause) => console.error("The download could not be stopped", cause),
  );
}
