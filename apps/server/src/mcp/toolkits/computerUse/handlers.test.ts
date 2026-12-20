import { expect, it } from "@effect/vitest";
import {
  deriveThreadCapabilities,
  EnvironmentId,
  ProviderInstanceId,
  type ThreadCapabilities,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { McpSchema, McpServer } from "effect/ai";

import * as ComputerUse from "../../../computerUse/ComputerUse.ts";
import * as ComputerUseAudit from "../../../computerUse/ComputerUseAudit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as ComputerUseHandlers from "./handlers.ts";
import { ComputerUseStandardToolkit } from "./tools.ts";

const outsideClient: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:computer-use"),
  requestNamespace: "client:computer-use",
  thread: undefined,
  client: { sessionId: "session-1", label: "Claude Code", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
};

const threadCaller = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
  ...outsideClient,
  requestNamespace: `provider:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
});

const baseSnapshot = {
  app: {
    name: "Finder",
    bundleIdentifier: "com.apple.finder",
    path: "/System/Library/CoreServices/Finder.app",
    pid: 42,
    running: true,
    active: true,
    lastUsedAt: null,
    useCount: 0,
  },
  window: { title: "Desktop", frame: { x: 0, y: 0, width: 800, height: 600 }, scaleFactor: 2 },
  permissions: { accessibility: true, screenRecording: true },
  rootIndex: "0",
  nodes: [],
  truncated: false,
};

const fakeServices = (options?: { readonly includeScreenshot?: boolean }) =>
  Layer.mergeAll(
    Layer.succeed(
      ComputerUse.ComputerUse,
      ComputerUse.ComputerUse.of({
        call: (operation) => {
          if (operation === "get_app_state") {
            return Effect.succeed({
              ...baseSnapshot,
              permissions: {
                accessibility: true,
                screenRecording: options?.includeScreenshot ?? true,
              },
              screenshot:
                (options?.includeScreenshot ?? true)
                  ? { mimeType: "image/png", data: "AA==", width: 1600, height: 1200 }
                  : null,
            });
          }
          if (operation === "list_apps") {
            return Effect.succeed({ apps: [baseSnapshot.app] });
          }
          return Effect.succeed({
            app: null,
            action: "press_key",
            dispatch: "keyboard",
            message: "Pressed a.",
          });
        },
      }),
    ),
    Layer.succeed(
      ComputerUseAudit.ComputerUseAudit,
      ComputerUseAudit.ComputerUseAudit.of({
        record: () => Effect.void,
        recentApps: Effect.succeed([
          {
            name: "Finder",
            bundleIdentifier: "com.apple.finder",
            path: "/System/Library/CoreServices/Finder.app",
            lastUsedAt: "2026-12-20T12:00:00.000Z",
            useCount: 3,
          },
        ]),
      }),
    ),
  );

const handlersFor = (
  scope: McpInvocationContext.McpInvocationScope,
  capabilities: ThreadCapabilities = deriveThreadCapabilities("repository"),
) =>
  McpToolAccess.HandlersLayer.layer(ComputerUseHandlers.layerStandard).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        fakeServices(),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is the capability declaration; a real ThreadManagement would add a database to every case.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) =>
            Effect.succeed({ ...McpToolAccessTestkit.liveThreadShell(threadId), capabilities }),
        }),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      ),
    ),
  );

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "computer-use-test", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "computer-use-test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const mcpServerFor = (
  capabilities: ThreadCapabilities = deriveThreadCapabilities("repository"),
  options?: { readonly includeScreenshot?: boolean },
) =>
  McpHttpServer.layerComputerUseRegistrations.pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(
      Layer.mergeAll(
        fakeServices(options),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is MCP state tool registration and auth error formatting.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) =>
            Effect.succeed({ ...McpToolAccessTestkit.liveThreadShell(threadId), capabilities }),
        }),
      ),
    ),
  );

const pressKey = Effect.gen(function* () {
  const toolkit = yield* ComputerUseStandardToolkit;
  return yield* toolkit
    .handle("press_key", { app: "Finder", key: "a" })
    .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
});

const listApps = Effect.gen(function* () {
  const toolkit = yield* ComputerUseStandardToolkit;
  return yield* toolkit
    .handle("list_apps", {})
    .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
});

it.effect("refuses computer-use actions from an outside MCP client with no thread credential", () =>
  Effect.gen(function* () {
    const refusal = yield* pressKey.pipe(Effect.flip);
    expect(refusal).toMatchObject({
      _tag: "OrchestratorMcpFailure",
      code: "thread_credential_required",
    });

    const listRefusal = yield* listApps.pipe(Effect.flip);
    expect(listRefusal).toMatchObject({
      _tag: "OrchestratorMcpFailure",
      code: "thread_credential_required",
    });
  }).pipe(Effect.provide(handlersFor(outsideClient))),
);

it.effect("refuses computer use on a personal thread and allows it on a repository thread", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:computer-use");
    const personal = yield* pressKey.pipe(
      Effect.provide(handlersFor(threadCaller(threadId), deriveThreadCapabilities("personal"))),
      Effect.flip,
    );
    expect(personal).toMatchObject({ _tag: "OrchestratorMcpFailure", code: "capability_denied" });

    const repository = yield* pressKey.pipe(
      Effect.provide(handlersFor(threadCaller(threadId), deriveThreadCapabilities("repository"))),
    );
    expect(repository).toMatchObject({ result: { action: "press_key" } });

    const listed = yield* listApps.pipe(
      Effect.provide(handlersFor(threadCaller(threadId), deriveThreadCapabilities("repository"))),
    );
    expect(listed).toMatchObject({
      result: {
        apps: [
          expect.objectContaining({
            bundleIdentifier: "com.apple.finder",
            useCount: 3,
            lastUsedAt: "2026-12-20T12:00:00.000Z",
          }),
        ],
      },
    });
  }),
);

it.effect(
  "formats get_app_state with optional screenshot image content and preserves auth failure text",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:computer-use-state");

      const withShot = yield* Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        return yield* server.callTool({ name: "get_app_state", arguments: { app: "Finder" } });
      }).pipe(
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
        Effect.provideService(McpInvocationContext.McpInvocationContext, threadCaller(threadId)),
        Effect.provide(
          mcpServerFor(deriveThreadCapabilities("repository"), { includeScreenshot: true }),
        ),
      );
      expect(withShot.isError).toBe(false);
      expect(withShot.content).toHaveLength(2);
      expect(withShot.content[0]?.type).toBe("text");
      expect(withShot.content[1]?.type).toBe("image");
      expect(withShot.structuredContent).toMatchObject({
        screenshot: { mimeType: "image/png", width: 1600, height: 1200 },
      });

      const withoutShot = yield* Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        return yield* server.callTool({ name: "get_app_state", arguments: { app: "Finder" } });
      }).pipe(
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
        Effect.provideService(McpInvocationContext.McpInvocationContext, threadCaller(threadId)),
        Effect.provide(
          mcpServerFor(deriveThreadCapabilities("repository"), { includeScreenshot: false }),
        ),
      );
      expect(withoutShot.isError).toBe(false);
      expect(withoutShot.content).toHaveLength(1);
      expect(withoutShot.structuredContent).toMatchObject({ screenshot: null });

      const denied = yield* Effect.gen(function* () {
        const server = yield* McpServer.McpServer;
        return yield* server.callTool({ name: "get_app_state", arguments: { app: "Finder" } });
      }).pipe(
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
        Effect.provideService(McpInvocationContext.McpInvocationContext, threadCaller(threadId)),
        Effect.provide(mcpServerFor(deriveThreadCapabilities("personal"))),
      );
      expect(denied.isError).toBe(true);
      const firstContent = denied.content[0];
      expect(firstContent?.type).toBe("text");
      if (firstContent?.type === "text") {
        expect(firstContent.text).toContain("computerUse");
      }
    }),
);
