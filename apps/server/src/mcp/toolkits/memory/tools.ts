import {
  clampedPositiveInt,
  MEMORY_SEARCH_LIMIT_DEFAULT,
  MEMORY_SEARCH_LIMIT_MAX,
  MemoryCorrectInput,
  MemoryOperationError,
  MemoryProposal,
  MemoryProposeInput,
  MemoryRecord,
  MemorySearchInput,
  MemorySearchResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

/** The memory failure, plus the access wrapper's own refusal when a capability is missing. */
const MemoryToolFailure = Schema.Union([MemoryOperationError, OrchestratorMcpFailure]);

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  LogosMemoryService.LogosMemoryService,
];

const MemorySearchTool = Tool.make("memory_search", {
  description:
    "Search this thread's Praxis memory: personal notes, its project's, and its bot's. Returns only active, evidence-backed records, with ids, and never a pending proposal or a forgotten one. Results are scoped to what this thread may read.",
  parameters: MemorySearchInput.mapFields((fields) => ({
    ...fields,
    limit: clampedPositiveInt(MEMORY_SEARCH_LIMIT_MAX).pipe(
      Schema.withDecodingDefault(Effect.succeed(MEMORY_SEARCH_LIMIT_DEFAULT)),
    ),
  })),
  success: MemorySearchResult,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Search Praxis memory")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

const MemoryProposeTool = Tool.make("memory_propose", {
  description:
    "Propose one memory for review, with evidence: a message/thread id, knowledge citation, tool call, URL, or a short manual note. It stays pending, outside recall, until the owner accepts it in the memory inbox. Use for a durable fact or rule, not a passing detail.",
  parameters: MemoryProposeInput,
  success: MemoryProposal,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Propose a memory")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

const MemoryCorrectTool = Tool.make("memory_correct", {
  description:
    "Correct a memory this caller owns (a bot only its own bot memory), appending an immutable revision. The old text stays in history. Owner-only memory is refused here; it is corrected from the memory inbox.",
  parameters: MemoryCorrectInput.mapFields(Struct.omit(["actor"])),
  success: MemoryRecord,
  failure: MemoryToolFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Correct a memory")
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutMemory);

export const MemoryToolkit = Toolkit.make(MemorySearchTool, MemoryProposeTool, MemoryCorrectTool);
