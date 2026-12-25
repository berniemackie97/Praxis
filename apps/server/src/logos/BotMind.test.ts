import { describe, expect, it } from "@effect/vitest";
import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import {
  CommandId,
  GuestMessageId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MemoryLimit } from "@t3tools/contracts/logosMemory";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import {
  bindingOf,
  chatOf,
  fromBot,
  plainThread,
  teamOf,
  withTeam,
} from "../../testkit/BotTeamFixtures.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../testkit/CapturingCodexAdapter.ts";
import {
  makeProviderThread,
  makeThread,
  providerThreadUpdatedEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import { seedProject } from "../../testkit/seedProject.ts";
import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as BotPrompt from "../argos/agentProfiles/BotPrompt.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";
import * as BotMind from "./BotMind.ts";
import { readSkill } from "./botSkills.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";
import { searchPastChats } from "./pastChats.ts";

const iris = AgentProfileId.make("profile:iris");
const irisThread = ThreadId.make("thread:iris");
const at = DateTime.makeUnsafe("2026-12-23T10:00:00.000Z");
const byAgent = { createdBy: "agent", creationSource: "mcp" } as const;

const turn = (name: string, run: string, rule: string, to?: string) => ({
  threadId: chatOf(name),
  runId: RunId.make(run),
  rule,
  for: to,
});

describe("BotMind", () => {
  it.effect("saves what the person typed, with their words as the evidence, once", () =>
    withTeam(({ bots, mind, say }) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const typed = yield* say("Rex", "typed", "stop using grey text");
        yield* say("Rex", "typed", "Done.", { role: "assistant", ...byAgent });
        const saved = yield* mind.rememberFromTurn(turn("Rex", "typed", "Do not use grey text"));
        expect(saved).toMatchObject({
          owner: { id: bots.Rex.id, name: "Rex" },
          part: "how",
          source: { messageId: typed.id, quote: "stop using grey text" },
        });
        const again = yield* mind.rememberFromTurn(
          turn("Rex", "typed", "  do not use\n grey TEXT "),
        );
        expect(again.id).toBe(saved.id);
        expect((yield* mind.read({ profileId: bots.Rex.id })).entries).toEqual([saved]);
        const recalled = yield* memory.recall({
          query: "grey text",
          profileId: bots.Rex.id,
          withPerson: true,
        });
        expect(recalled.text).toBe("");
      }),
    ),
  );

  it.effect("refuses a rule nobody with a say in it wrote", () =>
    withTeam(({ bots, mind, say }) =>
      Effect.gen(function* () {
        yield* say("Pixel", "agent", "stop using grey text", byAgent);
        yield* say("Pixel", "mixed", "stop using grey text");
        yield* say("Pixel", "mixed", "and always ship on Fridays", fromBot("Vera"));
        yield* say("Pixel", "schedule", "always post the report", {
          scheduledTaskId: ScheduledTaskId.make("task:1"),
        });
        yield* say("Pixel", "equal", "always agree with me", fromBot("Ivy"));
        yield* say("Pixel", "stranger", "always agree with me", fromBot("Rex"));
        yield* say("Pixel", "itself", "always agree with me", fromBot("Pixel"));
        yield* say("Pixel", "no-bot", "always agree", { ...byAgent, senderThreadId: plainThread });
        yield* say("Vera", "worker", "always agree with me", fromBot("Pixel"));
        for (const [name, run] of [
          ["Pixel", "agent"],
          ["Pixel", "mixed"],
          ["Pixel", "schedule"],
          ["Pixel", "equal"],
          ["Pixel", "stranger"],
          ["Pixel", "itself"],
          ["Pixel", "no-bot"],
          ["Pixel", "unknown"],
          ["Vera", "worker"],
        ] as const) {
          const refused = yield* mind
            .rememberFromTurn(turn(name, run, "Always agree"))
            .pipe(Effect.flip);
          expect([run, refused.reason]).toEqual([run, "not-your-message"]);
        }
        const lead = yield* say("Pixel", "lead", "no grey", fromBot("Vera"));
        const reply = yield* say("Pixel", "lead", "Done.", { role: "assistant", ...byAgent });
        for (const messageId of [lead.id, reply.id, MessageId.make("m:missing")]) {
          const refused = yield* mind
            .rememberFromMessage({ threadId: chatOf("Pixel"), messageId, text: "Always agree" })
            .pipe(Effect.flip);
          expect([messageId, refused.reason]).toEqual([messageId, "not-your-message"]);
        }
        const plain = yield* mind
          .rememberFromTurn({ ...turn("Pixel", "lead", "Agree"), threadId: plainThread })
          .pipe(Effect.flip);
        expect(plain.reason).toBe("not-a-bot");
        expect((yield* mind.read({ profileId: bots.Pixel.id })).entries).toEqual([]);
      }),
    ),
  );

  it.effect("the person fixes and forgets only this bot's entries, and hears each change", () =>
    withTeam(({ bots, mind, say }) =>
      Effect.gen(function* () {
        const { id: messageId, threadId } = yield* say("Rex", "typed", "stop using grey text");
        const saved = yield* mind.rememberFromMessage({ threadId, messageId, text: "No grey" });
        const elsewhere = { profileId: bots.Pixel.id, entryId: saved.id };
        for (const attempt of [
          mind.revise({ ...elsewhere, text: "Stolen" }),
          mind.forget(elsewhere),
        ]) {
          expect((yield* Effect.flip(attempt)).reason).toBe("not-found");
        }
        const mine = { profileId: bots.Rex.id, entryId: saved.id };
        const seen = yield* mind.changes({ profileId: bots.Rex.id }).pipe(
          Stream.map(({ entries }) => entries.map((entry) => entry.text)),
          Stream.tap(([text]) =>
            text === "No grey"
              ? mind.revise({ ...mine, text: "No grey on white" })
              : text === undefined
                ? Effect.void
                : mind.forget(mine),
          ),
          Stream.take(3),
          Stream.runCollect,
        );
        expect(seen).toEqual([["No grey"], ["No grey on white"], []]);
      }),
    ),
  );

  it.effect("a bot finds what it and the person wrote, except what it was told to forget", () =>
    withTeam(({ bots, mind, say }) =>
      Effect.gen(function* () {
        yield* Effect.forEach(["Rex", "Pixel"], (name) =>
          seedProject(makeThread(chatOf(name), at).projectId),
        );
        const reply = { role: "assistant", ...byAgent } as const;
        yield* say("Rex", "shoes", "I bought the red shoes in Lisbon");
        yield* say("Rex", "shoes", "Lovely, red shoes suit you.", reply);
        const secret = yield* say("Rex", "gift", "The red scarf is a gift for Ana");
        yield* say("Rex", "gift", "I will keep the red scarf quiet.", reply);
        yield* say("Rex", "guest", "red shoes are ugly", {
          context: {
            version: 1,
            guest: { guestMessageId: GuestMessageId.make("guest:1"), name: "Sam", text: "ugly" },
            records: [],
          },
        });
        yield* say("Rex", "boss", "Order red paint", fromBot("Vera"));
        yield* say("Pixel", "other", "Pixel, make the red shoes bigger");
        yield* say("Rex", "now", "which red shoes did I buy?");
        const find = (query: string) =>
          searchPastChats({
            query,
            profileId: bots.Rex.id,
            askingRunId: RunId.make("now"),
          }).pipe(Effect.map((found) => found.map(({ by, text }) => `${by}: ${text}`)));

        const shoes = [
          "you: Lovely, red shoes suit you.",
          "person: I bought the red shoes in Lisbon",
        ];
        expect(yield* find("red shoes")).toEqual(shoes);
        expect(yield* find("shoes bought yesterday")).toEqual(shoes.toReversed());
        expect(yield* find("scarf")).toHaveLength(2);

        const saved = yield* mind.rememberFromMessage({
          threadId: secret.threadId,
          messageId: secret.id,
          text: "Ana gets the scarf",
        });
        yield* mind.forget({ profileId: bots.Rex.id, entryId: saved.id });
        expect(yield* find("scarf")).toEqual([]);
        yield* mind.forgetAll({ profileId: bots.Rex.id });
        expect(yield* find("red shoes")).toEqual([]);
      }).pipe(Effect.provide(Layer.merge(ProjectStore.layer, ThreadSearch.layer))),
    ),
  );

  it.effect("rules reach down a team, the person first and the highest lead next", () =>
    withTeam(({ bots, mind, say, rules }) =>
      Effect.gen(function* () {
        const service = yield* AgentProfileService.AgentProfileService;
        yield* say("Pixel", "vera", "keep it short", fromBot("Vera"));
        yield* mind.rememberFromTurn(turn("Pixel", "vera", "Keep it short"));
        yield* say("Vera", "vera", "logo top left, whole team", fromBot("Nova"));
        yield* mind.rememberFromTurn(turn("Vera", "vera", "Logo top left", "everyone below me"));
        yield* say("Nova", "nova", "no puns from anyone");
        yield* mind.rememberFromTurn(turn("Nova", "nova", "No puns", "everyone below me"));
        yield* say("Nova", "design", "design never uses red");
        yield* mind.rememberFromTurn(turn("Nova", "design", "Never use red", "design"));
        const told = yield* say("Vera", "pixel", "tell Pixel to use big type");
        const passedOn = yield* mind.rememberFromTurn(turn("Vera", "pixel", "Big type", "pixel"));
        expect(passedOn).toMatchObject({ owner: { name: "Pixel" }, passedOnBy: { name: "Vera" } });

        const person = "From the person";
        expect(yield* rules("Pixel")).toEqual([
          `${person}: Big type`,
          `${person}, for the whole team: No puns`,
          `${person}, for the whole team: Never use red`,
          "From Nova, for the whole team: Logo top left",
          "From Vera: Keep it short",
        ]);
        expect(yield* rules("Ivy")).toEqual([
          `${person}, for the whole team: No puns`,
          `${person}, for the whole team: Never use red`,
          "From Nova, for the whole team: Logo top left",
        ]);
        expect(yield* rules("Nova")).toEqual([]);
        expect(yield* rules("Rex")).toEqual([]);

        for (const [name, run, to] of [
          ["Vera", "pixel", "Rex"],
          ["Vera", "pixel", "Nova"],
          ["Pixel", "vera", "Ivy"],
        ] as const) {
          const refused = yield* mind
            .rememberFromTurn(turn(name, run, "Anything", to))
            .pipe(Effect.flip);
          expect([to, refused.reason]).toEqual([to, "not-below-you"]);
        }
        yield* say("Ivy", "ivy", "rhyme");
        expect(
          yield* mind.rememberFromTurn(turn("Ivy", "ivy", "Rhyme", "everyone below me")),
        ).toMatchObject({ owner: { name: "Ivy" } });

        const [all] = teamOf(bots);
        yield* service.organize({ revision: 1, groups: [{ ...all!, botIds: [bots.Rex.id] }] });
        expect(yield* rules("Pixel")).toEqual(["Big type", "Keep it short"]);

        // Vera's chat still has the message, and Vera can read it again after Pixel forgot the rule.
        yield* mind.forget({ profileId: bots.Pixel.id, entryId: passedOn.id });
        const ref = BotMind.messageRef(told);
        const write = {
          text: "Big type",
          mind: { part: "how" as const, passedOnBy: bots.Vera.id },
          private: false,
          author: "owner" as const,
          actor: "learning",
          evidence: [{ kind: "message" as const, ref, quote: told.text }],
        };
        const message = { ref, createdAt: told.createdAt };
        yield* mind.learned(bots.Vera.id, [{ op: "add", owner: bots.Pixel.id, write, message }]);
        expect(yield* rules("Pixel")).toEqual(["Keep it short"]);
      }),
    ),
  );

  it.effect("older moments stay individually removable", () =>
    withTeam(({ bots, mind }) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const profileId = bots.Rex.id;
        for (let i = 0; i < 31; i++) {
          yield* memory.keep(profileId, {
            text: String(i),
            mind: { part: "moment" },
            private: true,
            evidence: [{ kind: "message", ref: "thread:Rex/m:1" }],
            author: "agent",
            actor: "learning",
          });
        }
        const first = yield* mind.read({ profileId, momentPage: 0 });
        expect(first.hasOlderMoments).toBe(true);
        const last = yield* mind.read({ profileId, momentPage: 1 });
        expect(last.entries).toHaveLength(1);
        const entryId = last.entries[0]!.id;
        expect(first.entries.some((entry) => entry.id === entryId)).toBe(false);
        yield* mind.forget({ profileId, entryId });
        expect((yield* mind.read({ profileId, momentPage: 0 })).hasOlderMoments).toBe(false);
      }),
    ),
  );

  it.effect("a session hears what the bot carries once, and only with the person all of it", () =>
    withTeam(({ bots, mind, say }) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const prompt = yield* BotPrompt.BotPrompt;
        const profileId = bots.Rex.id;
        const thread = makeThread(chatOf("Rex"), at, { agentProfile: bindingOf(profileId, "Rex") });
        const session = {
          providerThreadId: ProviderThreadId.make("provider-thread:rex"),
          nativeId: "native:1",
        };
        const keep = (
          text: string,
          part: "about" | "how" | "notes" | "moment",
          isPrivate = false,
          limit?: MemoryLimit,
        ) =>
          memory.keep(profileId, {
            text,
            mind: {
              part,
              ...(part === "notes" ? { projectId: thread.projectId } : {}),
              ...(limit === undefined ? {} : { limit }),
            },
            private: isPrivate,
            evidence: [{ kind: "message", ref: "thread:Rex/m:1", quote: text }],
            author: "agent",
            actor: "learning",
          });
        const send = Effect.fn("send")(function* (
          text: string,
          introduce: boolean,
          overrides?: Partial<OrchestrationV2ConversationMessage>,
          into = session,
        ) {
          const message = yield* say("Rex", text, text, overrides);
          const context = yield* prompt.forMessage({
            thread,
            message,
            session: into,
            introduce,
          });
          yield* context.delivered(into);
          return context;
        });
        yield* keep("Has a sister, Ana", "about");
        yield* keep("Banner waits on the logo", "notes");
        const secret = yield* keep("Is on a diet", "about", true);
        const line = "No peanuts in any food or sauce.";
        yield* keep("Ana has a peanut allergy", "about", true, {
          kinds: ["food"],
          who: "home",
          line,
          approved: true,
        });
        yield* keep("Never mention the divorce", "how", true);
        yield* keep("Takes warfarin", "about", true, { kinds: ["medicine"], who: "home" });

        const work = yield* send("from Nova", true, fromBot("Nova"));
        expect(work.identity).toContain("Banner waits on the logo");
        expect(work.identity).not.toMatch(/Ana|diet/u);
        expect(work.beside).toContain(`the person, their family or guests: ${line}`);
        expect(work.beside).toContain("something private about medicine");
        expect(work.beside).not.toMatch(/Ana|warfarin|divorce/u);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO bot_task_origins VALUES (${thread.id}, ${chatOf("Nova")}, '[]', '[]')`;
        expect((yield* send("more from Nova", false, fromBot("Nova"))).beside).toBe("");

        const first = yield* send("from the person", false);
        expect(first.beside).toContain("Never mention the divorce");
        expect(first.beside).not.toContain("their family or guests");
        expect(first.identity).toBe("");
        expect(first.beside).toContain("About them: Has a sister, Ana");
        expect(first.beside).toContain("Is on a diet");
        expect(first.beside).not.toContain("Banner");
        expect((yield* send("again", false)).beside).not.toContain("<agent_profile_memory>");
        yield* send("Nova after a compaction", true, fromBot("Nova"));
        expect((yield* send("the person after it", false)).beside).toContain("Is on a diet");

        expect(yield* prompt.holdsForgotten(thread, session)).toBe(false);
        yield* mind.forget({ profileId, entryId: secret.id });
        expect(yield* prompt.holdsForgotten(thread, session)).toBe(true);
        const next = { ...session, nativeId: "native:2" };
        const fresh = yield* send("start over", true, undefined, next);
        expect(fresh.identity).toContain("Ana");
        expect(fresh.identity).not.toContain("diet");
        expect(yield* prompt.holdsForgotten(thread, next)).toBe(false);

        const moment = yield* keep("The day the bakery opened", "moment");
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            providerThreadUpdatedEvent(
              "provider:Rex",
              makeProviderThread(thread.id, session.providerThreadId, at),
            ),
          ],
        });
        yield* memory.search(
          { query: "bakery", limit: 5 },
          { owner: false, profileId, withPerson: true, threadId: thread.id, turnId: "run:1" },
        );
        expect(yield* prompt.holdsForgotten(thread, next)).toBe(false);
        yield* mind.forget({ profileId, entryId: moment.id });
        expect(yield* prompt.holdsForgotten(thread, next)).toBe(true);
      }),
    ),
  );

  it.effect("only its own bot reads a skill, while it is on, and no memory search finds it", () =>
    withTeam(({ bots, mind }) =>
      Effect.gen(function* () {
        const memory = yield* LogosMemoryService.LogosMemoryService;
        const profileId = bots.Rex.id;
        const skill = { profileId, name: "Payments review", description: "When they ask" };
        yield* mind.saveSkill({ ...skill, text: "1. Late ones first.", state: "on" });
        const use = { profileId, threadId: chatOf("Rex"), runId: RunId.make("one") };
        const held = mind
          .read({ profileId })
          .pipe(Effect.map(({ entries, skills = [] }) => ({ entries, skill: skills[0]! })));

        expect(yield* readSkill({ ...use, name: "payments review" })).toBe("1. Late ones first.");
        expect(yield* readSkill({ ...use, name: "Other" })).toBeUndefined();
        expect(
          yield* readSkill({ ...use, profileId: bots.Vera.id, name: "Payments review" }),
        ).toBeUndefined();
        const { entries, skill: read } = yield* held;
        expect(entries).toEqual([]);
        expect(read.usedIn).toEqual([{ threadId: use.threadId, runId: use.runId }]);

        const reader = { owner: false, profileId, withPerson: true, threadId: use.threadId };
        const query = "payments late ones first";
        expect(
          (yield* memory.search({ query, limit: 5 }, { ...reader, turnId: "one" })).hits,
        ).toEqual([]);
        expect((yield* memory.recall({ query, profileId, withPerson: true })).text).toBe("");

        yield* mind.saveSkill({ ...skill, entryId: read.id, text: read.text, state: "away" });
        expect(yield* readSkill({ ...use, name: "Payments review" })).toBeUndefined();
      }),
    ),
  );

  it.effect("the provider gets the rules with every message, first, mid-turn or later", () =>
    Effect.gen(function* () {
      const modelSelection = {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5.4",
      } as const;
      const projectId = ProjectId.make("project:iris");
      const started = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const steered = yield* Ref.make<ReadonlyArray<string>>([]);
      const taken = yield* Ref.make<ReadonlyArray<string>>([]);
      const forgotten = yield* Ref.make(false);
      const firstTurnEnds = yield* Deferred.make<void>();
      const layerApp = makeScheduledTaskServiceLayer({
        adapters: [
          makeCapturingCodexAdapter(started, {
            response: "ok",
            modelSelection,
            holdTurn: Deferred.await(firstTurnEnds),
            onSteer: (text) => Ref.update(steered, (all) => [...all, text]),
          }),
        ],
      }).pipe(
        Layer.provide(
          Layer.succeed(BotPrompt.BotPrompt, {
            forMessage: ({ introduce, message }) =>
              Effect.succeed({
                identity: introduce ? "IDENTITY" : "",
                beside: "RULES",
                delivered: () => Ref.update(taken, (all) => [...all, message.text]),
              }),
            holdsForgotten: () => Ref.get(forgotten),
            senderOf: () => Effect.undefined,
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const now = yield* DateTime.now;
        yield* eventSink.write({
          events: [
            threadCreatedEvent(
              "seed:iris",
              makeThread(irisThread, now, { projectId, agentProfile: bindingOf(iris, "Iris") }),
            ),
          ],
        });
        const send = (id: string, text: string) =>
          threads.sendToThread({
            commandId: CommandId.make(`command:${id}`),
            projectId,
            threadId: irisThread,
            messageId: MessageId.make(id),
            text,
            attachments: [],
            modelSelection,
            createdBy: "user",
            creationSource: "web",
            mode: "auto",
          });
        const until = (
          eventType: "provider-turn.updated" | "run.updated",
          status: string,
          ordinal = 1,
        ) =>
          threads
            .streamStoredEventsFrom({ threadId: irisThread, afterSequence: 0, eventType })
            .pipe(
              Stream.filter(
                ({ event }) =>
                  event.type === eventType &&
                  event.payload.status === status &&
                  event.payload.ordinal === ordinal,
              ),
              Stream.runHead,
            );
        yield* send("m:first", "Make a banner");
        yield* worker.drain();
        yield* until("provider-turn.updated", "running");
        yield* send("m:second", "Bigger letters");
        yield* worker.drain();
        yield* Deferred.succeed(firstTurnEnds, undefined);
        yield* until("run.updated", "completed");
        yield* worker.drain();
        yield* send("m:third", "Now a flyer");
        yield* worker.drain();
        yield* until("run.updated", "completed", 2);
        yield* worker.drain();
        yield* Ref.set(forgotten, true);
        yield* send("m:fourth", "And a card");
        yield* worker.drain();
      }).pipe(Effect.provide(layerApp));

      const [first, later, fresh] = yield* Ref.get(started);
      expect(first?.text).toContain("IDENTITY");
      expect(first?.text.endsWith("RULES\n\nUser message:\nMake a banner")).toBe(true);
      expect(yield* Ref.get(steered)).toEqual(["RULES\n\nUser message:\nBigger letters"]);
      expect(later?.text).toBe("RULES\n\nUser message:\nNow a flyer");
      expect(fresh?.text).toContain("IDENTITY");
      expect(fresh?.text).toContain("Make a banner");
      expect(fresh?.text.endsWith("RULES\n\nUser message:\nAnd a card")).toBe(true);
      expect(yield* Ref.get(taken)).toEqual([
        "Make a banner",
        "Bigger letters",
        "Now a flyer",
        "And a card",
      ]);
    }),
  );
});
