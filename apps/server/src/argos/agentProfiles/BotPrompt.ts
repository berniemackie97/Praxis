import {
  type AgentProfileBinding,
  type AgentProfileId,
  agentProfilePromptBlock,
  botHelloMessageId,
  isAgentProfileEligibleInProject,
  isBotChatThreadId,
} from "@t3tools/contracts/agentProfile";
import {
  botMindChangesBlock,
  botMindPromptBlock,
  botRulesPromptBlock,
  botSkillsPromptBlock,
} from "@t3tools/contracts/botMind";
import {
  isDelegatedAppThread,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2SenderBot,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isSpokenMessageId } from "@t3tools/contracts/voiceChat";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as BotMind from "../../logos/BotMind.ts";
import * as BotMindStore from "../../logos/BotMindStore.ts";
import { checkInBlock, comingCheckIns } from "../../scheduledTasks/checkIns.ts";
import * as BotTeamWork from "../../orchestration-v2/BotTeamWork.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as AgentProfileService from "./AgentProfileService.ts";
import { spokenPromptBlock } from "../../voiceChat/voicePrompt.ts";
import { botPlace } from "./botManagement.ts";

const SPOKEN_MESSAGES = 30;

type BotThread = Pick<
  OrchestrationV2AppThread,
  "id" | "projectId" | "lineage" | "delegatedFrom" | "agentProfile" | "workflowRun"
>;

export interface BotSession {
  readonly providerThreadId: ProviderThreadId;
  readonly nativeId: string | null | undefined;
}

export interface BotMessageContext {
  /** Empty when the session already has it. */
  readonly identity: string;
  /** Goes right above the message. */
  readonly beside: string;
  /** Records what the session was given, once it has accepted the message. */
  readonly delivered: (session: BotSession) => Effect.Effect<void>;
}

export const NOTHING: BotMessageContext = {
  identity: "",
  beside: "",
  delivered: () => Effect.void,
};

/**
 * The default knows only the thread's binding, so layers without the bot services still work. A
 * failed read sends the message with less context instead of failing it.
 */
export class BotPrompt extends Context.Reference<{
  readonly forMessage: (input: {
    readonly thread: BotThread;
    readonly message: OrchestrationV2ConversationMessage;
    readonly session: BotSession;
    /** The session is new, or a compaction dropped the introduction. */
    readonly introduce: boolean;
  }) => Effect.Effect<BotMessageContext>;
  readonly holdsForgotten: (thread: BotThread, session: BotSession) => Effect.Effect<boolean>;
  readonly senderOf: (
    thread: BotThread,
    message: Pick<OrchestrationV2ConversationMessage, "senderThreadId">,
  ) => Effect.Effect<OrchestrationV2SenderBot | undefined>;
}>("t3/argos/agentProfiles/BotPrompt", {
  defaultValue: () => ({
    forMessage: ({ thread, introduce }) =>
      Effect.succeed(
        thread.agentProfile === undefined || !introduce
          ? NOTHING
          : {
              ...NOTHING,
              identity: agentProfilePromptBlock(thread.agentProfile, {
                place: null,
                worksForBot: isDelegatedAppThread(thread),
              }),
            },
      ),
    holdsForgotten: () => Effect.succeed(false),
    senderOf: () => Effect.undefined,
  }),
}) {}

export const layer = Layer.effect(
  BotPrompt,
  Effect.gen(function* () {
    const agentProfiles = yield* AgentProfileService.AgentProfileService;
    const botMind = yield* BotMind.BotMind;
    const store = yield* BotMindStore.BotMindStore;
    const sql = yield* SqlClient.SqlClient;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const teamWork = yield* BotTeamWork.BotTeamWork;

    const helloIn = Effect.fn("BotPrompt.helloIn")(
      function* (threadId: ThreadId) {
        const messageIds = [botHelloMessageId(threadId)];
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          messageIds,
        });
        return messages.find(({ id }) => id === messageIds[0])?.text;
      },
      Effect.orElseSucceed(() => undefined),
    );

    const spokenBefore = Effect.fn("BotPrompt.spokenBefore")(
      function* (threadId: ThreadId, message: OrchestrationV2ConversationMessage) {
        if (!isBotChatThreadId(threadId)) return "";
        const { messages } = yield* projections.getThreadRecords(threadId, ["messages"], {
          recentMessageLimit: SPOKEN_MESSAGES,
        });
        const earlier = messages.filter(({ id }) => id !== message.id);
        // An answer can land after talk its agent never heard, so only what the agent was given counts.
        const lastTurn = earlier.findLastIndex(
          ({ role, runId }) => role === "user" && runId !== null,
        );
        return spokenPromptBlock({
          lines: earlier
            .slice(lastTurn + 1)
            .filter(({ id }) => isSpokenMessageId(id))
            .map(({ role, text }) => ({ who: role === "assistant" ? "you" : "person", text })),
          heard: isSpokenMessageId(message.id),
        });
      },
      Effect.tapCause((cause) =>
        Effect.logWarning("What was said out loud could not be read", { cause }),
      ),
      Effect.orElseSucceed(() => ""),
    );

    const placeOf = Effect.fn("BotPrompt.placeOf")(
      function* (binding: AgentProfileBinding, thread: BotThread) {
        const profiles = yield* agentProfiles.list({ includeArchived: false });
        const { groups } = yield* agentProfiles.organization;
        return botPlace(
          binding,
          profiles.filter((profile) => isAgentProfileEligibleInProject(profile, thread.projectId)),
          groups,
        );
      },
      (effect, binding) =>
        effect.pipe(
          Effect.catchTags({
            AgentProfileStoreError: (cause) =>
              Effect.logWarning("A bot's teams could not be read; it starts without its place", {
                profileId: binding.profileId,
                cause,
              }).pipe(Effect.as(null)),
          }),
        ),
    );

    const givenTo = Effect.fn("BotPrompt.givenTo")(
      function* ({ providerThreadId, nativeId }: BotSession, introduce: boolean) {
        const given = nativeId == null ? undefined : yield* store.given(providerThreadId, nativeId);
        // Saved before the session had an id. A new session has none of it.
        return given ?? (introduce ? undefined : yield* store.given(providerThreadId, ""));
      },
      Effect.tapCause((cause) =>
        Effect.logWarning("What a bot's session was told could not be read", { cause }),
      ),
      Effect.orElseSucceed(() => undefined),
    );

    const mindFor = Effect.fn("BotPrompt.mindFor")(
      function* (
        profileId: AgentProfileId,
        thread: BotThread,
        message: OrchestrationV2ConversationMessage,
      ) {
        const withPerson = BotMind.isWithPerson(thread, [message]);
        const limitsMatched =
          !withPerson &&
          (yield* store
            .limitsMatched(thread.id, message.senderThreadId)
            .pipe(Effect.orElseSucceed(() => false)));
        return yield* botMind.carried({
          profileId,
          projectId: thread.projectId,
          withPerson,
          limitsMatched,
        });
      },
      (effect, profileId) =>
        effect.pipe(
          Effect.catchTags({
            BotMindError: (cause) =>
              Effect.logWarning("A bot's mind could not be read; the message goes without it", {
                profileId,
                cause,
              }).pipe(Effect.as(undefined)),
          }),
        ),
    );

    return {
      forMessage: Effect.fn("BotPrompt.forMessage")(function* (input) {
        const { thread, session, introduce } = input;
        const binding = thread.agentProfile;
        if (binding === undefined) return NOTHING;
        const mind = yield* mindFor(binding.profileId, thread, input.message);
        const team = yield* teamWork.status(binding.profileId, thread.id).pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning("A bot's team could not be read; the message goes without it", {
              profileId: binding.profileId,
              cause,
            }),
          ),
          Effect.orElseSucceed(() => ""),
        );
        const checkIns = BotMind.isWithPerson(thread, [input.message])
          ? yield* comingCheckIns(binding.profileId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.tapCause((cause) =>
                Effect.logWarning("A bot's check-ins could not be read", { cause }),
              ),
              Effect.orElseSucceed(() => []),
            )
          : [];
        const today = BotMind.localDay(yield* DateTime.now);
        const given = yield* givenTo(session, introduce);
        const active = mind?.active ?? [];
        const learned = active.filter(({ id, revision }) => given?.entries[id] !== revision);
        const over = (mind?.over ?? []).filter(({ id }) => given?.entries[id] !== undefined);
        const changes =
          introduce || mind === undefined
            ? ""
            : botMindChangesBlock({
                learned,
                over: over.map(({ text }) => text),
                today: given === undefined || given.day === today.day ? undefined : today.spoken,
              });
        const identity = introduce
          ? agentProfilePromptBlock(binding, {
              place: yield* placeOf(binding, thread),
              worksForBot: isDelegatedAppThread(thread),
              hello: yield* helloIn(thread.id),
              memory: botMindPromptBlock({
                entries: active,
                more: mind?.more ?? false,
                today: today.spoken,
              }),
            })
          : "";
        return {
          identity,
          beside: [
            changes,
            team,
            checkInBlock(checkIns, DateTime.zoneMakeLocal()),
            botSkillsPromptBlock(mind?.skills ?? []),
            botRulesPromptBlock(mind?.rules ?? []),
            yield* spokenBefore(thread.id, input.message),
          ]
            .filter((part) => part !== "")
            .join("\n\n"),
          delivered:
            mind === undefined
              ? NOTHING.delivered
              : (taken) => {
                  const before = Object.entries(given?.entries ?? {});
                  // A compaction may have dropped them, so they are told again when they next apply.
                  const entries = Object.fromEntries(
                    introduce ? before.map(([id]) => [id, 0]) : before,
                  );
                  for (const { id } of over) delete entries[id];
                  for (const { id, revision } of [...active, ...mind.rules]) entries[id] = revision;
                  return store
                    .saveGiven(taken.providerThreadId, taken.nativeId ?? "", {
                      entries,
                      day: today.day,
                    })
                    .pipe(
                      Effect.catchCause((cause) =>
                        Effect.logWarning("What a bot's session was told could not be saved", {
                          cause,
                        }),
                      ),
                    );
                },
        };
      }),

      holdsForgotten: Effect.fn("BotPrompt.holdsForgotten")(function* (thread, session) {
        if (thread.agentProfile === undefined) return false;
        const given = yield* givenTo(session, false);
        if (given === undefined) return false;
        return yield* botMind
          .anyForgotten(Object.keys(given.entries))
          .pipe(Effect.orElseSucceed(() => false));
      }),

      senderOf: Effect.fn("BotPrompt.senderOf")(
        function* (thread, message) {
          if (message.senderThreadId === undefined) return undefined;
          const sending = (yield* projections.getThreadRecords(message.senderThreadId, [])).thread
            .agentProfile;
          if (sending === undefined) return undefined;
          const reader = thread.agentProfile?.profileId;
          if (reader === undefined) return { name: sending.name };
          if (reader === sending.profileId) return { name: sending.name, standing: "yourself" };
          const circle = yield* botMind.circle(reader);
          const standing = circle.leads.has(sending.profileId)
            ? "above you"
            : circle.led.has(sending.profileId)
              ? "below you"
              : circle.equals.includes(sending.profileId)
                ? "your equal"
                : "not in your team";
          return {
            name: circle.names.get(sending.profileId) ?? sending.name,
            standing,
          };
        },
        Effect.orElseSucceed(() => undefined),
      ),
    };
  }),
);
