import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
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
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileSummary,
  type EnvironmentId,
  type MemoryRecord,
  type MessageId,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, part, plural } from "gt-i18n";
import { Text, TextInput, View } from "nitro-ui-renderer";
import { useState, createContext, useContext, type ReactNode } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { botMindAtoms } from "../../state/botMind.ts";
import { readDraftAttachments } from "../../state/composerAttachments.ts";
import { readComposerDraft } from "../../state/composerDrafts.ts";
import { memoryForgetCommand, memoryRememberCommand } from "../../state/logosMemory.ts";
import { orchestrationEnvironment } from "../../state/orchestration.ts";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { threadEnvironment } from "../../state/threads.ts";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import { BotLinkButton } from "../bots/BotLinkButton.tsx";
import {
  BotMindCue,
  BotMindNotes,
  BotSkillCue,
  RememberThis,
  type WordsEdit,
} from "../bots/BotMind.tsx";
import { BotSkillOffer } from "../bots/BotSkills.tsx";
import { BotStage } from "../bots/BotStage.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { alert, showAlert } from "../../ui/uikit.ts";
import { openBotsSheet } from "../bots/BotsSheet.tsx";
import { insertComposerBotRequest, queueComposerDraft } from "./Composer.tsx";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

const STATE_COLOR: Record<BotReviewState, (theme: Theme) => string> = {
  working: (theme) => theme.muted,
  changes: (theme) => theme.warningForeground,
  clear: (theme) => theme.foreground,
  reported: (theme) => theme.muted,
  failed: (theme) => theme.danger,
};

interface ThreadBotReviewsProps {
  readonly projection: Pick<
    ThreadStructure,
    "runs" | "messages" | "subagents" | "turnItems" | "checkpoints"
  > | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly working: boolean;
  readonly canOperate: boolean;
  /** The composer takes a request now: it is not answering a question or an approval. */
  readonly canSend: boolean;
  readonly openThread: (threadId: ThreadId) => void;
}

/** The unsent text, or null when it holds chips or attachments a replacement would drop. */
function readWritten(threadKey: string): string | null {
  const { text, records } = readComposerDraft(threadKey);
  return records.length > 0 || readDraftAttachments(threadKey).length > 0 ? null : text;
}

type Owner = { readonly profileId: AgentProfileSummary["id"]; readonly name: string };
const BotTimelineContext = createContext<{
  readonly props: ThreadBotReviewsProps;
  readonly groups: ReturnType<typeof botRepliesByMessage>;
  readonly owner: Owner | null;
  readonly mind: BotMindInChat | null;
} | null>(null);

export function BotTimeline({
  input,
  owner,
  children,
}: {
  readonly input: ThreadBotReviewsProps | null;
  readonly owner: Owner | null;
  readonly children: ReactNode;
}) {
  const preferences = useAtomValue(preferencesAtom);
  const enabled = preferences.botsEnabled;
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
  const value =
    enabled && input && (reviews.length || owner)
      ? {
          props: input,
          groups: botRepliesByMessage(reviews),
          owner,
          mind:
            learner === null
              ? null
              : botMindInChat(known, input.threadRef.threadId, input.projection?.messages ?? []),
        }
      : null;
  return <BotTimelineContext.Provider value={value}>{children}</BotTimelineContext.Provider>;
}

export function BotAuthor({ messageId }: { readonly messageId: string }) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner) return null;
  const { owner, mind, props } = context;
  const used = mind?.used.get(messageId);
  const skills = mind?.skills.get(messageId);
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Author owner={owner} threadRef={props.threadRef} />
      {used === undefined ? null : (
        <BotMindCue
          onPress={() =>
            openInSheet(props, { name: "mind", bot: owner, used: used.map(({ id }) => id) })
          }
        />
      )}
      {skills === undefined ? null : (
        <BotSkillCue
          names={skills}
          onPress={() => openInSheet(props, { name: "mind", bot: owner })}
        />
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
  const theme = useTheme();
  const live = useAtomValue(agentProfileAtoms.profiles(threadRef.environmentId));
  const look = botAppearance(
    agentProfileSummariesOf(live).find((profile) => profile.id === owner.profileId) ?? {
      id: owner.profileId,
    },
  );
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <BotStage inline look={look} />
      <Text fontSize={15} fontWeight="medium" color={theme.foreground}>
        {owner.name}
      </Text>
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
          openEdit={(edit) => openInSheet(props, { name: "words", edit })}
          openMind={() => openInSheet(props, { name: "mind", bot: owner })}
        />
      )}
      {group === undefined ? null : <ThreadBotReviews key={messageId} {...props} group={group} />}
    </>
  );
}

const openInSheet = (
  props: ThreadBotReviewsProps,
  view: Parameters<typeof openBotsSheet>[0]["view"],
) =>
  openBotsSheet({
    view,
    environmentId: props.threadRef.environmentId,
    projectId: props.projectId,
  });

export function BotOffer({ messageId }: { readonly messageId: string }) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner || context.mind?.lastReply !== messageId) return null;
  const { mind, owner, props } = context;
  const { environmentId } = props.threadRef;
  const { offer } = mind;
  return (
    <>
      <SpendNotice owner={owner} environmentId={environmentId} />
      {offer === null ? null : (
        <BotSkillOffer
          key={offer.id}
          bot={{ ...owner, environmentId }}
          skill={offer}
          onSee={() => openInSheet(props, { name: "skill", bot: owner, skill: offer })}
        />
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
  const m = useMessages();
  const theme = useTheme();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const { profileId } = owner;
  const dailySpend = agentProfileSummariesOf(live).find(({ id }) => id === profileId)?.dailySpend;
  const notice = botSpendNotice(owner.name, dailySpend, m);
  if (notice === null || dailySpend === undefined) return null;
  const answer = async (given: "more" | "no") => {
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId, dailySpend: botSpendAnswer(dailySpend, given) } },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      alert(m(msg("Couldn’t save this bot.")), "");
    }
  };
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
      <Text
        fontSize={12}
        color={theme.muted}
        numberOfLines={0}
        layout={{ flexShrink: 1, paddingTop: 4, paddingBottom: 4 }}
      >
        {notice.text}
      </Text>
      {allowed ? (
        <>
          <BotLinkButton label={notice.more} disabled={busy} onPress={() => void answer("more")} />
          <BotLinkButton
            label={m(msg("Not today"))}
            disabled={busy}
            onPress={() => void answer("no")}
          />
        </>
      ) : null}
    </View>
  );
}

export function RememberMessage(props: { readonly messageId: MessageId; readonly text: string }) {
  const context = useContext(BotTimelineContext);
  if (!context?.owner || context.mind?.teachable.has(props.messageId) !== true) return null;
  return (
    <RememberThis
      key={props.messageId}
      {...context.props.threadRef}
      {...props}
      profileId={context.owner.profileId}
      name={context.owner.name}
      openEdit={(edit: WordsEdit) => openInSheet(context.props, { name: "words", edit })}
    />
  );
}

export function ThreadBotReviews(
  props: ThreadBotReviewsProps & { readonly group?: ReadonlyArray<BotReview> },
) {
  const { botsEnabled, botFixDrafts } = useAtomValue(preferencesAtom);
  if (!botsEnabled) return null;
  const reviews = props.group ?? [];
  const offer = props.working || reviews.length > 0 ? null : botReviewOffer(props.projection);
  const threadKey = scopedThreadKey(props.threadRef);
  const fix = botFixDrafts[threadKey];
  if (reviews.length === 0 && offer === null && fix === undefined) return null;
  return <Strip {...props} threadKey={threadKey} reviews={reviews} offer={offer} fix={fix} />;
}

function Strip(
  props: ThreadBotReviewsProps & {
    readonly threadKey: string;
    readonly reviews: ReadonlyArray<BotReview>;
    readonly offer: ReturnType<typeof botReviewOffer>;
    readonly fix: BotFixDraft | undefined;
  },
) {
  const theme = useTheme();
  const m = useMessages();
  const { canSend, fix, projectId, threadKey, threadRef } = props;
  const live = useAtomValue(agentProfileAtoms.profiles(threadRef.environmentId));
  const dismissed = useAtomValue(preferencesAtom).dismissedBotReviews;
  const [undo, setUndo] = useState<BotReview | null>(null);
  const profiles = agentProfileSummariesOf(live);
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const nameOf = (review: BotReview) =>
    byId.get(review.profileId)?.name ?? review.title ?? m(msg("Bot"));
  const shown = props.reviews.filter((review) => !dismissed.includes(review.taskId));
  const hasReviewer = profiles.some(
    (profile) => profile.archivedAt == null && isAgentProfileEligibleInProject(profile, projectId),
  );
  const offer =
    props.offer !== null && canSend && hasReviewer && !dismissed.includes(props.offer.key)
      ? props.offer
      : null;
  const phase = fix === undefined ? null : botFixPhase(fix, lastSentAt(props.projection));

  const saveDismissed = (change: (ids: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    void savePreferences({
      dismissedBotReviews: change(readPreferences().dismissedBotReviews),
    });
  const saveFix = (draft: BotFixDraft | null) =>
    void savePreferences({
      botFixDrafts: setBotFixDraft(readPreferences().botFixDrafts, threadKey, draft),
    });
  const take = (step: BotFixStep) => {
    if (readWritten(threadKey) === null) return;
    queueComposerDraft(threadRef, step.text);
    saveFix(step.draft);
  };
  const draftFix = (review: BotReview, now: number) => {
    const text = botFixText(m(BOT_FIX_REQUEST(nameOf(review))), review);
    const written = readWritten(threadKey);
    // Chips and attachments cannot be set aside, so the fix joins that message instead.
    if (written === null) {
      insertComposerBotRequest(threadRef, text);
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
  const written = () => readWritten(threadKey) ?? "";
  const fixReview = shown.find((review) => review.taskId === fix?.taskId);
  const card = {
    background: theme.screen,
    borderColor: theme.borderSubtle,
    cornerRadius: 12,
  };
  const groups = botReviewGroups(shown).map((group, index) => (
    <View key={group.key}>
      {index > 0 ? (
        <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
      ) : null}
      {group.reviews.length === 1 ? null : (
        <Text
          fontSize={12}
          color={theme.muted}
          numberOfLines={1}
          layout={{ paddingLeft: 12, paddingRight: 12, paddingTop: 8 }}
        >
          {m(msg`Asked together: ${{ names: group.reviews.map(nameOf).join(" + ") }}`)}
        </Text>
      )}
      {group.reviews.map((review) => (
        <Finding
          key={review.taskId}
          review={review}
          profile={byId.get(review.profileId)}
          name={nameOf(review)}
          names={profiles.map((profile) => profile.name)}
          threadRef={threadRef}
          projectId={projectId}
          canSend={canSend}
          canOperate={props.canOperate}
          fix={fix?.taskId === review.taskId && phase !== "sent" ? fix : null}
          draftFix={draftFix}
          insert={(text) => insertComposerBotRequest(threadRef, text)}
          open={props.openThread}
          dismiss={() => {
            saveDismissed((ids) => dismissBotReview(ids, review.taskId));
            setUndo(review);
          }}
        />
      ))}
    </View>
  ));

  return (
    <>
      {groups.length === 0 ? null : (
        <View layout={{ marginTop: 12, borderWidth: 1 }} style={card}>
          {groups}
        </View>
      )}
      {undo === null ? null : (
        <Bar
          text={m(msg`Dismissed what ${{ name: nameOf(undo) }} said.`)}
          action={m(msg("Undo"))}
          onAction={() => {
            saveDismissed((ids) => restoreBotReview(ids, undo.taskId));
            setUndo(null);
          }}
          onClose={() => setUndo(null)}
        />
      )}
      {props.reviews.length === 0 && canSend && fix !== undefined && phase !== null ? (
        <FixBar
          fix={fix}
          phase={phase}
          name={
            profiles.find((profile) => profile.id === fix.profileId)?.name ??
            (fixReview === undefined ? m(msg("a bot")) : nameOf(fixReview))
          }
          // A saved fix waits on its own finding while that is shown.
          attached={fixReview !== undefined}
          shelve={() => take(shelveBotFix(fix, written()))}
          finish={() => take(finishBotFix(fix, written()))}
          resume={(now) => take(resumeBotFix(fix, written(), now))}
          discard={() => saveFix(null)}
        />
      ) : null}
      {offer === null ? null : (
        <Bar
          text={m(
            msg`${plural(
              { count: offer.fileCount },
              {
                one: part`${{ count: offer.fileCount }} changed file`,
                other: part`${{ count: offer.fileCount }} changed files`,
              },
            )}`,
          )}
          action={m(msg("Review changes"))}
          onAction={() =>
            openBotsSheet({
              view: { name: "review" },
              environmentId: threadRef.environmentId,
              projectId,
              fileCount: offer.fileCount,
              files: offer.files,
              thread: {
                ref: threadRef,
                draft: readComposerDraft(threadKey).text,
                insert: (text) => insertComposerBotRequest(threadRef, text),
              },
            })
          }
          onClose={() => saveDismissed((ids) => dismissBotReview(ids, offer.key))}
        />
      )}
    </>
  );
}

function Bar(props: {
  readonly text: string;
  readonly action: string;
  readonly onAction: () => void;
  readonly onClose?: () => void;
}) {
  const theme = useTheme();
  return (
    <View
      layout={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        borderWidth: 1,
      }}
      style={{ background: theme.screen, borderColor: theme.borderSubtle, cornerRadius: 12 }}
    >
      <Text fontSize={14} color={theme.foreground} numberOfLines={4} layout={{ flex: 1 }}>
        {props.text}
      </Text>
      <BotLinkButton label={props.action} onPress={props.onAction} />
      {props.onClose === undefined ? null : <CloseButton onPress={props.onClose} />}
    </View>
  );
}

function CloseButton(props: { readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name="xmark" size={12} color={theme.muted} />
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
  const m = useMessages();
  const { fix, phase, name } = props;
  const kept = fix.previous.trim() !== "";
  if (phase === "drafting") {
    return (
      <Bar
        text={m(msg`Fix for what ${{ name }} found · not sent`)}
        action={kept ? m(msg("Restore my earlier draft")) : m(msg("Save for later"))}
        onAction={props.shelve}
      />
    );
  }
  if (phase === "saved") {
    return props.attached ? null : (
      <Bar
        text={m(msg`Saved fix for what ${{ name }} found`)}
        action={m(msg("Resume fix"))}
        onAction={() => props.resume(Date.now())}
        onClose={props.discard}
      />
    );
  }
  return kept ? (
    <Bar
      text={m(msg("Your earlier draft is still here"))}
      action={m(msg("Restore"))}
      onAction={props.finish}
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
  const { review: raw, profile, name, fix, projectId, threadRef } = props;
  const detail = useAtomValue(
    !raw.cut || raw.replyItem === null
      ? NO_ITEM
      : orchestrationEnvironment.turnItem({
          environmentId: threadRef.environmentId,
          input: raw.replyItem,
        }),
  );
  const item = AsyncResult.getOrElse(detail, () => null)?.item;
  const full = item?.type === "subagent" && item.result !== null ? botReplyText(item.result) : null;

  const review = full === null ? raw : { ...raw, reply: full, cut: false };

  const theme = useTheme();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [remembering, setRemembering] = useState(false);
  const [stopping, setStopping] = useState(false);
  const canWriteMemory = useAtomValue(
    memoryRememberCommand.permissionAtom(props.threadRef.environmentId),
  );
  const fixState = fix === null ? "none" : fix.saved === null ? "drafting" : "saved";
  const stop = async () => {
    setStopping(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.interruptTurn,
      {
        environmentId: threadRef.environmentId,
        input: { threadId: threadRef.threadId, subagentId: review.taskId },
      },
      { reportFailure: false },
    );
    setStopping(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      void showAlert(m(msg`Couldn’t stop ${{ name }}`), "");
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
    <View layout={{ paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 4 }}>
      <View layout={{ flexDirection: "row", alignItems: "flex-start" }}>
        <BotStage inline look={botAppearance(profile ?? { id: review.profileId })} />
        <Pressable onPress={() => setExpanded(!expanded)} layout={{ flex: 1, gap: 4 }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text
              fontSize={14}
              fontWeight="medium"
              color={theme.foreground}
              numberOfLines={1}
              layout={{ flexShrink: 1 }}
            >
              {name}
            </Text>
            <Text fontSize={12} color={STATE_COLOR[review.state](theme)} numberOfLines={1}>
              {m(botReviewLabel(review))}
            </Text>
            <Icon
              name={expanded ? "chevron.down" : "chevron.right"}
              size={10}
              color={theme.muted}
            />
          </View>
          {!(review.progress || review.excerpt) || expanded ? null : (
            <Text fontSize={14} color={theme.foreground} numberOfLines={4}>
              {review.state === "working" ? (review.progress ?? "") : review.excerpt}
            </Text>
          )}
        </Pressable>
        {review.state === "working" ? null : (
          <View layout={{ marginTop: -8, marginRight: -8 }}>
            <CloseButton onPress={props.dismiss} />
          </View>
        )}
      </View>
      <View
        layout={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", marginLeft: -8 }}
      >
        {fixState === "drafting" ? (
          <Text fontSize={12} color={theme.muted} layout={{ paddingLeft: 8, paddingRight: 8 }}>
            {m(msg("Fix in your draft"))}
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
            disabled={
              (action === "stop" && stopping) ||
              (review.cut && (action === "fix" || action === "quote"))
            }
            onPress={() => act(action)}
          />
        ))}
      </View>
      {expanded ? <Evidence review={review} threadRef={threadRef} /> : null}
      {remembering && projectId !== null ? (
        <RememberRule
          threadRef={threadRef}
          projectId={projectId}
          sourceName={name}
          review={review}
          close={() => setRemembering(false)}
        />
      ) : null}
    </View>
  );
}

const NO_ITEM = Atom.make(AsyncResult.initial<{ readonly item: OrchestrationV2TurnItem }, never>());

/** The whole reply: the thread only carries its first lines until someone opens it. */
function Evidence(props: { readonly review: BotReview; readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const { review, threadRef } = props;
  const text = review.reply;
  const seconds =
    review.finishedAt === null
      ? null
      : Math.max(1, Math.round((review.finishedAt - review.startedAt) / 1000));
  const time =
    seconds === null
      ? null
      : seconds < 60
        ? m(msg`${{ seconds }}s`)
        : m(msg`${{ minutes: Math.round(seconds / 60) }}m`);
  const meta = [review.model, time].filter((value) => value !== null).join(" · ");
  return (
    <View
      layout={{
        gap: 4,
        marginTop: 8,
        marginBottom: 4,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 8,
        paddingBottom: 8,
      }}
      style={{ background: theme.subtle, cornerRadius: 12 }}
    >
      {meta === "" ? null : (
        <Text fontSize={12} color={theme.muted}>
          {meta}
        </Text>
      )}
      {text === "" ? (
        <Text fontSize={12} color={theme.muted} numberOfLines={0}>
          {review.state === "working"
            ? m(msg("No answer yet. Open the thread to follow along."))
            : m(msg("It left no answer."))}
        </Text>
      ) : (
        <MessageMarkdown threadRef={threadRef} text={text} />
      )}
      {review.cut ? (
        <Text fontSize={12} color={theme.muted}>
          {m(msg("Loading the whole answer…"))}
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
  const theme = useTheme();
  const m = useMessages();
  const [text, setText] = useState(props.review.excerpt);
  const [saved, setSaved] = useState<MemoryRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { environmentId, threadId } = props.threadRef;
  const save = async () => {
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(appAtomRegistry, memoryRememberCommand, {
      environmentId,
      input: botRuleInput({ text, projectId: props.projectId, threadId, review: props.review }),
    });
    setBusy(false);
    if (result._tag === "Success") setSaved(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : m(msg("Couldn’t save the rule.")));
    }
  };
  const undo = async (memory: MemoryRecord) => {
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(appAtomRegistry, memoryForgetCommand, {
      environmentId,
      input: { memoryId: memory.id, actor: "owner", reason: "Undone after saving." },
    });
    setBusy(false);
    if (result._tag === "Success") setSaved(null);
    else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : m(msg("Couldn’t undo the rule.")));
    }
  };
  return (
    <View layout={{ gap: 8, paddingTop: 4, paddingBottom: 6 }}>
      {saved === null ? (
        <TextInput
          multiline
          defaultValue={text}
          placeholder={m(msg("Parser changes need a regression test"))}
          onTextChanged={(change) => setText(change.text)}
          layout={{
            minHeight: 48,
            maxHeight: 120,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 12,
            paddingBottom: 12,
            borderWidth: 1,
          }}
          style={{
            background: theme.inputBackground,
            borderColor: theme.inputBorder,
            cornerRadius: 12,
          }}
        />
      ) : (
        <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
          {saved.text}
        </Text>
      )}
      <Text fontSize={12} color={theme.muted} numberOfLines={0}>
        {saved === null
          ? m(msg("Every agent in this project can recall this. Forget it in Settings → Memory."))
          : m(msg("Saved for this project."))}
      </Text>
      {props.review.excerpt === "" ? null : (
        <Text fontSize={14} color={theme.foreground} numberOfLines={4}>
          {`${m(msg`From ${{ name: props.sourceName }}:`)} ${props.review.excerpt}`}
        </Text>
      )}
      {error === null ? null : (
        <Text fontSize={12} color={theme.danger} numberOfLines={0}>
          {error}
        </Text>
      )}
      <View layout={{ flexDirection: "row", gap: 8 }}>
        {saved === null ? (
          <>
            <Button
              compact
              tone="primary"
              label={m(msg("Save rule"))}
              disabled={busy || text.trim() === ""}
              onPress={() => void save()}
            />
            <Button compact tone="text" label={m(msg("Cancel"))} onPress={props.close} />
          </>
        ) : (
          <>
            <Button
              compact
              label={m(msg("Undo"))}
              disabled={busy}
              onPress={() => void undo(saved)}
            />
            <Button compact tone="text" label={m(msg("Done"))} onPress={props.close} />
          </>
        )}
      </View>
    </View>
  );
}
