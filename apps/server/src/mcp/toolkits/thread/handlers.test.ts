import { expect, it } from "@effect/vitest";
import { MessageId, RunId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

import { normalizeAnswerKeys, queueEntry } from "./handlers.ts";
import { newBotChatThreadId } from "@t3tools/contracts/agentProfile";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { bindingOf, chatOf, seedTeam } from "../../../../testkit/BotTeamFixtures.ts";
import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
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
import * as McpInvocationContext from "../../McpInvocationContext.ts";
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
