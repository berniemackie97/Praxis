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
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { MemoryRecord, ProjectId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { memoryForgetCommand, memoryRememberCommand } from "../../state/logosMemory.ts";
import { preferencesAtom, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { insertComposerBotRequest } from "./Composer.tsx";

const STATE_COLOR: Record<BotReviewState, (theme: Theme) => string> = {
  working: (theme) => theme.muted,
  changes: (theme) => theme.warningForeground,
  clear: (theme) => theme.foreground,
  reported: (theme) => theme.muted,
  failed: (theme) => theme.danger,
};

/** The bots asked into this thread and what each one answered, above the composer. */
export function ThreadBotReviews(props: {
  readonly projection: Pick<ThreadStructure, "runs" | "subagents"> | null;
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly canSend: boolean;
  readonly openThread: (threadId: ThreadId) => void;
}) {
  const theme = useTheme();
  const m = useMessages();
  const reviews = botReviews(props.projection);
  const live = useAtomValue(
    agentProfileAtoms.profiles(reviews.length === 0 ? null : props.threadRef.environmentId),
  );
  const dismissed = useAtomValue(preferencesAtom).dismissedBotReviews;
  const [remembering, setRemembering] = useState<string | null>(null);
  const shown = reviews.filter((review) => !dismissed.includes(review.taskId));
  if (shown.length === 0) return null;
  const profiles = new Map(agentProfileSummariesOf(live).map((profile) => [profile.id, profile]));
  const { projectId } = props;
  const insert = props.canSend
    ? (text: string) => insertComposerBotRequest(props.threadRef, text)
    : null;
  const rows = shown.map((review, index) => {
    const profile = profiles.get(review.profileId);
    const name = profile?.name ?? review.title ?? m(msg("Bot"));
    const { childThreadId } = review;
    return (
      <View key={review.taskId} layout={{ paddingLeft: 12, paddingRight: 12, paddingBottom: 4 }}>
        {index > 0 ? (
          <View layout={{ height: 1 }} style={{ background: theme.borderSubtle }} />
        ) : null}
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6 }}>
          <BotPortrait id={review.profileId} appearance={profile?.appearance} size={26} />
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
            {m(BOT_REVIEW_STATE_LABEL[review.state])}
          </Text>
          <View layout={{ flex: 1 }} />
          {review.state === "working" ? null : (
            <Pressable
              onPress={() =>
                void savePreferences({
                  dismissedBotReviews: dismissBotReview(
                    appAtomRegistry.get(preferencesAtom).dismissedBotReviews,
                    review.taskId,
                  ),
                })
              }
              layout={{
                width: 44,
                height: 36,
                marginRight: -12,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="xmark" size={12} color={theme.muted} />
            </Pressable>
          )}
        </View>
        {review.excerpt === "" ? null : (
          <Text fontSize={13} color={theme.muted} numberOfLines={2} layout={{ marginTop: 2 }}>
            {review.excerpt}
          </Text>
        )}
        <View layout={{ flexDirection: "row", flexWrap: "wrap", marginLeft: -8 }}>
          {insert && review.state === "changes" ? (
            <Action
              label={m(msg("Draft fix"))}
              onPress={() => insert(m(msg`Fix the issues ${{ name }} reported.`))}
            />
          ) : null}
          {insert && profile && (review.state === "changes" || review.state === "failed") ? (
            <Action
              label={m(msg("Recheck"))}
              onPress={() => insert(botRequestDraft(review.profileId, m(BOT_RECHECK_REQUEST)))}
            />
          ) : null}
          {projectId !== null &&
          props.canSend &&
          (review.state === "changes" || review.state === "reported") ? (
            <Action
              label={m(msg("Remember"))}
              onPress={() =>
                setRemembering((open) => (open === review.taskId ? null : review.taskId))
              }
            />
          ) : null}
          {childThreadId === null ? null : (
            <Action label={m(msg("Open"))} onPress={() => props.openThread(childThreadId)} />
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
  });
  const card = {
    background: theme.screen,
    borderColor: theme.borderSubtle,
    cornerRadius: 12,
  };
  if (rows.length === 1) {
    return (
      <View layout={{ borderWidth: 1 }} style={card}>
        {rows}
      </View>
    );
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      isNestedScrollingEnabled
      layout={{ maxHeight: 240, borderWidth: 1 }}
      style={card}
    >
      <ScrollViewContent>{rows}</ScrollViewContent>
    </ScrollView>
  );
}

function Action(props: { readonly label: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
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
