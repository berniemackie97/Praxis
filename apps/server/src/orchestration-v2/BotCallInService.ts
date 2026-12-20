import {
  AgentProfileArchivedError,
  AgentProfileNotFoundError,
  AgentProfileStoreError,
  type AgentAuthority,
  BotCallInDeniedError,
  BotCallInFailedError,
  type BotCallInInput,
  BotCallInNoTurnError,
  type BotCallInResult,
  BotCallInTurnEndedError,
  CommandId,
  OWNER_AGENT_SPAWN_POLICY,
  agentSpawnRefusal,
  narrowRuntimeMode,
  stripBotMentions,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

/**
 * Calls a bot mentioned in a composer message into that message's thread as an ordinary
 * app-owned delegated task, so its answer returns through the existing subagent delivery and
 * presentation. The profile is resolved under the thread's own authority (runtime mode, spawn
 * policy, model pin, tool access), and an archived one is refused before anything is dispatched.
 */
export class BotCallInService extends Context.Service<
  BotCallInService,
  {
    readonly callIn: (
      input: BotCallInInput,
    ) => Effect.Effect<
      BotCallInResult,
      | BotCallInNoTurnError
      | BotCallInTurnEndedError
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
      const readThread = (filter: Parameters<typeof threads.getThreadRecords>[2]) =>
        threads.getThreadRecords(input.threadId, ["runs", "messages"], filter).pipe(
          Effect.mapError(
            (cause) =>
              new BotCallInFailedError({
                profileId: input.profileId,
                detail: `Could not read thread ${input.threadId}.`,
                cause,
              }),
          ),
        );
      const records = yield* readThread({
        runForMessageId: input.messageId,
        messageIds: [input.messageId],
        messageRoles: ["user"],
      });
      const { thread } = records;
      const message = records.messages.find((candidate) => candidate.id === input.messageId);
      let parentRun = records.runs.find((run) => run.userMessageId === input.messageId);
      if (parentRun === undefined && message !== undefined) {
        // A steer joins an existing run, which the message-id filter leaves out.
        const { runs } = yield* readThread(undefined);
        parentRun = ThreadManagementService.latestActiveRun({ runs });
      }
      if (parentRun === undefined || parentRun.rootNodeId === null) {
        return yield* new BotCallInNoTurnError({
          threadId: input.threadId,
          messageId: input.messageId,
        });
      }
      if (parentRun.status !== "queued" && !ThreadManagementService.isActiveRun(parentRun)) {
        return yield* new BotCallInTurnEndedError({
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
        ...(parentBinding?.toolAccess === undefined
          ? {}
          : { toolAccess: parentBinding.toolAccess }),
      };
      const refusal = agentSpawnRefusal(authority.spawnPolicy);
      if (refusal !== null) {
        return yield* new BotCallInDeniedError({
          profileId: input.profileId,
          reason: "spawn-policy",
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
          reason: "no-profile",
          detail: `Agent profile ${input.profileId} could not be resolved.`,
        });
      }

      const prompt = stripBotMentions(message?.text ?? "");
      const result = yield* threads
        .dispatch({
          type: "delegated_task.request",
          createdBy: "user",
          creationSource: "web",
          // One task per message and bot: a retried call replays its receipt.
          commandId: CommandId.make(
            `command:bot-call-in:${input.threadId}:${input.messageId}:${input.profileId}`,
          ),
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
          Effect.mapError(
            (cause) =>
              new BotCallInFailedError({
                profileId: input.profileId,
                detail: `Could not call ${binding.name} in: ${cause.message}`,
              }),
          ),
        );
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
        return yield* new BotCallInFailedError({
          profileId: input.profileId,
          detail: `${binding.name} was called in without a task.`,
        });
      }
      return {
        taskId: taskEvent.event.payload.id,
        childThreadId: taskEvent.event.payload.childThreadId,
      };
    }),
  });
});

export const layer = Layer.effect(BotCallInService, make);
