import {
  DesktopVoiceEarsAccessSchema,
  DesktopVoiceEarsCommandSchema,
  DesktopVoiceEarsSetupSchema,
  DesktopVoiceEarsStartInputSchema,
} from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as VoiceEars from "../../voiceEars/VoiceEars.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const voiceEarsSupported = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_SUPPORTED_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.voiceEars.supported")(function* () {
    return yield* (yield* VoiceEars.VoiceEars).supported;
  }),
});

export const voiceEarsSetup = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_SETUP_CHANNEL,
  payload: Schema.Void,
  result: DesktopVoiceEarsSetupSchema,
  handler: Effect.fn("desktop.ipc.voiceEars.setup")(function* () {
    return yield* (yield* VoiceEars.VoiceEars).setup;
  }),
});

export const voiceEarsAllow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_ALLOW_CHANNEL,
  payload: DesktopVoiceEarsAccessSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.voiceEars.allow")(function* (access) {
    yield* (yield* VoiceEars.VoiceEars).allow(access);
  }),
});

export const voiceEarsStart = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_START_CHANNEL,
  payload: DesktopVoiceEarsStartInputSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.voiceEars.start")(function* (input) {
    yield* (yield* VoiceEars.VoiceEars).start(input);
  }),
});

export const voiceEarsCommand = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_COMMAND_CHANNEL,
  payload: DesktopVoiceEarsCommandSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.voiceEars.command")(function* (command) {
    yield* (yield* VoiceEars.VoiceEars).command(command);
  }),
});

export const voiceEarsStop = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_STOP_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.voiceEars.stop")(function* () {
    yield* (yield* VoiceEars.VoiceEars).stop;
  }),
});

export const voiceEarsForget = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.VOICE_EARS_FORGET_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.voiceEars.forget")(function* () {
    yield* (yield* VoiceEars.VoiceEars).forget;
  }),
});
