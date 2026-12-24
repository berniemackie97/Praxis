import * as Effect from "effect/Effect";

import type { MemoryCaller } from "@t3tools/contracts";

import type { MemoryWriteContext } from "../../../logos/LogosMemoryService.ts";
import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { type Caller, loadCaller } from "../../threadAccess.ts";
import { MemoryToolkit } from "./tools.ts";

/**
 * What a thread may read: its personal memory, its project, its bot, and a granted parent bot.
 * Nothing here widens the set; `resolveMemoryReadScopes` on the server does.
 */
const memoryCaller = (caller: Caller["caller"]): MemoryCaller => ({
  owner: false,
  ...(caller === undefined
    ? {}
    : {
        projectId: caller.projectId,
        ...(caller.agentProfile === undefined
          ? {}
          : {
              profileId: caller.agentProfile.profileId,
              ...(caller.agentProfile.parentProfileId === undefined
                ? {}
                : { grantedProfileIds: [caller.agentProfile.parentProfileId] }),
            }),
      }),
});

const writeContext = (caller: Caller["caller"], turnId: string | null): MemoryWriteContext => ({
  ...memoryCaller(caller),
  ...(caller === undefined ? {} : { threadId: caller.id }),
  ...(turnId === null ? {} : { turnId }),
});

/** The audit actor is the real caller, never a field an agent could fill with another name. */
const callerActor = (caller: Caller["caller"]): string =>
  caller?.agentProfile === undefined ? "agent:thread" : `bot:${caller.agentProfile.profileId}`;

export const layer = McpToolAccess.toLayer(MemoryToolkit, {
  memory_search: McpToolAccess.readsAsCaller(
    (input) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const { caller } = yield* loadCaller();
        return yield* memory.search(input, writeContext(caller, caller?.activeRunId ?? null));
      }),
    { requiredThreadCapability: "memory" },
  ),
  memory_propose: McpToolAccess.actsAsCaller(
    (input, activeRunId) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const { caller } = yield* loadCaller();
        return yield* memory.propose(input, writeContext(caller, activeRunId), "agent");
      }),
    { requiredThreadCapability: "memory" },
  ),
  memory_correct: McpToolAccess.actsAsCaller(
    (input) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const { caller } = yield* loadCaller();
        return yield* memory.correct(
          { ...input, actor: callerActor(caller) },
          memoryCaller(caller),
        );
      }),
    { requiredThreadCapability: "memory" },
  ),
});
