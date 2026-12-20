import {
  AgentProfileArchivedError,
  AgentProfileId,
  AgentProfileNotFoundError,
  AgentProfileStoreError,
  type AgentAuthority,
  CommandId,
  MessageId,
  NodeId,
  OWNER_AGENT_SPAWN_POLICY,
  ThreadId,
  agentSpawnRefusal,
  narrowRuntimeMode,
  stripBotMentions,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/** The thread can no longer take this bot: its message is gone or its turn is over. */
export class BotCallInNoTurnError extends Schema.TaggedError<BotCallInNoTurnError>()(
  "BotCallInNoTurnError",
  { threadId: ThreadId, messageId: MessageId },
) {
  override get message(): string {
    return `Message ${this.messageId} has no running turn on thread ${this.threadId} to call a bot into.`;
  }
}

export class BotCallInDeniedError extends Schema.TaggedError<BotCallInDeniedError>()(
  "BotCallInDeniedError",
  { profileId: AgentProfileId, detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export class BotCallInFailedError extends Schema.TaggedError<BotCallInFailedError>()(
  "BotCallInFailedError",
  { threadId: ThreadId, profileId: AgentProfileId, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not call bot ${this.profileId} into thread ${this.threadId}.`;
  }
}

interface BotCallInInput {
  readonly threadId: ThreadId;
  /** The user message whose turn the bot is called into. */
  readonly messageId: MessageId;
  readonly profileId: AgentProfileId;
}

interface BotCallInResult {
  readonly taskId: NodeId;
  readonly childThreadId: ThreadId;
}

/**
 * Calls a bot into the thread of the message that mentions it, as an ordinary delegated task
 * resolved under the thread's own authority. The effect worker runs it from the message's own
 * commit, so a retry must find nothing left to do.
 */
export class BotCallInService extends Context.Service<
  BotCallInService,
  {
    /** Null when an earlier attempt already called this bot in for the message. */
    readonly callIn: (
      input: BotCallInInput,
    ) => Effect.Effect<
      BotCallInResult | null,
      | BotCallInNoTurnError
      | BotCallInDeniedError
      | BotCallInFailedError
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileStoreError
    >;
  }
>()("t3/orchestration-v2/BotCallInService") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const profiles = yield* AgentProfileService.AgentProfileService;

  return BotCallInService.of({
    callIn: Effect.fn("BotCallInService.callIn")(function* (input: BotCallInInput) {
      // One task per message and bot.
      const commandId = CommandId.make(
        `command:bot-call-in:${input.threadId}:${input.messageId}:${input.profileId}`,
      );
      if (yield* threads.hasReceipt(commandId)) return null;
      const failed = (cause: unknown) =>
        new BotCallInFailedError({
          threadId: input.threadId,
          profileId: input.profileId,
          cause,
        });
      const records = yield* threads
        .getThreadRecords(input.threadId, ["runs", "messages"], {
          runForMessageId: input.messageId,
          messageIds: [input.messageId],
          messageRoles: ["user"],
        })
        .pipe(Effect.mapError(failed));
      const { thread } = records;
      const message = records.messages.find((candidate) => candidate.id === input.messageId);
      let parentRun = records.runs.find((run) => run.userMessageId === input.messageId);
      if (parentRun === undefined && message !== undefined) {
        // A steer joins an existing run, which the message-id filter leaves out.
        const { runs } = yield* threads
          .getThreadRecords(input.threadId, ["runs"], {
            runStatuses: ThreadManagementService.ACTIVE_RUN_STATUSES,
          })
          .pipe(Effect.mapError(failed));
        parentRun = ThreadManagementService.latestActiveRun({ runs });
      }
      if (
        parentRun === undefined ||
        parentRun.rootNodeId === null ||
        (parentRun.status !== "queued" && !ThreadManagementService.isActiveRun(parentRun))
      ) {
        return yield* new BotCallInNoTurnError({
          threadId: input.threadId,
          messageId: input.messageId,
        });
      }

      const parentBinding = thread.agentProfile;
      const authority: AgentAuthority = {
        runtimeMode: thread.runtimeMode,
        spawnPolicy: parentBinding?.spawnPolicy ?? OWNER_AGENT_SPAWN_POLICY,
        ...(parentBinding?.modelPreference === undefined
          ? {}
          : { modelPreference: parentBinding.modelPreference }),
      };
      const refusal = agentSpawnRefusal(authority.spawnPolicy);
      if (refusal !== null) {
        return yield* new BotCallInDeniedError({
          profileId: input.profileId,
          detail: refusal,
        });
      }
      // Reads the profile by id and narrows every authority dimension against the thread.
      const resolved = yield* profiles.resolve({
        parent: authority,
        profileId: input.profileId,
      });
      const binding = resolved.binding;
      if (binding === null) {
        return yield* new BotCallInDeniedError({
          profileId: input.profileId,
          detail: `Agent profile ${input.profileId} could not be resolved.`,
        });
      }

      const prompt = stripBotMentions(message?.text ?? "");
      const result = yield* threads
        .dispatch({
          type: "delegated_task.request",
          createdBy: "user",
          creationSource: "web",
          commandId,
          parentThreadId: input.threadId,
          parentRunId: parentRun.id,
          parentNodeId: parentRun.rootNodeId,
          // The child also receives this thread's context, so a bare mention still has a brief.
          task: prompt.length > 0 ? prompt : `@${binding.name}`,
          // The subagent row and the wake message are attributed to the bot by name.
          title: binding.name,
          modelSelection: binding.modelPreference ?? thread.modelSelection,
          runtimeMode: narrowRuntimeMode(thread.runtimeMode, binding.runtimeModeCeiling),
          interactionMode: thread.interactionMode,
          agentProfile: binding,
          // The answer must reach the thread even when the mentioned message's turn is over.
          completionWake: "always",
        })
        .pipe(Effect.mapError(failed));
      const taskEvent = result.storedEvents.find(
        (stored) =>
          stored.event.type === "subagent.updated" &&
          stored.event.payload.origin === "app_owned" &&
          stored.event.payload.childThreadId !== null,
      );
      if (
        taskEvent?.event.type !== "subagent.updated" ||
        taskEvent.event.payload.childThreadId === null
      ) {
        return yield* failed("The delegated task was not recorded.");
      }
      return {
        taskId: taskEvent.event.payload.id,
        childThreadId: taskEvent.event.payload.childThreadId,
      };
    }),
  });
});

export const layer = Layer.effect(BotCallInService, make);
