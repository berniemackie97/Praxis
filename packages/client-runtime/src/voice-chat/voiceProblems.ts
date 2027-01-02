import { VoiceChatError, type VoiceChatProblem } from "@t3tools/contracts/voiceChat";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { type Marked, type MarkedText, markedTextEnglish } from "../errors/translatable.ts";

const PROBLEMS: Record<VoiceChatProblem, Marked> = {
  "not-a-bot-chat": msg("Voice mode works in a direct chat with a bot."),
  "chat-unreadable": msg("This chat could not be read."),
  "model-unavailable": msg("The model this voice talks with can’t be used now. Pick another one."),
  "model-exhausted": msg("The model this voice talks with is out of usage. Pick another one."),
  "model-failed": msg("The model this voice talks with did not answer."),
  "needs-click": msg("This request needs a click before it is sent."),
  "not-saved": msg("What you said could not be saved to the chat."),
  "not-sent": msg("Your request could not be sent to the chat. Nothing was started."),
};
const isVoiceChatError = Schema.is(VoiceChatError);

/** What a spoken conversation's own errors say, in the person's language. */
export const voiceChatProblem = (cause: unknown): Marked | undefined =>
  isVoiceChatError(cause) ? PROBLEMS[cause.reason] : undefined;

const START_PROBLEMS = {
  "no-environment": msg("Connect an environment first."),
  "not-connected": msg("This environment is not connected. Try again in a moment."),
  "not-allowed": msg("You can only look at this environment, so voice mode cannot send to it."),
  "no-provider": msg("Set up a provider first, such as Claude or Codex."),
  "chat-unavailable": msg("The chat could not be looked up. Check the connection and try again."),
} as const satisfies Record<string, Marked>;

/** Why voice mode could not be turned on. */
export class VoiceChatStartError extends Schema.TaggedError<VoiceChatStartError>()(
  "VoiceChatStartError",
  {
    reason: Schema.Literals(
      Object.keys(START_PROBLEMS) as ReadonlyArray<keyof typeof START_PROBLEMS>,
    ),
  },
) {
  override get message() {
    return markedTextEnglish(this.i18nMessage);
  }
  get i18nMessage(): MarkedText {
    return [START_PROBLEMS[this.reason]];
  }
}
