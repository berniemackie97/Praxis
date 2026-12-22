import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  BOT_RECHECK_REQUEST,
  BOT_REVIEW_STATE_LABEL,
  botRequestDraft,
  botReviews,
  botRuleInput,
  dismissBotReview,
  type BotReview,
  type BotReviewState,
} from "@t3tools/client-runtime/state/bot-reviews";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { MemoryRecord, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { agentProfileAtoms } from "../../state/agentProfiles";
import { memoryForgetCommand, memoryRememberCommand } from "../../state/logosMemory";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { insertBotDraft } from "./insertBotDraft";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const STATE_CLASS_NAME: Record<BotReviewState, string> = {
  working: "text-foreground-muted",
  changes: "text-warning-foreground",
  clear: "text-foreground",
  reported: "text-foreground-muted",
  failed: "text-danger-foreground",
};

/** The bots asked into this thread and what each one answered, above the composer. */
export function ThreadBotReviews(props: {
  readonly projection: Pick<ThreadStructure, "runs" | "subagents"> | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly draftKey: string | null;
  readonly canSend: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props.threadRef;
  const reviews = botReviews(props.projection);
  const live = useAtomValue(
    agentProfileAtoms.profiles(reviews.length === 0 ? null : environmentId),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const openLinkedThread = useOpenLinkedThread();
  const [remembering, setRemembering] = useState<string | null>(null);
  // Hidden until preferences load, so a dismissed answer never flashes back.
  if (!AsyncResult.isSuccess(preferences)) return null;
  const dismissed = preferences.value.dismissedBotReviews ?? [];
  const shown = reviews.filter((review) => !dismissed.includes(review.taskId));
  if (shown.length === 0) return null;
  const profiles = new Map(agentProfileSummariesOf(live).map((profile) => [profile.id, profile]));
  const { draftKey, projectId } = props;
  const insert =
    props.canSend && draftKey !== null ? (text: string) => insertBotDraft(draftKey, text) : null;
  return (
    <ScrollView
      accessibilityLabel={gt`Bots in this thread`}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      className="mx-3.5 my-2 max-h-52 rounded-2xl border border-border-subtle bg-card"
    >
      {shown.map((review, index) => {
        const profile = profiles.get(review.profileId);
        const name = profile?.name ?? review.title ?? gt`Bot`;
        const { childThreadId } = review;
        return (
          <View
            key={review.taskId}
            className={cn("px-3 py-2", index > 0 && "border-t border-border-subtle")}
          >
            <View className="flex-row items-center gap-2">
              <BotPortrait id={review.profileId} appearance={profile?.appearance} size={26} />
              <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
                {name}
              </Text>
              <Text className={cn("shrink-0 text-xs", STATE_CLASS_NAME[review.state])}>
                {m(BOT_REVIEW_STATE_LABEL[review.state])}
              </Text>
              <View className="flex-1" />
              {review.state === "working" ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Dismiss ${{ name }}`}
                  className="-my-2 -mr-2 size-11 items-center justify-center active:opacity-60"
                  onPress={() =>
                    void savePreferences({
                      transform: (current) => ({
                        dismissedBotReviews: dismissBotReview(
                          current.dismissedBotReviews ?? [],
                          review.taskId,
                        ),
                      }),
                    })
                  }
                >
                  <SymbolView
                    name="xmark"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </Pressable>
              )}
            </View>
            {review.excerpt === "" ? null : (
              <Text className="mt-1 text-xs text-foreground-muted" numberOfLines={2}>
                {review.excerpt}
              </Text>
            )}
            <View className="-ml-2 flex-row flex-wrap">
              {insert && review.state === "changes" ? (
                <Action
                  label={gt`Draft fix`}
                  onPress={() => insert(gt`Fix the issues ${{ name }} reported.`)}
                />
              ) : null}
              {insert && profile && (review.state === "changes" || review.state === "failed") ? (
                <Action
                  label={gt`Recheck`}
                  onPress={() => insert(botRequestDraft(review.profileId, m(BOT_RECHECK_REQUEST)))}
                />
              ) : null}
              {projectId !== null &&
              props.canSend &&
              (review.state === "changes" || review.state === "reported") ? (
                <Action
                  label={gt`Remember`}
                  onPress={() =>
                    setRemembering((open) => (open === review.taskId ? null : review.taskId))
                  }
                />
              ) : null}
              {childThreadId === null ? null : (
                <Action
                  label={gt`Open`}
                  accessibilityLabel={gt`Open ${{ name }}’s thread`}
                  onPress={() => openLinkedThread({ environmentId, threadId: childThreadId })}
                />
              )}
            </View>
            {remembering === review.taskId && projectId !== null ? (
              <RememberRule
                threadRef={props.threadRef}
                projectId={projectId}
                review={review}
                close={() => setRemembering(null)}
              />
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

function Action(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      hitSlop={{ top: 4, bottom: 4 }}
      className="min-h-9 justify-center px-2 active:opacity-60"
      onPress={props.onPress}
    >
      <Text className="font-t3-medium text-xs text-primary-text">{props.label}</Text>
    </Pressable>
  );
}

function RememberRule(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly review: BotReview;
  readonly close: () => void;
}) {
  const gt = useGT();
  const remember = useAtomCommand(memoryRememberCommand, { reportFailure: false });
  const forget = useAtomCommand(memoryForgetCommand, { reportFailure: false });
  const [text, setText] = useState("");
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
