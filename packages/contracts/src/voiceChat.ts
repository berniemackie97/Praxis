import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";
import { EnvironmentId, MessageId, NonNegativeInt, ThreadId } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { SpeechSynthesisProvider, SpeechSynthesisRequest } from "./readAloud.ts";

/** How a conversation opens: by calling its name, with a button, or only while one is held. */
export const VoiceChatListening = Schema.Literals(["always", "toggle", "hold"]);
export type VoiceChatListening = typeof VoiceChatListening.Type;

/** The voice a reply is spoken in; its text is the reply's own. */
export const VoiceChatSpeech = Schema.Struct({
  provider: SpeechSynthesisProvider,
  model: SpeechSynthesisRequest.fields.model,
  voice: SpeechSynthesisRequest.fields.voice,
  speed: SpeechSynthesisRequest.fields.speed,
  language: SpeechSynthesisRequest.fields.language,
});
export type VoiceChatSpeech = typeof VoiceChatSpeech.Type;

/** How a conversation looks: a portrait with its words, the words alone, or a small pill. */
export const VoiceChatLook = Schema.Literals(["portrait", "captions", "none"]);
export type VoiceChatLook = typeof VoiceChatLook.Type;

const DEFAULT_DAILY_REPLIES = 200;

/** This device's spoken conversations. Each bot keeps its own model and voice. */
export const VoiceChatSettings = Schema.Struct({
  /** Who answers. Null is Praxis, who is made on first use. */
  bot: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, profileId: AgentProfileId })),
  models: Schema.Record(AgentProfileId, ModelSelection),
  voices: Schema.Record(AgentProfileId, VoiceChatSpeech),
  listening: VoiceChatListening,
  look: VoiceChatLook,
  /** Most replies a day spoken by a model, or null for no limit, so a talk can't drain a plan. */
  dailyReplies: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))).pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_DAILY_REPLIES)),
  ),
});
export type VoiceChatSettings = typeof VoiceChatSettings.Type;
const DEFAULT_VOICE_CHAT_SETTINGS: VoiceChatSettings = {
  bot: null,
  models: {},
  voices: {},
  listening: "always",
  look: "portrait",
  dailyReplies: DEFAULT_DAILY_REPLIES,
};
export const VoiceChatPreference = VoiceChatSettings.pipe(
  Schema.withDecodingDefault(Effect.succeed(DEFAULT_VOICE_CHAT_SETTINGS)),
);

const SPOKEN_MESSAGE_ID_PREFIX = "spoken-";

/** Marks a message as said out loud, which the chat's agent is told about before its next run. */
export const spokenMessageId = (uniqueId: string): MessageId =>
  MessageId.make(`${SPOKEN_MESSAGE_ID_PREFIX}${uniqueId}`);
export const spokenReplyMessageId = (messageId: MessageId): MessageId =>
  MessageId.make(`${messageId}:reply`);
export const isSpokenMessageId = (messageId: MessageId): boolean =>
  messageId.startsWith(SPOKEN_MESSAGE_ID_PREFIX);

const VOICE_CHAT_MAX_TEXT = 8_000;
const VoiceChatSessionId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));

/** Something the person said out loud in a bot's direct chat. */
export const VoiceChatReplyInput = Schema.Struct({
  threadId: ThreadId,
  /** Names one time voice mode was on. The click that lets a voice start work counts for it alone. */
  sessionId: VoiceChatSessionId,
  /** The person's message is saved once under this id, however often the request is sent. */
  messageId: MessageId,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(VOICE_CHAT_MAX_TEXT)),
  /** They said its name or held the button, so the words cannot be meant for someone else. */
  addressed: Schema.Boolean,
  /** They held the button while saying it, which stands for the click some jobs need. */
  held: Schema.optionalKey(Schema.Boolean),
  /** What they had heard of the reply they talked over. */
  talkedOver: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(VOICE_CHAT_MAX_TEXT))),
  modelSelection: ModelSelection,
  /** What the chat works with from now on, when the person picked another model for it. */
  workModelSelection: Schema.optionalKey(ModelSelection),
  /** Null answers in text only. */
  speech: Schema.NullOr(VoiceChatSpeech),
});
export type VoiceChatReplyInput = typeof VoiceChatReplyInput.Type;

/**
 * A voice can be misheard or not be the person's, so the first job of a conversation waits for a
 * click, and so does each one that mentions something hard to take back.
 */
export const VoiceChatClickReason = Schema.Literals(["first", "risky"]);
export type VoiceChatClickReason = typeof VoiceChatClickReason.Type;

export const VoiceChatReplyEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("sentence"), index: NonNegativeInt, text: Schema.String }),
  /** Mono 16-bit samples at `rate`, or a whole sentence as MP3, in base64. */
  Schema.Struct({
    type: Schema.Literal("audio"),
    index: NonNegativeInt,
    encoding: Schema.Literals(["pcm16", "mp3"]),
    rate: NonNegativeInt,
    data: Schema.String,
  }),
  /** The voice failed; the rest of the reply comes as text only. */
  Schema.Struct({ type: Schema.Literal("silent"), reason: Schema.String }),
  /** The words were meant for someone else. Nothing is saved. */
  Schema.Struct({ type: Schema.Literal("skipped") }),
  /** Once settled, the person's own words run as an ordinary message in this chat. */
  Schema.Struct({
    type: Schema.Literal("working"),
    /** Why it is only sent once they click, if it is. */
    click: Schema.NullOr(VoiceChatClickReason),
  }),
  Schema.Struct({
    type: Schema.Literal("done"),
    /** The person ended the conversation. */
    closing: Schema.Boolean,
  }),
]);
export type VoiceChatReplyEvent = typeof VoiceChatReplyEvent.Type;

/** How a reply ended, so the chat keeps what the person heard. */
export const VoiceChatSettleInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  /**
   * `heard` keeps the whole reply, and only it starts a job. A string keeps the part heard before
   * it was cut off. `withdrawn` drops the exchange, as when the person took it back.
   */
  outcome: Schema.Union([
    Schema.Literals(["heard", "withdrawn"]),
    Schema.Struct({ cutAfter: Schema.String.check(Schema.isMaxLength(VOICE_CHAT_MAX_TEXT)) }),
  ]),
  /** They clicked to send the job. */
  clicked: Schema.optionalKey(Schema.Boolean),
});
export type VoiceChatSettleInput = typeof VoiceChatSettleInput.Type;

/** A fixed line in the chosen voice, with no model behind it: a greeting, or a finished answer. */
export const VoiceChatSayInput = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(VOICE_CHAT_MAX_TEXT)),
  speech: VoiceChatSpeech,
});
export type VoiceChatSayInput = typeof VoiceChatSayInput.Type;

/** Loads the voice and opens the model's session, so the first reply starts sooner. */
export const VoiceChatOpenInput = VoiceChatReplyInput.mapFields((fields) => ({
  threadId: fields.threadId,
  modelSelection: fields.modelSelection,
  speech: fields.speech,
}));
export type VoiceChatOpenInput = typeof VoiceChatOpenInput.Type;

export const VoiceChatCloseInput = Schema.Struct({
  threadId: ThreadId,
  sessionId: VoiceChatSessionId,
});
export type VoiceChatCloseInput = typeof VoiceChatCloseInput.Type;

const VOICE_CHAT_PROBLEMS = {
  "not-a-bot-chat": "Voice mode works in a direct chat with a bot.",
  "chat-unreadable": "This chat could not be read.",
  "model-unavailable": "The model this voice talks with can't be used now. Pick another one.",
  "model-exhausted": "The model this voice talks with is out of usage. Pick another one.",
  "model-failed": "The model this voice talks with did not answer.",
  "needs-click": "This request needs a click before it is sent.",
  "not-saved": "What you said could not be saved to the chat.",
  "not-sent": "Your request could not be sent to the chat. Nothing was started.",
} as const;
export type VoiceChatProblem = keyof typeof VOICE_CHAT_PROBLEMS;

export class VoiceChatError extends Schema.TaggedError<VoiceChatError>()("VoiceChatError", {
  reason: Schema.Literals(Object.keys(VOICE_CHAT_PROBLEMS) as ReadonlyArray<VoiceChatProblem>),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    return VOICE_CHAT_PROBLEMS[this.reason];
  }
}
