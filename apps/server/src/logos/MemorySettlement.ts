import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { isWorkMind } from "@t3tools/contracts/logosMemory";
import {
  messageAuthor,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as BotLearning from "./BotLearning.ts";
import * as BotMind from "./BotMind.ts";
import * as BotMindStore from "./BotMindStore.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";
import { mindOf } from "./LogosMemoryService.ts";
import { replyMatcher } from "./mindCue.ts";

/**
 * Run finalization calls this after the turn ends. The default does nothing, so composition tests
 * need no memory stack. A chat with a bot is queued for learning. Any other thread only stages
 * proposals. It never fails finalization.
 */
export class MemorySettlement extends Context.Reference<{
  readonly settleTurn: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) => Effect.Effect<void>;
}>("t3/logos/MemorySettlement", {
  defaultValue: () => ({ settleTurn: () => Effect.void }),
}) {}

/** An entry is not pointed out again in the same chat for this long. */
const CUE_AGAIN_AFTER_HOURS = 12;

export const layer = Layer.effect(
  MemorySettlement,
  Effect.gen(function* () {
    const memory = yield* LogosMemoryService.LogosMemoryService;
    const store = yield* BotMindStore.BotMindStore;
    const agentProfiles = yield* AgentProfileService.AgentProfileService;
    const projections = yield* ProjectionStore.ProjectionStoreV2;

    const pointOut = Effect.fn("MemorySettlement.pointOut")(function* (
      profileId: AgentProfileId,
      runId: RunId,
      thread: OrchestrationV2AppThread,
      messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
    ) {
      const saidBy = (role: "user" | "assistant") =>
        messages.filter((message) => message.role === role);
      const textOf = (role: "user" | "assistant") =>
        saidBy(role)
          .map((message) => message.text)
          .join("\n");
      const asked = textOf("user");
      const reply = textOf("assistant");
      if (reply === "") return;
      const withPerson = BotMind.isWithPerson(thread, saidBy("user"));
      const showsInReply = replyMatcher(asked, reply);
      const drawnOn = (yield* memory.minds([profileId])).filter(
        (record) =>
          mindOf(record).part !== "how" &&
          (withPerson || isWorkMind(record, thread.projectId)) &&
          showsInReply(record.text),
      );
      if (drawnOn.length === 0) return;
      const recently = DateTime.subtract(yield* DateTime.now, { hours: CUE_AGAIN_AFTER_HOURS });
      const shown = yield* memory.shownIn(drawnOn.map((record) => record.id));
      yield* memory.markShown({
        profileId,
        threadId: thread.id,
        turnId: runId,
        memoryIds: drawnOn.flatMap(({ id }) =>
          (shown.get(id) ?? []).some(
            (use) => use.threadId === thread.id && DateTime.isGreaterThan(use.at, recently),
          )
            ? []
            : [id],
        ),
      });
    });

    return MemorySettlement.of({
      settleTurn: Effect.fn("MemorySettlement.settleTurn")(
        function* ({ threadId, runId }) {
          const { thread, messages: read } = yield* projections.getThreadRecords(
            threadId,
            ["messages"],
            { messageRunIds: [runId] },
          );
          const messages = read.filter((message) => message.runId === runId);
          if (messages.length === 0) return;
          if (thread.agentProfile === undefined) {
            yield* memory.proposeFromTurn({
              threadId,
              turnId: runId,
              projectId: thread.projectId,
              messages: messages.map((message) => ({
                id: message.id,
                author: messageAuthor(message),
                text: message.text,
              })),
            });
            return;
          }
          const profile = yield* agentProfiles.get(thread.agentProfile.profileId);
          yield* BotLearning.learnLater(store, { profile, threadId, messages });
          yield* pointOut(profile.id, runId, thread, messages);
        },
        (effect, input) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Memory could not take in the settled turn", { ...input, cause }),
            ),
          ),
      ),
    });
  }),
);
