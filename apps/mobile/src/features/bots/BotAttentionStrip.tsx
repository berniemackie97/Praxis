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
import { BOT_RETRY_REQUEST, botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { agentProfileAtoms } from "../../state/agentProfiles";
import { useBotPreferences } from "../../state/botPreferences";
import { useProject, useThreadShells } from "../../state/entities";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { insertBotDraft } from "../threads/insertBotDraft";

const KIND_CLASS_NAME: Record<BotAttentionKind, string> = {
  needs: "text-warning-foreground",
  failed: "text-danger-foreground",
  done: "text-foreground-muted",
};
const DOT_CLASS_NAME: Record<BotAttentionKind, string> = {
  needs: "bg-warning-foreground",
  failed: "bg-danger-foreground",
  done: "bg-primary",
};

interface StripProps {
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
  readonly className?: string;
}

/**
 * Bot work that waits on the person, across projects. It is only there while something waits, so
 * clearing the last item leaves the thread list as it was.
 */
export function BotAttentionStrip(props: StripProps) {
  const preferences = useBotPreferences();
  return preferences === null || preferences.botsEnabled === false ? null : (
    <Strip {...props} cleared={preferences.clearedBotAttention ?? []} />
  );
}

function Strip(props: StripProps & { readonly cleared: ReadonlyArray<string> }) {
  const gt = useGT();
  const m = useMessages();
  const threads = useThreadShells();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [open, setOpen] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);
  const items = botAttention({ threads, cleared: props.cleared });
  if (items.length === 0) return null;

  const jump = (item: BotAttentionItem | null) => {
    if (item === null) return;
    setLastKey(item.key);
    props.onOpenThread(item.thread);
  };
  const clear = (keys: ReadonlyArray<string>) =>
    void savePreferences({
      transform: (current) => ({
        clearedBotAttention: clearBotAttention(current.clearedBotAttention ?? [], keys),
      }),
    });
  const retry = (item: BotAttentionItem) => {
    const request = m(BOT_RETRY_REQUEST);
    insertBotDraft(
      scopedThreadKey(scopeThreadRef(item.thread.environmentId, item.thread.id)),
      item.calledIn ? botRequestDraft(item.profileId, request) : request,
    );
    jump(item);
  };

  return (
    <View
      accessibilityLabel={gt`Bots waiting for you`}
      className={cn("mb-2 overflow-hidden rounded-2xl bg-subtle", props.className)}
    >
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityHint={gt`Go to the next one`}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 pl-3 active:opacity-60"
          onPress={() => jump(nextBotAttention(items, lastKey))}
        >
          <View className={cn("size-2 rounded-full", DOT_CLASS_NAME[items[0]!.kind])} />
          <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
            {m(botAttentionLabel(items))}
          </Text>
        </Pressable>
        <IconAction
          icon={open ? "chevron.down" : "chevron.right"}
          label={gt`Show each bot`}
          expanded={open}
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
        <View className="items-end border-t border-border-subtle">
          <TextAction label={gt`Clear all`} onPress={() => clear(items.map((item) => item.key))} />
        </View>
      ) : null}
    </View>
  );
}

function Row(props: {
  readonly item: BotAttentionItem;
  readonly onOpen: () => void;
  readonly onRetry: () => void;
  readonly onClear: () => void;
}) {
  const { kind, profileId, thread, botName, leadName } = props.item;
  const gt = useGT();
  const m = useMessages();
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const live = useAtomValue(agentProfileAtoms.profiles(thread.environmentId));
  const profile = agentProfileSummariesOf(live).find((candidate) => candidate.id === profileId);
  const name = profile?.name ?? botName;
  return (
    <View className="flex-row items-center border-t border-border-subtle">
      <Pressable
        accessibilityRole="button"
        className="min-h-13 min-w-0 flex-1 flex-row items-center gap-2 py-1.5 pl-3 active:opacity-60"
        onPress={props.onOpen}
      >
        <BotPortrait id={profileId} appearance={profile?.appearance} size={28} />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-1.5">
            <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
              {leadName === null ? name : m(botForLead(name, leadName))}
            </Text>
            <Text className={cn("shrink-0 text-xs", KIND_CLASS_NAME[kind])}>
              {m(BOT_ATTENTION_LABEL[kind])}
            </Text>
          </View>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {[project?.title, thread.title].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </Pressable>
      {kind === "failed" ? <TextAction label={gt`Try again`} onPress={props.onRetry} /> : null}
      <IconAction icon="xmark" label={gt`Clear ${{ name }}`} onPress={props.onClear} />
    </View>
  );
}

function TextAction(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-11 justify-center px-3 active:opacity-60"
      onPress={props.onPress}
    >
      <Text className="font-t3-medium text-xs text-primary-text">{props.label}</Text>
    </Pressable>
  );
}

function IconAction(props: {
  readonly icon: "xmark" | "chevron.right" | "chevron.down";
  readonly label: string;
  readonly expanded?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      className="size-11 items-center justify-center active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}
