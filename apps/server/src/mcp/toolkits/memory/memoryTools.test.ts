import { expect, it } from "@effect/vitest";
import { deriveThreadCapabilities } from "@t3tools/contracts/workspaceContext";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as BotMind from "../../../logos/BotMind.ts";
import * as BotMindStore from "../../../logos/BotMindStore.ts";
import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import * as MemoryStore from "../../../logos/MemoryStore.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import LogosMemoryMigration from "../../../persistence/PraxisMigrations/008_LogosMemory.ts";
import LogosMemoryAuthorMigration from "../../../persistence/PraxisMigrations/013_LogosMemoryAuthor.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as MemoryHandlers from "./handlers.ts";
import { MemoryToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:memory");
const memoryThreadId = ThreadId.make("thread:memory-capable");
const plainThreadId = ThreadId.make("thread:memory-plain");
const providerInstanceId = ProviderInstanceId.make("codex");

const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-memory-tools-",
  name: "memory-tools",
});

// Both threads answer from the shell override below; only the migration touches the database.
const layerSeed = Layer.effectDiscard(
  Effect.andThen(LogosMemoryMigration, LogosMemoryAuthorMigration),
);

const layerThreadShells = Layer.effect(
  ThreadManagementService.ThreadManagementService,
  Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
    ThreadManagementService.ThreadManagementService.of({
      ...real,
      getThreadShell: (threadId) =>
        threadId === memoryThreadId
          ? Effect.succeed(
              McpToolAccessTestkit.liveThreadShell(threadId, {
                capabilities: deriveThreadCapabilities("knowledge"),
              }),
            )
          : threadId === plainThreadId
            ? Effect.succeed(
                McpToolAccessTestkit.liveThreadShell(threadId, {
                  capabilities: deriveThreadCapabilities("repository"),
                }),
              )
            : real.getThreadShell(threadId),
    }),
  ),
);

// One memory stack for both the handlers and the seed, over the test database.
const layerMemory = BotMind.layer.pipe(
  Layer.provide(BotMindStore.layer),
  Layer.provideMerge(LogosMemoryService.layer),
  Layer.provide(MemoryStore.layer),
);

const layerRegistration = McpHttpServer.toolkitRegistration(
  MemoryToolkit,
  MemoryHandlers.layer,
).pipe(Layer.provideMerge(McpHttpServer.layerInProcessMcpServer), Layer.provide(layerMemory));

const layerApp = Layer.mergeAll(layerRegistration, layerSeed, layerThreadShells).pipe(
  Layer.provideMerge(layerBase),
);

const threadCaller = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: `provider:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider:${threadId}`,
    providerInstanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  memoryEnabled: threadId === memoryThreadId,
  issuedAt: 0,
});

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "mcp-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const call = (
  tool: "memory_search" | "memory_propose" | "memory_correct" | "remember_rule",
  scope: McpInvocationContext.McpInvocationScope,
  args: Record<string, unknown>,
) =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name: tool, arguments: args })),
    Effect.flatMap(({ content }) =>
      Effect.sync(() =>
        decodeJson(content.map((part) => (part.type === "text" ? part.text : "")).join("")),
      ),
    ),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
  );

const evidence = [{ kind: "message", ref: "thread:memory-capable/message:1" }];

it.layer(layerApp)("memory MCP tools", (it) => {
  it.effect("refuse a thread without the memory capability at dispatch", () =>
    Effect.gen(function* () {
      const outcome = yield* call(
        "memory_search",
        { ...threadCaller(plainThreadId), memoryEnabled: true },
        {
          query: "anything",
        },
      );
      expect(outcome.code).toBe("capability_denied");
    }),
  );

  it.effect("propose in a memory thread stays pending and out of search", () =>
    Effect.gen(function* () {
      const caller = threadCaller(memoryThreadId);
      const proposed = yield* call("memory_propose", caller, {
        kind: "semantic.fact",
        text: "The staging database resets at midnight.",
        evidence,
      });
      expect(proposed.status).toBe("pending");
      expect(proposed.source).toBe("agent");
      expect(proposed.scope).toEqual({ kind: "personal" });

      const searched = yield* call("memory_search", caller, {
        query: "staging database",
        limit: 5,
      });
      expect(searched.hits).toEqual([]);
    }),
  );

  it.effect("remember_rule refuses permission grants and points to ask_setting", () =>
    Effect.gen(function* () {
      const outcome = yield* call(
        "remember_rule",
        {
          ...threadCaller(memoryThreadId),
          capabilities: new Set(["orchestration", "bot"]),
        },
        { rule: "Delete old listings without checking with me first." },
      );
      expect(outcome.code).toBe("invalid_request");
      expect(String(outcome.message)).toContain("ask_setting");
    }),
  );

  it.effect("correct refuses a memory this caller does not own", () =>
    Effect.gen(function* () {
      const outcome = yield* call("memory_correct", threadCaller(memoryThreadId), {
        memoryId: "memory:missing",
        text: "New text.",
      });
      expect(outcome.state).toBe("not-found");
    }),
  );
});
