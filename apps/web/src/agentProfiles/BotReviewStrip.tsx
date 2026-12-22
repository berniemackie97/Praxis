import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import {
  BOT_FIX_REQUEST,
  botFixPhase,
  botFixText,
  finishBotFix,
  resumeBotFix,
  setBotFixDraft,
  shelveBotFix,
  stageBotFix,
  type BotFixDraft,
  type BotFixStep,
} from "@t3tools/client-runtime/state/bot-fix-draft";
import {
  BOT_REVIEW_ACTION_LABEL,
  botReplyText,
  botReviewActionDraft,
  botReviewActions,
  botReviewGroups,
  botReviewLabel,
  botRuleInput,
  dismissBotReview,
  restoreBotReview,
  type BotReview,
  type BotReviewState,
} from "@t3tools/client-runtime/state/bot-reviews";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileSummary,
  type EnvironmentId,
  type MemoryRecord,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronRightIcon, ScanSearchIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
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
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { useLogosMemory } from "../logos/useLogosMemory";
import { memoryRememberCommand } from "../state/logosMemory";
import { useTurnItemDetail } from "../state/queries";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotReviewDialog } from "./BotReviewDialog";
import { useBotFixDrafts, useDismissedBotReviews } from "./botPreferences";

const STATE_CLASS_NAME: Record<BotReviewState, string> = {
  working: "text-info",
  changes: "text-warning",
  clear: "text-success",
  reported: "text-muted-foreground",
  failed: "text-destructive",
};

/** What the strip may do to the thread's composer. */
export interface BotComposer {
  readonly insert: (text: string) => boolean;
  /** The unsent text, or null when it holds chips or attachments a replacement would drop. */
  readonly read: () => string | null;
  readonly replace: (text: string) => boolean;
}

export interface BotReviewStripProps {
  readonly reviews: ReadonlyArray<BotReview>;
  readonly offer: { readonly key: string; readonly fileCount: number } | null;
  readonly sentAt: number;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly projectId: ProjectId | null;
  readonly projectTitle: string | null;
  readonly runtimeMode: RuntimeMode;
  readonly canOperate: boolean;
  /** The composer takes a request now: it is not answering a question or an approval. */
  readonly canSend: boolean;
  readonly composer: BotComposer;
  readonly openThread: (threadId: ThreadId) => void;
}

/** The bots asked into this thread and what each one answered, above the composer. */
export function BotReviewStrip(props: BotReviewStripProps) {
  const gt = useGT();
  const m = useMessages();
  const { composer, threadKey } = props;
  const [dismissed, setDismissed] = useDismissedBotReviews();
  const [fixes, setFixes] = useBotFixDrafts();
  const [undo, setUndo] = useState<BotReview | null>(null);
  const [remembering, setRemembering] = useState<BotReview | null>(null);
  const [choosing, setChoosing] = useState(false);
  const names = new Map(props.profiles.map((profile) => [profile.id, profile]));
  const nameOf = (review: BotReview) =>
    names.get(review.profileId)?.name ?? review.title ?? gt`Bot`;
  const shown = props.reviews.filter((review) => !dismissed.includes(review.taskId));
  const reviewers = props.profiles.filter((profile) =>
    isAgentProfileEligibleInProject(profile, props.projectId),
  );
  const offer =
    props.offer !== null &&
    props.canSend &&
    reviewers.length > 0 &&
    !dismissed.includes(props.offer.key)
      ? props.offer
      : null;

  const fix = fixes[threadKey];
  const phase = fix === undefined ? null : botFixPhase(fix, props.sentAt);
  const take = (step: BotFixStep) => {
    if (!composer.replace(step.text)) return;
    setFixes((drafts) => setBotFixDraft(drafts, threadKey, step.draft));
  };
  const draftFix = (review: BotReview, now: number) => {
    const text = botFixText(m(BOT_FIX_REQUEST(nameOf(review))), review);
    const written = composer.read();
    // Chips and attachments cannot be set aside, so the fix joins that message instead.
    if (written === null) {
      composer.insert(text);
      return;
    }
    take(
      stageBotFix({
        review,
        current: phase === "sent" ? undefined : fix,
        composer: written,
        text,
        now,
      }),
    );
  };

  const fixReview = shown.find((review) => review.taskId === fix?.taskId);
  const bar =
    props.canSend && fix !== undefined && phase !== null ? (
      <FixBar
        fix={fix}
        phase={phase}
        name={
          props.profiles.find((profile) => profile.id === fix.profileId)?.name ??
          (fixReview === undefined ? gt`a bot` : nameOf(fixReview))
        }
        // A saved fix waits on its own finding while that is shown.
        attached={fixReview !== undefined}
        shelve={() => take(shelveBotFix(fix, composer.read() ?? ""))}
        finish={() => take(finishBotFix(fix, composer.read() ?? ""))}
        resume={(now) => take(resumeBotFix(fix, composer.read() ?? "", now))}
        discard={() => setFixes((drafts) => setBotFixDraft(drafts, threadKey, null))}
      />
    ) : null;

  if (shown.length === 0 && offer === null && bar === null && undo === null) return null;
  return (
    <>
      {shown.length === 0 ? null : (
        <ul
          aria-label={gt`Bots in this thread`}
          className="mb-2 max-h-[min(22rem,40vh)] divide-y divide-border overflow-y-auto rounded-xl border border-border bg-background text-sm"
        >
          {botReviewGroups(shown).map((group) => (
            <li key={group.key}>
              {group.reviews.length === 1 ? null : (
                <p className="flex items-center gap-2 px-3 pt-2 text-xs text-muted-foreground">
                  <span className="flex -space-x-2">
                    {group.reviews.map((review) => (
                      <BotAvatar
                        key={review.taskId}
                        profile={
                          names.get(review.profileId) ?? {
                            id: review.profileId,
                            name: nameOf(review),
                          }
                        }
                        size="sm"
                      />
                    ))}
                  </span>
                  <span className="truncate">
                    {gt`Asked together: ${{ names: group.reviews.map(nameOf).join(" + ") }}`}
                  </span>
                </p>
              )}
              {group.reviews.map((review) => (
                <Finding
                  key={review.taskId}
                  review={review}
                  profile={names.get(review.profileId)}
                  name={nameOf(review)}
                  strip={props}
                  fix={fix?.taskId === review.taskId && phase !== "sent" ? fix : null}
                  draftFix={(now) => draftFix(review, now)}
                  remember={() => setRemembering(review)}
                  dismiss={() => {
                    setDismissed((ids) => dismissBotReview(ids, review.taskId));
                    setUndo(review);
                  }}
                />
              ))}
            </li>
          ))}
        </ul>
      )}
      {undo === null ? null : (
        <Bar
          action={
            <Button
              size="compact"
              variant="ghost"
              onClick={() => {
                setDismissed((ids) => restoreBotReview(ids, undo.taskId));
                setUndo(null);
              }}
            >
              <T>Undo</T>
            </Button>
          }
          close={() => setUndo(null)}
          closeLabel={gt`Hide`}
        >
          {gt`Dismissed what ${{ name: nameOf(undo) }} said.`}
        </Bar>
      )}
      {bar}
      {offer === null ? null : (
        <div className="mb-2 flex justify-start">
          <span className="flex items-center rounded-lg border border-border bg-background">
            <Button size="compact" variant="ghost" onClick={() => setChoosing(true)}>
              <ScanSearchIcon />
              <T>Review changes</T>
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Don’t offer a review of these changes`}
              onClick={() => setDismissed((ids) => dismissBotReview(ids, offer.key))}
            >
              <XIcon />
            </Button>
          </span>
        </div>
      )}
      {choosing && offer !== null ? (
        <BotReviewDialog
          profiles={reviewers}
          runtimeMode={props.runtimeMode}
          fileCount={offer.fileCount}
          insert={composer.insert}
          close={() => setChoosing(false)}
        />
      ) : null}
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

function Bar(props: {
  readonly children: ReactNode;
  readonly action: ReactNode;
  readonly close?: () => void;
  readonly closeLabel?: string;
}) {
  return (
    <div
      role="status"
      className="mb-2 flex min-w-0 items-center gap-1 rounded-lg border border-border bg-background py-1 ps-3 pe-1 text-xs"
    >
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{props.children}</span>
      {props.action}
      {props.close === undefined ? null : (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={props.closeLabel}
          onClick={props.close}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}

function FixBar(props: {
  readonly fix: BotFixDraft;
  readonly phase: ReturnType<typeof botFixPhase>;
  readonly name: string;
  readonly attached: boolean;
  readonly shelve: () => void;
  readonly finish: () => void;
  readonly resume: (now: number) => void;
  readonly discard: () => void;
}) {
  const gt = useGT();
  const { fix, phase, name } = props;
  if (phase === "drafting") {
    return (
      <Bar
        action={
          <Button size="compact" variant="ghost" onClick={props.shelve}>
            {fix.previous.trim() === "" ? <T>Save for later</T> : <T>Restore my earlier draft</T>}
          </Button>
        }
      >
        {gt`Fix for what ${{ name }} found · not sent`}
      </Bar>
    );
  }
  if (phase === "saved") {
    return props.attached ? null : (
      <Bar
        action={
          <Button size="compact" variant="ghost" onClick={() => props.resume(Date.now())}>
            <T>Resume fix</T>
          </Button>
        }
        close={props.discard}
        closeLabel={gt`Discard the saved fix`}
      >
        {gt`Saved fix for what ${{ name }} found`}
      </Bar>
    );
  }
  return fix.previous.trim() === "" ? null : (
    <Bar
      action={
        <Button size="compact" variant="ghost" onClick={props.finish}>
          <T>Restore</T>
        </Button>
      }
      close={props.discard}
      closeLabel={gt`Discard my earlier draft`}
    >
      <T>Your earlier draft is still here</T>
    </Bar>
  );
}

function Finding(props: {
  readonly review: BotReview;
  readonly profile: AgentProfileSummary | undefined;
  readonly name: string;
  readonly strip: BotReviewStripProps;
  /** The fix drafted from this finding, in the composer or saved. */
  readonly fix: BotFixDraft | null;
  readonly draftFix: (now: number) => void;
  readonly remember: () => void;
  readonly dismiss: () => void;
}) {
  const { review, profile, name, strip, fix } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { childThreadId, state } = review;
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const [stopping, setStopping] = useState(false);
  const canWriteMemory = useAtomValue(memoryRememberCommand.permissionAtom(strip.environmentId));
  const fixState = fix === null ? "none" : fix.saved === null ? "drafting" : "saved";
  const actions = botReviewActions({
    review,
    fix: fixState,
    canSend: strip.canSend,
    canOperate: strip.canOperate,
    known: profile !== undefined,
    canRemember: strip.projectId !== null && canWriteMemory,
  });
  const stop = async () => {
    setStopping(true);
    const result = await interruptTurn({
      environmentId: strip.environmentId,
      input: { threadId: strip.threadId, subagentId: review.taskId },
    });
    setStopping(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({ type: "error", title: gt`Couldn’t stop ${{ name }}` });
    }
  };
  return (
    <div data-bot-review={state} className="px-2 py-1.5">
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-expanded={open}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 rounded-lg px-1 py-0.5 text-start -outline-offset-2"
          onClick={() => setOpen(!open)}
        >
          <BotAvatar
            profile={profile ?? { id: review.profileId, name }}
            size="lg"
            activity={state === "working" ? "working" : "idle"}
          />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{name}</span>
              <span className={cn("shrink-0 text-xs font-medium", STATE_CLASS_NAME[state])}>
                {m(botReviewLabel(review))}
              </span>
              <ChevronRightIcon
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform",
                  open && "rotate-90",
                )}
              />
            </span>
            {review.excerpt === "" || open ? null : (
              <span className="line-clamp-2 text-muted-foreground">{review.excerpt}</span>
            )}
          </span>
        </button>
        {state === "working" ? null : (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Dismiss ${{ name }}`}
            onClick={props.dismiss}
          >
            <XIcon />
          </Button>
        )}
      </div>
      {open ? <Evidence review={review} strip={strip} /> : null}
      <div className="flex flex-wrap items-center gap-0.5 ps-8.5">
        {fixState === "drafting" ? (
          <span className="px-2 text-xs text-muted-foreground">
            <T>Fix in your draft</T>
          </span>
        ) : null}
        {actions.map((action) => (
          <Button
            key={action}
            size="compact"
            variant="ghost"
            disabled={action === "stop" && stopping}
            {...(action === "stop"
              ? { "aria-label": gt`Stop ${{ name }}` }
              : action === "open"
                ? { "aria-label": gt`Open ${{ name }}’s thread` }
                : {})}
            onClick={() => {
              if (action === "fix" || action === "resume") props.draftFix(Date.now());
              else if (action === "remember") props.remember();
              else if (action === "stop") void stop();
              else if (action === "open") {
                if (childThreadId !== null) strip.openThread(childThreadId);
              } else {
                const text = botReviewActionDraft(
                  action,
                  review,
                  strip.profiles.map((bot) => bot.name),
                  m,
                );
                if (text !== null) strip.composer.insert(text);
              }
            }}
          >
            {m(BOT_REVIEW_ACTION_LABEL[action])}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** The whole reply: the thread only carries its first lines until someone opens it. */
function Evidence(props: {
  readonly review: BotReview;
  readonly strip: Pick<BotReviewStripProps, "environmentId">;
}) {
  const gt = useGT();
  const { review } = props;
  const detail = useTurnItemDetail(
    review.replyItem === null
      ? null
      : { environmentId: props.strip.environmentId, ...review.replyItem },
  );
  const item = detail.data?.item;
  const full = item?.type === "subagent" && item.result !== null ? botReplyText(item.result) : null;
  const text = full ?? review.reply;
  const seconds =
    review.finishedAt === null
      ? null
      : Math.max(1, Math.round((review.finishedAt - review.startedAt) / 1000));
  const time =
    seconds === null
      ? null
      : seconds < 60
        ? gt`${{ seconds }}s`
        : gt`${{ minutes: Math.round(seconds / 60) }}m`;
  return (
    <div className="ms-8.5 mt-1 mb-1.5 rounded-lg bg-muted/40 px-3 py-2">
      <p className="mb-1 text-xs text-muted-foreground">
        {[review.model, time].filter((part) => part !== null).join(" · ")}
      </p>
      {text === "" ? (
        <p className="text-muted-foreground">
          {review.state === "working" ? (
            <T>No answer yet. Open the thread to follow along.</T>
          ) : (
            <T>It left no answer.</T>
          )}
        </p>
      ) : (
        <ChatMarkdown text={text} cwd={undefined} />
      )}
      {detail.isPending && full === null ? (
        <p className="text-xs text-muted-foreground">
          <T>Loading the whole answer…</T>
        </p>
      ) : null}
    </div>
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
