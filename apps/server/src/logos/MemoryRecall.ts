import type { AgentProfileId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as LogosMemoryService from "./LogosMemoryService.ts";
import type { MemoryRecallPack } from "./MemoryRetrieval.ts";

export interface MemoryRecallRequest {
  readonly query: string;
  readonly projectId?: ProjectId | undefined;
  readonly profileId?: AgentProfileId | undefined;
  readonly grantedProfileIds?: ReadonlyArray<AgentProfileId> | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
}

export const EMPTY_MEMORY_RECALL: MemoryRecallPack = {
  text: "",
  memoryIds: [],
  omitted: 0,
  bytes: 0,
};

/**
 * The seam between a provider turn and Logos recall. A Reference with an empty default keeps
 * every composition that has no memory stack (and every test) working; the production layer
 * resolves the scoped pack. Memory never fails a turn.
 */
export class MemoryRecall extends Context.Reference<{
  readonly forTurn: (input: MemoryRecallRequest) => Effect.Effect<MemoryRecallPack>;
}>("t3/logos/MemoryRecall", {
  defaultValue: () => ({ forTurn: () => Effect.succeed(EMPTY_MEMORY_RECALL) }),
}) {}

export const layer = Layer.effect(
  MemoryRecall,
  Effect.gen(function* () {
    const memory = yield* LogosMemoryService.LogosMemoryService;
    return MemoryRecall.of({
      forTurn: Effect.fn("MemoryRecall.forTurn")(function* (input) {
        return yield* memory.recall(input);
      }),
    });
  }),
);
