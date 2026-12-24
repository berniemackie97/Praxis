import { useAtomValue } from "@effect/atom-react";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  BOT_ATTENTION_LABEL,
  botAttention,
  botAttentionLabel,
  botForLead,
  clearBotAttention,
  nextBotAttention,
  type BotAttentionItem,
  type BotAttentionKind,
} from "@t3tools/client-runtime/state/bot-attention";
import {
  appendToDraft,
  BOT_RETRY_REQUEST,
  botRequestDraft,
} from "@t3tools/client-runtime/state/bot-reviews";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useMemo, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { openAppLink } from "../../navigation/rootNavigation.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { readComposerDraft, setComposerDraftText } from "../../state/composerDrafts.ts";
import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";

const KIND_COLOR: Record<BotAttentionKind, (theme: Theme) => string> = {
  needs: (theme) => theme.warningForeground,
  failed: (theme) => theme.danger,
  done: (theme) => theme.primary,
};

/**
 * Bot work that waits on the person, across projects. It is only there while something waits, so
 * clearing the last item leaves the thread list as it was.
 */
export function BotAttentionStrip(props: { readonly inset: number }) {
  const items = useBotAttention();
  const theme = useTheme();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);
  if (items.length === 0) return null;

  const jump = (item: BotAttentionItem | null) => {
    if (item === null) return;
    setLastKey(item.key);
    openAppLink({
      kind: "thread",
      environmentId: item.thread.environmentId,
      threadId: item.thread.id,
    });
  };
  const clear = (keys: ReadonlyArray<string>) =>
    void savePreferences({
      clearedBotAttention: clearBotAttention(readPreferences().clearedBotAttention, keys),
    });
  const retry = (item: BotAttentionItem) => {
    const request = m(BOT_RETRY_REQUEST);
    const key = scopedThreadKey(scopeThreadRef(item.thread.environmentId, item.thread.id));
    setComposerDraftText(
      key,
      appendToDraft(
        readComposerDraft(key).text,
        item.calledIn ? botRequestDraft(item.profileId, request) : request,
      ),
    );
    jump(item);
  };

  return (
    <View layout={{ paddingLeft: props.inset, paddingRight: props.inset, paddingBottom: 8 }}>
      <View style={{ background: theme.subtle, cornerRadius: 16 }}>
        <View layout={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable
            onPress={() => jump(nextBotAttention(items, lastKey))}
            layout={{
              flex: 1,
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 12,
            }}
          >
            <View
              layout={{ width: 8, height: 8 }}
              style={{ background: KIND_COLOR[items[0]!.kind](theme), cornerRadius: 4 }}
            />
            <Text
              fontSize={14}
              fontWeight="medium"
              color={theme.foreground}
              numberOfLines={1}
              layout={{ flexShrink: 1 }}
            >
              {m(botAttentionLabel(items))}
            </Text>
          </Pressable>
          <IconAction
            icon={open ? "chevron.down" : "chevron.right"}
            onPress={() => setOpen(!open)}
          />
        </View>
        {open
          ? items.map((item) => (
              <Row
                key={item.key}
                item={item}
                onOpen={() => jump(item)}
                onRetry={() => retry(item)}
                onClear={() => clear([item.key])}
              />
            ))
          : null}
        {open && items.length > 1 ? (
          <View layout={{ alignItems: "flex-end" }}>
            <TextAction
              label={m(msg("Clear all"))}
              onPress={() => clear(items.map((item) => item.key))}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** What waits on the person, or nothing while bots are off. */
export function useBotAttention(): ReadonlyArray<BotAttentionItem> {
  const { botsEnabled, clearedBotAttention } = useAtomValue(preferencesAtom);
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  return useMemo(
    () => (botsEnabled ? botAttention({ threads, cleared: clearedBotAttention }) : []),
    [botsEnabled, threads, clearedBotAttention],
  );
}

function Row(props: {
  readonly item: BotAttentionItem;
  readonly onOpen: () => void;
  readonly onRetry: () => void;
  readonly onClear: () => void;
}) {
  const { kind, profileId, thread, botName, leadName } = props.item;
  const theme = useTheme();
  const m = useMessages();
  const project = useAtomValue(
    environmentProjects.projectAtom(scopeProjectRef(thread.environmentId, thread.projectId)),
  );
  const live = useAtomValue(agentProfileAtoms.profiles(thread.environmentId));
  const profile = agentProfileSummariesOf(live).find((candidate) => candidate.id === profileId);
  const name = profile?.name ?? botName;
  return (
    <View layout={{ flexDirection: "row", alignItems: "center" }}>
      <Pressable
        onPress={props.onOpen}
        layout={{
          flex: 1,
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 12,
          paddingTop: 6,
          paddingBottom: 6,
        }}
      >
        <BotPortrait id={profileId} appearance={profile?.appearance} size={28} />
        <View layout={{ flex: 1, gap: 2 }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text
              fontSize={14}
              fontWeight="medium"
              color={theme.foreground}
              numberOfLines={1}
              layout={{ flexShrink: 1 }}
            >
              {leadName === null ? name : m(botForLead(name, leadName))}
            </Text>
            <Text
              fontSize={12}
              color={kind === "done" ? theme.muted : KIND_COLOR[kind](theme)}
              numberOfLines={1}
            >
              {m(BOT_ATTENTION_LABEL[kind])}
            </Text>
          </View>
          <Text fontSize={12} color={theme.muted} numberOfLines={1}>
            {[project?.title, thread.title].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </Pressable>
      {kind === "failed" ? (
        <TextAction label={m(msg("Try again"))} onPress={props.onRetry} />
      ) : null}
      <IconAction icon="xmark" onPress={props.onClear} />
    </View>
  );
}

function TextAction(props: { readonly label: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ minHeight: 44, justifyContent: "center", paddingLeft: 12, paddingRight: 12 }}
    >
      <Text fontSize={12} fontWeight="medium" color={theme.primaryText}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function IconAction(props: { readonly icon: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name={props.icon} size={12} color={theme.muted} />
    </Pressable>
  );
}
