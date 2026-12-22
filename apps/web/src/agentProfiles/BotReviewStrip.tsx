import {
  BOT_RECHECK_REQUEST,
  BOT_REVIEW_STATE_LABEL,
  botRequestDraft,
  botRuleInput,
  dismissBotReview,
  type BotReview,
  type BotReviewState,
} from "@t3tools/client-runtime/state/bot-reviews";
import type {
  AgentProfileSummary,
  EnvironmentId,
  MemoryRecord,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { cn } from "../lib/utils";
import { useLogosMemory } from "../logos/useLogosMemory";
import { BotAvatar } from "./BotAvatar";
import { useDismissedBotReviews } from "./botPreferences";

const STATE_CLASS_NAME: Record<BotReviewState, string> = {
  working: "text-info",
  changes: "text-warning",
  clear: "text-success",
  reported: "text-muted-foreground",
  failed: "text-destructive",
};

interface StripProps {
  readonly reviews: ReadonlyArray<BotReview>;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly projectTitle: string | null;
  readonly canSend: boolean;
  readonly insert: (text: string) => boolean;
  readonly openThread: (threadId: ThreadId) => void;
}

/** The bots asked into this thread and what each one answered, above the composer. */
export function BotReviewStrip(props: StripProps) {
  const gt = useGT();
  const m = useMessages();
  const [dismissed, setDismissed] = useDismissedBotReviews();
  const [remembering, setRemembering] = useState<BotReview | null>(null);
  const names = new Map(props.profiles.map((profile) => [profile.id, profile]));
  const nameOf = (review: BotReview) =>
    names.get(review.profileId)?.name ?? review.title ?? gt`Bot`;
  const shown = props.reviews.filter((review) => !dismissed.includes(review.taskId));
  if (shown.length === 0) return null;
  return (
    <>
      <ul
        aria-label={gt`Bots in this thread`}
        className="mb-2 max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background text-sm"
      >
        {shown.map((review) => {
          const name = nameOf(review);
          const { childThreadId } = review;
          const known = names.has(review.profileId);
          return (
            <li
              key={review.taskId}
              data-bot-review={review.state}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5"
            >
              <BotAvatar
                profile={names.get(review.profileId) ?? { id: review.profileId, name }}
                size="md"
              />
              <p className="min-w-32 flex-1 truncate">
                <span className="font-medium">{name}</span>{" "}
                <span className={cn("font-medium", STATE_CLASS_NAME[review.state])}>
                  {m(BOT_REVIEW_STATE_LABEL[review.state])}
                </span>{" "}
                <span className="text-muted-foreground">{review.excerpt}</span>
              </p>
              <span className="flex shrink-0 items-center gap-0.5">
                {props.canSend && review.state === "changes" ? (
                  <Button
                    size="compact"
                    variant="ghost"
                    onClick={() => props.insert(gt`Fix the issues ${{ name }} reported.`)}
                  >
                    <T>Draft fix</T>
                  </Button>
                ) : null}
                {props.canSend &&
                known &&
                (review.state === "changes" || review.state === "failed") ? (
                  <Button
                    size="compact"
                    variant="ghost"
                    onClick={() =>
                      props.insert(botRequestDraft(review.profileId, m(BOT_RECHECK_REQUEST)))
                    }
                  >
                    <T>Recheck</T>
                  </Button>
                ) : null}
                {props.projectId !== null &&
                (review.state === "changes" || review.state === "reported") ? (
                  <Button size="compact" variant="ghost" onClick={() => setRemembering(review)}>
                    <T>Remember</T>
                  </Button>
                ) : null}
                {childThreadId === null ? null : (
                  <Button
                    size="compact"
                    variant="ghost"
                    aria-label={gt`Open ${{ name }}’s thread`}
                    onClick={() => props.openThread(childThreadId)}
                  >
                    <T>Open</T>
                  </Button>
                )}
                {review.state === "working" ? null : (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Dismiss ${{ name }}`}
                    onClick={() => setDismissed((ids) => dismissBotReview(ids, review.taskId))}
                  >
                    <XIcon />
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {remembering !== null && props.projectId !== null ? (
        <RememberRule
          environmentId={props.environmentId}
          projectId={props.projectId}
          projectTitle={props.projectTitle ?? gt`this project`}
          sourceName={nameOf(remembering)}
          threadId={props.threadId}
          review={remembering}
          close={() => setRemembering(null)}
        />
      ) : null}
    </>
  );
}

function RememberRule(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly sourceName: string;
  readonly threadId: ThreadId;
  readonly review: BotReview;
  readonly close: () => void;
}) {
  const gt = useGT();
  const { remember, forget, busy, error } = useLogosMemory(props.environmentId);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<MemoryRecord | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Remember a rule</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            {saved === null ? (
              <Textarea
                autoFocus
                aria-label={gt`Rule`}
                placeholder={gt`Parser changes need a regression test`}
                value={text}
                maxLength={2000}
                onChange={(event) => setText(event.target.value)}
              />
            ) : (
              <p role="status" className="break-words">
                {saved.text}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {saved === null ? (
                <T>
                  Every agent in <Var>{props.projectTitle}</Var> can recall this. Edit or forget it
                  in Settings → Memory.
                </T>
              ) : (
                <T>
                  Saved for <Var>{props.projectTitle}</Var>.
                </T>
              )}
            </p>
            {props.review.excerpt ? (
              <p className="text-xs break-words text-muted-foreground">
                <T>
                  From <Var>{props.sourceName}</Var>:
                </T>{" "}
                {props.review.excerpt}
              </p>
            ) : null}
            {error === null ? null : (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {saved === null ? (
            <Button
              disabled={busy || text.trim() === ""}
              onClick={async () => {
                const memory = await remember(
                  botRuleInput({
                    text,
                    projectId: props.projectId,
                    threadId: props.threadId,
                    review: props.review,
                  }),
                );
                if (memory !== undefined) setSaved(memory);
              }}
            >
              <T>Save rule</T>
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (await forget({ memoryId: saved.id, reason: "" })) setSaved(null);
                }}
              >
                <T>Undo</T>
              </Button>
              <Button onClick={props.close}>
                <T>Done</T>
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
