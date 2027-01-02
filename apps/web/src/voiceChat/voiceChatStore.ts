// The light half of voice mode, for what every page shows; the rest loads when it is turned on.
import type { Marked } from "@t3tools/client-runtime/errors";
import type { VoiceConversation, VoiceConversationState } from "@t3tools/client-runtime/voice-chat";
import type { VoiceSetupStep } from "@t3tools/client-runtime/voice-chat/setup";
import { voiceBotAmong } from "@t3tools/client-runtime/state/voice-chat";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PRAXIS_BOT } from "@t3tools/contracts/praxisBot";
import type { VoiceChatListening, VoiceChatSpeech } from "@t3tools/contracts/voiceChat";
import { create } from "zustand";

import { useBotsEnabled } from "../agentProfiles/botPreferences";
import { useAgentProfilesList } from "../agentProfiles/useAgentProfilesList";
import { useClientSettings } from "../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";

export interface VoiceChatBotRef {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
}
export interface VoiceChatTarget extends VoiceChatBotRef {
  readonly threadId: ThreadId;
}

export interface VoiceChatEnded {
  readonly text: Marked;
  readonly isError: boolean;
  /** For a bug report. */
  readonly detail?: string | undefined;
}

interface VoiceChatState {
  readonly status: "off" | "opening" | "on";
  readonly target: VoiceChatTarget | null;
  readonly listening: VoiceChatListening;
  readonly conversation: VoiceConversationState | null;
  /** The voice used now; null speaks in text only. */
  readonly voice: VoiceChatSpeech | null;
  /** What is still to be set up, in a window that takes the place of the card. */
  readonly setup: VoiceSetupStep | null;
  /** Why voice mode went off by itself. */
  readonly ended: VoiceChatEnded | null;
}

export const VOICE_CHAT_OFF: VoiceChatState = {
  status: "off",
  target: null,
  listening: "always",
  conversation: null,
  voice: null,
  setup: null,
  ended: null,
};

export const useVoiceChat = create<VoiceChatState>(() => VOICE_CHAT_OFF);

const LEVELS = 96;
/** Recent loudness of whoever is talking, newest last, drawn without a render. */
export const voiceLevels = new Float32Array(LEVELS);
const levelListeners = new Set<() => void>();
export const subscribeVoiceLevel = (listener: () => void) => {
  levelListeners.add(listener);
  return () => levelListeners.delete(listener);
};
export const showVoiceLevel = (level: number) => {
  voiceLevels.copyWithin(0, 1);
  voiceLevels[LEVELS - 1] = level;
  for (const listener of levelListeners) listener();
};

/** Listening needs the desktop app, on a Mac that can recognize speech by itself. */
export const canVoiceChat = () => window.desktopBridge?.voiceEars !== undefined;

/** Whether voice mode can be used with this environment's bots, now. */
export function useVoiceChatOffered(environmentId: EnvironmentId | null): boolean {
  const [botsEnabled] = useBotsEnabled();
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  return canVoiceChat() && botsEnabled && allowed;
}

/** Who answers the sidebar button and the shortcut. */
export function useVoiceChatBot() {
  const primary = usePrimaryEnvironmentId();
  const chosen = useClientSettings((settings) => settings.voiceChat.bot);
  const environmentId = chosen?.environmentId ?? primary;
  const offered = useVoiceChatOffered(environmentId);
  const bots = useAgentProfilesList(offered ? environmentId : null).filter(
    ({ depth }) => depth === 0,
  );
  const bot = voiceBotAmong(bots, chosen?.profileId ?? null);
  return { environmentId, offered, bots, bot, name: bot?.name ?? PRAXIS_BOT.name };
}

/** Whether the shortcut turns voice mode on or off now, rather than talks. */
export const useVoiceShortcutToggles = () =>
  useVoiceChat(({ status, listening }) => status === "off" || listening === "toggle");

let conversation: VoiceConversation | undefined;
export const setVoiceConversation = (next: VoiceConversation | undefined) => {
  conversation = next;
};
/** Acts on the conversation going on, if there is one. */
export const withVoiceConversation = (act: (conversation: VoiceConversation) => void) => {
  if (conversation !== undefined) act(conversation);
};

const loadSession = () => import("./voiceChatSession");

export const turnOnVoiceChat = (
  ...start: Parameters<Awaited<ReturnType<typeof loadSession>>["startVoiceChat"]>
) => void loadSession().then(({ startVoiceChat }) => startVoiceChat(...start));
export const turnOffVoiceChat = () =>
  void loadSession().then(({ stopVoiceChat }) => stopVoiceChat());
export const toggleVoiceChat = () =>
  useVoiceChat.getState().status === "off" ? turnOnVoiceChat() : turnOffVoiceChat();
