import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { MessageId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  botReviewDraft,
  botRequestDraft,
  botRetryDraft,
  botReviewActions,
  botReviewGroups,
  botRepliesByMessage,
  botReviewOffer,
  botReviews,
  dismissBotReview,
} from "./botReviews.ts";

type Projection = Pick<
  OrchestrationV2ThreadProjection,
  "runs" | "messages" | "subagents" | "checkpoints"
>;
type Task = Projection["subagents"][number];

const at = (minute: number) => DateTime.makeUnsafe(minute * 60_000);
const run = (id: string, minute: number, status = "completed") =>
  ({
    id: RunId.make(id),
    ordinal: minute + 1,
    userMessageId: MessageId.make(`message-${id}`),
    status,
    requestedAt: at(minute),
  }) as Projection["runs"][number];
/** The message that wakes the thread with a bot's answer. */
const report = (runId: string) =>
  ({
    id: MessageId.make(`message-${runId}`),
    delegatedCompletion: { parentRunId: RunId.make("r1"), generation: 1, taskIds: [] },
  }) as unknown as Projection["messages"][number];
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
    prompt: "",
    model: null,
    startedAt: at(minute),
    completedAt: at(minute + 1),
    updatedAt: at(minute + 1),
    ...patch,
  }) as Task;
const states = (projection: Pick<Projection, "runs" | "subagents"> & Partial<Projection>) =>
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

  it("keeps every answer in order, and lets only a bot's latest one be acted on", () => {
    const first = task("first", "a", 1, { result: "Review: changes needed" });
    const again = task("again", "a", 6, { result: "Review: clear" });
    const reviews = botReviews({
      runs: [run("r1", 0), run("r2", 5)],
      subagents: [again, task("other", "b", 2), first],
    });
    expect(reviews.map((review) => [review.taskId, review.current, review.rechecked])).toEqual([
      ["first", false, false],
      ["other", true, false],
      ["again", true, false],
    ]);
  });

  it("marks a second look and keeps bots asked in one message together", () => {
    const first = task("first", "a", 1, { result: "Review: changes needed" });
    const again = task("again", "a", 6, {
      prompt: "@Fern Check the fix.",
      result: "Review: clear",
      runId: RunId.make("r2"),
    });
    const other = task("other", "b", 6, { result: "Review: clear", runId: RunId.make("r2") });
    const reviews = botReviews(
      {
        runs: [run("r1", 0), run("r2", 5)],
        subagents: [first, again, other],
      },
      () => "Check the fix.",
    );
    expect(reviews.map((review) => [review.taskId, review.rechecked])).toEqual([
      ["first", false],
      ["again", true],
      ["other", false],
    ]);
    expect(
      botRepliesByMessage(reviews)
        .get("message-r2")
        ?.map((item) => item.taskId),
    ).toEqual(["again", "other"]);
    expect(botReviewGroups(reviews).map((group) => group.reviews.length)).toEqual([1, 2]);
  });

  it("keeps an answer after its report wakes the thread, and offers no new review", () => {
    const checkpoint = (runId: string) =>
      ({
        runId: RunId.make(runId),
        status: "ready",
        files: [{ path: "cart.ts" }],
      }) as unknown as Projection["checkpoints"][number];
    const projection = {
      runs: [run("r1", 0), run("report", 3)],
      messages: [report("report")],
      subagents: [task("a", "a", 1, { runId: RunId.make("r1"), result: "Review: clear" })],
      checkpoints: [checkpoint("r1"), checkpoint("report")],
    };
    expect(states(projection)).toEqual([["a", "clear", ""]]);
    expect(botReviewOffer(projection)).toBeNull();
    expect(botReviewOffer({ ...projection, subagents: [] })).toEqual({
      key: "offer:r1",
      fileCount: 1,
      files: ["cart.ts"],
    });
  });

  it("offers no request while the composer cannot take one, and always a way to stop or look", () => {
    const actions = (state: "changes" | "working" | "clear", patch = {}) =>
      botReviewActions({
        review: {
          state,
          rechecked: true,
          childThreadId: ThreadId.make("child"),
          current: true,
          reply: "",
        },
        fix: "none",
        canSend: true,
        canOperate: true,
        known: true,
        canRemember: true,
        ...patch,
      });
    expect(actions("changes")).toEqual(["fix", "recheck", "remember", "open"]);
    expect(actions("changes", { fix: "saved" })[0]).toBe("resume");
    expect(actions("clear")).toEqual(["reopen", "remember", "open"]);
    expect(actions("changes", { canSend: false })).toEqual(["remember", "open"]);
    expect(actions("changes", { known: false })).toEqual(["fix", "remember", "open"]);
    expect(actions("changes", { canRemember: false })).toEqual(["fix", "recheck", "open"]);
    expect(actions("working")).toEqual(["stop", "open"]);
    const older = { state: "changes" as const, rechecked: false, childThreadId: null };
    expect(actions("changes", { review: { ...older, current: false, reply: "Line 4" } })).toEqual([
      "quote",
    ]);
  });

  it("never turns paths or quoted requests into extra invitations", () => {
    const id = AgentProfileId.make("Pico");
    expect(botReviewDraft([id], 'Focus on "a @bot:other.ts".')).toBe(
      '@bot:Pico Focus on "a ＠bot:other.ts".',
    );
    expect(botRetryDraft({ profileId: id, prompt: "@bot:other Check." }, [], "Again")).toBe(
      "@bot:Pico ＠bot:other Check.",
    );
  });

  it("asks only the bot that failed again, in the words of the first request", () => {
    const profileId = AgentProfileId.make("a");
    expect(
      botRetryDraft({ profileId, prompt: "@Pico @Fern Check it." }, ["Fern", "Pico"], "Again"),
    ).toBe(botRequestDraft(profileId, "Check it."));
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
