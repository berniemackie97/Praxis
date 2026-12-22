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
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isAgentProfileEligibleInProject,
  type AgentProfileSummary,
  type MemoryRecord,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, part, plural } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { readDraftAttachments } from "../../state/composerAttachments.ts";
import { readComposerDraft } from "../../state/composerDrafts.ts";
import { memoryForgetCommand, memoryRememberCommand } from "../../state/logosMemory.ts";
import { orchestrationEnvironment } from "../../state/orchestration.ts";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { threadEnvironment } from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { showAlert } from "../../ui/uikit.ts";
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
const MAX_HEIGHT = 288;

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

/** The bots asked into this thread and what each one answered, above the composer. */
export function ThreadBotReviews(props: ThreadBotReviewsProps) {
  const { botsEnabled, botFixDrafts } = useAtomValue(preferencesAtom);
  if (!botsEnabled) return null;
  const reviews = botReviews(props.projection);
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
    readonly offer: { readonly key: string; readonly fileCount: number } | null;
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
        current: phase === "sent" ? undefined : fix,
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
          draftFix={(now) => draftFix(review, now)}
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
        <ScrollView
          contentInsetAdjustmentBehavior="never"
          isNestedScrollingEnabled
          layout={{ flex: undefined, maxHeight: MAX_HEIGHT, borderWidth: 1 }}
          style={card}
        >
          <ScrollViewContent>{groups}</ScrollViewContent>
        </ScrollView>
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
      {canSend && fix !== undefined && phase !== null ? (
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
      <Text fontSize={12} color={theme.muted} numberOfLines={2} layout={{ flex: 1 }}>
        {props.text}
      </Text>
      <Action label={props.action} onPress={props.onAction} />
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
  readonly draftFix: (now: number) => void;
  readonly insert: (text: string) => void;
  readonly open: (threadId: ThreadId) => void;
  readonly dismiss: () => void;
}) {
  const { review, profile, name, fix, projectId, threadRef } = props;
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
    if (action === "fix" || action === "resume") props.draftFix(Date.now());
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
        <Pressable onPress={() => setExpanded(!expanded)} layout={{ flex: 1, gap: 4 }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <BotPortrait id={review.profileId} appearance={profile?.appearance} size={28} />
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
          {review.excerpt === "" || expanded ? null : (
            <Text fontSize={12} color={theme.muted} numberOfLines={2}>
              {review.excerpt}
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
          <Action
            key={action}
            label={m(BOT_REVIEW_ACTION_LABEL[action])}
            disabled={action === "stop" && stopping}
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
  const detail = useAtomValue(
    review.replyItem === null
      ? NO_ITEM
      : orchestrationEnvironment.turnItem({
          environmentId: threadRef.environmentId,
          input: review.replyItem,
        }),
  );
  const item = AsyncResult.getOrElse(detail, () => null)?.item;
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
      {review.replyItem !== null && detail.waiting && full === null ? (
        <Text fontSize={12} color={theme.muted}>
          {m(msg("Loading the whole answer…"))}
        </Text>
      ) : null}
    </View>
  );
}

function Action(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      layout={{ minHeight: 40, justifyContent: "center", paddingLeft: 8, paddingRight: 8 }}
    >
      <Text fontSize={13} fontWeight="medium" color={theme.primaryText}>
        {props.label}
      </Text>
    </Pressable>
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
  const [text, setText] = useState("");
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
        <Text fontSize={12} color={theme.muted} numberOfLines={2}>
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
