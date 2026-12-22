import {
  botMentionSource,
  type AgentProfileId,
  type AgentProfileSummary,
  type MemoryRememberInput,
  type NodeId,
  type OrchestrationV2ThreadProjection,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";

/** Literal in every language: the reply is matched against it. */
const CLEAR = "Review: clear";
const CHANGES = "Review: changes needed";
const VERDICT = /^[\s*_#>`]*review:\s*(clear|changes needed)\b[\s*_`.,:;–—-]*/iu;
const EXCERPT_MAX_CHARS = 200;

export type BotReviewState = "working" | "changes" | "clear" | "reported" | "failed";

export interface BotReview {
  readonly taskId: NodeId;
  readonly profileId: AgentProfileId;
  readonly childThreadId: ThreadId | null;
  readonly title: string | null;
  readonly state: BotReviewState;
  readonly excerpt: string;
}

export const BOT_REVIEW_REQUEST = msg`Review the current changes for edge cases. Cite the relevant lines and suggest a regression test. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;
export const BOT_RECHECK_REQUEST = msg`Check whether the issues you reported are fixed, and look for new ones. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;

export const BOT_REVIEW_STATE_LABEL = {
  working: msg({ context: "state of a bot asked into a thread" })`Working`,
  changes: msg({ context: "state of a bot asked into a thread" })`Changes needed`,
  clear: msg({ context: "state of a bot asked into a thread" })`Clear`,
  reported: msg({ context: "state of a bot asked into a thread" })`Replied`,
  failed: msg({ context: "state of a bot asked into a thread" })`Didn’t finish`,
} as const;

/** Draft text that calls a bot in, ready to edit before sending. */
export function botRequestDraft(profileId: AgentProfileId, request = ""): string {
  return `${botMentionSource(profileId)} ${request}`;
}

/** Adds text to a draft without touching what is already written. */
export function appendToDraft(draft: string, text: string): string {
  return draft.trim() === "" ? text : `${draft.trimEnd()} ${text}`;
}

function stateOf(
  status: OrchestrationV2ThreadProjection["subagents"][number]["status"],
  result: string,
): BotReviewState {
  if (status === "failed" || status === "cancelled" || status === "interrupted") return "failed";
  if (status !== "completed") return "working";
  const verdict = VERDICT.exec(result)?.[1]?.toLowerCase();
  return verdict === undefined ? "reported" : verdict === "clear" ? "clear" : "changes";
}

/**
 * The latest call-in per bot, oldest first. "Changes needed" stays until that bot looks again;
 * every other finished call-in leaves once the person sends their next message.
 */
export function botReviews(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "subagents"> | null | undefined,
): ReadonlyArray<BotReview> {
  if (projection == null || projection.subagents.length === 0) return [];
  const latest = new Map<AgentProfileId, OrchestrationV2ThreadProjection["subagents"][number]>();
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  for (const task of projection.subagents) {
    if (task.origin !== "app_owned" || task.createdBy !== "user") continue;
    if (task.agentProfileId === undefined) continue;
    if (task.runId !== null && runs.get(task.runId)?.status === "rolled_back") continue;
    const seen = latest.get(task.agentProfileId);
    if (seen === undefined || startedAt(seen) <= startedAt(task)) {
      latest.set(task.agentProfileId, task);
    }
  }
  const lastSentAt = projection.runs.reduce(
    (last, run) =>
      run.delegatedCompletion === undefined && run.status !== "rolled_back"
        ? Math.max(last, DateTime.toEpochMillis(run.requestedAt))
        : last,
    0,
  );
  return [...latest.values()]
    .sort((left, right) => startedAt(left) - startedAt(right))
    .flatMap((task): BotReview[] => {
      const result = task.result ?? "";
      const state = stateOf(task.status, result);
      const finishedAt = DateTime.toEpochMillis(task.completedAt ?? task.updatedAt);
      if (state !== "working" && state !== "changes" && lastSentAt > finishedAt) return [];
      const text = result.replace(VERDICT, "").replace(/\s+/gu, " ").trim();
      return [
        {
          taskId: task.id,
          profileId: task.agentProfileId!,
          childThreadId: task.childThreadId,
          title: task.title,
          state,
          excerpt:
            text.length <= EXCERPT_MAX_CHARS
              ? text
              : `${text.slice(0, EXCERPT_MAX_CHARS - 1).trimEnd()}…`,
        },
      ];
    });
}

function startedAt(task: OrchestrationV2ThreadProjection["subagents"][number]): number {
  return DateTime.toEpochMillis(task.startedAt ?? task.updatedAt);
}

/** A rule for the whole project, with the bot's answer kept as where it came from. */
export function botRuleInput(input: {
  readonly text: string;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly review: Pick<BotReview, "childThreadId" | "excerpt">;
}): MemoryRememberInput {
  return {
    kind: "procedural.rule",
    text: input.text.trim(),
    scope: { kind: "project", projectId: input.projectId },
    evidence: [
      {
        kind: "thread",
        ref: input.review.childThreadId ?? input.threadId,
        ...(input.review.excerpt === "" ? {} : { quote: input.review.excerpt }),
      },
    ],
  };
}

const DISMISSED_MAX = 100;

/** Dismissals name one call-in, so the same bot's next one shows again. */
export function dismissBotReview(
  dismissed: ReadonlyArray<string>,
  taskId: string,
): ReadonlyArray<string> {
  return [...dismissed.filter((id) => id !== taskId), taskId].slice(-DISMISSED_MAX);
}

export type BotCompanionMood = "needs-you" | "working" | "done" | "idle";

export const BOT_COMPANION_MOOD_LABEL = {
  "needs-you": msg({ context: "what a bot companion is doing" })`needs you`,
  working: msg({ context: "what a bot companion is doing" })`working`,
  done: msg({ context: "what a bot companion is doing" })`done`,
  idle: msg({ context: "what a bot companion is doing" })`here`,
} as const;

/** The bot that keeps a thread company: its own, else the last one called in, else the first. */
export function botCompanion(input: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly threadProfileId: AgentProfileId | null | undefined;
  readonly reviews: ReadonlyArray<BotReview>;
  readonly needsYou: boolean;
  readonly working: boolean;
}): { readonly profile: AgentProfileSummary; readonly mood: BotCompanionMood } | null {
  const last = input.reviews.at(-1);
  const byId = (id: AgentProfileId | null | undefined) =>
    id == null ? undefined : input.profiles.find((profile) => profile.id === id);
  const profile = byId(input.threadProfileId) ?? byId(last?.profileId) ?? input.profiles[0];
  if (profile === undefined) return null;
  const mood = input.needsYou
    ? "needs-you"
    : input.working || input.reviews.some((review) => review.state === "working")
      ? "working"
      : input.reviews.some((review) => review.state === "changes")
        ? "needs-you"
        : last !== undefined
          ? "done"
          : "idle";
  return { profile, mood };
}

/** A companion position as fractions of the free space, so it survives a resize or rotation. */
export interface CompanionPosition {
  readonly x: number;
  readonly y: number;
}

export function clampCompanion(position: CompanionPosition): CompanionPosition {
  "worklet";
  const clamp = (value: number) => {
    "worklet";
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  };
  return { x: clamp(position.x), y: clamp(position.y) };
}
