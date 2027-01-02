import type {
  DesktopVoiceEarsCommand,
  DesktopVoiceEarsEvent,
  DesktopVoiceEarsStartInput,
} from "@t3tools/contracts/ipc";

export const VOICE_PRINT_FILE = "voice-print.json";

export interface VoiceEarsWorkerStart extends DesktopVoiceEarsStartInput {
  readonly type: "start";
  /** The `t3-apple-speech` binary. */
  readonly helper: string;
  /** Its sound and that of everything it started is the app's own. */
  readonly appPid: number;
  /** Holds the listening models and the voice print. */
  readonly directory: string;
}
export type VoiceEarsWorkerRequest = VoiceEarsWorkerStart | DesktopVoiceEarsCommand;
export type VoiceEarsWorkerEvent = DesktopVoiceEarsEvent;
