import { createContext, use, useState, type ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import type { BotFixDraft } from "@t3tools/client-runtime/state/bot-fix-draft";
import {
  type botReviewOffer,
  botRepliesByMessage,
  BOT_REVIEW_ACTION_LABEL,
  botReplyText,
  botReviewActionDraft,
  botReviewActions,
  botReviewLabel,
  dismissBotReview,
  restoreBotReview,
  type BotReview,
  type BotReviewState,
} from "@t3tools/client-runtime/state/bot-reviews";
import type { BotMindInChat } from "@t3tools/client-runtime/state/bot-mind";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileSummary,
  type BotDailySpend,
  type EnvironmentId,
  type MessageId,
  type ProjectId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, ScanSearchIcon, XIcon } from "lucide-react";
import ChatMarkdown from "../components/ChatMarkdown";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { memoryRememberCommand } from "../state/logosMemory";
import { useTurnItemDetail } from "../state/queries";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { BotCharacter } from "./BotCharacter";
import { RememberRule } from "./BotRememberRule";
import { BotMindCue, BotMindDialog, BotMindNotes, BotSkillCue, RememberThis } from "./BotMind";
import { BotSkillOffer } from "./BotSkills";
import { BotReviewDialog } from "./BotReviewDialog";
import { useBotPickerStore } from "./botPickerStore";
import { BotStudio } from "./BotStudio";
import { useAgentProfiles } from "./useAgentProfiles";
import { useBotFix, type BotComposer } from "./useBotFix";
import { useDismissedBotReviews } from "./botPreferences";
const STATE_CLASS_NAME: Record<BotReviewState, string> = {
  working: "text-info",
  changes: "text-warning",
  clear: "text-success",
  reported: "text-muted-foreground",
  failed: "text-destructive",
};

export interface BotReplyProps {
  readonly reviews: ReadonlyArray<BotReview>;
  readonly offer: ReturnType<typeof botReviewOffer>;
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

type Owner = { readonly profileId: AgentProfileSummary["id"]; readonly name: string };
const ReplyContext = createContext<{
  readonly props: BotReplyProps;
  readonly groups: ReturnType<typeof botRepliesByMessage>;
  readonly owner: Owner | null;
  readonly mind: BotMindInChat | null;
  readonly openMind: () => void;
} | null>(null);

export function BotConversation({
  info,
  children,
  owner,
  mind,
}: {
  readonly info: BotReplyProps | null;
  readonly children: ReactNode;
  readonly owner: Owner | null;
  readonly mind: BotMindInChat | null;
}) {
  // The line that opens this disappears when its entry is forgotten, so the open state lives here.
  const [mindOpen, setMindOpen] = useState(false);
  const value =
    info === null
      ? null
      : {
          props: info,
          groups: botRepliesByMessage(info.reviews),
          owner,
          mind,
          openMind: () => setMindOpen(true),
        };
  return (
    <ReplyContext value={value}>
      {children}
      {mindOpen && info !== null && owner !== null ? (
        <BotMindDialog
          bot={{ ...owner, environmentId: info.environmentId }}
          close={() => setMindOpen(false)}
        />
      ) : null}
    </ReplyContext>
  );
}

export function BotAuthor({
  messageId,
  working,
}: {
  readonly messageId: string;
  readonly working: boolean;
}) {
  const context = use(ReplyContext);
  if (!context?.owner) return null;
  const { owner, props } = context;
  const profile = props.profiles.find((p) => p.id === owner.profileId);
  const used = context.mind?.used.get(messageId);
  const skills = context.mind?.skills.get(messageId);
  return (
    <div className="mb-1 flex min-w-0 items-center gap-2">
      <BotCharacter
        name={owner.name}
        look={botAppearance(profile ?? { id: owner.profileId })}
        working={working}
        inline
        size="lg"
      />
      <strong className="truncate text-sm">{owner.name}</strong>
      {profile && (
        <BotStudio
          environmentId={props.environmentId}
          projectId={props.projectId}
          profile={profile}
        />
      )}
      {used === undefined ? null : (
        <BotMindCue
          bot={{ ...owner, environmentId: props.environmentId }}
          entries={used}
          openMind={context.openMind}
        />
      )}
      {skills === undefined ? null : <BotSkillCue names={skills} openMind={context.openMind} />}
    </div>
  );
}

export function BotReplies({ messageId }: { readonly messageId: string }) {
  const context = use(ReplyContext);
  if (context === null) return null;
  const { owner, props } = context;
  const group = context.groups.get(messageId);
  const rules = context.mind?.rules.get(messageId);
  const learned = context.mind?.learned.has(messageId) === true;
  return (
    <>
      {owner === null || (rules === undefined && !learned) ? null : (
        <BotMindNotes
          bot={{ ...owner, environmentId: props.environmentId }}
          rules={rules ?? []}
          learned={learned}
          openMind={context.openMind}
        />
      )}
      {group === undefined ? null : <Answers key={messageId} {...props} reviews={group} />}
    </>
  );
}

export function BotOffer({ messageId }: { readonly messageId: string }) {
  const context = use(ReplyContext);
  if (!context?.owner || context.mind?.lastReply !== messageId) return null;
  const { mind, owner, props } = context;
  const dailySpend = props.profiles.find(({ id }) => id === owner.profileId)?.dailySpend;
  return (
    <>
      <SpendNotice owner={owner} environmentId={props.environmentId} dailySpend={dailySpend} />
      {mind.offer === null ? null : (
        <BotSkillOffer
          key={mind.offer.id}
          bot={{ ...owner, environmentId: props.environmentId }}
          skill={mind.offer}
        />
      )}
    </>
  );
}

function SpendNotice(props: {
  readonly owner: Owner;
  readonly environmentId: EnvironmentId;
  readonly dailySpend: BotDailySpend | undefined;
}) {
  const { owner, environmentId, dailySpend } = props;
  const m = useMessages();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const { update, error } = useAgentProfiles(environmentId);
  const [busy, setBusy] = useState(false);
  const notice = botSpendNotice(owner.name, dailySpend, m);
  if (notice === null || dailySpend === undefined) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    await update({ profileId: owner.profileId, dailySpend: botSpendAnswer(dailySpend, given) });
    setBusy(false);
  };
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center text-xs text-muted-foreground">
      <span className="min-w-0 py-1 pe-1 wrap-anywhere">{notice.text}</span>
      {allowed ? (
        <>
          <Button
            size="compact"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void answer("more")}
          >
            {notice.more}
          </Button>
          <Button
            size="compact"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void answer("no")}
          >
            <T>Not today</T>
          </Button>
        </>
      ) : null}
      {error === null ? null : (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}

export function RememberMessage({
  messageId,
  text,
}: {
  readonly messageId: MessageId;
  readonly text: string;
}) {
  const context = use(ReplyContext);
  if (!context?.owner || context.mind?.teachable.has(messageId) !== true) return null;
  const { environmentId, threadId } = context.props;
  return (
    <RememberThis
      {...context.owner}
      environmentId={environmentId}
      threadId={threadId}
      messageId={messageId}
      text={text}
    />
  );
}

export function BotReviewOffer() {
  const context = use(ReplyContext);
  return context?.props.offer ? <Offer {...context.props} /> : null;
}
function Offer(props: BotReplyProps) {
  const gt = useGT();
  const [dismissed, setDismissed] = useDismissedBotReviews();
  const [choosing, setChoosing] = useState(false);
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

  return (
    <>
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
          environmentId={props.environmentId}
          profiles={reviewers}
          runtimeMode={props.runtimeMode}
          fileCount={offer.fileCount}
          files={offer.files}
          insert={props.composer.insert}
          close={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}

function Answers(props: BotReplyProps) {
  const gt = useGT();
  const [dismissed, setDismissed] = useDismissedBotReviews();
  const [remembering, setRemembering] = useState<BotReview | null>(null);
  const { fix, phase, draft } = useBotFix(props);
  const names = new Map(props.profiles.map((profile) => [profile.id, profile]));
  const nameOf = (review: BotReview) =>
    names.get(review.profileId)?.name ?? review.title ?? gt`Bot`;

  return (
    <section
      aria-label={gt`Bots in this thread`}
      className="mt-4 min-w-0 divide-y divide-border rounded-2xl border border-border bg-card/60 text-sm"
    >
      {props.reviews.length > 1 ? (
        <p className="px-4 py-2 text-xs text-muted-foreground">{gt`Asked together: ${{ names: props.reviews.map(nameOf).join(" + ") }}`}</p>
      ) : null}
      {props.reviews.map((review) =>
        dismissed.includes(review.taskId) ? (
          <div
            key={review.taskId}
            className="flex items-center justify-between gap-2 px-4 py-1 text-xs text-muted-foreground"
          >
            {gt`Dismissed what ${{ name: nameOf(review) }} said.`}
            <Button
              size="compact"
              variant="ghost"
              onClick={() => setDismissed((ids) => restoreBotReview(ids, review.taskId))}
            >
              <T>Undo</T>
            </Button>
          </div>
        ) : (
          <Finding
            key={review.taskId}
            review={review}
            profile={names.get(review.profileId)}
            name={nameOf(review)}
            strip={props}
            fix={fix?.taskId === review.taskId && phase !== "sent" ? fix : null}
            draftFix={(answer) => draft(answer, nameOf(review), Date.now())}
            remember={() => setRemembering(review)}
            dismiss={() => setDismissed((ids) => dismissBotReview(ids, review.taskId))}
          />
        ),
      )}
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
    </section>
  );
}

function Finding(props: {
  readonly review: BotReview;
  readonly profile: AgentProfileSummary | undefined;
  readonly name: string;
  readonly strip: BotReplyProps;
  /** The fix drafted from this finding, in the composer or saved. */
  readonly fix: BotFixDraft | null;
  readonly draftFix: (answer: BotReview) => void;
  readonly remember: () => void;
  readonly dismiss: () => void;
}) {
  const { profile, name, strip, fix } = props;
  const detail = useTurnItemDetail(
    props.review.cut && props.review.replyItem
      ? { environmentId: strip.environmentId, ...props.review.replyItem }
      : null,
  );
  const item = detail.data?.item;
  const review =
    item?.type === "subagent" && item.result != null
      ? { ...props.review, reply: botReplyText(item.result), cut: false }
      : props.review;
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
    <div data-bot-review={state} className="min-w-0 p-3 sm:p-4">
      <div className="flex min-w-0 items-center gap-2">
        <BotCharacter
          size="lg"
          inline
          landing={review.profileId}
          name={name}
          look={botAppearance(profile ?? { id: review.profileId })}
          working={state === "working"}
          ending={state === "failed" ? "failed" : "done"}
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2">
            {profile && strip.canSend ? (
              <button
                type="button"
                className="cursor-pointer truncate font-semibold hover:underline"
                onClick={() =>
                  useBotPickerStore
                    .getState()
                    .show({ target: strip.threadKey, profileId: profile.id })
                }
              >
                {name}
              </button>
            ) : (
              <strong className="truncate">{name}</strong>
            )}
            <span className={cn("text-xs font-medium", STATE_CLASS_NAME[state])}>
              {m(botReviewLabel(review))}
            </span>
          </div>
          {review.model ? (
            <p className="truncate text-xs text-muted-foreground">{review.model}</p>
          ) : null}
        </div>
        {profile && (
          <BotStudio
            profile={profile}
            environmentId={strip.environmentId}
            projectId={strip.projectId}
          />
        )}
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

      {state === "working" ? <p className="text-muted-foreground">{review.progress}</p> : null}
      {!open && review.excerpt !== "" ? (
        <p className="my-2 break-words leading-relaxed">{review.excerpt}</p>
      ) : null}
      <Button
        size="compact"
        variant="ghost-muted"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRightIcon className={cn(open && "rotate-90")} />
        <T>Evidence and activity</T>
      </Button>
      {open ? <Evidence review={review} /> : null}
      <div className="flex flex-wrap items-center gap-1 pt-2">
        {fixState === "drafting" ? (
          <span className="px-2 text-xs text-muted-foreground">
            <T>Fix in your draft</T>
          </span>
        ) : null}
        {actions.map((action) => (
          <Button
            key={action}
            size="compact"
            variant={
              action === "fix" || action === "resume" || action === "retry" ? "default" : "ghost"
            }
            disabled={
              (action === "stop" && stopping) ||
              (review.cut && (action === "quote" || action === "fix"))
            }
            {...(action === "stop"
              ? { "aria-label": gt`Stop ${{ name }}` }
              : action === "open"
                ? { "aria-label": gt`Open ${{ name }}’s thread` }
                : {})}
            onClick={() => {
              if (action === "fix" || action === "resume") props.draftFix(review);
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

function Evidence({ review }: { readonly review: BotReview }) {
  const gt = useGT();
  const text = review.reply;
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
    <div className="max-h-[35dvh] overflow-auto mt-1 mb-1.5 rounded-lg bg-muted/40 px-3 py-2">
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
      {review.cut ? (
        <p className="text-xs text-muted-foreground">
          <T>Loading the whole answer…</T>
        </p>
      ) : null}
    </div>
  );
}
