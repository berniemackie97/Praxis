import { expect, it } from "@effect/vitest";
import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import {
  deriveThreadCapabilities,
  type ThreadCapabilities,
} from "@t3tools/contracts/workspaceContext";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2LinkOrigin,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as ComputerUse from "../../../computerUse/ComputerUse.ts";
import * as ComputerUseAudit from "../../../computerUse/ComputerUseAudit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as ComputerUseHandlers from "./handlers.ts";
import { ComputerUseStandardToolkit, ComputerUseStateToolkit } from "./tools.ts";

const outsideClient: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:computer-use"),
  requestNamespace: "client:computer-use",
  thread: undefined,
  client: { sessionId: "session-1", label: "Claude Code", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  computerUse: true,
  issuedAt: 0,
};

const threadCaller = (
  threadId: ThreadId,
  options?: { readonly runtimeModeCeiling?: RuntimeMode | undefined },
): McpInvocationContext.McpInvocationScope => ({
  ...outsideClient,
  requestNamespace: `provider:${threadId}`,
  thread: {
    threadId,
    providerSessionId: `provider:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  ...(options?.runtimeModeCeiling === undefined
    ? {}
    : { runtimeModeCeiling: options.runtimeModeCeiling }),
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

interface CallerShellOptions {
  readonly capabilities?: ThreadCapabilities;
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode;
  readonly agentProfile?: OrchestrationV2ThreadShell["agentProfile"];
  readonly linkOrigin?: OrchestrationV2LinkOrigin;
}

const makeShell = (
  threadId: ThreadId,
  options: CallerShellOptions = {},
): OrchestrationV2ThreadShell => ({
  ...McpToolAccessTestkit.liveThreadShell(threadId, {
    capabilities: options.capabilities ?? deriveThreadCapabilities("repository"),
    ...(options.runtimeMode === undefined ? {} : { runtimeMode: options.runtimeMode }),
    ...(options.interactionMode === undefined ? {} : { interactionMode: options.interactionMode }),
  }),
  ...(options.agentProfile === undefined ? {} : { agentProfile: options.agentProfile }),
  ...(options.linkOrigin === undefined ? {} : { linkOrigin: options.linkOrigin }),
});

const botProfile: NonNullable<OrchestrationV2ThreadShell["agentProfile"]> = {
  profileId: AgentProfileId.make("profile:bot"),
  name: "Automation Bot",
  spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
  depth: 0,
  runtimeModeCeiling: "full-access",
};

const makeFakeServices = (options?: {
  readonly includeScreenshot?: boolean;
  readonly helperCalls?: Ref.Ref<number>;
  readonly auditRecords?: Ref.Ref<number>;
}) =>
  Layer.mergeAll(
    Layer.succeed(
      ComputerUse.ComputerUse,
      ComputerUse.ComputerUse.of(
        ComputerUse.serviceFromCall((operation) =>
          Effect.gen(function* () {
            if (options?.helperCalls !== undefined) {
              yield* Ref.update(options.helperCalls, (count) => count + 1);
            }
            if (operation === "get_app_state") {
              return {
                ...baseSnapshot,
                permissions: {
                  accessibility: true,
                  screenRecording: options?.includeScreenshot ?? true,
                },
                screenshot:
                  (options?.includeScreenshot ?? true)
                    ? { mimeType: "image/png", data: "AA==", width: 1600, height: 1200 }
                    : null,
              };
            }
            if (operation === "list_apps") {
              return { apps: [baseSnapshot.app] };
            }
            return {
              app: null,
              action: "press_key",
              dispatch: "keyboard",
              message: "Pressed a.",
            };
          }),
        ),
      ),
    ),
    Layer.succeed(
      ComputerUseAudit.ComputerUseAudit,
      ComputerUseAudit.ComputerUseAudit.of({
        record: () =>
          options?.auditRecords === undefined
            ? Effect.void
            : Ref.update(options.auditRecords, (count) => count + 1),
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
  shellOptions: CallerShellOptions = {},
  counters?: { readonly helperCalls: Ref.Ref<number>; readonly auditRecords: Ref.Ref<number> },
) =>
  McpToolAccess.HandlersLayer.layer(ComputerUseHandlers.layerStandard).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        makeFakeServices(counters),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is the capability declaration; a real ThreadManagement would add a database to every case.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) => Effect.succeed(makeShell(threadId, shellOptions)),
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
  shellOptions: CallerShellOptions = {},
  options?: {
    readonly includeScreenshot?: boolean;
    readonly helperCalls?: Ref.Ref<number>;
    readonly auditRecords?: Ref.Ref<number>;
  },
) =>
  McpHttpServer.layerComputerUseRegistrations.pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(
      Layer.mergeAll(
        makeFakeServices(options),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is MCP state tool registration and auth error formatting.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) => Effect.succeed(makeShell(threadId, shellOptions)),
        }),
      ),
    ),
  );

const stateHandlersFor = (
  scope: McpInvocationContext.McpInvocationScope,
  shellOptions: CallerShellOptions = {},
  counters?: { readonly helperCalls: Ref.Ref<number>; readonly auditRecords: Ref.Ref<number> },
) =>
  McpToolAccess.HandlersLayer.layer(ComputerUseHandlers.layerState).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        makeFakeServices(counters),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is the capability declaration; a real ThreadManagement would add a database to every case.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) => Effect.succeed(makeShell(threadId, shellOptions)),
        }),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      ),
    ),
  );

const getAppStateDirect = Effect.gen(function* () {
  const toolkit = yield* ComputerUseStateToolkit;
  return yield* toolkit
    .handle("get_app_state", { app: "Finder" })
    .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
});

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

const callGetAppState = (
  scope: McpInvocationContext.McpInvocationScope,
  shellOptions: CallerShellOptions = {},
  options?: {
    readonly includeScreenshot?: boolean;
    readonly helperCalls?: Ref.Ref<number>;
    readonly auditRecords?: Ref.Ref<number>;
  },
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    return yield* server.callTool({ name: "get_app_state", arguments: { app: "Finder" } });
  }).pipe(
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provide(mcpServerFor(shellOptions, options)),
  );

it.effect("refuses computer-use actions from an outside MCP client with no thread credential", () =>
  Effect.gen(function* () {
    const helperCalls = yield* Ref.make(0);
    const auditRecords = yield* Ref.make(0);
    const counters = { helperCalls, auditRecords };

    const refusal = yield* pressKey.pipe(
      Effect.provide(handlersFor(outsideClient, {}, counters)),
      Effect.flip,
    );
    expect(refusal).toMatchObject({
      _tag: "OrchestratorMcpFailure",
      code: "thread_credential_required",
    });

    const listRefusal = yield* listApps.pipe(
      Effect.provide(handlersFor(outsideClient, {}, counters)),
      Effect.flip,
    );
    expect(listRefusal).toMatchObject({
      _tag: "OrchestratorMcpFailure",
      code: "thread_credential_required",
    });

    const stateRefusal = yield* callGetAppState(outsideClient, {}, counters).pipe(Effect.flip);
    expect(stateRefusal).toMatchObject({ _tag: "InvalidParams" });

    const directStateRefusal = yield* getAppStateDirect.pipe(
      Effect.provide(stateHandlersFor(outsideClient, {}, counters)),
      Effect.flip,
    );
    expect(directStateRefusal).toMatchObject({
      _tag: "OrchestratorMcpFailure",
      code: "thread_credential_required",
    });

    expect(yield* Ref.get(helperCalls)).toBe(0);
    expect(yield* Ref.get(auditRecords)).toBe(0);
  }),
);

it.effect(
  "refuses computer use on a personal thread and allows it on a full-access repository thread",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:computer-use");
      const helperCalls = yield* Ref.make(0);
      const auditRecords = yield* Ref.make(0);
      const counters = { helperCalls, auditRecords };

      const personal = yield* pressKey.pipe(
        Effect.provide(
          handlersFor(
            threadCaller(threadId),
            { capabilities: deriveThreadCapabilities("personal") },
            counters,
          ),
        ),
        Effect.flip,
      );
      expect(personal).toMatchObject({ _tag: "OrchestratorMcpFailure", code: "capability_denied" });
      expect(yield* Ref.get(helperCalls)).toBe(0);
      expect(yield* Ref.get(auditRecords)).toBe(0);

      const repository = yield* pressKey.pipe(
        Effect.provide(
          handlersFor(
            threadCaller(threadId),
            { capabilities: deriveThreadCapabilities("repository") },
            counters,
          ),
        ),
      );
      expect(repository).toMatchObject({ result: { action: "press_key" } });

      const listed = yield* listApps.pipe(
        Effect.provide(
          handlersFor(
            threadCaller(threadId),
            { capabilities: deriveThreadCapabilities("repository") },
            counters,
          ),
        ),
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
      expect(yield* Ref.get(helperCalls)).toBe(2);
    }),
);

it.effect(
  "denies observation and mutation tools without touching the helper for plan, non-full-access, ceiling-capped, bot, and linked-origin threads",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:computer-use-gated");
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly scope: McpInvocationContext.McpInvocationScope;
        readonly shell: CallerShellOptions;
        readonly messagePart: string;
      }> = [
        {
          label: "plan interaction mode",
          scope: threadCaller(threadId),
          shell: { runtimeMode: "full-access", interactionMode: "plan" },
          messagePart: "full-access/plan",
        },
        {
          label: "approval-required runtime mode",
          scope: threadCaller(threadId),
          shell: { runtimeMode: "approval-required", interactionMode: "default" },
          messagePart: "approval-required/default",
        },
        {
          label: "auto-accept-edits runtime mode",
          scope: threadCaller(threadId),
          shell: { runtimeMode: "auto-accept-edits", interactionMode: "default" },
          messagePart: "auto-accept-edits/default",
        },
        {
          label: "auto runtime mode",
          scope: threadCaller(threadId),
          shell: { runtimeMode: "auto", interactionMode: "default" },
          messagePart: "auto/default",
        },
        {
          label: "managed runtime-mode ceiling below full-access",
          scope: threadCaller(threadId, { runtimeModeCeiling: "auto" }),
          shell: { runtimeMode: "full-access", interactionMode: "default" },
          messagePart: "runtime-mode ceiling",
        },
        {
          label: "bot thread even in full-access/default",
          scope: threadCaller(threadId),
          shell: {
            runtimeMode: "full-access",
            interactionMode: "default",
            agentProfile: botProfile,
          },
          messagePart: "A bot may not use desktop computer controls",
        },
        {
          label: "non-full-access linked origin",
          scope: threadCaller(threadId),
          shell: {
            runtimeMode: "full-access",
            interactionMode: "default",
            linkOrigin: { sessionId: "link-1", label: "Work Mac", access: "auto" },
          },
          messagePart: "linked environment",
        },
        {
          label: "full-access linked origin",
          scope: threadCaller(threadId),
          shell: {
            runtimeMode: "full-access",
            interactionMode: "default",
            linkOrigin: { sessionId: "link-2", label: "Remote Studio", access: "full-access" },
          },
          messagePart: "linked environment",
        },
      ];

      for (const testCase of cases) {
        const helperCalls = yield* Ref.make(0);
        const auditRecords = yield* Ref.make(0);
        const counters = { helperCalls, auditRecords };

        const deniedList = yield* listApps.pipe(
          Effect.provide(handlersFor(testCase.scope, testCase.shell, counters)),
          Effect.flip,
        );
        expect(deniedList, testCase.label).toMatchObject({
          _tag: "OrchestratorMcpFailure",
          code: "capability_denied",
        });
        expect(deniedList.message, testCase.label).toContain(testCase.messagePart);

        const deniedPress = yield* pressKey.pipe(
          Effect.provide(handlersFor(testCase.scope, testCase.shell, counters)),
          Effect.flip,
        );
        expect(deniedPress, testCase.label).toMatchObject({
          _tag: "OrchestratorMcpFailure",
          code: "capability_denied",
        });
        expect(deniedPress.message, testCase.label).toContain(testCase.messagePart);

        const deniedState = yield* callGetAppState(testCase.scope, testCase.shell, counters);
        expect(deniedState.isError, testCase.label).toBe(true);
        const firstContent = deniedState.content[0];
        expect(firstContent?.type, testCase.label).toBe("text");
        if (firstContent?.type === "text") {
          expect(firstContent.text, testCase.label).toContain(testCase.messagePart);
        }

        expect(yield* Ref.get(helperCalls), `${testCase.label} must not call helper`).toBe(0);
        expect(yield* Ref.get(auditRecords), `${testCase.label} must not touch audit`).toBe(0);
      }
    }),
);

it.effect("refuses computer-use tools while the Labs setting is off or unset", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:computer-use-labs");
    const helperCalls = yield* Ref.make(0);
    const auditRecords = yield* Ref.make(0);
    const counters = { helperCalls, auditRecords };
    const { computerUse: _omitted, ...unsetScope } = threadCaller(threadId);
    const scopes = [
      { ...threadCaller(threadId), computerUse: false },
      unsetScope,
    ] as ReadonlyArray<McpInvocationContext.McpInvocationScope>;

    for (const scope of scopes) {
      const refusal = yield* pressKey.pipe(
        Effect.provide(
          handlersFor(scope, { capabilities: deriveThreadCapabilities("repository") }, counters),
        ),
        Effect.flip,
      );
      expect(refusal).toMatchObject({ _tag: "OrchestratorMcpFailure", code: "capability_denied" });
      expect(refusal.message).toContain("Labs");

      const listed = yield* listApps.pipe(
        Effect.provide(
          handlersFor(scope, { capabilities: deriveThreadCapabilities("repository") }, counters),
        ),
        Effect.flip,
      );
      expect(listed).toMatchObject({ _tag: "OrchestratorMcpFailure", code: "capability_denied" });

      const directState = yield* getAppStateDirect.pipe(
        Effect.provide(
          stateHandlersFor(
            scope,
            { capabilities: deriveThreadCapabilities("repository") },
            counters,
          ),
        ),
        Effect.flip,
      );
      expect(directState).toMatchObject({
        _tag: "OrchestratorMcpFailure",
        code: "capability_denied",
      });

      // Through McpServer.callTool, EnabledWhen hides and rejects before entering the handler.
      const serverState = yield* callGetAppState(
        scope,
        { capabilities: deriveThreadCapabilities("repository") },
        counters,
      ).pipe(Effect.flip);
      expect(serverState).toMatchObject({ _tag: "InvalidParams" });
    }
    expect(yield* Ref.get(helperCalls)).toBe(0);
    expect(yield* Ref.get(auditRecords)).toBe(0);
  }),
);

it.effect(
  "formats get_app_state with optional screenshot image content and preserves auth failure text",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:computer-use-state");

      const withShot = yield* callGetAppState(
        threadCaller(threadId),
        { capabilities: deriveThreadCapabilities("repository") },
        { includeScreenshot: true },
      );
      expect(withShot.isError).toBe(false);
      expect(withShot.content).toHaveLength(2);
      expect(withShot.content[0]?.type).toBe("text");
      expect(withShot.content[1]?.type).toBe("image");
      expect(withShot.structuredContent).toMatchObject({
        screenshot: { mimeType: "image/png", width: 1600, height: 1200 },
      });

      const withoutShot = yield* callGetAppState(
        threadCaller(threadId),
        { capabilities: deriveThreadCapabilities("repository") },
        { includeScreenshot: false },
      );
      expect(withoutShot.isError).toBe(false);
      expect(withoutShot.content).toHaveLength(1);
      expect(withoutShot.structuredContent).toMatchObject({ screenshot: null });

      const denied = yield* callGetAppState(threadCaller(threadId), {
        capabilities: deriveThreadCapabilities("personal"),
      });
      expect(denied.isError).toBe(true);
      const firstContent = denied.content[0];
      expect(firstContent?.type).toBe("text");
      if (firstContent?.type === "text") {
        expect(firstContent.text).toContain("computerUse");
      }
    }),
);
