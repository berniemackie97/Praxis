import { messageAuthor, type RunId, type ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";

/**
 * The seam between a finished run and propose-only extraction. Run finalization calls it after
 * the turn ends, with a no-op default so composition tests need no memory stack. The real layer
 * reads the settled turn's messages and stages proposals; it never accepts one and never fails
 * finalization.
 */
export class MemorySettlement extends Context.Reference<{
  readonly settleTurn: (input: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) => Effect.Effect<void>;
}>("t3/logos/MemorySettlement", {
  defaultValue: () => ({ settleTurn: () => Effect.void }),
}) {}

export const layer = Layer.effect(
  MemorySettlement,
  Effect.gen(function* () {
    const memory = yield* LogosMemoryService.LogosMemoryService;
    const projections = yield* ProjectionStore.ProjectionStoreV2;

    const settleTurn: (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
    }) => Effect.Effect<void> = Effect.fn("MemorySettlement.settleTurn")(function* (input) {
      const { threadId, runId } = input;
      const records = yield* projections
        .getThreadRecords(threadId, ["messages"], { messageRunIds: [runId] })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Memory extraction could not read the settled turn", {
              threadId,
              runId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        );
      if (records === null) return;
      const messages = records.messages
        .filter((message) => message.runId === runId)
        .map((message) => ({ id: message.id, author: messageAuthor(message), text: message.text }));
      if (messages.length === 0) return;
      yield* memory
        .proposeFromTurn({
          threadId,
          turnId: runId,
          projectId: records.thread.projectId,
          ...(records.thread.agentProfile === undefined
            ? {}
            : { profileId: records.thread.agentProfile.profileId }),
          messages,
        })
        .pipe(
          Effect.catchTags({
            MemoryOperationError: (cause) =>
              Effect.logWarning("Memory extraction failed; the run is already settled", {
                threadId,
                runId,
                state: cause.state,
              }),
          }),
        );
    });

    return MemorySettlement.of({ settleTurn });
  }),
);
