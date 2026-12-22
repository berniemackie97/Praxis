import {
  AgentProfileId,
  NodeId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { botReviews, dismissBotReview } from "./botReviews.ts";

type Projection = Pick<OrchestrationV2ThreadProjection, "runs" | "subagents">;
type Task = Projection["subagents"][number];

const at = (minute: number) => DateTime.makeUnsafe(minute * 60_000);
const run = (id: string, minute: number, status = "completed") =>
  ({ id: RunId.make(id), status, requestedAt: at(minute) }) as Projection["runs"][number];
const task = (id: string, bot: string, minute: number, patch: Partial<Task> = {}) =>
  ({
    id: NodeId.make(id),
    runId: null,
    origin: "app_owned",
    createdBy: "user",
    agentProfileId: AgentProfileId.make(bot),
    childThreadId: ThreadId.make(`thread-${id}`),
    title: null,
    status: "completed",
    result: "Looks fine.",
    startedAt: at(minute),
    completedAt: at(minute + 1),
    updatedAt: at(minute + 1),
    ...patch,
  }) as Task;
const states = (projection: Projection) =>
  botReviews(projection).map((review) => [review.taskId, review.state, review.excerpt]);

describe("botReviews", () => {
  it("reads the verdict from the start of a reply and leaves it out of the excerpt", () => {
    expect(
      states({
        runs: [run("r", 0)],
        subagents: [
          task("a", "a", 1, { result: "**Review: changes needed**\n\nLine 4 drops input." }),
          task("b", "b", 2, { result: "Review: clear. All good." }),
          task("c", "c", 3, { result: "I would not write Review: clear here." }),
          task("d", "d", 4, { status: "running", result: null }),
          task("e", "e", 5, { status: "failed", result: null }),
        ],
      }),
    ).toEqual([
      ["a", "changes", "Line 4 drops input."],
      ["b", "clear", "All good."],
      ["c", "reported", "I would not write Review: clear here."],
      ["d", "working", ""],
      ["e", "failed", ""],
    ]);
  });

  it("keeps requested changes open past later messages until the same bot looks again", () => {
    const changes = task("first", "a", 1, { result: "Review: changes needed" });
    const other = task("other", "b", 1);
    const runs = [run("r1", 0), run("r2", 5)];
    expect(states({ runs, subagents: [changes, other] })).toEqual([["first", "changes", ""]]);
    expect(
      states({ runs, subagents: [changes, task("again", "a", 6, { result: "Review: clear" })] }),
    ).toEqual([["again", "clear", ""]]);
  });

  it("skips agent-started helpers and call-ins from a rolled back message", () => {
    expect(
      states({
        runs: [run("gone", 0, "rolled_back")],
        subagents: [
          task("helper", "a", 1, { createdBy: "agent" }),
          task("undone", "b", 1, { runId: RunId.make("gone") }),
        ],
      }),
    ).toEqual([]);
  });

  it("dismisses one call-in without growing forever", () => {
    let dismissed: ReadonlyArray<string> = [];
    for (let index = 0; index < 150; index += 1) {
      dismissed = dismissBotReview(dismissed, `task-${index}`);
    }
    expect(dismissed).toHaveLength(100);
    expect(dismissed.at(-1)).toBe("task-149");
  });
});
