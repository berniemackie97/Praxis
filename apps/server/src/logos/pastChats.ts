import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { MemoryPastMessage } from "@t3tools/contracts/logosMemory";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import * as BotMind from "./BotMind.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";

const PAST_MESSAGES_MAX = 8;
/** Forgotten messages are removed after the search, so read more than the limit. */
const FOUND_MAX = PAST_MESSAGES_MAX * 4;

export const searchPastChats = Effect.fn("logos.searchPastChats")(function* (input: {
  readonly query: string;
  readonly profileId: AgentProfileId;
  /** Its messages are the question, not an answer. */
  readonly askingRunId: RunId | null;
}) {
  const threadSearch = yield* ThreadSearch.ThreadSearch;
  const memory = yield* LogosMemoryService.LogosMemoryService;
  const found = yield* threadSearch.searchBotChats({
    query: input.query,
    profileId: input.profileId,
    limit: FOUND_MAX,
  });
  const forgotten = yield* memory.forgotten(
    input.profileId,
    found
      .flatMap((hit) => [hit, ...hit.answers])
      .map((message) => ({ ref: BotMind.messageRef(message), createdAt: message.createdAt })),
  );
  // A reply can repeat a forgotten message, so it is left out too.
  const isForgotten = (hit: ThreadSearch.BotChatHit) =>
    [hit, ...hit.answers].some((message) => forgotten.has(BotMind.messageRef(message)));
  return found
    .filter((hit) => (hit.runId === null || hit.runId !== input.askingRunId) && !isForgotten(hit))
    .slice(0, PAST_MESSAGES_MAX)
    .map((hit): MemoryPastMessage => ({
      threadId: hit.threadId,
      by: hit.source === "user" ? "person" : "you",
      at: hit.createdAt,
      text: hit.text,
    }));
});
