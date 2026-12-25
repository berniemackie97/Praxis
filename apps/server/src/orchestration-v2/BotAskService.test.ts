import { describe, expect, it } from "@effect/vitest";
import type { BotTaskDoes } from "@t3tools/contracts/botAsk";
import {
  CommandId,
  NodeId,
  ProviderThreadId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import type { MemoryLimit, MemoryRecord } from "@t3tools/contracts/logosMemory";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { bindingOf, chatOf, seedTeam } from "../../testkit/BotTeamFixtures.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import {
  makeNode,
  makeProviderThread,
  makeRun,
  nodeUpdatedEvent,
  providerThreadUpdatedEvent,
  runEvent,
  TEST_MODEL_SELECTION,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
} from "../../testkit/PersistenceFixtures.ts";
import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as BotMind from "../logos/BotMind.ts";
import * as BotMindStore from "../logos/BotMindStore.ts";
import { matchLimits, whomItIsFor } from "../logos/handover.ts";
import * as LogosMemoryService from "../logos/LogosMemoryService.ts";
import * as MemoryStore from "../logos/MemoryStore.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as BotAskService from "./BotAskService.ts";
import * as EventSink from "./EventSink.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const layerTest = BotMind.layer.pipe(
  Layer.provide(BotMindStore.layer),
  Layer.provideMerge(LogosMemoryService.layer),
  Layer.provide(MemoryStore.layer),
  Layer.provideMerge(
    McpToolkitSupport.makeMcpTestBaseLayer({
      name: "bot-ask",
      adapterRegistry: ProviderAdapterRegistry.layerSingle(
        McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId: TEST_PROVIDER_INSTANCE_ID,
          driver: TEST_PROVIDER_DRIVER,
          model: TEST_MODEL_SELECTION.model,
          cwd: process.cwd(),
          capabilities: CodexProviderCapabilities,
          turns: [],
        }),
      ),
    }),
  ),
);

const NO_PEANUTS = "No peanuts in any food or sauce.";
const HEADLINE = { does: ["none"], who: ["Bakery"] } as const;
const DINNER = { does: ["food"], who: ["home"] } as const;

const withAsks = <A, E, R>(
  use: (
    team: Parameters<Parameters<typeof seedTeam>[0]>[0] & {
      readonly asks: BotAskService.BotAskService["Service"];
      readonly give: (
        from: "Nova" | "Vera" | "Ivy",
        to: "Nova" | "Vera" | "Pixel" | "Ivy" | null,
        task: string,
        about?: { readonly does: ReadonlyArray<BotTaskDoes>; readonly who: ReadonlyArray<string> },
      ) => Effect.Effect<string>;
      readonly keep: (
        of: "Nova" | "Vera",
        text: string,
        limit: MemoryLimit,
        isPrivate?: boolean,
      ) => Effect.Effect<MemoryRecord>;
      readonly openQuestion: Effect.Effect<{
        readonly id: RuntimeRequestId;
        readonly text: string;
      }>;
      readonly answer: (
        id: RuntimeRequestId,
        reply: string,
        as?: "user" | "agent",
      ) => Effect.Effect<string>;
    },
  ) => Effect.Effect<A, E, R>,
) =>
  seedTeam((team) =>
    Effect.gen(function* () {
      const asks = yield* BotAskService.BotAskService;
      const memory = yield* LogosMemoryService.LogosMemoryService;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const eventSink = yield* EventSink.EventSinkV2;
      const now = yield* DateTime.now;
      for (const name of ["Nova", "Vera", "Ivy"]) {
        const [threadId, runId] = [chatOf(name), RunId.make(`run:${name}`)];
        const rootNodeId = NodeId.make(`root:${name}`);
        const providerThreadId = ProviderThreadId.make(`provider:${name}`);
        yield* team.say(name, runId, "Go on", {
          ...(name === "Vera" ? { createdBy: "agent" } : {}),
          ...(name === "Ivy" ? { scheduledTaskId: ScheduledTaskId.make("morning") } : {}),
        });
        yield* eventSink.write({
          events: [
            providerThreadUpdatedEvent(
              `provider:${name}`,
              makeProviderThread(threadId, providerThreadId, now),
            ),
            runEvent(
              `run:${name}`,
              "run.created",
              makeRun(threadId, runId, now, { status: "running", rootNodeId, providerThreadId }),
            ),
            nodeUpdatedEvent(
              `node:${name}`,
              makeNode(threadId, rootNodeId, now, { runId, kind: "root_turn" }),
            ),
          ],
        });
      }
      const asked = projections
        .getThreadRecords(chatOf("Nova"), ["runtimeRequests", "turnItems"])
        .pipe(Effect.orDie);
      const all = Effect.map(asked, ({ runtimeRequests, turnItems }) =>
        turnItems.flatMap((item) =>
          item.type === "user_input_request"
            ? [{ item, request: runtimeRequests.find(({ id }) => id === item.requestId) }]
            : [],
        ),
      );
      let commands = 0;
      return yield* use({
        ...team,
        asks,
        keep: (of, text, limit, isPrivate = true) =>
          memory
            .keep(team.bots[of].id, {
              text,
              mind: { part: "about", limit },
              private: isPrivate,
              evidence: [{ kind: "message", ref: `thread:${of}/m:1`, quote: text }],
              author: "agent",
              actor: "learning",
            })
            .pipe(Effect.orDie),
        give: (from, to, task, about) =>
          asks
            .handOver({
              caller: {
                id: chatOf(from),
                agentProfile: bindingOf(team.bots[from].id, from),
              },
              to: to === null ? undefined : team.bots[to].id,
              task,
              ...about,
            })
            .pipe(
              Effect.tap(({ sentTo }) => sentTo(chatOf(to ?? "nobody"))),
              Effect.match({ onSuccess: (sent) => sent.task, onFailure: (no) => no.message }),
            ),
        openQuestion: Effect.map(all, (cards) => {
          const open = cards.find(({ request }) => request?.status === "pending")!;
          expect(open.request?.userOnly).toBe(true);
          return {
            id: open.item.requestId,
            text: open.item.questions.map(({ question }) => question).join("\n"),
          };
        }),
        answer: (requestId, reply, as = "user") =>
          Effect.gen(function* () {
            const { item } = (yield* all).find((card) => card.item.requestId === requestId)!;
            commands += 1;
            yield* threads.dispatch({
              type: "runtime-request.respond",
              commandId: CommandId.make(`command:answer:${commands}`),
              threadId: chatOf("Nova"),
              requestId,
              answers: Object.fromEntries(item.questions.map(({ id }) => [id, reply])),
              createdBy: as,
              creationSource: as === "user" ? "web" : "mcp",
            });
            yield* asks.settle({ threadId: chatOf("Nova"), requestId });
            const { thread, messages } = yield* projections.getThreadRecords(chatOf("Nova"), [
              "messages",
            ]);
            if (item.ask?.type !== "handover") return "";
            const heard = messages.find(({ id }) => id === `async-answer:${requestId}`)!;
            expect(heard.createdBy).toBe("agent");
            expect(BotMind.isWithPerson(thread, [heard])).toBe(true);
            return heard.text;
          }).pipe(Effect.catchCause((cause) => Effect.succeed(`refused: ${String(cause)}`))),
      });
    }),
  ).pipe(Effect.provide(layerTest));

describe("BotAskService", () => {
  it.effect("hands nothing on once a bot above has no money left today", () =>
    withAsks(({ bots, give }) =>
      Effect.gen(function* () {
        const profiles = yield* AgentProfileService.AgentProfileService;
        expect(yield* give("Nova", "Vera", "Write a headline", HEADLINE)).toBe("Write a headline");
        yield* profiles.update({ profileId: bots.Nova.id, dailySpend: { limitUsd: 0.01 } });
        expect(yield* give("Nova", "Nova", "Look it up")).toContain("You have no money");
        expect(yield* give("Nova", null, "Look it up")).toContain("You have no money");
        expect(yield* give("Vera", null, "Look it up")).toContain("Nova has no money");
        expect(yield* give("Vera", "Pixel", "Draw it", HEADLINE)).toContain("Nova has no money");
        expect(yield* give("Vera", "Vera", "Check it", HEADLINE)).toContain("Nova has no money");
      }),
    ),
  );

  it.effect("asks the person once about a private limit, then sends it wherever it matters", () =>
    withAsks(({ give, keep, openQuestion, answer }) =>
      Effect.gen(function* () {
        yield* keep("Nova", "Mia has a peanut allergy", {
          kinds: ["food"],
          who: "home",
          line: NO_PEANUTS,
        });
        yield* keep(
          "Nova",
          "Originals",
          { kinds: ["data"], who: "any", line: "Keep Originals." },
          false,
        );

        expect(yield* give("Nova", "Vera", "Plan dinner")).toContain("Call again with `does`");
        expect(yield* give("Nova", "Vera", "Write a headline", HEADLINE)).toBe("Write a headline");
        expect(yield* give("Nova", "Vera", "Tidy up", { does: ["data"], who: ["other"] })).toBe(
          "Tidy up\n\nLimits for this task. Keep to every one:\n- Keep Originals.",
        );

        const toHelper = yield* give("Vera", "Vera", "Pick the party food", DINNER);
        expect(toHelper).toContain("Not handed over yet");
        expect(toHelper).not.toMatch(/peanut|Mia/iu);

        const refused = yield* give("Nova", "Vera", "Plan dinner", DINNER);
        expect(refused).toContain("Not handed over yet");
        expect(refused).not.toMatch(/peanut|Mia/iu);
        const { id, text } = yield* openQuestion;
        expect(text).toContain(`Nova will tell Vera: “${NO_PEANUTS}”`);
        expect(text).not.toContain("Mia");
        expect(yield* give("Nova", "Vera", "Plan dinner", DINNER)).toContain("not answered");

        expect(yield* answer(id, "yes", "agent")).toContain("refused");
        expect(yield* answer(id, "yes")).toContain(`approved:${id}`);
        const dinner = `Plan dinner\n\nLimits for this task. Keep to every one:\n- ${NO_PEANUTS}`;
        expect(yield* give("Nova", "Vera", `approved:${id}`)).toBe(dinner);
        expect(yield* give("Nova", "Vera", `approved:${id}`)).toContain("was used");
        expect(yield* give("Nova", "Vera", "Plan dinner", DINNER)).toBe(dinner);

        expect(
          yield* give("Vera", "Pixel", "Order the food", { does: ["food"], who: ["unsure"] }),
        ).toBe(`Order the food\n\nLimits for this task. Keep to every one:\n- ${NO_PEANUTS}`);
        expect(yield* give("Vera", "Nova", "Done")).toBe("Done");

        // The person then talks to Ivy in the chat Nova opened.
        yield* give("Nova", "Ivy", "Plan dinner", DINNER);
        expect(yield* give("Ivy", "Pixel", "Order it", DINNER)).toContain(NO_PEANUTS);
      }),
    ),
  );

  it.effect("an answer counts only for the limit the person was shown", () =>
    withAsks(({ bots, mind, give, keep, openQuestion, answer }) =>
      Effect.gen(function* () {
        const { id: entryId } = yield* keep("Nova", "Mia has a peanut allergy", {
          kinds: ["food"],
          who: "home",
          line: NO_PEANUTS,
        });
        const change = (to: { readonly text?: string; readonly line?: string }) =>
          mind.revise({ profileId: bots.Nova.id, entryId, ...to }).pipe(Effect.orDie);

        yield* give("Nova", "Vera", "Plan dinner", DINNER);
        const before = yield* openQuestion;
        yield* change({ text: "Mia has a nut allergy" });
        yield* answer(before.id, "yes");
        expect(yield* give("Nova", "Vera", `approved:${before.id}`)).toContain("Not handed over");

        const after = yield* openQuestion;
        expect(after.text).not.toContain("peanuts");
        yield* answer(after.id, "No nuts.");
        yield* change({ line: "No nuts or nut oil." });
        expect(yield* give("Nova", "Vera", `approved:${after.id}`)).toBe(
          "Plan dinner\n\nLimits for this task. Keep to every one:\n- No nuts or nut oil.",
        );
      }),
    ),
  );

  it.effect("never hands medicine over by itself, and does what the person decides", () =>
    withAsks(({ give, openQuestion, answer }) =>
      Effect.gen(function* () {
        const cough = { does: ["medicine"], who: ["other"] } as const;
        expect(yield* give("Nova", "Vera", "Pick a syrup", cough)).toContain("about medicine");
        const first = yield* openQuestion;
        expect(first.text).toContain("Pick a syrup");
        expect(yield* answer(first.id, "Takes warfarin")).toContain("approved:");
        expect(yield* give("Nova", "Vera", `approved:${first.id}`)).toBe(
          "Pick a syrup\n\nFrom the person: Takes warfarin",
        );
        yield* give("Nova", "Vera", "Pick a syrup", cough);
        const second = yield* openQuestion;
        expect(second.id).not.toBe(first.id);
        expect(yield* answer(second.id, "Don't send it")).toContain("do this yourself");
        expect(yield* give("Nova", "Vera", `approved:${second.id}`)).toContain("yourself");
        expect(
          yield* give("Nova", "Vera", "Something", { does: ["unsure"], who: ["home"] }),
        ).toContain("could be about medicine");
      }),
    ),
  );
});

describe("check-ins", () => {
  it.effect("writes first only after a yes, takes a no for an answer, and stops at once", () =>
    withAsks(({ asks, bots, openQuestion, answer }) =>
      Effect.gen(function* () {
        const scheduled = yield* ScheduledTaskService.ScheduledTaskService;
        const caller = { id: chatOf("Nova"), agentProfile: bindingOf(bots.Nova.id, "Nova") };
        const offer = (
          what: string,
          extra: Partial<Parameters<typeof asks.offerCheckIn>[0]> = {},
        ) =>
          asks
            .offerCheckIn({ caller, what, when: { time: "09:00", days: [1, 5] }, ...extra })
            .pipe(Effect.catch((no) => Effect.succeed(no.message)));
        const agreed = Effect.map(scheduled.list(), ({ tasks }) =>
          tasks.map(({ prompt, threadId, createdBy }) => ({ prompt, threadId, createdBy })),
        );

        expect(yield* offer("the gym", { when: { time: "09:00" } })).toContain("`date` or `days`");
        expect(yield* offer("the gym", { when: { time: "09:00", date: "1969-02-03" } })).toContain(
          "has passed",
        );
        expect(yield* offer("the gym", { when: { time: "09:00", date: "2026-02-30" } })).toContain(
          "a real `date`",
        );
        for (const [name, { id }] of [
          ["Vera", bots.Vera],
          ["Ivy", bots.Ivy],
        ] as const) {
          const elsewhere = { id: chatOf(name), agentProfile: bindingOf(id, name) };
          expect(yield* offer("the gym", { caller: elsewhere })).toContain("answer to the person");
        }

        expect(yield* offer("the gym")).toBe("asked");
        const first = yield* openQuestion;
        expect(first.text).toContain("every Monday and Friday at 09:00? “the gym”");
        expect(yield* offer("something else")).toBe("already");
        expect(yield* agreed).toEqual([]);
        yield* answer(first.id, "no");
        expect(yield* agreed).toEqual([]);
        expect(yield* offer("the pool")).toContain("said no");

        expect(yield* offer("the pool", { asked: true })).toBe("asked");
        const second = yield* openQuestion;
        yield* answer(second.id, "yes");
        yield* asks.settle({ threadId: chatOf("Nova"), requestId: second.id });
        expect(yield* agreed).toEqual([
          { prompt: "the pool", threadId: chatOf("Nova"), createdBy: "user" },
        ]);
        expect(yield* offer("The pool!")).toBe("already");
        expect(yield* offer("the pool", { stop: true })).toBe("stopped");
        expect(yield* agreed).toEqual([]);
      }),
    ),
  );
});

describe("matchLimits", () => {
  const limit = (kinds: MemoryLimit["kinds"], who: string, isPrivate = true) => ({
    kinds,
    who,
    line: "Line.",
    approved: true,
    entryId: "entry" as never,
    revision: 1,
    owner: { id: "nova" as never, name: "Nova" },
    text: "Text",
    private: isPrivate,
  });
  const outcome = (
    held: ReturnType<typeof limit>,
    does: ReadonlyArray<BotTaskDoes>,
    who: ReadonlyArray<string>,
  ) => {
    const work = { does: new Set(does), who: whomItIsFor(who, [held]).who };
    const { lines, points } = matchLimits({ limits: [held], work });
    return points.length > 0 ? "asks" : lines.length > 0 ? "goes" : "nothing";
  };

  it.each([
    [["food"], "home", ["food"], ["home"], "goes"],
    [["food"], "home", ["food"], ["other"], "nothing"],
    [["food"], "home", ["none"], ["home"], "nothing"],
    [["food"], "home", ["food"], ["unsure"], "asks"],
    [["food"], "Mags Hill", ["body", "food"], ["mags"], "goes"],
    [["food"], "any", ["food"], ["other"], "goes"],
    [[], "home", ["money"], ["home"], "asks"],
    [[], "home", ["none"], ["home"], "nothing"],
  ] as const)("a private limit %j for %s, work %j for %j: %s", (kinds, whom, does, who, want) => {
    expect(outcome(limit(kinds, whom), does, who)).toBe(want);
  });

  it("a limit that is not private never asks, and without a kind goes with every task", () => {
    expect(outcome(limit(["data"], "any", false), ["data"], ["other"])).toBe("goes");
    expect(outcome(limit([], "any", false), ["none"], ["unsure"])).toBe("goes");
  });
});
