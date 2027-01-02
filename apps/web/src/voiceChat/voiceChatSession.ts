import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type Marked, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { openVoiceBotChat, type VoiceChatDraft } from "@t3tools/client-runtime/state/voice-chat";
import {
  makeVoiceConversation,
  type ReplyListener,
  type VoiceConversation,
  type VoiceConversationState,
} from "@t3tools/client-runtime/voice-chat";
import { followVoiceWork } from "@t3tools/client-runtime/voice-chat/news";
import { voiceChatProblem, VoiceChatStartError } from "@t3tools/client-runtime/voice-chat/problems";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesktopVoiceEarsEvent } from "@t3tools/contracts/ipc";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  VoiceChatError,
  type VoiceChatListening,
  type VoiceChatProblem,
  type VoiceChatReplyEvent,
  type VoiceChatSpeech,
} from "@t3tools/contracts/voiceChat";
import { getMessages, msg } from "gt-react";

import { readComposerDraftPrompt, useComposerDraftStore } from "../composerDraftStore";
import { ensureClientSettingsHydrated, getClientSettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readAloudController } from "../speech/readAloud";
import { finishVoiceInput, onVoiceInputStart } from "../speech/voiceInputSession";
import { agentProfileAtoms } from "../state/agentProfiles";
import { readPrimaryEnvironmentId } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { readEnvironmentScope } from "../state/session";
import { botChats, environmentThreadDetails } from "../state/threads";
import { voiceChatCommands } from "../state/voiceChat";
import { readVoice, readVoiceModel, updateVoiceChat } from "./voiceChatSettings";
import { findVoiceModel, readBots, readDraftChoices, readNewChatDefaults } from "./voiceChatSetup";
import {
  setVoiceConversation,
  showVoiceLevel,
  useVoiceChat,
  VOICE_CHAT_OFF,
  type VoiceChatBotRef,
  type VoiceChatTarget,
  voiceLevels,
} from "./voiceChatStore";
import { makeVoiceSpeaker } from "./voiceSpeaker";
import { countReplyToday, isReplyLimitReached } from "./voiceReplyLimit";

interface Session {
  readonly conversation: VoiceConversation;
  readonly close: () => void;
}
let session: Session | undefined;
/** Names the latest start, so one that was overtaken gives up. */
let attempt: symbol | undefined;
/** What the latest start was asked for, to go on with after it ended by itself. */
let latest: { readonly bot: VoiceChatBotRef | null; readonly chat: ChatToOpen } | undefined;
/** One time voice mode is on in a chat, which a change of how it listens does not end. */
interface Talk {
  readonly target: VoiceChatTarget;
  readonly sessionId: string;
  readonly over: AbortController;
  /** The last thing being saved to the chat. */
  settling: Promise<unknown>;
}
let talk: Talk | undefined;
let unpaused: (() => void) | undefined;

const ears = () => window.desktopBridge?.voiceEars;

const PAUSED = msg("Voice mode is paused while the Mac is locked or asleep.");
const STOPPED: Record<
  Extract<DesktopVoiceEarsEvent, { type: "stopped" }>["reason"],
  { readonly text: Marked; readonly isError: boolean }
> = {
  "microphone-denied": {
    text: msg(
      "Praxis cannot use the microphone. Allow it in System Settings, under Privacy & Security, then try again.",
    ),
    isError: true,
  },
  "mac-sound-denied": {
    text: msg(
      "Praxis cannot tell your voice from what the Mac plays. Allow it in System Settings, under Privacy & Security and then Screen & System Audio Recording, and try again.",
    ),
    isError: true,
  },
  unsupported: { text: msg("Voice mode needs a newer version of macOS."), isError: true },
  "fetch-failed": {
    text: msg("What voice mode needs to listen could not be downloaded. Try again."),
    isError: true,
  },
  paused: { text: PAUSED, isError: false },
  failed: { text: msg("Listening stopped. Try again."), isError: true },
};

function endSession() {
  attempt = undefined;
  unpaused?.();
  unpaused = undefined;
  const ending = session;
  session = undefined;
  setVoiceConversation(undefined);
  ending?.close();
  void ears()?.stop();
  voiceLevels.fill(0);
}

/** Closes the model session of the chat that was talked in, once all of it is saved. */
function closeTalk() {
  const ending = talk;
  talk = undefined;
  if (ending === undefined) return;
  // A model session still being opened would outlive the talk.
  ending.over.abort();
  const { environmentId, threadId } = ending.target;
  void ending.settling.then(() =>
    runAtomCommand(
      appAtomRegistry,
      voiceChatCommands.close,
      { environmentId, input: { threadId, sessionId: ending.sessionId } },
      quiet,
    ),
  );
}

export function stopVoiceChat(ended: (typeof STOPPED)[keyof typeof STOPPED] | null = null) {
  endSession();
  closeTalk();
  useVoiceChat.setState({ ...VOICE_CHAT_OFF, ended }, true);
}

/** Goes on by itself once the Mac is unlocked, since only the person ends voice mode. */
function pauseVoiceChat() {
  stopVoiceChat(STOPPED.paused);
  unpaused = ears()?.onEvent((event) => {
    if (event.type === "unpaused") void retryVoiceChat();
  });
}

/** The model picked in the chat's composer, which a typed message would take along too. */
function pickedWorkModel({ environmentId, threadId }: VoiceChatTarget) {
  const draft = useComposerDraftStore
    .getState()
    .getComposerDraft(scopeThreadRef(environmentId, threadId));
  const picked =
    draft?.modelSelectionExplicit === true && draft.activeProvider !== null
      ? draft.modelSelectionByProvider[draft.activeProvider]
      : undefined;
  return picked === undefined ? {} : { workModelSelection: picked };
}

/** Leaves what was said in the chat's composer, after what is there. */
function keepAsDraft({ environmentId, threadId }: VoiceChatTarget, text: string) {
  const ref = scopeThreadRef(environmentId, threadId);
  const before = readComposerDraftPrompt(ref) ?? "";
  useComposerDraftStore.getState().setPrompt(ref, before === "" ? text : `${before}\n${text}`);
}

const quiet = { reportFailure: false };

async function explain(cause: unknown, unknown: string = msg("Something went wrong.")) {
  const m = await getMessages();
  return m(voiceChatProblem(cause) ?? thrownErrorMessage(cause, m) ?? unknown);
}

/** Runs a command, and throws what to show when it fails. `lost` is for a broken connection. */
async function command<A>(
  run: Promise<Awaited<ReturnType<typeof runAtomCommand<unknown, A, unknown>>>>,
  lost: VoiceChatProblem,
): Promise<A> {
  const result = await run;
  if (result._tag === "Success") return result.value;
  const cause = isAtomCommandInterrupted(result)
    ? new VoiceChatError({ reason: lost })
    : squashAtomCommandFailure(result);
  throw new Error(await explain(cause), { cause });
}

function streamed(
  start: (onEvent: (event: VoiceChatReplyEvent) => void, signal: AbortSignal) => Promise<unknown>,
  listener: ReplyListener,
) {
  const abort = new AbortController();
  let over = false;
  const onEvent = (event: VoiceChatReplyEvent) => {
    if (abort.signal.aborted || over) return;
    over = event.type === "done" || event.type === "skipped";
    listener.onEvent(event);
  };
  const run = async () => {
    try {
      await start(onEvent, abort.signal);
      onEvent({ type: "done", closing: false });
    } catch (cause) {
      const message = await explain(cause);
      if (!abort.signal.aborted) listener.onError(message);
    }
  };
  // Never before the caller holds the way to end it.
  queueMicrotask(() => void run());
  return () => abort.abort();
}

function listen(talk: Talk, listening: VoiceChatListening): Session {
  const { target } = talk;
  const { environmentId, profileId, threadId } = target;
  const speaker = makeVoiceSpeaker(showVoiceLevel);
  const readSpeech = () => useVoiceChat.getState().voice;
  const onState = (conversation: VoiceConversationState) => {
    const before = useVoiceChat.getState().conversation?.phase;
    // One voice at a time.
    if (
      conversation.phase !== before &&
      (conversation.phase === "hearing" || conversation.phase === "speaking")
    )
      readAloudController.stop();
    useVoiceChat.setState({ conversation });
  };
  const conversation = makeVoiceConversation(
    {
      ears: (input) => void ears()?.command(input),
      speaker: speaker.utter,
      say: (text, listener) =>
        streamed(async (onEvent, signal) => {
          const speech = readSpeech();
          if (speech === null) return onEvent({ type: "sentence", index: 0, text });
          await command(
            runAtomCommand(
              appAtomRegistry,
              voiceChatCommands.say,
              { environmentId, input: { text, speech }, onEvent },
              { ...quiet, signal },
            ),
            "model-failed",
          );
        }, listener),
      keepDraft: (text) => keepAsDraft(target, text),
      refusal: (text) => {
        if (!isReplyLimitReached()) return undefined;
        keepAsDraft(target, text);
        // oxlint-disable-next-line t3code/no-untranslated-copy -- spoken, and the voice speaks English
        return "That was the last reply for today. I put what you said in the chat, ready to send.";
      },
      reply: (input, listener) => {
        countReplyToday();
        return streamed(async (onEvent, signal) => {
          // The model reads the chat, so what was said before must be in it.
          await talk.settling;
          if (signal.aborted) return;
          await command(
            runAtomCommand(
              appAtomRegistry,
              voiceChatCommands.reply,
              {
                environmentId,
                input: {
                  ...input,
                  threadId,
                  sessionId: talk.sessionId,
                  modelSelection: readVoiceModel(environmentId, profileId),
                  ...pickedWorkModel(target),
                  speech: readSpeech(),
                },
                onEvent,
              },
              { ...quiet, signal },
            ),
            "model-failed",
          );
        }, listener);
      },
      settle: (input) => {
        // In order, so the chat reads as it was said.
        const settled = talk.settling.then(() =>
          command(
            runAtomCommand(
              appAtomRegistry,
              voiceChatCommands.settle,
              { environmentId, input: { ...input, threadId } },
              quiet,
            ),
            "not-saved",
          ),
        );
        talk.settling = settled.catch((cause: unknown) =>
          console.error("What was said could not be settled", cause),
        );
        return settled;
      },
      switchModel: (name) => {
        const found = findVoiceModel(target, name);
        if (found !== undefined) setVoiceModel(found.selection);
        return found?.name;
      },
      turnOff: () => stopVoiceChat(),
      onState,
      now: () => performance.timeOrigin + performance.now(),
      uniqueId: randomUUID,
    },
    listening,
  );
  const unsubscribes = [
    ears()?.onEvent((event) => {
      if (event.type === "level") {
        // The app's own voice is drawn while it speaks.
        if (useVoiceChat.getState().conversation?.phase !== "speaking") showVoiceLevel(event.level);
      } else if (event.type === "stopped") {
        if (event.detail !== undefined) console.error("Voice mode stopped listening", event.detail);
        if (event.reason === "paused") pauseVoiceChat();
        else stopVoiceChat(STOPPED[event.reason]);
      } else if (event.type !== "unpaused") conversation.onEars(event);
    }),
    onVoiceInputStart(() =>
      stopVoiceChat({ text: msg("Voice mode turned off so you can dictate."), isError: false }),
    ),
    followVoiceWork(
      appAtomRegistry,
      environmentThreadDetails,
      scopeThreadRef(environmentId, threadId),
      conversation.tell,
    ),
  ];
  return {
    conversation,
    close: () => {
      for (const unsubscribe of unsubscribes) unsubscribe?.();
      conversation.end();
      speaker.close();
    },
  };
}

/** Loads the voice and the model ahead of the first words. */
function warmUp({ target: { environmentId, profileId, threadId }, over }: Talk) {
  void runAtomCommand(
    appAtomRegistry,
    voiceChatCommands.open,
    {
      environmentId,
      input: {
        threadId,
        modelSelection: readVoiceModel(environmentId, profileId),
        speech: useVoiceChat.getState().voice,
      },
    },
    { ...quiet, signal: over.signal },
  );
}

/** The chat on screen, when it is the one to talk in. */
interface ChatToOpen {
  readonly threadId?: ThreadId | undefined;
  readonly draft?: VoiceChatDraft | undefined;
}

async function openChat(bot: VoiceChatBotRef | null, { threadId, draft }: ChatToOpen) {
  const environmentId = bot?.environmentId ?? readPrimaryEnvironmentId();
  if (environmentId === null) throw new VoiceChatStartError({ reason: "no-environment" });
  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
    throw new VoiceChatStartError({ reason: "not-allowed" });
  if (bot !== null && threadId !== undefined) return { ...bot, threadId };
  const chat = await openVoiceBotChat(
    appAtomRegistry,
    {
      meet: agentProfileAtoms.meet,
      openScratch: projectEnvironment.openScratch,
      startChat: voiceChatCommands.startChat,
      botChats,
    },
    {
      environmentId,
      profileId: bot?.profileId ?? null,
      profiles: await readBots(environmentId),
      draft: draft && {
        ...draft,
        ...readDraftChoices(scopeThreadRef(environmentId, draft.threadId)),
      },
      newChatDefaults: (projectId) => readNewChatDefaults(environmentId, projectId),
      uniqueId: randomUUID,
    },
  );
  return { environmentId, ...chat };
}

/** Turns voice mode on with a bot, or with Praxis, who is made on first use. */
export async function startVoiceChat(
  wanted: VoiceChatBotRef | null = null,
  { learn = false, ...chat }: ChatToOpen & { readonly learn?: boolean } = {},
) {
  endSession();
  const own = Symbol();
  attempt = own;
  latest = { bot: wanted, chat };
  useVoiceChat.setState({ ...VOICE_CHAT_OFF, status: "opening" }, true);
  try {
    if ((await ears()?.supported()) !== true) {
      if (attempt === own) stopVoiceChat(STOPPED.unsupported);
      return;
    }
    await ensureClientSettingsHydrated();
    const { voiceChat } = getClientSettings();
    const target = await openChat(wanted ?? voiceChat.bot, chat);
    const voice = await readVoice(target.environmentId, target.profileId);
    if (attempt !== own) return;
    // The microphone has one owner.
    finishVoiceInput();
    if (talk !== undefined && talk.target.threadId !== target.threadId) closeTalk();
    const { listening } = voiceChat;
    useVoiceChat.setState({ status: "on", target, listening, voice });
    talk ??= {
      target,
      sessionId: randomUUID(),
      over: new AbortController(),
      settling: Promise.resolve(),
    };
    session = listen(talk, listening);
    setVoiceConversation(session.conversation);
    warmUp(talk);
    await ears()?.start({
      mode: listening,
      learn,
      locale: navigator.language,
    });
  } catch (cause) {
    const text = await explain(cause, msg("Voice mode could not start. Try again."));
    if (attempt === own) stopVoiceChat({ text, isError: true });
  }
}

/** Turns it on again with the bot and chat of last time. */
export const retryVoiceChat = () => startVoiceChat(latest?.bot, latest?.chat);

/** Starts over in the same chat, as after a change of how it listens. */
async function restart(options: { readonly learn?: boolean } = {}) {
  const { target } = useVoiceChat.getState();
  if (target !== null) await startVoiceChat(target, { ...options, threadId: target.threadId });
}
/** Learns the person's voice anew. */
export const relearnVoice = () =>
  useVoiceChat.getState().target === null
    ? startVoiceChat(null, { learn: true })
    : restart({ learn: true });
/** Deletes what was learned of it, which also turns voice mode off. */
export async function forgetVoice() {
  stopVoiceChat();
  await ears()?.forget();
}

export function setVoiceListening(listening: VoiceChatListening) {
  void updateVoiceChat((current) => ({ ...current, listening })).then(() => restart());
}

export function setVoiceModel(selection: ModelSelection, profileId = readTarget()?.profileId) {
  if (profileId === undefined) return;
  void updateVoiceChat((current) => ({
    ...current,
    models: { ...current.models, [profileId]: selection },
  })).then(() => {
    if (talk?.target.profileId === profileId) warmUp(talk);
  });
}

/** Picks a voice, which introduces itself when its bot is in voice mode. */
export function setVoice(voice: VoiceChatSpeech, profileId: AgentProfileId) {
  void updateVoiceChat((current) => ({
    ...current,
    voices: { ...current.voices, [profileId]: voice },
  }));
  if (readTarget()?.profileId !== profileId) return;
  useVoiceChat.setState({ voice });
  session?.conversation.speak("This is how I sound now.");
}
const readTarget = () => useVoiceChat.getState().target ?? undefined;

// An edited copy of this module would talk over the one still running.
import.meta.hot?.dispose(() => stopVoiceChat());
