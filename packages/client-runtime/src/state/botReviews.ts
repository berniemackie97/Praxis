import {
  botMentionSource,
  type AgentProfileId,
  type AgentProfileSummary,
  type MemoryRememberInput,
  type NodeId,
  type OrchestrationV2ThreadProjection,
  type ProjectId,
  type RunId,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";

import type { ThreadStructure } from "./models.ts";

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
  /** The message that asked for it: bots asked together share one. */
  readonly runId: RunId | null;
  /** The bot asked for changes before and has now looked again. */
  readonly rechecked: boolean;
  /** Ended by the person, not by a failure. */
  readonly stopped: boolean;
  /** As much of the reply as this client holds; `replyItem` reads the rest. */
  readonly reply: string;
  readonly replyItem: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
    readonly revision: string;
  } | null;
  readonly prompt: string;
  readonly model: string | null;
  readonly startedAt: number;
  readonly finishedAt: number | null;
}

export const BOT_REVIEW_REQUEST = msg`Review the current changes for edge cases. Cite the relevant lines and suggest a regression test. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;
const BOT_RECHECK_REQUEST = msg`Check whether the issues you reported are fixed, and look for new ones. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;

const BOT_REVIEW_STATE_LABEL = {
  working: msg({ context: "state of a bot asked into a thread" })`Working`,
  changes: msg({ context: "state of a bot asked into a thread" })`Changes needed`,
  clear: msg({ context: "state of a bot asked into a thread" })`Clear`,
  reported: msg({ context: "state of a bot asked into a thread" })`Replied`,
  failed: msg({ context: "state of a bot asked into a thread" })`Didn’t finish`,
} as const;

export const BOT_RETRY_REQUEST = msg`Your last attempt didn’t finish. Please try again.`;
const BOT_REOPEN_REQUEST = msg`This still isn’t fixed. Look again. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;

const VERIFIED = msg({ context: "a bot checked its own finding again and it is fixed" })`Verified`;
const REOPENED = msg({
  context: "a bot checked its own finding again and it is not fixed",
})`Reopened`;

const STOPPED = msg({ context: "a bot was stopped before it finished" })`Stopped`;

/** What to show for a review: a second look says whether the first finding held. */
export function botReviewLabel(review: Pick<BotReview, "state" | "rechecked" | "stopped">) {
  if (review.stopped) return STOPPED;
  if (review.rechecked && review.state === "clear") return VERIFIED;
  if (review.rechecked && review.state === "changes") return REOPENED;
  return BOT_REVIEW_STATE_LABEL[review.state];
}

/** Draft text that calls a bot in, ready to edit before sending. */
export function botRequestDraft(profileId: AgentProfileId, request = ""): string {
  return `${botMentionSource(profileId)} ${request}`;
}

/** One request for one reviewer, or for two whose answers can be compared. */
export function botReviewDraft(reviewers: ReadonlyArray<AgentProfileId>, request: string): string {
  return `${reviewers.map((id) => botMentionSource(id)).join(" ")} ${request}`;
}

/** Asks an unfinished bot again, in the words it was first asked. `names` are the bots' names. */
export function botRetryDraft(
  review: Pick<BotReview, "profileId" | "prompt">,
  names: ReadonlyArray<string>,
  fallback: string,
): string {
  // The prompt opens with the names it was sent to; only this bot is asked again.
  let prompt = review.prompt.trim();
  for (;;) {
    const name = names.find((candidate) => prompt.startsWith(`@${candidate}`));
    if (name === undefined) break;
    prompt = prompt.slice(name.length + 1).trimStart();
  }
  return botRequestDraft(
    review.profileId,
    prompt === "" || prompt.endsWith("…") ? fallback : prompt,
  );
}

export type BotReviewAction =
  | "fix"
  | "resume"
  | "recheck"
  | "retry"
  | "reopen"
  | "ask"
  | "remember"
  | "stop"
  | "open";

export const BOT_REVIEW_ACTION_LABEL = {
  fix: msg`Draft fix`,
  resume: msg`Resume fix`,
  recheck: msg`Recheck`,
  retry: msg`Try again`,
  reopen: msg`Reopen`,
  ask: msg`Ask again`,
  remember: msg`Remember rule`,
  stop: msg({ context: "stop a bot that is working" })`Stop`,
  open: msg`Open thread`,
} as const satisfies Record<BotReviewAction, unknown>;

/** What the person can do about one bot's answer now, in the order to offer it. */
export function botReviewActions(input: {
  readonly review: Pick<BotReview, "state" | "rechecked" | "childThreadId">;
  /** Whether the fix drafted from this finding is in the composer or put aside. */
  readonly fix: "none" | "drafting" | "saved";
  /** The composer takes a request now. */
  readonly canSend: boolean;
  readonly canOperate: boolean;
  /** The bot still exists, so it can be asked again. */
  readonly known: boolean;
  /** In a project, on a connection that may write its memory: the desktop app at the computer. */
  readonly canRemember: boolean;
}): ReadonlyArray<BotReviewAction> {
  const { state, rechecked, childThreadId } = input.review;
  const actions: BotReviewAction[] = [];
  if (input.canSend && state === "changes" && input.fix !== "drafting") {
    actions.push(input.fix === "saved" ? "resume" : "fix");
  }
  if (input.canSend && input.known) {
    if (state === "changes") actions.push("recheck");
    else if (state === "failed") actions.push("retry");
    else if (state === "clear" && rechecked) actions.push("reopen");
    else if (state === "clear" || state === "reported") actions.push("ask");
  }
  if (
    input.canRemember &&
    (state === "changes" || state === "reported" || (state === "clear" && rechecked))
  ) {
    actions.push("remember");
  }
  if (state === "working" && input.canOperate) actions.push("stop");
  if (childThreadId !== null) actions.push("open");
  return actions;
}

/** The request an action drafts, or null for one that does not write a message. */
export function botReviewActionDraft(
  action: BotReviewAction,
  review: Pick<BotReview, "profileId" | "prompt">,
  names: ReadonlyArray<string>,
  resolve: (message: typeof BOT_RETRY_REQUEST) => string,
): string | null {
  switch (action) {
    case "recheck":
      return botRequestDraft(review.profileId, resolve(BOT_RECHECK_REQUEST));
    case "reopen":
      return botRequestDraft(review.profileId, resolve(BOT_REOPEN_REQUEST));
    case "ask":
      return botRequestDraft(review.profileId);
    case "retry":
      return botRetryDraft(review, names, resolve(BOT_RETRY_REQUEST));
    default:
      return null;
  }
}

const REVIEWER_JOB = /review|test|qa\b|quality|audit|security|critic|check/iu;

/** Bots in the order to suggest them as reviewers: those whose name or role says so come first. */
export function suggestedReviewers(
  profiles: ReadonlyArray<AgentProfileSummary>,
): ReadonlyArray<AgentProfileSummary> {
  const fits = (profile: AgentProfileSummary) =>
    REVIEWER_JOB.test(`${profile.name} ${profile.description ?? ""}`) ? 0 : 1;
  return [...profiles].sort((left, right) => fits(left) - fits(right));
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
  projection:
    | (Pick<ThreadStructure, "runs" | "messages" | "subagents"> &
        Partial<Pick<ThreadStructure, "turnItems">>)
    | null
    | undefined,
): ReadonlyArray<BotReview> {
  if (projection == null || projection.subagents.length === 0) return [];
  const latest = new Map<AgentProfileId, OrchestrationV2ThreadProjection["subagents"][number]>();
  const askers = new Map<AgentProfileId, Set<NodeId>>();
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  for (const task of projection.subagents) {
    if (task.origin !== "app_owned" || task.createdBy !== "user") continue;
    if (task.agentProfileId === undefined) continue;
    if (task.runId !== null && runs.get(task.runId)?.status === "rolled_back") continue;
    if (stateOf(task.status, task.result ?? "") === "changes") {
      askers.set(
        task.agentProfileId,
        (askers.get(task.agentProfileId) ?? new Set<NodeId>()).add(task.id),
      );
    }
    const seen = latest.get(task.agentProfileId);
    if (seen === undefined || startedAt(seen) <= startedAt(task)) {
      latest.set(task.agentProfileId, task);
    }
  }
  const sentAt = lastSentAt(projection);
  return [...latest.values()]
    .sort((left, right) => startedAt(left) - startedAt(right))
    .flatMap((task): BotReview[] => {
      const result = task.result ?? "";
      const state = stateOf(task.status, result);
      const finishedAt = DateTime.toEpochMillis(task.completedAt ?? task.updatedAt);
      if (state !== "working" && state !== "changes" && sentAt > finishedAt) return [];
      const reply = botReplyText(result);
      // The finding itself; its evidence follows in later paragraphs.
      const text = (reply.split(/\n\s*\n/u)[0] ?? "")
        .replace(/^#+\s+/gmu, "")
        .replace(/\*\*(.+?)\*\*|`([^`]+)`/gu, "$1$2")
        .replace(/\s+/gu, " ");
      const item = projection.turnItems?.find(
        (candidate) => candidate.type === "subagent" && candidate.subagentId === task.id,
      );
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
          runId: task.runId,
          rechecked: [...(askers.get(task.agentProfileId!) ?? [])].some((id) => id !== task.id),
          stopped: task.status === "cancelled" || task.status === "interrupted",
          reply,
          replyItem:
            state === "working" || item?.type !== "subagent"
              ? null
              : {
                  threadId: item.threadId,
                  itemId: item.id,
                  revision: DateTime.formatIso(item.updatedAt),
                },
          prompt: task.prompt,
          model: task.executedModel ?? task.modelSelection?.model ?? task.model,
          startedAt: startedAt(task),
          finishedAt: state === "working" ? null : finishedAt,
        },
      ];
    });
}

/** The full reply without its verdict line. */
export function botReplyText(result: string): string {
  return result.replace(VERDICT, "").trim();
}

export interface BotReviewGroup {
  readonly key: string;
  readonly reviews: ReadonlyArray<BotReview>;
}

/** Bots asked in one message, together, so their answers can be compared. */
export function botReviewGroups(reviews: ReadonlyArray<BotReview>): ReadonlyArray<BotReviewGroup> {
  const groups = new Map<string, BotReview[]>();
  for (const review of reviews) {
    const key = review.runId ?? review.taskId;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [review]);
    else group.push(review);
  }
  return [...groups].map(([key, members]) => ({ key, reviews: members }));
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

/**
 * The changes to offer for review: those since the person's last message, once the thread is idle
 * and unless they asked a bot with that message. The key dismisses the offer like a review.
 */
export function botReviewOffer(
  projection:
    | Pick<ThreadStructure, "runs" | "messages" | "checkpoints" | "subagents">
    | null
    | undefined,
): { readonly key: string; readonly fileCount: number } | null {
  if (projection == null) return null;
  const sent = sentRuns(projection).reduce<ThreadStructure["runs"][number] | undefined>(
    (last, run) => (last === undefined || run.ordinal > last.ordinal ? run : last),
    undefined,
  );
  if (sent === undefined) return null;
  const since = projection.runs.filter(
    (run) => run.ordinal >= sent.ordinal && run.status !== "rolled_back",
  );
  if (since.some((run) => run.status !== "completed")) return null;
  const ids = new Set(since.map((run) => run.id));
  const asked = projection.subagents.some(
    (task) => task.createdBy === "user" && task.runId !== null && ids.has(task.runId),
  );
  if (asked) return null;
  const checkpoints = projection.checkpoints.filter(
    (checkpoint) =>
      checkpoint.runId !== null && ids.has(checkpoint.runId) && checkpoint.status === "ready",
  );
  const fileCount = Math.max(
    new Set(checkpoints.flatMap((checkpoint) => checkpoint.files.map((file) => file.path))).size,
    // The wire may carry only the first files of a large change.
    ...checkpoints.map((checkpoint) => checkpoint.filesTotal?.count ?? 0),
  );
  return fileCount === 0 ? null : { key: `offer:${sent.id}`, fileCount };
}

/** The runs someone's message started; a bot's report coming back starts one of its own. */
function sentRuns(projection: Pick<ThreadStructure, "runs" | "messages">) {
  const reports = new Set(
    projection.messages
      .filter(
        (message) =>
          message.delegatedCompletion !== undefined || message.notification !== undefined,
      )
      .map((message) => message.id),
  );
  return projection.runs.filter(
    (run) => run.status !== "rolled_back" && !reports.has(run.userMessageId),
  );
}

/** When the person last sent a message here. */
export function lastSentAt(
  projection: Pick<ThreadStructure, "runs" | "messages"> | null | undefined,
): number {
  if (projection == null) return 0;
  return sentRuns(projection).reduce(
    (last, run) => Math.max(last, DateTime.toEpochMillis(run.requestedAt)),
    0,
  );
}

const DISMISSED_MAX = 100;

/** Dismissals name one call-in, so the same bot's next one shows again. */
export function dismissBotReview(
  dismissed: ReadonlyArray<string>,
  taskId: string,
): ReadonlyArray<string> {
  return [...dismissed.filter((id) => id !== taskId), taskId].slice(-DISMISSED_MAX);
}

export function restoreBotReview(
  dismissed: ReadonlyArray<string>,
  taskId: string,
): ReadonlyArray<string> {
  return dismissed.filter((id) => id !== taskId);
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
