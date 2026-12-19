import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, type OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema } from "effect/ai";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import * as Mcp from "../../OrchestratorMcpService.ts";
import { OrchestratorToolkit } from "./tools.ts";

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("bot-tools-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-bot-tools-test-",
  name: "bot-tools-test",
});

const refusalCode = <A>(call: Effect.Effect<A, OrchestratorMcpFailure>) =>
  call.pipe(
    Effect.flip,
    Effect.map((error) => error.code),
  );

describe("bot tools", () => {
  it("are thread-only, so an outside client is never offered them", () => {
    for (const name of ["bot_create", "bot_list", "bot_get"] as const) {
      const tool = OrchestratorToolkit.tools[name];
      expect(tool).toBeDefined();
      expect(Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen)).toBe(
        McpInvocationContext.hiddenFromOutsideClients,
      );
    }
  });

  it.effect("refuse a client outside a thread before reading anything", () =>
    Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      expect(
        yield* refusalCode(
          service.botCreate(client, { name: "Child", instructions: "Do the work." }),
        ),
      ).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botList(client, {}))).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botGet(client, {}))).toBe("thread_credential_required");
    }).pipe(Effect.provide(Mcp.layer.pipe(Layer.provideMerge(layerCore)))),
  );
});
