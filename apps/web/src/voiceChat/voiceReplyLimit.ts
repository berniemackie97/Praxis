import {
  allowMoreVoiceReplies,
  countVoiceReply,
  fewVoiceRepliesLeft,
  NO_VOICE_REPLIES,
  voiceRepliesLeft,
  VoiceReplyCount,
} from "@t3tools/client-runtime/voice-chat/daily-replies";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { getClientSettings, useClientSettings } from "../hooks/useSettings";

const KEY = "praxis.voice.replies";
const today = () => new Date().toDateString();

export const countReplyToday = () =>
  writeLocalStorageValue(
    KEY,
    (count) => countVoiceReply(count, today()),
    NO_VOICE_REPLIES,
    VoiceReplyCount,
  );

export function isReplyLimitReached(): boolean {
  const limit = getClientSettings().voiceChat.dailyReplies;
  const count = readLocalStorageValue(KEY, NO_VOICE_REPLIES, VoiceReplyCount);
  return limit !== null && voiceRepliesLeft(count, today(), limit) === 0;
}

/** What is left of today's replies once that is worth a word, and a way to allow more. */
export function useReplyLimitNotice() {
  const limit = useClientSettings((settings) => settings.voiceChat.dailyReplies);
  const [count, setCount] = useLocalStorage(KEY, NO_VOICE_REPLIES, VoiceReplyCount);
  if (limit === null) return null;
  const left = voiceRepliesLeft(count, today(), limit);
  if (!fewVoiceRepliesLeft(left, limit)) return null;
  return { left, allowMore: () => setCount((now) => allowMoreVoiceReplies(now, today(), limit)) };
}
