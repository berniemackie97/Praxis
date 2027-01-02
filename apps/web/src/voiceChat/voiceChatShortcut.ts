import { readBotsEnabled } from "../agentProfiles/botPreferences";
import { registerCommands } from "../shortcuts/dispatcher";
import {
  canVoiceChat,
  turnOffVoiceChat,
  turnOnVoiceChat,
  useVoiceChat,
  withVoiceConversation,
} from "./voiceChatStore";

/** Talks until the key that started it is let go, in whichever window it was pressed. */
function holdUntilRelease({ code, view }: KeyboardEvent) {
  const source = view ?? window;
  const release = () => {
    source.removeEventListener("keyup", onKeyUp, true);
    source.removeEventListener("blur", release);
    withVoiceConversation((conversation) => conversation.hold(false));
  };
  const onKeyUp = (event: KeyboardEvent) => {
    // macOS may drop the keyup of a letter while Command is held.
    if (event.code === code || event.key === "Meta" || event.key === "Control") release();
  };
  source.addEventListener("keyup", onKeyUp, true);
  source.addEventListener("blur", release);
  withVoiceConversation((conversation) => conversation.hold(true));
}

/** One key for voice mode: it turns it on, then talks the way the person chose. */
export const registerVoiceChatShortcut = (): (() => void) =>
  registerCommands({
    "voiceMode.talk": (event) => {
      if (!canVoiceChat() || !readBotsEnabled()) return false;
      event.preventDefault();
      if (event.repeat) return;
      const { conversation, listening, status } = useVoiceChat.getState();
      if (status === "off") turnOnVoiceChat();
      else if (listening === "toggle") turnOffVoiceChat();
      else if (listening === "hold") holdUntilRelease(event);
      else withVoiceConversation((current) => current.setAwake(conversation?.phase === "waiting"));
    },
  });
