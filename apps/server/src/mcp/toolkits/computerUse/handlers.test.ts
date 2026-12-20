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

import { ComputerUse } from "../../../computerUse/ComputerUse.ts";
import { ComputerUseAudit } from "../../../computerUse/ComputerUseAudit.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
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

const fakeServices = Layer.mergeAll(
  Layer.succeed(
    ComputerUse,
    ComputerUse.of({
      call: () =>
        Effect.succeed({
          app: null,
          action: "press_key",
          dispatch: "keyboard",
          message: "Pressed a.",
        }),
    }),
  ),
  Layer.succeed(
    ComputerUseAudit,
    ComputerUseAudit.of({ record: () => Effect.void, recentApps: Effect.succeed([]) }),
  ),
);

const handlersFor = (
  scope: McpInvocationContext.McpInvocationScope,
  capabilities: ThreadCapabilities = deriveThreadCapabilities("repository"),
) =>
  McpToolAccess.HandlersLayer.layer(ComputerUseHandlers.layerStandard).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        fakeServices,
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The subject is the capability declaration; a real ThreadManagement would add a database to every case.
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId: ThreadId) =>
            Effect.succeed({ ...McpToolAccessTestkit.liveThreadShell(threadId), capabilities }),
        }),
        Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      ),
    ),
  );

const pressKey = Effect.gen(function* () {
  const toolkit = yield* ComputerUseStandardToolkit;
  return yield* toolkit
    .handle("press_key", { app: "Finder", key: "a" })
    .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
});

it.effect("refuses computer-use actions from an outside MCP client with no thread credential", () =>
  Effect.gen(function* () {
    const refusal = yield* pressKey.pipe(Effect.flip);
    expect(refusal).toMatchObject({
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
  }),
);
