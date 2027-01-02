import * as Schema from "effect/Schema";

/** How many replies a model spoke on `day`, and how many more than the limit were allowed. */
export const VoiceReplyCount = Schema.Struct({
  day: Schema.String,
  used: Schema.Int,
  extra: Schema.Int,
});
export type VoiceReplyCount = typeof VoiceReplyCount.Type;

export const NO_VOICE_REPLIES: VoiceReplyCount = { day: "", used: 0, extra: 0 };

const on = (count: VoiceReplyCount, day: string) =>
  count.day === day ? count : { ...NO_VOICE_REPLIES, day };

export const countVoiceReply = (count: VoiceReplyCount, day: string): VoiceReplyCount => {
  const today = on(count, day);
  return { ...today, used: today.used + 1 };
};

/** Allows as many again, for this day only. */
export const allowMoreVoiceReplies = (
  count: VoiceReplyCount,
  day: string,
  limit: number,
): VoiceReplyCount => {
  const today = on(count, day);
  return { ...today, extra: today.extra + limit };
};

export const voiceRepliesLeft = (count: VoiceReplyCount, day: string, limit: number): number => {
  const { used, extra } = on(count, day);
  return Math.max(0, limit + extra - used);
};

/** Worth a word before it runs out. */
export const fewVoiceRepliesLeft = (left: number, limit: number) => left <= limit * 0.2;
