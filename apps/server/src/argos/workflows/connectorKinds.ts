// The connector-bound step kinds: HTTP, MCP, knowledge and memory, each a thin call through a
// typed service. Registering them is what gives a definition `T3.stepKind("name", "http.request", …)`.
import {
  KnowledgeCitation,
  KnowledgeOpenResponse,
  KnowledgeSearchResponse,
} from "@t3tools/contracts/knowledge";
import * as Schema from "effect/Schema";

import { defineStepKind, type StepKind } from "../../workflows/stepKinds.ts";
import { HttpRequest, HttpResult, MemoryRecord, type WorkflowConnectors } from "./connectors.ts";

const SearchParams = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(256)),
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
});

/** Every connector kind, bound to the services of this server. */
export const connectorKinds = (connectors: WorkflowConnectors): ReadonlyArray<StepKind> => [
  defineStepKind({
    id: "http.request",
    title: "HTTP request",
    description: "Calls an HTTP endpoint and returns its status, headers and body.",
    docs: "A credential is a named secret-provider entry, read when the step runs; its value never appears in the definition or the run's history.",
    params: HttpRequest,
    returns: HttpResult,
    run: (params) => connectors.http.request(params),
  }),
  defineStepKind({
    id: "mcp.call",
    title: "MCP tool",
    description: "Calls a configured MCP tool and returns what it answers.",
    params: Schema.Struct({
      tool: Schema.String.check(Schema.isMinLength(1)),
      arguments: Schema.optional(Schema.Json),
    }),
    returns: Schema.Json,
    run: (params) => connectors.mcp.call({ tool: params.tool, arguments: params.arguments ?? {} }),
  }),
  defineStepKind({
    id: "knowledge.search",
    title: "Knowledge search",
    description: "Searches the paired knowledge base and returns hits with their citations.",
    params: SearchParams,
    returns: KnowledgeSearchResponse,
    run: (params) =>
      connectors.knowledge.search({ query: params.query, limit: params.limit ?? 10 }),
  }),
  defineStepKind({
    id: "knowledge.open",
    title: "Knowledge open",
    description: "Opens one citation a knowledge search returned, by its citation.",
    params: Schema.Struct({ citation: KnowledgeCitation }),
    returns: KnowledgeOpenResponse,
    run: (params) => connectors.knowledge.open(params.citation),
  }),
  defineStepKind({
    id: "memory.search",
    title: "Memory search",
    description: "Searches the agent's governed memory and returns the records it may read.",
    params: SearchParams,
    returns: Schema.Array(MemoryRecord),
    run: (params) => connectors.memory.search({ query: params.query, limit: params.limit ?? 10 }),
  }),
  defineStepKind({
    id: "memory.propose",
    title: "Memory propose",
    description: "Proposes a memory for review and returns the proposal's id.",
    docs: "A proposal is not a memory: it is committed only when someone approves it, so a workflow never writes memory by itself.",
    params: Schema.Struct({
      content: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000)),
      kind: Schema.String.check(Schema.isMinLength(1)),
      /** What it is learned from, which a review needs: a thread, a citation, a tool call. */
      evidence: Schema.Json,
    }),
    returns: Schema.Struct({ proposalId: Schema.String }),
    run: (params) =>
      connectors.memory.propose({
        content: params.content,
        kind: params.kind,
        evidence: params.evidence,
      }),
  }),
];
