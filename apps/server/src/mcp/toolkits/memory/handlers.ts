import * as Effect from "effect/Effect";

import { BotMindError } from "@t3tools/contracts/botMind";
import type { MemoryCaller } from "@t3tools/contracts/logosMemory";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";

import * as BotMind from "../../../logos/BotMind.ts";
import { isPermissionGrantRule } from "../../../logos/learningPass.ts";
import { readSkill } from "../../../logos/botSkills.ts";
import type { MemoryWriteContext } from "../../../logos/LogosMemoryService.ts";
import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import { searchPastChats } from "../../../logos/pastChats.ts";
import * as BotAskService from "../../../orchestration-v2/BotAskService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { type Caller, loadCaller, unavailable } from "../../threadAccess.ts";
import { MemoryToolkit } from "./tools.ts";

const memoryCaller = (caller: Caller["caller"]): MemoryCaller => ({
  owner: false,
  ...(caller === undefined
    ? {}
    : {
        projectId: caller.projectId,
        ...(caller.agentProfile === undefined ? {} : { profileId: caller.agentProfile.profileId }),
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

const SETTING_NEXT = {
  asked:
    "They now see a Yes / No question. Say so in a few words. Until they say yes, keep asking first.",
  already: "That question is already in front of them. Do not repeat it.",
  stopped: "Done. Ask them first again from now on.",
} as const;

const CHECK_IN_NEXT = {
  asked:
    "They now see a Yes / No question with the time. Go on with the chat and do not repeat the question.",
  already: "It is already agreed, or a question about a check-in is still open. Do not repeat it.",
  stopped: "Done. You will not write first about this.",
} as const;

const refusalToMcp = Effect.mapError(
  ({ message }: BotAskService.BotAskRefusal) =>
    new OrchestratorMcpFailure({ code: "invalid_request", message }),
);

const onlyInBotChat = new OrchestratorMcpFailure({
  code: "thread_credential_required",
  message: "Only a bot in its own chat can use this.",
});

export const layer = McpToolAccess.toLayer(MemoryToolkit, {
  memory_search: McpToolAccess.readsAsCaller(
    (input) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const mind = yield* BotMind.BotMind;
        const { caller } = yield* loadCaller();
        const withPerson =
          caller?.agentProfile !== undefined &&
          (yield* mind.answersPerson(caller.id, caller.activeRunId));
        const context = writeContext(caller, caller?.activeRunId ?? null);
        const found = yield* memory.search(input, { ...context, withPerson });
        if (caller?.agentProfile === undefined || !withPerson) return found;
        const pastMessages = yield* searchPastChats({
          query: input.query,
          profileId: caller.agentProfile.profileId,
          askingRunId: caller.activeRunId,
        }).pipe(Effect.catchTags({ ThreadSearchError: () => Effect.fail(unavailable()) }));
        return { ...found, pastMessages };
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
  ask_setting: McpToolAccess.actsAsCaller(
    (input) =>
      Effect.gen(function* () {
        const botAsks = yield* BotAskService.BotAskService;
        const { caller } = yield* loadCaller();
        if (caller === undefined) return yield* onlyInBotChat;
        const status = yield* botAsks.askToAllow({ caller, ...input }).pipe(refusalToMcp);
        return { status, next: SETTING_NEXT[status] };
      }),
    { requiredThreadCapability: "memory" },
  ),
  offer_check_in: McpToolAccess.actsAsCaller(
    ({ what, asked, stop, ...when }) =>
      Effect.gen(function* () {
        const botAsks = yield* BotAskService.BotAskService;
        const { caller } = yield* loadCaller();
        if (caller === undefined) return yield* onlyInBotChat;
        const status = yield* botAsks
          .offerCheckIn({ caller, what, when, asked, stop })
          .pipe(refusalToMcp);
        return { status, next: CHECK_IN_NEXT[status] };
      }),
    { requiredThreadCapability: "memory" },
  ),
  use_skill: McpToolAccess.actsAsCaller(
    ({ name }, runId) =>
      Effect.gen(function* () {
        const { caller } = yield* loadCaller();
        const profileId = caller?.agentProfile?.profileId;
        if (caller === undefined || profileId === undefined || runId === null) {
          return yield* onlyInBotChat;
        }
        const steps = yield* readSkill({ profileId, name, threadId: caller.id, runId }).pipe(
          Effect.catchTags({ MemoryOperationError: () => Effect.fail(unavailable()) }),
        );
        return steps === undefined
          ? yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "You have no skill with this name. Copy it exactly from your list.",
            })
          : { steps };
      }),
    { requiredThreadCapability: "memory" },
  ),
  remember_rule: McpToolAccess.actsAsCaller(
    (input, runId) =>
      Effect.gen(function* () {
        const mind = yield* BotMind.BotMind;
        const { caller } = yield* loadCaller();
        if (caller === undefined) return yield* new BotMindError({ reason: "not-a-bot" });
        if (isPermissionGrantRule(input.rule)) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "That is a setting for what you may do without asking. Call ask_setting instead.",
          });
        }
        const saved = yield* mind.rememberFromTurn({ threadId: caller.id, runId, ...input });
        return {
          saved: true as const,
          rule: saved.text,
          for:
            saved.audience === undefined
              ? saved.owner.name
              : (saved.groupName ?? `everyone below ${saved.owner.name}`),
        };
      }),
    { requiredThreadCapability: "memory" },
  ),
});
