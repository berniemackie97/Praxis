import {
  BOT_ALL_CHANGES,
  botReviewRequest,
  botReviewDraft,
  suggestedReviewers,
} from "@t3tools/client-runtime/state/bot-reviews";
import { narrowRuntimeMode, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import { msg, part, plural } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type ReactNode, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { BotPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import { useTheme } from "../../ui/theme.ts";
import { RUNTIME_MODE_CHOICES } from "../modelPicker/ModelPicker.tsx";
import { ToggleRow } from "../settings/controls.tsx";
import { BotNote, BotPage } from "./BotPage.tsx";

/** The model and permissions a bot runs with when it is asked into a thread. */
export function useBotDetail(runtimeMode: RuntimeMode) {
  const m = useMessages();
  return (bot: AgentProfileSummary) => {
    const mode = narrowRuntimeMode(runtimeMode, bot.runtimeModeCeiling);
    const label = RUNTIME_MODE_CHOICES.find((choice) => choice.mode === mode)?.label;
    const modelLabel =
      bot.modelPreference === undefined
        ? m(msg("Thread model"))
        : m(msg`${{ model: bot.modelPreference.model }} · Bot model`);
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
  readonly back: ReactNode;
  readonly insert: (text: string) => void;
}) {
  const theme = useTheme();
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
  if (first === undefined) {
    return (
      <BotPage>
        {props.back}
        <BotNote>{m(msg("No bots yet"))}</BotNote>
      </BotPage>
    );
  }
  const others = ranked.filter((profile) => profile.id !== first.id);
  const second = others.find((profile) => profile.id === secondId) ?? others[0];
  const comparing = compare && second !== undefined;
  const { fileCount } = props;
  return (
    <BotPage
      footer={
        <Button
          tone="primary"
          fullWidth
          icon="checkmark.circle"
          label={comparing ? m(msg("Compare two reviews")) : m(msg`Ask ${{ name: first.name }}`)}
          onPress={() =>
            props.insert(botReviewDraft(comparing ? [first.id, second.id] : [first.id], request))
          }
        />
      }
    >
      {props.back}
      {fileCount === undefined ? null : (
        <Text fontSize={14} color={theme.muted}>
          {m(
            msg`${plural(
              { count: fileCount },
              {
                one: part`${{ count: fileCount }} changed file`,
                other: part`${{ count: fileCount }} changed files`,
              },
            )}`,
          )}
        </Text>
      )}
      {props.files?.length ? (
        <View layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View layout={{ flex: 1 }}>
            <Text fontSize={14} color={theme.primaryText} numberOfLines={1}>
              {scope}
            </Text>
          </View>
          <Icon name="chevron.down" size={12} color={theme.primaryText} />
          <MenuOverlay
            accessibilityTitle={scope}
            items={["", ...props.files].map((path, index) => ({
              id: String(index),
              title: path || m(BOT_ALL_CHANGES),
              group: "",
              on: path === file,
            }))}
            onSelect={(id) => setFocus(props.files?.[Number(id) - 1] ?? "")}
          />
        </View>
      ) : null}
      <Reviewer
        label={m(msg("Reviewer"))}
        value={first}
        options={ranked}
        detail={detail(first)}
        onChange={(id) => {
          // Picking the other reviewer swaps the two.
          if (id === second?.id) setSecondId(first.id);
          setFirstId(id);
        }}
      />
      <View style={{ background: theme.groupedCard, cornerRadius: 24 }}>
        <ToggleRow
          title={m(msg("Second opinion"))}
          description={
            others.length === 0
              ? m(msg("Create another bot to compare two reviews."))
              : m(msg("Two bots answer separately. You decide what to fix."))
          }
          disabled={others.length === 0}
          value={comparing}
          onChange={setCompare}
        />
      </View>
      {comparing ? (
        <Reviewer
          label={m(msg("Second reviewer"))}
          value={second}
          options={others}
          detail={detail(second)}
          onChange={setSecondId}
        />
      ) : null}
      <BotNote>
        {m(
          msg(
            "This drafts a message you can edit. Sending it shares this thread for one turn, and your current agent also runs. Reviewers keep the permissions shown here.",
          ),
        )}
      </BotNote>
    </BotPage>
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
  const theme = useTheme();
  const m = useMessages();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <BotPortrait id={value.id} appearance={value.appearance} size={44} />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={16} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
          {value.name}
        </Text>
        <Text fontSize={12} color={theme.muted} numberOfLines={1}>
          {props.detail}
        </Text>
      </View>
      {options.length > 1 ? (
        <View
          layout={{
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingLeft: 8,
            paddingRight: 8,
          }}
        >
          <Text fontSize={14} fontWeight="medium" color={theme.primaryText}>
            {m(msg("Change"))}
          </Text>
          <Icon name="chevron.down" size={11} color={theme.primaryText} />
          <MenuOverlay
            accessibilityTitle={props.label}
            items={options.map((option) => ({
              id: option.id,
              title: option.name,
              group: "",
              on: option.id === value.id,
            }))}
            onSelect={(id) => {
              const picked = options.find((option) => option.id === id);
              if (picked !== undefined) props.onChange(picked.id);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
