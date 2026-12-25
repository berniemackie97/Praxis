import {
  BOT_ALL_CHANGES,
  botReviewRequest,
  botReviewDraft,
  suggestedReviewers,
} from "@t3tools/client-runtime/state/bot-reviews";
import { narrowRuntimeMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { RUNTIME_MODE_CHOICES } from "../threads/thread-settings-options";
import { BotSheetBody } from "./BotSheetBody";

/** The model and permissions a bot runs with when it is asked into a thread. */
export function useBotDetail(runtimeMode: RuntimeMode) {
  const gt = useGT();
  const m = useMessages();
  return (bot: AgentProfileSummary) => {
    const mode = narrowRuntimeMode(runtimeMode, bot.runtimeModeCeiling);
    const label = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === mode)?.label;
    const modelLabel =
      bot.modelPreference === undefined
        ? gt`Thread model`
        : gt`${{ model: bot.modelPreference.model }} · Bot model`;
    return [modelLabel, label === undefined ? "" : m(label)]
      .filter((text) => text !== "")
      .join(" · ");
  };
}

/** One reviewer, or two whose answers sit side by side. It drafts the request; it never sends. */
export function BotReviewForm(props: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly reviewer?: AgentProfileId;
  readonly runtimeMode: RuntimeMode;
  readonly fileCount?: number;
  readonly files?: readonly string[] | undefined;
  readonly insert: (text: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const detail = useBotDetail(props.runtimeMode);
  const ranked = suggestedReviewers(props.profiles);
  const [firstId, setFirstId] = useState(props.reviewer);
  const [secondId, setSecondId] = useState<AgentProfileId>();
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState("");
  const file = props.files?.includes(focus) ? focus : "";
  const scope = file || m(BOT_ALL_CHANGES);
  const request = botReviewRequest(file, m);
  const first = ranked.find((profile) => profile.id === firstId) ?? ranked[0];
  if (first === undefined) return null;
  const others = ranked.filter((profile) => profile.id !== first.id);
  const second = others.find((profile) => profile.id === secondId) ?? others[0];
  const comparing = compare && second !== undefined;
  return (
    <BotSheetBody
      footer={
        <Button
          tone="primary"
          fullWidth
          icon="checkmark.circle"
          label={comparing ? gt`Compare two reviews` : gt`Ask ${{ name: first.name }}`}
          onPress={() =>
            props.insert(botReviewDraft(comparing ? [first.id, second.id] : [first.id], request))
          }
        />
      }
    >
      {props.fileCount === undefined ? null : (
        <Text className="text-sm text-foreground-muted">
          {gt`${plural(
            { count: props.fileCount },
            {
              one: part`${{ count: props.fileCount }} changed file`,
              other: part`${{ count: props.fileCount }} changed files`,
            },
          )}`}
        </Text>
      )}
      {props.files?.length ? (
        <Menu
          accessibilityLabel={scope}
          accessibilityRole="button"
          actions={["", ...props.files].map((path, index) => ({
            id: String(index),
            title: path || m(BOT_ALL_CHANGES),
            state: path === file ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) =>
            setFocus(props.files?.[Number(nativeEvent.event) - 1] ?? "")
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={scope}
            className="min-h-11 flex-row items-center gap-2"
          >
            <Text className="flex-1 text-sm text-primary-text" numberOfLines={1}>
              {scope}
            </Text>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      ) : null}
      <Reviewer
        label={gt`Reviewer`}
        value={first}
        options={ranked}
        detail={detail(first)}
        onChange={(id) => {
          // Picking the other reviewer swaps the two.
          if (id === second?.id) setSecondId(first.id);
          setFirstId(id);
        }}
      />
      <View className="flex-row items-center gap-3 border-t border-border-subtle pt-4">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-t3-medium text-base text-foreground">
            <T>Second opinion</T>
          </Text>
          <Text className="text-xs text-foreground-muted">
            {others.length === 0 ? (
              <T>Create another bot to compare two reviews.</T>
            ) : (
              <T>Two bots answer separately. You decide what to fix.</T>
            )}
          </Text>
        </View>
        <ThemedSwitch
          accessibilityLabel={gt`Second opinion`}
          disabled={others.length === 0}
          value={comparing}
          onValueChange={setCompare}
        />
      </View>
      {comparing ? (
        <Reviewer
          label={gt`Second reviewer`}
          value={second}
          options={others}
          detail={detail(second)}
          onChange={setSecondId}
        />
      ) : null}
      <Text className="text-xs text-foreground-muted">
        <T>
          This drafts a message you can edit. Sending it shares this thread for one turn, and your
          current agent also runs. Reviewers keep the permissions shown here.
        </T>
      </Text>
    </BotSheetBody>
  );
}

function Reviewer(props: {
  readonly label: string;
  readonly value: AgentProfileSummary;
  readonly options: ReadonlyArray<AgentProfileSummary>;
  readonly detail: string;
  readonly onChange: (id: AgentProfileId) => void;
}) {
  const { value, options } = props;
  return (
    <View className="flex-row items-center gap-3">
      <BotPortrait id={value.id} appearance={value.appearance} size={44} />
      <View className="min-w-0 flex-1">
        <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
          {value.name}
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {props.detail}
        </Text>
      </View>
      {options.length > 1 ? (
        <Menu
          accessible
          accessibilityLabel={props.label}
          accessibilityRole="button"
          actions={options.map((option) => ({
            id: option.id,
            title: option.name,
            state: option.id === value.id ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) => {
            const picked = options.find((option) => option.id === nativeEvent.event);
            if (picked !== undefined) props.onChange(picked.id);
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.label}
            className="min-h-11 flex-row items-center gap-1 px-2 active:opacity-60"
          >
            <Text className="font-t3-medium text-sm text-primary-text">
              <T>Change</T>
            </Text>
            <SymbolView
              name="chevron.down"
              size={11}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      ) : null}
    </View>
  );
}
