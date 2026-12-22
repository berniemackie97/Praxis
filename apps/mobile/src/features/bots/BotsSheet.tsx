import { useAtomValue } from "@effect/atom-react";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import {
  botCallInProfileIds,
  matchComposerBotItems,
} from "@t3tools/client-runtime/state/bot-call-ins";
import { botRole } from "@t3tools/client-runtime/state/bot-conversations";
import { botRequestDraft } from "@t3tools/client-runtime/state/bot-reviews";
import {
  BOT_CALL_IN_MAX,
  type AgentProfileId,
  type AgentProfileSummary,
  type EnvironmentId,
  type ProjectId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { BotPortrait } from "../../components/BotPortrait";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import {
  agentProfilesCreateCommand,
  agentProfilesUpdateCommand,
  useProjectBots,
} from "../../state/agentProfiles";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { insertBotDraft } from "../threads/insertBotDraft";
import { BotReviewForm, useBotDetail } from "./BotReviewForm";
import { BotSheetBody } from "./BotSheetBody";
import { BotStage } from "./BotStage";
import { BotCreateForm, BotStudio } from "./BotStudio";
import { useStartBotThread } from "./useStartBotThread";

type BotsView =
  | { readonly name: "bots" }
  | { readonly name: "create" }
  | { readonly name: "review"; readonly reviewer?: AgentProfileId }
  | { readonly name: "edit"; readonly profileId: AgentProfileId };

export type BotsSheetEntry = "bots" | "review";

/** Picks a bot for this thread, changes it, or asks for a review, all in one sheet. */
export function BotsSheet(props: {
  readonly entry: BotsSheetEntry;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly runtimeMode: RuntimeMode;
  readonly draftKey: string;
  readonly fileCount?: number;
  readonly files?: readonly string[];
  /** The draft holds a new request. */
  readonly onInserted?: () => void;
  readonly onClose: () => void;
}) {
  const { environmentId, projectId, draftKey, onClose } = props;
  const gt = useGT();
  const profiles = useProjectBots(environmentId, projectId);
  const startThread = useStartBotThread();
  const [view, setView] = useState<BotsView>(
    props.entry === "bots" ? { name: "bots" } : { name: "review" },
  );
  const [selected, setSelected] = useState<AgentProfileId>();
  const editing =
    view.name === "edit" ? profiles.find((profile) => profile.id === view.profileId) : undefined;
  const insert = (text: string) => {
    insertBotDraft(draftKey, text);
    onClose();
    props.onInserted?.();
  };
  const start =
    projectId === null
      ? null
      : (bot: AgentProfileSummary, prompt?: string) => {
          onClose();
          startThread({ environmentId, projectId }, bot, prompt);
        };
  const title =
    view.name === "create"
      ? gt`Create bot`
      : view.name === "review"
        ? gt`Review changes`
        : editing !== undefined
          ? gt`Edit ${{ name: editing.name }}`
          : gt`Bots`;
  return (
    <Sheet title={title} onClose={onClose}>
      {view.name === "create" ? (
        <BotCreateForm
          projectId={projectId}
          environmentId={environmentId}
          onCreated={(profileId) => {
            setSelected(profileId);
            setView({ name: "bots" });
          }}
        />
      ) : view.name === "review" ? (
        <BotReviewForm
          files={props.files}
          profiles={profiles}
          {...(view.reviewer === undefined ? {} : { reviewer: view.reviewer })}
          runtimeMode={props.runtimeMode}
          {...(props.fileCount === undefined ? {} : { fileCount: props.fileCount })}
          insert={insert}
        />
      ) : editing !== undefined ? (
        <BotStudio
          key={editing.id}
          profile={editing}
          environmentId={environmentId}
          onClose={() => setView({ name: "bots" })}
          {...(start === null ? {} : { onAskBot: (prompt: string) => start(editing, prompt) })}
        />
      ) : (
        <Picker
          profiles={profiles}
          environmentId={environmentId}
          runtimeMode={props.runtimeMode}
          invited={botCallInProfileIds(getComposerDraftSnapshot(draftKey).text)}
          selected={selected}
          onSelect={setSelected}
          onOpen={setView}
          onAsk={(bot) => insert(botRequestDraft(bot.id))}
          onStart={start}
        />
      )}
    </Sheet>
  );
}

const SEARCH_FROM = 5;

function Picker(props: {
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly environmentId: EnvironmentId;
  readonly runtimeMode: RuntimeMode;
  readonly invited: ReadonlyArray<AgentProfileId>;
  readonly selected: AgentProfileId | undefined;
  readonly onSelect: (profileId: AgentProfileId) => void;
  readonly onOpen: (view: BotsView) => void;
  readonly onAsk: (bot: AgentProfileSummary) => void;
  readonly onStart: ((bot: AgentProfileSummary) => void) | null;
}) {
  const { profiles, environmentId, invited, onOpen, onStart } = props;
  const gt = useGT();
  const detail = useBotDetail(props.runtimeMode);
  const canEdit = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const canCreate = useAtomValue(agentProfilesCreateCommand.permissionAtom(environmentId));
  const [query, setQuery] = useState("");
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const matches = matchComposerBotItems({ profiles, query, limit: profiles.length }).flatMap(
    (item) => byId.get(item.profileId) ?? [],
  );
  const bot = matches.find((profile) => profile.id === props.selected) ?? matches[0];
  const { role, about } = botRole(bot?.description);
  const create = canCreate ? (
    <Button
      size="compact"
      tone="text"
      icon="plus"
      label={gt`Create bot`}
      onPress={() => onOpen({ name: "create" })}
    />
  ) : null;
  return (
    <BotSheetBody
      footer={
        bot === undefined ? (
          create
        ) : (
          <>
            <Button
              tone="primary"
              fullWidth
              disabled={invited.includes(bot.id) || invited.length >= BOT_CALL_IN_MAX}
              label={
                invited.includes(bot.id)
                  ? gt`In draft`
                  : invited.length > 0
                    ? gt`Add another bot`
                    : gt`Ask here`
              }
              onPress={() => props.onAsk(bot)}
            />
            <View className="flex-row justify-center">
              <Button
                size="compact"
                tone="text"
                label={gt`Review changes`}
                onPress={() => onOpen({ name: "review", reviewer: bot.id })}
              />
              {onStart === null ? null : (
                <Button
                  size="compact"
                  tone="text"
                  label={gt`New thread`}
                  onPress={() => onStart(bot)}
                />
              )}
            </View>
          </>
        )
      }
    >
      {profiles.length >= SEARCH_FROM ? (
        <AppTextInput
          accessibilityLabel={gt`Search bots`}
          placeholder={gt`Search names or responsibilities`}
          value={query}
          autoCorrect={false}
          onChangeText={setQuery}
        />
      ) : null}
      {bot === undefined ? (
        <Text className="py-10 text-center text-sm text-foreground-muted">
          {profiles.length === 0 ? <T>No bots yet</T> : <T>No matching bots</T>}
        </Text>
      ) : (
        <>
          {matches.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              accessibilityRole="radiogroup"
              accessibilityLabel={gt`Choose a bot`}
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-1"
            >
              {matches.map((profile) => (
                <Pressable
                  key={profile.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: profile.id === bot.id }}
                  accessibilityLabel={profile.name}
                  className={cn(
                    "w-20 items-center gap-1 rounded-2xl px-1 py-2 active:opacity-60",
                    profile.id === bot.id && "bg-subtle",
                  )}
                  onPress={() => props.onSelect(profile.id)}
                >
                  <BotPortrait id={profile.id} appearance={profile.appearance} size={44} />
                  <Text className="text-xs text-foreground" numberOfLines={1}>
                    {profile.name}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <BotStage look={botAppearance(bot)} name={bot.name} identity={bot.id} />
          <View className="gap-1">
            <View className="flex-row items-center gap-2">
              <Text
                accessibilityRole="header"
                className="shrink font-t3-bold text-lg text-foreground"
                numberOfLines={1}
              >
                {bot.name}
              </Text>
              {role === null ? null : (
                <View className="shrink rounded-full bg-subtle px-2.5 py-1">
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {role}
                  </Text>
                </View>
              )}
            </View>
            {about === "" ? null : <Text className="text-sm text-foreground">{about}</Text>}
            <Text className="text-xs text-foreground-muted">{detail(bot)}</Text>
          </View>
          <View className="-ml-5 flex-row flex-wrap">
            {canEdit ? (
              <Button
                size="compact"
                tone="text"
                icon="pencil"
                label={gt`Edit bot`}
                onPress={() => onOpen({ name: "edit", profileId: bot.id })}
              />
            ) : null}
            {create}
          </View>
          <Text className="text-xs text-foreground-muted">
            <T>
              Ask here shares this thread for one turn, and your current agent also runs. You can
              edit before sending. New thread starts without this history.
            </T>
          </Text>
        </>
      )}
    </BotSheetBody>
  );
}
