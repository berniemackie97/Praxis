import {
  AgentProfileArchivedError,
  AgentProfileId,
  AgentProfileNotFoundError,
  AgentProfileStoreError,
  type AgentAuthority,
  type OrchestrationV2ConversationMessage,
  CommandId,
  MessageId,
  NodeId,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  OWNER_AGENT_SPAWN_POLICY,
  ThreadId,
  agentSpawnRefusal,
  narrowRuntimeMode,
  stripBotMentions,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as EventSink from "./EventSink.ts";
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

/**
 * Whether the owner wrote the mention. The server stamps `createdBy`; anything relayed, scheduled
 * or written by a guest, and any message that cannot be read, keeps the thread's model pin.
 */
const isOwnerMention = (message: OrchestrationV2ConversationMessage | undefined): boolean =>
  message !== undefined &&
  message.role === "user" &&
  message.createdBy === "user" &&
  message.senderThreadId === undefined &&
  message.linkedSender === undefined &&
  message.scheduledTaskId === undefined &&
  message.context?.guest === undefined;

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
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;

  /**
   * The bot disappeared between the send's check and this effect, or its provider is off. Trying
   * again cannot help, so the caller gets a typed notice in its thread instead of a silent log line.
   */
  const announceSkipped = Effect.fn("BotCallInService.announceSkipped")(function* (input: {
    readonly threadId: ThreadId;
    readonly run: {
      readonly id: RunId;
      readonly rootNodeId: NodeId | null;
      readonly providerInstanceId: ProviderInstanceId;
      readonly providerThreadId: ProviderThreadId | null;
    };
    readonly messageId: MessageId;
    readonly profileId: AgentProfileId;
    readonly reason: "archived" | "not-found" | "project-scope" | "provider-disabled";
    readonly message: string;
  }) {
    const now = yield* DateTime.now;
    const signal = `bot-call-in-${input.reason}:${input.profileId}:${input.messageId}`;
    // The call-in is already skipped; a notice that cannot be written must not fail the effect.
    yield* Effect.gen(function* () {
      yield* eventSink.write({
        events: [
          {
            id: yield* ids.allocate.event({
              threadId: input.threadId,
              commandId: CommandId.make(`command:bot-call-in-notice:${signal}`),
            }),
            type: "turn-item.updated",
            threadId: input.threadId,
            runId: input.run.id,
            ...(input.run.rootNodeId === null ? {} : { nodeId: input.run.rootNodeId }),
            providerInstanceId: input.run.providerInstanceId,
            occurredAt: now,
            payload: {
              id: ids.derive.runSignalTurnItem({ runId: input.run.id, signal }),
              threadId: input.threadId,
              runId: input.run.id,
              nodeId: input.run.rootNodeId,
              providerThreadId: input.run.providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              // EventSink allocates the real position.
              ordinal: 0,
              status: "completed",
              title: "Bot not called in",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "system_notice",
              message: input.message,
            },
          },
        ],
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to record a skipped bot call-in", {
          threadId: input.threadId,
          profileId: input.profileId,
          cause,
        }),
      ),
    );
    return null;
  });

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
      const modelPin = parentBinding?.modelPreference;
      // The pin limits what an agent may pick. The owner naming a bot picks that bot's own model.
      const ownerMention = isOwnerMention(message);
      const authority: AgentAuthority = {
        runtimeMode: thread.runtimeMode,
        spawnPolicy: parentBinding?.spawnPolicy ?? OWNER_AGENT_SPAWN_POLICY,
        ...(modelPin === undefined || ownerMention ? {} : { modelPreference: modelPin }),
        ...(parentBinding?.toolAccess === undefined
          ? {}
          : { toolAccess: parentBinding.toolAccess }),
      };
      const refusal = agentSpawnRefusal(authority.spawnPolicy);
      if (refusal !== null) {
        return yield* new BotCallInDeniedError({
          profileId: input.profileId,
          detail: refusal,
        });
      }
      // Reads the profile by id and narrows every authority dimension against the thread.
      // A bot archived or deleted since the send gets a notice in the thread: retrying cannot
      // bring it back, and the person who mentioned it should not be left guessing.
      const resolved = yield* profiles
        .resolve({
          parent: authority,
          parentProfileId: parentBinding?.profileId,
          profileId: input.profileId,
          projectId: thread.projectId,
        })
        .pipe(
          Effect.catchTags({
            AgentProfileSpawnDeniedError: (error) =>
              error.reason === "project-scope"
                ? announceSkipped({
                    threadId: input.threadId,
                    run: parentRun,
                    messageId: input.messageId,
                    profileId: input.profileId,
                    reason: "project-scope",
                    message: error.message,
                  })
                : Effect.fail(
                    new BotCallInDeniedError({ profileId: input.profileId, detail: error.message }),
                  ),
            AgentProfileArchivedError: () =>
              announceSkipped({
                threadId: input.threadId,
                run: parentRun,
                messageId: input.messageId,
                profileId: input.profileId,
                reason: "archived",
                message: `Bot ${input.profileId} was archived before it could be called in. Unarchive it and mention it again.`,
              }),
            AgentProfileNotFoundError: () =>
              announceSkipped({
                threadId: input.threadId,
                run: parentRun,
                messageId: input.messageId,
                profileId: input.profileId,
                reason: "not-found",
                message: `Bot ${input.profileId} no longer exists, so it could not be called in.`,
              }),
          }),
        );
      if (resolved === null) return null;
      if (resolved.binding === null) {
        return yield* new BotCallInDeniedError({
          profileId: input.profileId,
          detail: `Bot ${input.profileId} could not be resolved.`,
        });
      }

      // A bot called from a pinned thread stays pinned to the model it runs, so its own helpers
      // cannot pick another.
      const binding =
        modelPin !== undefined && resolved.binding.modelPreference === undefined
          ? { ...resolved.binding, modelPreference: thread.modelSelection }
          : resolved.binding;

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
        .pipe(
          // Only this refusal is the owner's to fix. Any other failure stays one, and is retried.
          Effect.catchTags({
            ThreadManagementProviderInstanceDisabledError: (error) =>
              announceSkipped({
                threadId: input.threadId,
                run: parentRun,
                messageId: input.messageId,
                profileId: input.profileId,
                reason: "provider-disabled",
                message: `${binding.name} was not called in because the provider "${error.instanceId}" is off or no longer set up for this project. Turn it on or choose another model for the bot, then mention it again.`,
              }),
          }),
          Effect.mapError(failed),
        );
      if (result === null) return null;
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
