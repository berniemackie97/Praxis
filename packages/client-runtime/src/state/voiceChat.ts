import {
  type AgentProfile,
  type AgentProfileId,
  type AgentProfilesMeetInput,
  type AgentProfileSummary,
  newBotChatThreadId,
} from "@t3tools/contracts/agentProfile";
import {
  CommandId,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { PRAXIS_BOT } from "@t3tools/contracts/praxisBot";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  narrowRuntimeMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { VoiceChatStartError } from "../voice-chat/voiceProblems.ts";
import type { createBotChatAtoms } from "./botChats.ts";
import type { EnvironmentProject } from "./models.ts";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  createEnvironmentStreamCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "./runtime.ts";

/** The requests behind a spoken conversation. Interrupting `reply` or `say` ends it on the server. */
export function createVoiceChatCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    open: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:voice-chat:open",
      tag: WS_METHODS.voiceChatOpen,
    }),
    settle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:voice-chat:settle",
      tag: WS_METHODS.voiceChatSettle,
    }),
    close: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:voice-chat:close",
      tag: WS_METHODS.voiceChatClose,
    }),
    startChat: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:voice-chat:start-chat",
      tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
    }),
    reply: createEnvironmentStreamCommand(runtime, {
      label: "environment-data:voice-chat:reply",
      tag: WS_METHODS.voiceChatReply,
    }),
    say: createEnvironmentStreamCommand(runtime, {
      label: "environment-data:voice-chat:say",
      tag: WS_METHODS.voiceChatSay,
    }),
  };
}
export type VoiceChatCommands = ReturnType<typeof createVoiceChatCommands>;

/** The bot voice mode talks to: the one asked for while it exists, else Praxis by name. */
export function voiceBotAmong(
  profiles: ReadonlyArray<AgentProfileSummary>,
  profileId: AgentProfileId | null,
): AgentProfileSummary | undefined {
  const live = profiles.filter((profile) => profile.archivedAt == null && profile.depth === 0);
  return (
    live.find((profile) => profile.id === profileId) ??
    live.find((profile) => profile.name.toLowerCase() === PRAXIS_BOT.name.toLowerCase())
  );
}

export interface VoiceChatDraft {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** What was picked in it. */
  readonly modelSelection?: ModelSelection | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
}

type Command<Input, Output> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  Output,
  unknown
>;

/**
 * Finds the direct chat a spoken conversation belongs to. Praxis is made on first use, and a bot
 * nobody has written to yet gets its chat here. Throws what went wrong.
 */
export async function openVoiceBotChat(
  registry: AtomRegistry.AtomRegistry,
  commands: {
    readonly meet: Command<AgentProfilesMeetInput, AgentProfile>;
    readonly openScratch: Command<{}, Pick<EnvironmentProject, "id">>;
    readonly startChat: VoiceChatCommands["startChat"];
    readonly botChats: Pick<ReturnType<typeof createBotChatAtoms>, "resolve">;
  },
  input: {
    readonly environmentId: EnvironmentId;
    readonly profileId: AgentProfileId | null;
    readonly profiles: ReadonlyArray<AgentProfileSummary>;
    /** The unsent chat on screen, so that one is started instead of another. */
    readonly draft?: VoiceChatDraft | undefined;
    /** What a new chat in this project works with when nothing else was picked. */
    readonly newChatDefaults: (projectId: ProjectId) => {
      readonly modelSelection: ModelSelection;
      readonly runtimeMode: RuntimeMode;
    };
    readonly uniqueId: () => string;
  },
): Promise<{ readonly profileId: AgentProfileId; readonly threadId: ThreadId }> {
  const { environmentId } = input;
  const run = async <W, A>(command: AtomCommand<W, A, unknown>, value: W): Promise<A> => {
    const result = await runAtomCommand(registry, command, value, { reportFailure: false });
    if (result._tag === "Success") return result.value;
    throw squashAtomCommandFailure(result);
  };
  const bot =
    voiceBotAmong(input.profiles, input.profileId) ??
    (await run(commands.meet, { environmentId, input: PRAXIS_BOT }));
  const projectId =
    input.draft?.projectId ??
    bot.projectIds[0] ??
    (await run(commands.openScratch, { environmentId, input: {} })).id;
  const chat = await commands.botChats.resolve(registry, {
    environmentId,
    projectId,
    profileId: bot.id,
  });
  if (chat.status === "found") return { profileId: bot.id, threadId: chat.threadId };
  if (chat.status === "unavailable") throw new VoiceChatStartError({ reason: "chat-unavailable" });
  const defaults = input.newChatDefaults(projectId);
  const started = await run(commands.startChat, {
    environmentId,
    input: {
      commandId: CommandId.make(input.uniqueId()),
      creationSource: "web" as const,
      threadId: input.draft?.threadId ?? newBotChatThreadId(input.uniqueId()),
      projectId,
      title: bot.name,
      modelSelection: input.draft?.modelSelection ?? bot.modelPreference ?? defaults.modelSelection,
      runtimeMode: narrowRuntimeMode(
        input.draft?.runtimeMode ?? defaults.runtimeMode,
        bot.runtimeModeCeiling,
      ),
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      workspaceStrategy: { type: "root" as const },
      agentProfileId: bot.id,
    },
  });
  return { profileId: bot.id, threadId: started.threadId };
}
