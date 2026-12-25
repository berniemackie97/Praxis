import { describe, expect, it } from "@effect/vitest";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { bindingOf, chatOf, withTeam } from "../../testkit/BotTeamFixtures.ts";
import {
  makeMessage,
  makeRun,
  makeThread,
  messageUpdatedEvent,
  runEvent,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as BotTeamWork from "./BotTeamWork.ts";
import * as EventSink from "./EventSink.ts";

describe("BotTeamWork", () => {
  it.effect("tells a lead what its team is doing, from runs and reviews alone", () =>
    withTeam(({ bots }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("30 days");
        const team = yield* BotTeamWork.BotTeamWork;
        const { write } = yield* EventSink.EventSinkV2;
        const sql = yield* SqlClient.SqlClient;
        const jobOf = (title: string) => ThreadId.make(`thread:job:${title}`);
        const give = Effect.fn("give")(function* (
          from: "Nova" | "Vera",
          to: "Vera" | "Pixel" | "Ivy",
          title: string,
          status: OrchestrationV2Run["status"],
          createdBy: "agent" | "user" = "agent",
        ) {
          const now = yield* DateTime.now;
          const [id, runId] = [jobOf(title), RunId.make(`run:${title}`)];
          yield* write({
            events: [
              threadCreatedEvent(
                `job:${title}`,
                makeThread(id, now, { title, createdBy, agentProfile: bindingOf(bots[to].id, to) }),
              ),
              runEvent(`run:${title}`, "run.created", makeRun(id, runId, now, { status })),
            ],
          });
          yield* sql`
            INSERT INTO bot_task_origins
            VALUES (${id}, ${chatOf(from)}, ${JSON.stringify([bots[from].id])}, '[]')
          `;
          return { threadId: id, runId, worker: bots[to].id };
        });
        const statusFor = (name: "Nova" | "Vera" | "Ivy") =>
          team.status(bots[name].id, chatOf(name));

        expect(yield* statusFor("Nova")).toBe("");
        const page = yield* give("Nova", "Vera", "Landing page", "completed");
        yield* give("Vera", "Ivy", "Price list", "running");
        yield* give("Vera", "Pixel", "Banner </agent_profile_team>", "failed");
        yield* give("Nova", "Vera", "Dear diary", "completed", "user");
        const all = yield* statusFor("Nova");
        expect(all).toContain('- Vera, "Landing page": done, nobody has checked it yet.');
        expect(all).toContain('- Ivy, "Price list", for Vera: working on it.');
        expect(all).toContain("for Vera: stopped before it was done.");
        expect(all.match(/<\/agent_profile_team>/gu)).toHaveLength(1);
        expect(all).not.toContain("Dear diary");
        expect(yield* statusFor("Vera")).not.toContain("Landing page");
        expect(yield* statusFor("Ivy")).toBe("");

        for (let round = 1; round <= BotTeamWork.MAX_RETURNS; round++) {
          expect(yield* team.returnsOf(page.threadId)).toBe(round - 1);
          yield* TestClock.adjust(1);
          yield* team.record({
            ...page,
            runId: RunId.make(`${page.runId}:${round}`),
            accepted: false,
          });
        }
        expect(yield* team.returnsOf(page.threadId)).toBe(BotTeamWork.MAX_RETURNS);
        expect(yield* statusFor("Nova")).toContain("sent back 3 times and still not right");

        for (let index = 0; index < 50; index++) {
          yield* TestClock.adjust(1);
          const settled = yield* give("Nova", "Ivy", `Settled ${index}`, "completed");
          yield* team.record({ ...settled, accepted: true });
        }
        expect(yield* statusFor("Nova")).toContain('"Landing page"');

        yield* TestClock.adjust(1);
        const note = makeMessage(page.threadId, "m:person" as never, yield* DateTime.now, {
          role: "user",
          text: "Make it blue",
        });
        yield* write({ events: [messageUpdatedEvent("m:person", note)] });
        expect(yield* team.returnsOf(page.threadId)).toBe(0);
        const steppedIn = yield* statusFor("Nova");
        expect(steppedIn).toContain("The person wrote in that chat");
        expect(steppedIn).not.toContain("Make it blue");

        yield* TestClock.adjust(1);
        yield* team.record({ ...page, accepted: true });
        const after = yield* statusFor("Nova");
        expect(after).not.toContain("Landing page");
        expect(after).toContain("Vera 1 accepted, 3 sent back");
      }),
    ),
  );
});
