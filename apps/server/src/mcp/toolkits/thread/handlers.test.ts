import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { seedProject } from "../../../../testkit/seedProject.ts";
import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import { CodexProviderCapabilities } from "../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistryMock from "../../../provider/testUtils/providerRegistryMock.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { layer as layerHandlers, normalizeAnswerKeys, queueEntry } from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";
import { newBotChatThreadId } from "@t3tools/contracts/agentProfile";
import * as DateTime from "effect/DateTime";
import { bindingOf, chatOf, seedTeam } from "../../../../testkit/BotTeamFixtures.ts";
import {
  makeRun,
  makeThread,
  runEvent,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
} from "../../../../testkit/PersistenceFixtures.ts";
import * as BotMind from "../../../logos/BotMind.ts";
import * as BotMindStore from "../../../logos/BotMindStore.ts";
import * as LogosMemoryService from "../../../logos/LogosMemoryService.ts";
import * as MemoryStore from "../../../logos/MemoryStore.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ThreadAccess from "../../threadAccess.ts";

const layerTeam = BotMind.layer.pipe(
  Layer.provide(BotMindStore.layer),
  Layer.provideMerge(LogosMemoryService.layer),
  Layer.provide(MemoryStore.layer),
  Layer.provideMerge(McpToolkitSupport.makeMcpTestBaseLayer({ name: "thread-access" })),
);

it.effect("a bot's own chat opens to no other bot until the person points at it", () =>
  seedTeam(({ bots, say }) =>
    Effect.gen(function* () {
      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      const vera = { agentProfile: bindingOf(bots.Vera.id, "Vera") };
      const direct = newBotChatThreadId("vera");
      const [fork, helping] = [ThreadId.make("thread:fork"), ThreadId.make("thread:helping")];
      yield* eventSink.write({
        events: [
          threadCreatedEvent("seed:direct", makeThread(direct, now, vera)),
          threadCreatedEvent(
            "seed:fork",
            makeThread(fork, now, {
              ...vera,
              lineage: {
                parentThreadId: direct,
                relationshipToParent: "fork",
                rootThreadId: direct,
              },
            }),
          ),
          threadCreatedEvent(
            "seed:helping",
            makeThread(helping, now, {
              ...vera,
              lineage: {
                parentThreadId: chatOf("Nova"),
                relationshipToParent: "subagent",
                rootThreadId: chatOf("Nova"),
              },
            }),
          ),
        ],
      });
      const scopeOf = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
        environmentId: EnvironmentId.make("environment:test"),
        requestNamespace: "test",
        thread: {
          threadId,
          providerSessionId: "test",
          providerInstanceId: TEST_PROVIDER_INSTANCE_ID,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
      });
      const read = (from: ThreadId, to: ThreadId) =>
        ThreadAccess.readThread(to).pipe(
          Effect.match({ onSuccess: () => "open", onFailure: ({ message }) => message }),
          Effect.provideService(McpInvocationContext.McpInvocationContext, scopeOf(from)),
        );
      const isPrivate = expect.stringContaining("Vera's private chat with the person");
      expect(yield* read(chatOf("Nova"), direct)).toEqual(isPrivate);
      expect(yield* read(chatOf("Nova"), fork)).toEqual(isPrivate);
      expect(yield* read(helping, direct)).toContain("your private chat with the person");
      expect(yield* read(chatOf("Nova"), chatOf("Vera"))).toBe("open");
      expect(yield* read(chatOf("Vera"), direct)).toBe("open");
      expect(yield* read(ThreadId.make("thread:plain"), direct)).toBe("open");

      const runId = RunId.make("run:pointed");
      yield* eventSink.write({
        events: [
          runEvent(
            "run:pointed",
            "run.created",
            makeRun(chatOf("Nova"), runId, now, { status: "running" }),
          ),
        ],
      });
      yield* say("Nova", runId, `Read ${direct}`, { createdBy: "agent" });
      expect(yield* read(chatOf("Nova"), direct)).toEqual(isPrivate);
      yield* say("Nova", runId, `Read [my chat](t3-thread://v2/environment/${direct})`);
      expect(yield* read(chatOf("Nova"), direct)).toBe("open");
    }),
  ).pipe(Effect.provide(layerTeam)),
);

it("queueEntry cuts queued text at a whole grapheme", () => {
  const runId = RunId.make("run-1");
  const entry = (text: string) =>
    queueEntry(
      {
        runs: [{ id: runId, status: "queued", userMessageId: MessageId.make("message-1") }],
        messages: [{ id: MessageId.make("message-1"), text }],
      } as unknown as Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
      runId,
      1000,
    );

  expect(entry(`${"a".repeat(999)}🇺🇸`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry(`${"a".repeat(999)}ကါ`)).toMatchObject({ text: "a".repeat(999), truncated: true });
  expect(entry("a".repeat(1000))).toMatchObject({ text: "a".repeat(1000), truncated: false });
});

it("normalizeAnswerKeys unwraps a quoted key only when it uniquely matches a question id", () => {
  expect(normalizeAnswerKeys({ '"0"': "Allow" }, new Set(["0"]))).toEqual({ "0": "Allow" });

  const withQuotes = 'Should I update "fs_backend.py"?';
  expect(
    normalizeAnswerKeys({ [JSON.stringify(withQuotes)]: "Yes" }, new Set([withQuotes])),
  ).toEqual({ [withQuotes]: "Yes" });
  expect(normalizeAnswerKeys({ [`"${withQuotes}"`]: "Yes" }, new Set([withQuotes]))).toEqual({
    [withQuotes]: "Yes",
  });

  for (const [answers, ids] of [
    [{ '"0"': "Literal" }, ['"0"']],
    [{ "0": "Direct", '"0"': "Quoted" }, ["0"]],
    [{ '"a\\"b"': "First", '"a"b"': "Second" }, ['a"b']],
    [{ '"99"': "Unknown" }, ["0"]],
  ] as const) {
    expect(normalizeAnswerKeys(answers, new Set(ids))).toBe(answers);
  }
});

it.effect("t3_queue edit keeps the context a person attached to the waiting message", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const model = "gpt-5";
  const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    model,
    cwd: process.cwd(),
    capabilities: CodexProviderCapabilities,
    turns: [],
  });
  const layerDependencies = Layer.mergeAll(
    McpToolkitSupport.makeMcpTestBaseLayer({
      name: "mcp-queue-edit",
      adapterRegistry: ProviderAdapterRegistry.layerSingle(adapter),
    }),
    ProviderRegistryMock.layer([]),
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("env-local"),
      requestNamespace: "client:queue-edit",
      thread: undefined,
      client: { sessionId: "queue-edit", label: "Test", access: "full-access" as const },
      issuedAt: 0,
      capabilities: new Set(["orchestration" as const]),
    }),
  );
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const toolkit = yield* ThreadToolkit;
    const threadId = ThreadId.make("thread:queue-edit");
    yield* seedProject(ProjectId.make("project:queue-edit"));
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create"),
      threadId,
      projectId: ProjectId.make("project:queue-edit"),
      title: "Queue edit",
      modelSelection: { instanceId, model },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    const terminal = (id: string) =>
      ({
        version: 1,
        kind: "terminal",
        contextId: ComposerContextId.make(id),
        label: id,
        terminalId: id,
        terminalLabel: id,
        lineStart: 1,
        lineEnd: 1,
        text: `${id} failed`,
      }) as const;
    const [build, tests] = ["build", "tests"].map(
      (id) => `[${id}](t3-context://v1/terminal/${id})`,
    );
    for (const [id, text] of [
      ["active", "Work"],
      [
        "waiting",
        `Fix ${build} and ${tests} on [vps](t3-context://v1/environment/vps), then ${build} again`,
      ],
    ] as const) {
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`send:${id}`),
        threadId,
        messageId: MessageId.make(id),
        text,
        attachments: [],
        // A record whose link was already gone from the text stays out.
        context: {
          version: 1,
          records: [
            ...["build", "tests", "removed"].map(terminal),
            {
              version: 1,
              kind: "environment",
              contextId: ComposerContextId.make("vps"),
              label: "vps",
              environmentId: EnvironmentId.make("vps"),
            },
          ],
        },
        dispatchMode: { type: id === "active" ? "start_immediately" : "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
    }
    const { runs } = yield* orchestrator.getThreadProjection(threadId);
    const queuedRunId = runs.find((run) => run.userMessageId === "waiting")!.id;
    const edit = Effect.fnUntraced(function* (text: string) {
      yield* toolkit
        .handle("t3_queue", { action: "edit", threadId, queuedRunId, text })
        .pipe(Stream.unwrap, Stream.runDrain);
      const { messages } = yield* orchestrator.getThreadProjection(threadId);
      return messages.find((message) => message.id === "waiting")!.text;
    });

    // The machine is a word of the old sentence, so it stays out.
    expect(yield* edit("Run the tests")).toBe(`Run the tests\n\n${build} ${tests}`);
    expect(yield* edit(`Fix ${tests} first`)).toBe(`Fix ${tests} first\n\n${build}`);
    expect(yield* edit(`${build}, then ${tests}`)).toBe(`${build}, then ${tests}`);
    // An empty edit stays refused instead of sending the links alone.
    expect(yield* edit(" ")).toBe(`${build}, then ${tests}`);
    // Compaction runs only when the command is the whole text.
    expect(yield* edit("/compact")).toBe("/compact");
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(layerHandlers).pipe(Layer.provideMerge(layerDependencies)),
    ),
  );
});
