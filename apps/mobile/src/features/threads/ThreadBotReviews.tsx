import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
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
  type BotFixPhase,
  type BotFixStep,
} from "@t3tools/client-runtime/state/bot-fix-draft";
import {
  BOT_REVIEW_ACTION_LABEL,
  botReplyText,
  botReviewActionDraft,
  botReviewActions,
  botReviewGroups,
  botRepliesByMessage,
  botReviewLabel,
  botReviewOffer,
  botReviews,
  botRuleInput,
  dismissBotReview,
  lastSentAt,
  restoreBotReview,
  type BotReview,
  type BotReviewAction,
  type BotReviewState,
} from "@t3tools/client-runtime/state/bot-reviews";
import {
  type BotMindInChat,
  botMindInChat,
  botMindOf,
} from "@t3tools/client-runtime/state/bot-mind";
import { botSpendAnswer, botSpendNotice } from "@t3tools/client-runtime/state/bot-spending";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileSummary,
  type EnvironmentId,
  type MemoryRecord,
  type MessageId,
  type ProjectId,
  type RuntimeMode,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { useState, createContext, useContext, type ReactNode } from "react";
import { type ColorValue, Pressable, View } from "react-native";

import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import { BotLinkButton } from "../bots/BotLinkButton";
import { BotMindCue, BotMindNotes, BotMindSheet, BotSkillCue, RememberThis } from "../bots/BotMind";
import { BotSkillOffer } from "../bots/BotSkills";
import { BotStage } from "../bots/BotStage";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { botMindAtoms } from "../../state/botMind";
import { useBotPreferences } from "../../state/botPreferences";
import { memoryForgetCommand, memoryRememberCommand } from "../../state/logosMemory";
import { orchestrationEnvironment } from "../../state/orchestration";
import { saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotsSheet } from "../bots/BotsSheet";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { insertBotDraft, readBotDraft, replaceBotDraft } from "./insertBotDraft";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const STATE_CLASS_NAME: Record<BotReviewState, string> = {
  working: "text-foreground-muted",
  changes: "text-warning-foreground",
  clear: "text-foreground",
  reported: "text-foreground-muted",
  failed: "text-danger-foreground",
};

interface ThreadBotReviewsProps {
  readonly projection: Pick<
    ThreadStructure,
    "runs" | "messages" | "subagents" | "turnItems" | "checkpoints"
  > | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly runtimeMode: RuntimeMode;
  readonly working: boolean;
  readonly draftKey: string | null;
  readonly canOperate: boolean;
  /** The composer takes a request now: it is not answering a question or an approval. */
  readonly canSend: boolean;
}

type Owner = { readonly profileId: AgentProfileSummary["id"]; readonly name: string };
const BotTimelineContext = createContext<{
  readonly props: ThreadBotReviewsProps;
  readonly groups: ReturnType<typeof botRepliesByMessage>;
  readonly owner: Owner | null;
  readonly mind: BotMindInChat | null;
  readonly openMind: (from: MindOpened) => void;
} | null>(null);
type MindOpened = { readonly reply: string } | "everything";

export function BotTimeline({
  input,
  owner,
  children,
}: {
  readonly input: ThreadBotReviewsProps | null;
  readonly owner: Owner | null;
  readonly children: ReactNode;
}) {
  const preferences = useBotPreferences();
  const enabled = preferences !== null && preferences.botsEnabled !== false;
  const resolve = useMessages();
  const reviews = enabled && input ? botReviews(input.projection, resolve) : [];
  const learner = enabled && input?.canOperate ? owner : null;
  const known = botMindOf(
    useAtomValue(
      botMindAtoms.mind({
        environmentId: input?.threadRef.environmentId ?? null,
        profileId: learner?.profileId ?? null,
      }),
    ),
  );
  const mind =
    input && learner !== null
      ? botMindInChat(known, input.threadRef.threadId, input.projection?.messages ?? [])
      : null;
  // The line that opens this disappears when its entry is forgotten, so the open state lives here.
  const [opened, setOpened] = useState<MindOpened | null>(null);
  const value =
    enabled && input && (reviews.length || owner)
      ? {
          props: input,
          groups: botRepliesByMessage(reviews),
          owner,
          mind,
          openMind: setOpened,
        }
      : null;
  return (
    <BotTimelineContext.Provider value={value}>
      {children}
      {opened === null || !input || learner === null ? null : (
        <BotMindSheet
          bot={{ ...learner, environmentId: input.threadRef.environmentId }}
          used={opened === "everything" ? null : (mind?.used.get(opened.reply) ?? [])}
          onClose={() => setOpened(null)}
        />
      )}
    </BotTimelineContext.Provider>
  );
}

export function BotAuthor({ messageId }: { readonly messageId: string }) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner) return null;
  const { owner, mind, openMind, props } = context;
  const skills = mind?.skills.get(messageId);
  return (
    <View className="flex-row items-center gap-1">
      <Author owner={owner} threadRef={props.threadRef} />
      {mind?.used.has(messageId) ? (
        <BotMindCue name={owner.name} onPress={() => openMind({ reply: messageId })} />
      ) : null}
      {skills === undefined ? null : (
        <BotSkillCue names={skills} onPress={() => openMind("everything")} />
      )}
    </View>
  );
}
function Author({
  owner,
  threadRef,
}: {
  readonly owner: Owner;
  readonly threadRef: ScopedThreadRef;
}) {
  const live = useAtomValue(agentProfileAtoms.profiles(threadRef.environmentId));
  const look = botAppearance(
    agentProfileSummariesOf(live).find((profile) => profile.id === owner.profileId) ?? {
      id: owner.profileId,
    },
  );
  return (
    <View className="flex-row items-center gap-2">
      <BotStage inline name={owner.name} look={look} />
      <Text className="font-t3-medium text-foreground">{owner.name}</Text>
    </View>
  );
}

export function BotReplies({ messageId }: { readonly messageId: string }) {
  const context = useContext(BotTimelineContext);
  if (context === null) return null;
  const { owner, props } = context;
  const group = context.groups.get(messageId);
  const rules = context.mind?.rules.get(messageId);
  const learned = context.mind?.learned.has(messageId) === true;
  return (
    <>
      {owner === null || (rules === undefined && !learned) ? null : (
        <BotMindNotes
          key={`mind:${messageId}`}
          bot={{ ...owner, environmentId: props.threadRef.environmentId }}
          rules={rules ?? []}
          learned={learned}
          openMind={() => context.openMind("everything")}
        />
      )}
      {group === undefined ? null : <ThreadBotReviews key={messageId} {...props} group={group} />}
    </>
  );
}

export function BotOffer({ messageId }: { readonly messageId: string }) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner || context.mind?.lastReply !== messageId) return null;
  const { mind, owner } = context;
  const { environmentId } = context.props.threadRef;
  return (
    <>
      <SpendNotice owner={owner} environmentId={environmentId} />
      {mind.offer === null ? null : (
        <BotSkillOffer key={mind.offer.id} bot={{ ...owner, environmentId }} skill={mind.offer} />
      )}
    </>
  );
}

function SpendNotice({
  owner,
  environmentId,
}: {
  readonly owner: Owner;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const update = useAtomCommand(agentProfilesUpdateCommand, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const { profileId } = owner;
  const dailySpend = agentProfileSummariesOf(live).find(({ id }) => id === profileId)?.dailySpend;
  const notice = botSpendNotice(owner.name, dailySpend, m);
  if (notice === null || dailySpend === undefined) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    const result = await update({
      environmentId,
      input: { profileId, dailySpend: botSpendAnswer(dailySpend, given) },
    });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Couldn’t save this bot.`);
    }
  };
  return (
    <View accessibilityLiveRegion="polite" className="mt-1 flex-row flex-wrap items-center">
      <Text className="shrink py-1 text-xs text-foreground-muted">{notice.text}</Text>
      {allowed ? (
        <>
          <BotLinkButton label={notice.more} disabled={busy} onPress={() => void answer("more")} />
          <BotLinkButton label={gt`Not today`} disabled={busy} onPress={() => void answer("no")} />
        </>
      ) : null}
    </View>
  );
}

export function RememberMessage(props: {
  readonly messageId: MessageId;
  readonly text: string;
  readonly tintColor: ColorValue;
}) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner || context.mind?.teachable.has(props.messageId) !== true) return null;
  return (
    <RememberThis
      key={props.messageId}
      {...context.props.threadRef}
      {...props}
      profileId={context.owner.profileId}
      name={context.owner.name}
    />
  );
}

export function ThreadBotReviews(
  props: ThreadBotReviewsProps & { readonly group?: ReadonlyArray<BotReview> },
) {
  const preferences = useBotPreferences();
  const reviews = props.group ?? [];
  const offer = props.working || reviews.length > 0 ? null : botReviewOffer(props.projection);
  const threadKey = scopedThreadKey(props.threadRef);
  const fix = preferences?.botFixDrafts?.[threadKey];
  // Hidden until preferences load, so a dismissed answer never flashes back.
  if (preferences === null || preferences.botsEnabled === false) return null;
  if (reviews.length === 0 && offer === null && fix === undefined) return null;
  return (
    <Strip
      {...props}
      threadKey={threadKey}
      reviews={reviews}
      offer={offer}
      fix={fix}
      dismissed={preferences.dismissedBotReviews ?? []}
    />
  );
}

function Strip(
  props: ThreadBotReviewsProps & {
    readonly threadKey: string;
    readonly reviews: ReadonlyArray<BotReview>;
    readonly offer: ReturnType<typeof botReviewOffer>;
    readonly fix: BotFixDraft | undefined;
    readonly dismissed: ReadonlyArray<string>;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props.threadRef;
  const { draftKey, dismissed, fix, projectId, threadKey } = props;
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const openLinkedThread = useOpenLinkedThread();
  const [undo, setUndo] = useState<BotReview | null>(null);
  const [choosing, setChoosing] = useState(false);
  const profiles = agentProfileSummariesOf(live);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const nameOf = (review: BotReview) => byId.get(review.profileId)?.name ?? review.title ?? gt`Bot`;
  const shown = props.reviews.filter((review) => !dismissed.includes(review.taskId));
  const composer = props.canSend ? draftKey : null;
  const hasReviewer = profiles.some(
    (profile) => profile.archivedAt == null && isAgentProfileEligibleInProject(profile, projectId),
  );
  const offer =
    props.offer !== null && composer !== null && hasReviewer && !dismissed.includes(props.offer.key)
      ? props.offer
      : null;
  const phase = fix === undefined ? null : botFixPhase(fix, lastSentAt(props.projection));

  const saveDismissed = (change: (ids: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    void savePreferences({
      transform: (current) => ({
        dismissedBotReviews: change(current.dismissedBotReviews ?? []),
      }),
    });
  const saveFix = (draft: BotFixDraft | null) =>
    void savePreferences({
      transform: (current) => ({
        botFixDrafts: setBotFixDraft(current.botFixDrafts ?? {}, threadKey, draft),
      }),
    });
  const take = (step: BotFixStep) => {
    if (composer === null || readBotDraft(composer) === null) return;
    replaceBotDraft(composer, step.text);
    saveFix(step.draft);
  };
  const draftFix = (review: BotReview, now: number) => {
    if (composer === null) return;
    const text = botFixText(m(BOT_FIX_REQUEST(nameOf(review))), review);
    const written = readBotDraft(composer);
    // Chips and attachments cannot be set aside, so the fix joins that message instead.
    if (written === null) {
      insertBotDraft(composer, text);
      return;
    }
    take(
      stageBotFix({
        review,
        current: fix,
        sent: phase === "sent",
        composer: written,
        text,
        now,
      }),
    );
  };

  const fixReview = shown.find((review) => review.taskId === fix?.taskId);
  const written = () => (composer === null ? "" : (readBotDraft(composer) ?? ""));
  const bar =
    props.reviews.length === 0 && composer !== null && fix !== undefined && phase !== null ? (
      <FixBar
        fix={fix}
        phase={phase}
        name={
          profiles.find((profile) => profile.id === fix.profileId)?.name ??
          (fixReview === undefined ? gt`a bot` : nameOf(fixReview))
        }
        // A saved fix waits on its own finding while that is shown.
        attached={fixReview !== undefined}
        shelve={() => take(shelveBotFix(fix, written()))}
        finish={() => take(finishBotFix(fix, written()))}
        resume={(now) => take(resumeBotFix(fix, written(), now))}
        discard={() => saveFix(null)}
      />
    ) : null;

  return (
    <>
      {shown.length === 0 ? null : (
        <View
          accessibilityLabel={gt`Bots in this thread`}
          className="my-2 self-stretch rounded-2xl border border-border-subtle bg-card"
        >
          {botReviewGroups(shown).map((group, index) => (
            <View key={group.key} className={cn(index > 0 && "border-t border-border-subtle")}>
              {group.reviews.length === 1 ? null : (
                <Text className="px-3 pt-2 text-xs text-foreground-muted" numberOfLines={1}>
                  {gt`Asked together: ${{ names: group.reviews.map(nameOf).join(" + ") }}`}
                </Text>
              )}
              {group.reviews.map((review) => (
                <Finding
                  key={review.taskId}
                  review={review}
                  profile={byId.get(review.profileId)}
                  name={nameOf(review)}
                  names={profiles.map((profile) => profile.name)}
                  threadRef={props.threadRef}
                  projectId={projectId}
                  canSend={composer !== null}
                  canOperate={props.canOperate}
                  fix={fix?.taskId === review.taskId && phase !== "sent" ? fix : null}
                  draftFix={draftFix}
                  insert={(text) => {
                    if (composer !== null) insertBotDraft(composer, text);
                  }}
                  open={(threadId) => openLinkedThread({ environmentId, threadId })}
                  dismiss={() => {
                    saveDismissed((ids) => dismissBotReview(ids, review.taskId));
                    setUndo(review);
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      )}
      {undo === null ? null : (
        <Bar
          text={gt`Dismissed what ${{ name: nameOf(undo) }} said.`}
          action={gt`Undo`}
          onAction={() => {
            saveDismissed((ids) => restoreBotReview(ids, undo.taskId));
            setUndo(null);
          }}
          closeLabel={gt`Hide`}
          onClose={() => setUndo(null)}
        />
      )}
      {bar}
      {offer === null ? null : (
        <Bar
          text={gt`${plural(
            { count: offer.fileCount },
            {
              one: part`${{ count: offer.fileCount }} changed file`,
              other: part`${{ count: offer.fileCount }} changed files`,
            },
          )}`}
          action={gt`Review changes`}
          onAction={() => setChoosing(true)}
          closeLabel={gt`Don’t offer a review of these changes`}
          onClose={() => saveDismissed((ids) => dismissBotReview(ids, offer.key))}
        />
      )}
      {choosing && offer !== null && composer !== null ? (
        <BotsSheet
          entry="review"
          environmentId={environmentId}
          projectId={projectId}
          runtimeMode={props.runtimeMode}
          draftKey={composer}
          fileCount={offer.fileCount}
          files={offer.files}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}

function Bar(props: {
  readonly text: string;
  readonly action: string;
  readonly onAction: () => void;
  readonly closeLabel?: string;
  readonly onClose?: () => void;
}) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="mx-3.5 mb-2 min-h-11 flex-row items-center rounded-2xl border border-border-subtle bg-card pl-3"
    >
      <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={4}>
        {props.text}
      </Text>
      <BotLinkButton label={props.action} onPress={props.onAction} />
      {props.onClose === undefined ? null : (
        <CloseButton label={props.closeLabel ?? ""} onPress={props.onClose} />
      )}
    </View>
  );
}

function CloseButton(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      className="size-11 items-center justify-center active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name="xmark"
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

function FixBar(props: {
  readonly fix: BotFixDraft;
  readonly phase: BotFixPhase;
  readonly name: string;
  readonly attached: boolean;
  readonly shelve: () => void;
  readonly finish: () => void;
  readonly resume: (now: number) => void;
  readonly discard: () => void;
}) {
  const gt = useGT();
  const { fix, phase, name } = props;
  const kept = fix.previous.trim() !== "";
  if (phase === "drafting") {
    return (
      <Bar
        text={gt`Fix for what ${{ name }} found · not sent`}
        action={kept ? gt`Restore my earlier draft` : gt`Save for later`}
        onAction={props.shelve}
      />
    );
  }
  if (phase === "saved") {
    return props.attached ? null : (
      <Bar
        text={gt`Saved fix for what ${{ name }} found`}
        action={gt`Resume fix`}
        onAction={() => props.resume(Date.now())}
        closeLabel={gt`Discard the saved fix`}
        onClose={props.discard}
      />
    );
  }
  return kept ? (
    <Bar
      text={gt`Your earlier draft is still here`}
      action={gt`Restore`}
      onAction={props.finish}
      closeLabel={gt`Discard my earlier draft`}
      onClose={props.discard}
    />
  ) : null;
}

function Finding(props: {
  readonly review: BotReview;
  readonly profile: AgentProfileSummary | undefined;
  readonly name: string;
  readonly names: ReadonlyArray<string>;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly canSend: boolean;
  readonly canOperate: boolean;
  /** The fix drafted from this finding, in the composer or saved. */
  readonly fix: BotFixDraft | null;
  readonly draftFix: (answer: BotReview, now: number) => void;
  readonly insert: (text: string) => void;
  readonly open: (threadId: ThreadId) => void;
  readonly dismiss: () => void;
}) {
  const { review: raw, profile, name, fix, projectId } = props;
  const environmentId = props.threadRef.environmentId;
  const detail = useEnvironmentQuery(
    !raw.cut || raw.replyItem === null
      ? null
      : orchestrationEnvironment.turnItem({ environmentId, input: raw.replyItem }),
  );
  const item = detail.data?.item;
  const full = item?.type === "subagent" && item.result !== null ? botReplyText(item.result) : null;

  const review = full === null ? raw : { ...raw, reply: full, cut: false };

  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [remembering, setRemembering] = useState(false);
  const [stopping, setStopping] = useState(false);
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const canWriteMemory = useAtomValue(
    memoryRememberCommand.permissionAtom(props.threadRef.environmentId),
  );
  const fixState = fix === null ? "none" : fix.saved === null ? "drafting" : "saved";
  const stop = async () => {
    setStopping(true);
    const result = await interruptTurn({
      environmentId: props.threadRef.environmentId,
      input: { threadId: props.threadRef.threadId, subagentId: review.taskId },
    });
    setStopping(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Couldn’t stop ${{ name }}`);
    }
  };
  const act = (action: BotReviewAction) => {
    if (action === "fix" || action === "resume") props.draftFix(review, Date.now());
    else if (action === "remember") setRemembering((open) => !open);
    else if (action === "stop") void stop();
    else if (action === "open") {
      if (review.childThreadId !== null) props.open(review.childThreadId);
    } else {
      const text = botReviewActionDraft(action, review, props.names, m);
      if (text !== null) props.insert(text);
    }
  };
  return (
    <View className="px-3 py-2">
      <View className="flex-row items-start">
        <BotStage inline name={name} look={botAppearance(profile ?? { id: review.profileId })} />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-w-0 flex-1 gap-1 active:opacity-60"
          onPress={() => setExpanded(!expanded)}
        >
          <View className="flex-row items-center gap-2">
            <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
              {name}
            </Text>
            <Text className={cn("shrink-0 text-xs", STATE_CLASS_NAME[review.state])}>
              {m(botReviewLabel(review))}
            </Text>
            <SymbolView
              name={expanded ? "chevron.down" : "chevron.right"}
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </View>
          {!(review.progress || review.excerpt) || expanded ? null : (
            <Text className="text-sm text-foreground" numberOfLines={4}>
              {review.state === "working" ? review.progress : review.excerpt}
            </Text>
          )}
        </Pressable>
        {review.state === "working" ? null : (
          <View className="-my-2 -mr-2">
            <CloseButton label={gt`Dismiss ${{ name }}`} onPress={props.dismiss} />
          </View>
        )}
      </View>
      <View className="-ml-2 flex-row flex-wrap items-center">
        {fixState === "drafting" ? (
          <Text className="px-2 text-xs text-foreground-muted">
            <T>Fix in your draft</T>
          </Text>
        ) : null}
        {botReviewActions({
          review,
          fix: fixState,
          canSend: props.canSend,
          canOperate: props.canOperate,
          known: profile !== undefined,
          canRemember: projectId !== null && canWriteMemory,
        }).map((action) => (
          <BotLinkButton
            key={action}
            label={m(BOT_REVIEW_ACTION_LABEL[action])}
            {...(action === "open"
              ? { accessibilityLabel: gt`Open ${{ name }}’s thread` }
              : action === "stop"
                ? { accessibilityLabel: gt`Stop ${{ name }}` }
                : {})}
            disabled={
              (action === "stop" && stopping) ||
              (review.cut && (action === "fix" || action === "quote"))
            }
            onPress={() => act(action)}
          />
        ))}
      </View>
      {expanded ? <Evidence review={review} environmentId={props.threadRef.environmentId} /> : null}
      {remembering && projectId !== null ? (
        <RememberRule
          threadRef={props.threadRef}
          projectId={projectId}
          sourceName={name}
          review={review}
          close={() => setRemembering(false)}
        />
      ) : null}
    </View>
  );
}

/** The whole reply: the thread only carries its first lines until someone opens it. */
function Evidence(props: { readonly review: BotReview; readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { review } = props;
  const { nativeTextStyle } = useMarkdownPreviewStyles();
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
  const meta = [review.model, time].filter((value) => value !== null).join(" · ");
  return (
    <View className="mt-2 mb-1 gap-1 rounded-xl bg-subtle px-3 py-2">
      {meta === "" ? null : <Text className="text-xs text-foreground-muted">{meta}</Text>}
      {text === "" ? (
        <Text className="text-xs text-foreground-muted">
          {review.state === "working" ? (
            <T>No answer yet. Open the thread to follow along.</T>
          ) : (
            <T>It left no answer.</T>
          )}
        </Text>
      ) : (
        <SelectableMarkdownText markdown={text} textStyle={nativeTextStyle} />
      )}
      {review.cut ? (
        <Text className="text-xs text-foreground-muted">
          <T>Loading the whole answer…</T>
        </Text>
      ) : null}
    </View>
  );
}

function RememberRule(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly sourceName: string;
  readonly review: BotReview;
  readonly close: () => void;
}) {
  const gt = useGT();
  const remember = useAtomCommand(memoryRememberCommand, { reportFailure: false });
  const forget = useAtomCommand(memoryForgetCommand, { reportFailure: false });
  const [text, setText] = useState(props.review.excerpt);
  const [saved, setSaved] = useState<MemoryRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { environmentId, threadId } = props.threadRef;
  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await remember({
      environmentId,
      input: botRuleInput({
        text,
        projectId: props.projectId,
        threadId,
        review: props.review,
      }),
    });
    setBusy(false);
    if (result._tag === "Success") setSaved(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Couldn’t save the rule.`);
    }
  };
  const undo = async (memory: MemoryRecord) => {
    setBusy(true);
    setError(null);
    const result = await forget({
      environmentId,
      input: { memoryId: memory.id, actor: "owner", reason: "Undone after saving." },
    });
    setBusy(false);
    if (result._tag === "Success") setSaved(null);
    else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`Couldn’t undo the rule.`);
    }
  };
  return (
    <View className="gap-2 pt-1 pb-1">
      {saved === null ? (
        <AppTextInput
          autoFocus
          multiline
          accessibilityLabel={gt`Rule`}
          placeholder={gt`Parser changes need a regression test`}
          value={text}
          maxLength={2000}
          onChangeText={setText}
        />
      ) : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-foreground">
          {saved.text}
        </Text>
      )}
      <Text className="text-xs text-foreground-muted">
        {saved === null ? (
          <T>Every agent in this project can recall this. Forget it in Settings → Memory.</T>
        ) : (
          <T>Saved for this project.</T>
        )}
      </Text>
      {props.review.excerpt === "" ? null : (
        <Text className="text-sm text-foreground" numberOfLines={4}>
          {gt`From ${{ name: props.sourceName }}:`} {props.review.excerpt}
        </Text>
      )}
      {error === null ? null : (
        <Text accessibilityRole="alert" className="text-xs text-danger-foreground">
          {error}
        </Text>
      )}
      <View className="flex-row gap-2">
        {saved === null ? (
          <>
            <Button
              size="compact"
              tone="primary"
              label={gt`Save rule`}
              disabled={busy || text.trim() === ""}
              onPress={() => void save()}
            />
            <Button size="compact" tone="text" label={gt`Cancel`} onPress={props.close} />
          </>
        ) : (
          <>
            <Button
              size="compact"
              label={gt`Undo`}
              disabled={busy}
              onPress={() => void undo(saved)}
            />
            <Button size="compact" tone="text" label={gt`Done`} onPress={props.close} />
          </>
        )}
      </View>
    </View>
  );
}
