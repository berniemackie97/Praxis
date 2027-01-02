import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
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
import { nextVoiceSetupStep, type VoiceSetupStep } from "@t3tools/client-runtime/voice-chat/setup";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DesktopVoiceEarsEvent } from "@t3tools/contracts/ipc";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  VoiceChatError,
  type VoiceChatListening,
  type VoiceChatProblem,
  type VoiceChatReplyEvent,
  type VoiceChatReplyInput,
  type VoiceChatSpeech,
} from "@t3tools/contracts/voiceChat";
import { modelSelectionsEqual } from "@t3tools/shared/model";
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
import { botChats, environmentThreadDetails, environmentThreadShells } from "../state/threads";
import { voiceChatCommands } from "../state/voiceChat";
import { readVoice, readVoiceModel, updateVoiceChat } from "./voiceChatSettings";
import { findVoiceModel, readBots, readDraftChoices, readNewChatDefaults } from "./voiceChatSetup";
import {
  setVoiceConversation,
  showVoiceLevel,
  useVoiceChat,
  VOICE_CHAT_OFF,
  type VoiceChatBotRef,
  type VoiceChatEnded,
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
let latest: { readonly bot: VoiceChatBotRef | null; readonly options: StartOptions } | undefined;
/** Ends the sample of a voice being played. */
let endSample: (() => void) | undefined;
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
  Exclude<
    Extract<DesktopVoiceEarsEvent, { type: "stopped" }>["reason"],
    "microphone-denied" | "mac-sound-denied"
  >,
  VoiceChatEnded
> = {
  unsupported: { text: msg("Voice mode needs a newer version of macOS."), isError: true },
  "fetch-failed": {
    text: msg("What voice mode needs to listen could not be downloaded. Try again."),
    isError: true,
  },
  paused: { text: PAUSED, isError: false },
  failed: {
    text: msg("Listening stopped. If trying again doesn’t help, copy the error for a bug report."),
    isError: true,
  },
};

function endSession() {
  attempt = undefined;
  unpaused?.();
  unpaused = undefined;
  endSample?.();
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

export function stopVoiceChat(ended: VoiceChatEnded | null = null) {
  endSession();
  closeTalk();
  useVoiceChat.setState({ ...VOICE_CHAT_OFF, ended }, true);
}

/** Ends because of a fault. The setup, when that was open, is where it can be put right. */
function breakOff(ended: VoiceChatEnded | null, step = useVoiceChat.getState().setup) {
  const { target, listening, voice } = useVoiceChat.getState();
  if (step === null) return stopVoiceChat(ended);
  endSession();
  closeTalk();
  useVoiceChat.setState({ ...VOICE_CHAT_OFF, ended, setup: step, target, listening, voice }, true);
}

/** Goes on by itself once the Mac is unlocked, since only the person ends voice mode. */
function pauseVoiceChat() {
  stopVoiceChat(STOPPED.paused);
  unpaused = ears()?.onEvent((event) => {
    if (event.type === "unpaused") void retryVoiceChat();
  });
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

/** Says a fixed line, in the voice used now. */
const sayAloud = (environmentId: EnvironmentId, text: string, listener: ReplyListener) =>
  streamed(async (onEvent, signal) => {
    const speech = useVoiceChat.getState().voice;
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
  }, listener);

function listen(talk: Talk, listening: VoiceChatListening): Session {
  const { target } = talk;
  const { environmentId, profileId, threadId } = target;
  const speaker = makeVoiceSpeaker(showVoiceLevel);
  const onState = (conversation: VoiceConversationState) => {
    const { conversation: previous, setup } = useVoiceChat.getState();
    const before = previous?.phase;
    // One voice at a time.
    if (
      conversation.phase !== before &&
      (conversation.phase === "hearing" || conversation.phase === "speaking")
    )
      readAloudController.stop();
    useVoiceChat.setState({
      conversation,
      setup:
        conversation.phase === "learning"
          ? "voice"
          : // They called him, so they know how it works.
            listening === "always" && conversation.phase === "listening"
            ? null
            : setup,
    });
  };
  const jobs = new Map<VoiceChatReplyInput["messageId"], ModelSelection>();
  const conversation = makeVoiceConversation(
    {
      ears: (input) => void ears()?.command(input),
      speaker: speaker.utter,
      say: (text, listener) => sayAloud(environmentId, text, listener),
      keepDraft: (text) => keepAsDraft(target, text),
      refusal: (text) => {
        if (!isReplyLimitReached()) return undefined;
        keepAsDraft(target, text);
        // oxlint-disable-next-line t3code/no-untranslated-copy -- spoken, and the voice speaks English
        return "That was the last reply for today. I put what you said in the chat, ready to send.";
      },
      reply: (input, listener) => {
        return streamed(async (onEvent, signal) => {
          const modelSelection = readVoiceModel(environmentId, profileId);
          // The model reads the chat, so what was said before must be in it.
          await talk.settling;
          if (signal.aborted) return;
          countReplyToday();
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
                  modelSelection,
                  speech: useVoiceChat.getState().voice,
                },
                onEvent: (event) => {
                  if (event.type === "working") jobs.set(input.messageId, modelSelection);
                  onEvent(event);
                },
              },
              { ...quiet, signal },
            ),
            "model-failed",
          );
        }, listener);
      },
      settle: (input) => {
        const job = jobs.get(input.messageId);
        jobs.delete(input.messageId);
        if (job && input.outcome === "heard") {
          // A tool run switches the live provider. Keep the next typed send on its own pick.
          const ref = scopeThreadRef(environmentId, threadId);
          const store = useComposerDraftStore.getState();
          const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
          if (
            thread &&
            !modelSelectionsEqual(job, thread.modelSelection) &&
            !store.getComposerDraft(ref)?.modelSelectionExplicit
          ) {
            store.setModelSelection(ref, thread.modelSelection, {
              explicit: true,
              replaceOptions: true,
            });
          }
        }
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
        const { reason, detail } = event;
        if (detail !== undefined) console.error("Voice mode stopped listening", detail);
        if (reason === "paused") pauseVoiceChat();
        else if (reason === "microphone-denied" || reason === "mac-sound-denied")
          breakOff(null, "access");
        else breakOff({ ...STOPPED[reason], detail });
      } else if (event.type !== "unpaused") {
        if (event.type === "learned" && latest !== undefined)
          latest = { ...latest, options: { ...latest.options, learn: false } };
        conversation.onEars(event);
      }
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

interface StartOptions extends ChatToOpen {
  /** Learns their voice anew. */
  readonly learn?: boolean;
  /** They were asked how he should sound and when he listens, so only what is missing is asked. */
  readonly basicsDone?: boolean;
}

/** Listens, or opens the setup at what is missing. */
async function goOn(own: symbol) {
  const inPlace = await ears()?.setup();
  // Read only now, since both can be changed while the setup is open.
  const { target, listening, voice } = useVoiceChat.getState();
  if (attempt !== own || target === null || inPlace === undefined) return;
  const { learn = false, basicsDone = false } = latest?.options ?? {};
  const setup = nextVoiceSetupStep(inPlace, { listening, learn, basicsDone });
  if (setup === "basics" || setup === "access") return useVoiceChat.setState({ setup });
  endSample?.();
  // The microphone has one owner.
  finishVoiceInput();
  if (talk !== undefined && talk.target.threadId !== target.threadId) closeTalk();
  useVoiceChat.setState({ status: "on", setup, voice });
  talk ??= {
    target,
    sessionId: randomUUID(),
    over: new AbortController(),
    settling: Promise.resolve(),
  };
  session = listen(talk, listening);
  setVoiceConversation(session.conversation);
  warmUp(talk);
  await ears()?.start({ mode: listening, learn: setup === "voice", locale: navigator.language });
}

/** Runs one way of starting, unless another overtakes it, and shows what went wrong. */
async function attemptTo(start: (own: symbol) => Promise<void>) {
  endSession();
  const own = Symbol();
  attempt = own;
  try {
    await start(own);
  } catch (cause) {
    const text = await explain(cause, msg("Voice mode could not start. Try again."));
    if (attempt === own) breakOff({ text, isError: true });
  }
}

/** Turns voice mode on with a bot, or with Praxis, who is made on first use. */
export const startVoiceChat = (wanted: VoiceChatBotRef | null = null, options: StartOptions = {}) =>
  attemptTo(async (own) => {
    latest = { bot: wanted, options };
    useVoiceChat.setState({ ...VOICE_CHAT_OFF, status: "opening" }, true);
    if ((await ears()?.supported()) !== true) {
      if (attempt === own) stopVoiceChat(STOPPED.unsupported);
      return;
    }
    await ensureClientSettingsHydrated();
    const target = await openChat(wanted ?? getClientSettings().voiceChat.bot, options);
    const voice = await readVoice(target.environmentId, target.profileId);
    if (attempt !== own) return;
    const { listening } = getClientSettings().voiceChat;
    useVoiceChat.setState({ target, listening, voice });
    await goOn(own);
  });

/** Goes to the next step of the setup, or tries the one it is at again. */
export const continueVoiceSetup = () =>
  attemptTo(async (own) => {
    if (latest !== undefined)
      latest = { ...latest, options: { ...latest.options, basicsDone: true } };
    useVoiceChat.setState({ status: "opening", ended: null, conversation: null });
    await goOn(own);
  });
/** Goes back to a step that was done. */
export function returnToVoiceSetup(setup: VoiceSetupStep) {
  endSession();
  useVoiceChat.setState({ status: "opening", ended: null, conversation: null, setup });
}
export const closeVoiceSetup = () => useVoiceChat.setState({ setup: null });

/** Turns it on again with the bot and chat of last time. */
export const retryVoiceChat = () => startVoiceChat(latest?.bot, latest?.options);

/** Starts over in the same chat, as after a change of how it listens. */
async function restart(options: { readonly learn?: boolean } = {}) {
  const { target } = useVoiceChat.getState();
  if (target !== null)
    await startVoiceChat(target, { ...options, basicsDone: true, threadId: target.threadId });
}
/** Learns the person's voice anew. */
export const relearnVoice = () =>
  useVoiceChat.getState().target === null
    ? startVoiceChat(null, { learn: true, basicsDone: true })
    : restart({ learn: true });
/** Deletes what was learned of it, which also turns voice mode off. */
export async function forgetVoice() {
  stopVoiceChat();
  await ears()?.forget();
}

export function setVoiceListening(listening: VoiceChatListening) {
  void updateVoiceChat((current) => ({ ...current, listening })).then(() => {
    if (session === undefined) useVoiceChat.setState({ listening });
    else void restart();
  });
}

export function setVoiceModel(selection: ModelSelection, profileId = readTarget()?.profileId) {
  if (profileId === undefined) return;
  void updateVoiceChat((current) => ({
    ...current,
    models: { ...current.models, [profileId]: selection },
  })).then(() => {
    const phase = useVoiceChat.getState().conversation?.phase;
    if (talk?.target.profileId === profileId && (phase === "listening" || phase === "waiting"))
      warmUp(talk);
  });
}

/** Spoken, and the voice speaks English. */
const SAMPLE = "This is how I sound now.";

/** Lets them hear the voice used now. */
export function playVoiceSample() {
  if (session !== undefined) return session.conversation.speak(SAMPLE);
  const target = readTarget();
  if (target === undefined) return;
  endSample?.();
  const speaker = makeVoiceSpeaker(showVoiceLevel);
  const own = () => {
    if (endSample === own) endSample = undefined;
    cancel();
    speaker.close();
  };
  endSample = own;
  const utterance = speaker.utter({ onSentence: () => undefined, onFinished: own });
  const cancel = sayAloud(target.environmentId, SAMPLE, {
    onEvent: (event) => {
      if (event.type === "audio") utterance.add(event);
      else if (event.type === "done") utterance.end();
    },
    onError: (problem) => {
      console.error("The voice could not be played", problem);
      own();
    },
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
  playVoiceSample();
}
const readTarget = () => useVoiceChat.getState().target ?? undefined;

// An edited copy of this module would talk over the one still running.
import.meta.hot?.dispose(() => stopVoiceChat());
