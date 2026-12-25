import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BotMind from "./BotMind.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";
import type { MemoryRecallPack } from "./MemoryRetrieval.ts";

export interface MemoryRecallRequest {
  readonly query: string;
  readonly projectId?: ProjectId | undefined;
  readonly profileId?: AgentProfileId | undefined;
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
  readonly withPerson?: boolean | undefined;
}

const EMPTY_MEMORY_RECALL: MemoryRecallPack = {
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
    const botMind = yield* BotMind.BotMind;
    return MemoryRecall.of({
      forTurn: Effect.fn("MemoryRecall.forTurn")(function* (input) {
        const { profileId, projectId, withPerson = false } = input;
        const carried =
          profileId === undefined
            ? undefined
            : yield* botMind
                .carried({ profileId, projectId, withPerson })
                .pipe(Effect.orElseSucceed(() => undefined));
        return yield* memory.recall({ ...input, known: carried?.active.map(({ id }) => id) });
      }),
    });
  }),
);
