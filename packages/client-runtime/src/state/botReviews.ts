import { botMentionSource } from "@t3tools/contracts/botMention";
import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { MemoryRememberInput } from "@t3tools/contracts/logosMemory";
import type {
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";

import { botRole } from "./botConversations.ts";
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
  readonly messageId: string | null;
  /** This bot's latest answer here; a request about an older one would be about old work. */
  readonly current: boolean;
  /** The bot asked for changes before and has now looked again. */
  readonly rechecked: boolean;
  /** Ended by the person, not by a failure. */
  readonly stopped: boolean;
  /** As much of the reply as this client holds; `replyItem` reads the rest. */
  readonly reply: string;
  /** The server sent only a preview of the reply, on one line. */
  readonly cut: boolean;
  readonly replyItem: {
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
    readonly revision: string;
  } | null;
  readonly prompt: string;
  readonly progress: string | null;
  readonly model: string | null;
  readonly startedAt: number;
  readonly finishedAt: number | null;
}

export const BOT_ALL_CHANGES = msg("All changes");
const BOT_REVIEW_FOCUS = (path: string) => msg`Focus on ${{ path: JSON.stringify(path) }}.`;

const BOT_REVIEW_REQUEST = msg`Review the current changes for edge cases. Cite the relevant lines and suggest a regression test. Start your reply with "${{ clear: CLEAR }}" or "${{ changes: CHANGES }}".`;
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

// Quoted replies and file names can contain mention syntax. They must never invite another bot.
export function botDraftText(text: string): string {
  return text.replace(/(^|\s)@bot:/gu, "$1＠bot:");
}

export function botReviewRequest(
  file: string,
  resolve: (message: typeof BOT_REVIEW_REQUEST) => string,
) {
  return file
    ? `${resolve(BOT_REVIEW_FOCUS(file))} ${resolve(BOT_REVIEW_REQUEST)} `
    : `${resolve(BOT_REVIEW_REQUEST)} `;
}

/** One request for one reviewer, or for two whose answers can be compared. */
export function botReviewDraft(reviewers: ReadonlyArray<AgentProfileId>, request: string): string {
  return `${reviewers.map((id) => botMentionSource(id)).join(" ")} ${botDraftText(request)}`;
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
    prompt === "" || prompt.endsWith("…") ? fallback : botDraftText(prompt),
  );
}

export type BotReviewAction =
  | "fix"
  | "resume"
  | "recheck"
  | "retry"
  | "reopen"
  | "ask"
  | "quote"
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
  quote: msg`Quote in draft`,
  remember: msg`Remember rule`,
  stop: msg({ context: "stop a bot that is working" })`Stop`,
  open: msg`Open thread`,
} as const satisfies Record<BotReviewAction, unknown>;

/** What the person can do about one bot's answer now, in the order to offer it. */
export function botReviewActions(input: {
  readonly review: Pick<BotReview, "state" | "rechecked" | "childThreadId" | "current" | "reply">;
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
  const { state, rechecked, childThreadId, current, reply } = input.review;
  const actions: BotReviewAction[] = [];
  if (input.canSend && current && state === "changes" && input.fix !== "drafting") {
    actions.push(input.fix === "saved" ? "resume" : "fix");
  }
  if (input.canSend && current && input.known) {
    if (state === "changes") actions.push("recheck");
    else if (state === "failed") actions.push("retry");
    else if (state === "clear" && rechecked) actions.push("reopen");
    else if (state === "clear" || state === "reported") actions.push("ask");
  }
  if (input.canSend && state !== "working" && reply !== "") actions.push("quote");
  if (
    input.canRemember &&
    current &&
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
  review: Pick<BotReview, "profileId" | "prompt" | "reply">,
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
    case "quote":
      return `${botDraftText(review.reply).replace(/^/gmu, "> ")}\n\n`;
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
  const fits = (profile: AgentProfileSummary) => {
    const { role, about } = botRole(profile.description);
    if (REVIEWER_JOB.test(`${profile.name} ${role ?? ""}`)) return 0;
    return REVIEWER_JOB.test(about) ? 1 : 2;
  };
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

/** The items `botReviews` reads. A tool call changes none, so a chat screen can hold them. */
export const selectBotTurnItems = (thread: Pick<ThreadStructure, "turnItems"> | null) =>
  thread?.turnItems.filter((item) => item.type === "subagent" || item.type === "user_message") ??
  [];

/**
 * Every answer from a bot the person asked in, oldest first. It stays in the conversation like
 * any other message; only a bot's latest one can still be acted on.
 */
export function botReviews(
  projection:
    | (Pick<ThreadStructure, "runs" | "subagents"> &
        Partial<Pick<ThreadStructure, "turnItems" | "messages">>)
    | null
    | undefined,
  resolve?: (message: typeof BOT_RETRY_REQUEST) => string,
): ReadonlyArray<BotReview> {
  if (projection == null || projection.subagents.length === 0) return [];
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  const tasks = projection.subagents
    .filter(
      (task) =>
        task.origin === "app_owned" &&
        task.createdBy === "user" &&
        task.agentProfileId !== undefined &&
        (task.runId === null || runs.get(task.runId)?.status !== "rolled_back"),
    )
    .sort((left, right) => startedAt(left) - startedAt(right));
  if (!tasks.length) return [];
  const messages = new Map(projection.messages?.map((message) => [message.id, message]));
  const items = new Map(
    projection.turnItems?.flatMap((item) =>
      item.type === "subagent" ? [[item.subagentId, item] as const] : [],
    ),
  );
  const latest = new Map(tasks.map((task) => [task.agentProfileId!, task.id]));
  const previous = new Map<AgentProfileId, "changes" | "verified">();
  return tasks.map((task): BotReview => {
    const profileId = task.agentProfileId!;
    const result = task.result ?? "";
    const state = stateOf(task.status, result);
    const reply = botReplyText(result);
    // The finding itself; its evidence follows in later paragraphs.
    const text = (reply.split(/\n\s*\n/u)[0] ?? "")
      .replace(/^#+\s+/gmu, "")
      .replace(/\*\*(.+?)\*\*|`([^`]+)`/gu, "$1$2")
      .replace(/\s+/gu, " ");
    const item = items.get(task.id);
    const messageId = task.runId === null ? null : (runs.get(task.runId)?.userMessageId ?? null);
    const message = messageId === null ? undefined : messages.get(messageId);
    const request =
      !task.prompt && !message?.text && messageId
        ? projection.turnItems?.find(
            (item) => item.type === "user_message" && item.messageId === messageId,
          )
        : null;
    const prompt =
      task.prompt || message?.text || (request?.type === "user_message" ? request.text : "");
    const prior = previous.get(profileId);
    const followUp =
      prior && resolve?.(prior === "changes" ? BOT_RECHECK_REQUEST : BOT_REOPEN_REQUEST);
    const rechecked =
      !!followUp && (prompt.includes(followUp) || message?.text.includes(followUp) === true);
    if (state === "changes") previous.set(profileId, "changes");
    else if (state === "clear" && rechecked) previous.set(profileId, "verified");
    else if (state !== "failed") previous.delete(profileId);
    return {
      taskId: task.id,
      profileId,
      childThreadId: task.childThreadId,
      title: task.title,
      state,
      excerpt:
        text.length <= EXCERPT_MAX_CHARS
          ? text
          : `${text.slice(0, EXCERPT_MAX_CHARS - 1).trimEnd()}…`,
      runId: task.runId,
      messageId,
      current: latest.get(profileId) === task.id,
      rechecked,
      stopped: task.status === "cancelled" || task.status === "interrupted",
      reply,
      cut: task.resultOmitted === true || result.endsWith("…"),
      replyItem:
        state === "working" || item?.type !== "subagent"
          ? null
          : {
              threadId: item.threadId,
              itemId: item.id,
              revision: DateTime.formatIso(item.updatedAt),
            },
      prompt,
      progress: botProgressText(task.progress),
      model: task.executedModel ?? task.modelSelection?.model ?? task.model,
      startedAt: startedAt(task),
      finishedAt:
        state === "working" ? null : DateTime.toEpochMillis(task.completedAt ?? task.updatedAt),
    };
  });
}

/** What a bot is doing right now, in its own words, for the line beside it while it works. */
function botProgressText(progress: string | undefined): string | null {
  const line = (progress ?? "").replace(/\s+/gu, " ").trim();
  if (line === "") return null;
  return line.length <= EXCERPT_MAX_CHARS
    ? line
    : `${line.slice(0, EXCERPT_MAX_CHARS - 1).trimEnd()}…`;
}

/** The full reply without its verdict line. */
export function botReplyText(result: string): string {
  return result.replace(VERDICT, "").trim();
}

export interface BotReviewGroup {
  readonly key: string;
  readonly reviews: ReadonlyArray<BotReview>;
}

/** Keep replies beside the user request even when the agent activity log folds away. */
export function botRepliesByMessage(reviews: ReadonlyArray<BotReview>) {
  const slots = new Map<string, BotReview[]>();
  for (const review of reviews) {
    if (review.messageId === null) continue;
    const group = slots.get(review.messageId);
    if (group) group.push(review);
    else slots.set(review.messageId, [review]);
  }
  return slots;
}

/** A visible reply card already presents this task. Keep the ordinary row if its message
 * hasn't loaded yet or the reader has turned bots off. */
export function withoutBotReplyRows(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  groups: ReturnType<typeof botRepliesByMessage> | undefined,
) {
  if (!groups?.size) return rows;
  const shown = new Set<NodeId>();
  for (const { item } of rows) {
    if (item.type !== "user_message") continue;
    for (const reply of groups.get(item.messageId) ?? []) shown.add(reply.taskId);
  }
  return shown.size
    ? rows.filter(({ item }) => item.type !== "subagent" || !shown.has(item.subagentId))
    : rows;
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
): { readonly key: string; readonly fileCount: number; readonly files: readonly string[] } | null {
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
  const files = [
    ...new Set(checkpoints.flatMap((checkpoint) => checkpoint.files.map((file) => file.path))),
  ];
  const fileCount = Math.max(
    files.length,
    // The wire may carry only the first files of a large change.
    ...checkpoints.map((checkpoint) => checkpoint.filesTotal?.count ?? 0),
  );
  return fileCount === 0 ? null : { key: `offer:${sent.id}`, fileCount, files };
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

export type BotCompanionMood = "needs-you" | "working" | "done" | "failed" | "idle";

export const BOT_COMPANION_MOOD_LABEL = {
  "needs-you": msg({ context: "what a bot companion is doing" })`needs you`,
  working: msg({ context: "what a bot companion is doing" })`working`,
  done: msg({ context: "what a bot companion is doing" })`done`,
  failed: msg({ context: "what a bot companion is doing" })`failed`,
  idle: msg({ context: "what a bot companion is doing" })`here`,
} as const;

/** What a companion does once when it moves into a mood; it does nothing when it turns idle. */
export const BOT_MOOD_REACTION = {
  "needs-you": "waiting",
  working: "working",
  done: "done",
  failed: "failed",
} as const satisfies Record<Exclude<BotCompanionMood, "idle">, BotReaction>;

/** The bot that keeps a thread company: its own, else the last one called in, else the first. */
export function botCompanion(input: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly threadProfileId: AgentProfileId | null | undefined;
  readonly reviews: ReadonlyArray<BotReview>;
  /** Answers from before this are no longer news. */
  readonly sentAt: number;
  readonly needsYou: boolean;
  readonly working: boolean;
}): { readonly profile: AgentProfileSummary; readonly mood: BotCompanionMood } | null {
  const reviews = input.reviews.filter(
    (review) =>
      review.current &&
      (review.finishedAt === null ||
        review.state === "changes" ||
        review.finishedAt >= input.sentAt),
  );
  const last = reviews.at(-1);
  const byId = (id: AgentProfileId | null | undefined) =>
    id == null ? undefined : input.profiles.find((profile) => profile.id === id);
  const profile = byId(input.threadProfileId) ?? byId(last?.profileId) ?? input.profiles[0];
  if (profile === undefined) return null;
  const mood = input.needsYou
    ? "needs-you"
    : input.working || reviews.some((review) => review.state === "working")
      ? "working"
      : reviews.some((review) => review.state === "changes")
        ? "needs-you"
        : last !== undefined
          ? last.state === "failed" && !last.stopped
            ? "failed"
            : "done"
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
