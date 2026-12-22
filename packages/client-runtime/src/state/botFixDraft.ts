import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { appendToDraft, botDraftText, type BotReview } from "./botReviews.ts";

/**
 * A fix drafted from a bot's finding borrows the thread's composer. What was there before is
 * kept here until the person puts it back, so drafting a fix never costs them a message.
 */
export const BotFixDraft = Schema.Struct({
  taskId: Schema.String,
  profileId: Schema.String,
  /** The unsent message the fix took the place of. */
  previous: Schema.String,
  /** The fix while it is put aside; null while it is in the composer. */
  saved: Schema.NullOr(Schema.String),
  stagedAt: Schema.Number,
});
export type BotFixDraft = typeof BotFixDraft.Type;
/** One per thread, keyed by `environmentId:threadId`. */
export const BotFixDrafts = Schema.Record(Schema.String, BotFixDraft);
export type BotFixDrafts = typeof BotFixDrafts.Type;

const FIX_DRAFTS_MAX = 20;

export function setBotFixDraft(
  drafts: BotFixDrafts,
  threadKey: string,
  draft: BotFixDraft | null,
): BotFixDrafts {
  const { [threadKey]: _replaced, ...rest } = drafts;
  if (draft === null) return rest;
  const kept = Object.entries(rest)
    .sort(([, left], [, right]) => right.stagedAt - left.stagedAt)
    .slice(0, FIX_DRAFTS_MAX - 1);
  return Object.fromEntries([...kept, [threadKey, draft]]);
}

export const BOT_FIX_REQUEST = (name: string) => msg`Fix the issues ${{ name }} reported.`;

/** The fix request with the finding quoted under it, so the agent sees what to fix. */
export function botFixText(
  request: string,
  review: Pick<BotReview, "excerpt"> & Partial<Pick<BotReview, "reply">>,
): string {
  const finding = review.reply || review.excerpt;
  return botDraftText(
    finding === "" ? request : `${request}\n\n${finding.replace(/^/gmu, "> ")}\n\n`,
  );
}

export interface BotFixStep {
  /** What the composer should hold now. */
  readonly text: string;
  readonly draft: BotFixDraft | null;
}

/** Puts a new fix in the composer, or brings back the one put aside for the same finding. */
export function stageBotFix(input: {
  readonly review: Pick<BotReview, "taskId" | "profileId">;
  readonly current: BotFixDraft | undefined;
  readonly sent?: boolean;
  readonly composer: string;
  readonly text: string;
  readonly now: number;
}): BotFixStep {
  const { review, current, composer, now } = input;
  const resumed = current?.taskId === review.taskId ? current.saved : null;
  // A fix for another finding is still in the composer: the message under it stays the one kept.
  // One put aside for another finding joins what comes back, so its edits are never lost.
  const previous =
    current === undefined || resumed !== null
      ? composer
      : input.sent
        ? finishBotFix(current, composer).text
        : current.saved === null
          ? current.previous
          : appendToDraft(composer, current.saved);
  return {
    text: resumed ?? input.text,
    draft: {
      taskId: review.taskId,
      profileId: review.profileId,
      previous,
      saved: null,
      stagedAt: now,
    },
  };
}

/** Puts the earlier message back and keeps the fix with its finding. */
export function shelveBotFix(draft: BotFixDraft, composer: string): BotFixStep {
  return {
    text: draft.previous,
    draft: composer.trim() === "" ? null : { ...draft, previous: "", saved: composer },
  };
}

/** Brings a fix that was put aside back into the composer. */
export function resumeBotFix(draft: BotFixDraft, composer: string, now: number): BotFixStep {
  return {
    text: draft.saved ?? composer,
    draft: { ...draft, previous: composer, saved: null, stagedAt: now },
  };
}

/** After the fix is sent: the earlier message returns, after anything typed since. */
export function finishBotFix(draft: BotFixDraft, composer: string): BotFixStep {
  return {
    text: draft.previous === "" ? composer : appendToDraft(composer, draft.previous),
    draft: null,
  };
}

export type BotFixPhase = "drafting" | "saved" | "sent";

/** Where a fix is; `lastSentAt` is when the person last sent anything in the thread. */
export function botFixPhase(draft: BotFixDraft, lastSentAt: number): BotFixPhase {
  if (draft.saved !== null) return "saved";
  return lastSentAt > draft.stagedAt ? "sent" : "drafting";
}
