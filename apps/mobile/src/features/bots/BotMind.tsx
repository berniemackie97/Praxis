import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botLearningPause,
  botLearningPromise,
  botLearningUse,
  botMindDraft,
  botMindFailure,
  botMindForgetAllQuestion,
  botMindForgetNote,
  botMindForgetQuestion,
  type BotMindItem,
  botMindItem,
  botMindSections,
  botProviderName,
} from "@t3tools/client-runtime/state/bot-mind";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId, BotLearns } from "@t3tools/contracts/agentProfile";
import {
  BOT_MIND_TEXT_MAX_LENGTH,
  type BotMindEntry,
  type BotMindReviseInput,
  type BotMindSnapshot,
  type BotSkill,
} from "@t3tools/contracts/botMind";
import type { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { type ColorValue, Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { buildModelOptions } from "../../lib/modelOptions";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { botMindAtoms } from "../../state/botMind";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotCheckInList, useBotCheckIns } from "./BotCheckIns";
import { BotLinkButton } from "./BotLinkButton";
import { BotSheetBody } from "./BotSheetBody";
import { BotSkillForm, BotSkillList } from "./BotSkills";
import { MoreRow } from "./MoreRow";

interface Bot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

export function useBotProviderName(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  preference: ModelSelection | null | undefined,
): string | null {
  const config = useEnvironmentServerConfig(environmentId);
  const ready = buildModelOptions(config, preference ?? null, undefined, projectId)
    .filter((option) => option.isUnavailable !== true)
    .map((option) => ({
      instanceId: option.selection.instanceId,
      name: option.providerLabel,
    }));
  return botProviderName(ready, preference);
}

const quiet = { reportFailure: false } as const;

function useMindCommands(bot: Bot) {
  const { environmentId, profileId } = bot;
  const gt = useGT();
  const m = useMessages();
  const reviseEntry = useAtomCommand(botMindAtoms.revise, quiet);
  const forgetEntry = useAtomCommand(botMindAtoms.forget, quiet);
  const forgetEntries = useAtomCommand(botMindAtoms.forgetAll, quiet);
  const forgetting = async (work: Promise<AtomCommandResult<unknown, unknown>>) => {
    const failure = botMindFailure(m, await work);
    if (failure !== null) Dialog.alert(gt`Could not forget it`, failure);
  };
  return {
    revise: async (
      { id: entryId }: BotMindEntry,
      change: Pick<BotMindReviseInput, "text" | "line">,
    ) =>
      botMindFailure(
        m,
        await reviseEntry({ environmentId, input: { profileId, entryId, ...change } }),
      ),
    forget: (item: Pick<BotMindItem, "entry">) => {
      const forget = () =>
        void forgetting(
          forgetEntry({ environmentId, input: { profileId, entryId: item.entry.id } }),
        );
      const question = botMindForgetQuestion(item, bot, m);
      if (question === null) return forget();
      void Dialog.confirm({
        title: question,
        confirmText: gt`Forget`,
        destructive: true,
        onConfirm: forget,
      });
    },
    forgetAll: () =>
      void Dialog.confirm({
        title: botMindForgetAllQuestion(bot.name, m),
        confirmText: gt`Forget everything`,
        destructive: true,
        onConfirm: () => void forgetting(forgetEntries({ environmentId, input: { profileId } })),
      }),
  };
}

interface WordsEdit {
  readonly label: string;
  readonly text: string;
  readonly hint?: string;
  readonly save: (text: string) => Promise<string | null>;
  readonly onClose: () => void;
}

function useWordsEdit({ text: initial, hint, save, onClose }: WordsEdit) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !busy && (hint !== undefined || text.trim() !== "");
  return {
    busy,
    error,
    text,
    setText,
    ready,
    submit: async () => {
      if (!ready) return;
      setBusy(true);
      const failure = await save(botMindDraft(text));
      setBusy(false);
      setError(failure);
      if (failure === null) onClose();
    },
  };
}

function WordsField(props: {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly edit: ReturnType<typeof useWordsEdit>;
}) {
  const { edit } = props;
  return (
    <>
      <AppTextInput
        autoFocus
        multiline
        submitBehavior="submit"
        returnKeyType="done"
        accessibilityLabel={props.label}
        value={edit.text}
        maxLength={BOT_MIND_TEXT_MAX_LENGTH}
        onChangeText={edit.setText}
        onSubmitEditing={() => void edit.submit()}
      />
      {props.hint === undefined ? null : (
        <Text className="text-xs text-foreground-muted">{props.hint}</Text>
      )}
      {edit.error === null ? null : (
        <Text accessibilityRole="alert" className="text-xs text-danger-foreground">
          {edit.error}
        </Text>
      )}
    </>
  );
}

function WordsSheet(props: WordsEdit) {
  const gt = useGT();
  const edit = useWordsEdit(props);
  return (
    <Sheet
      title={gt`Remember this`}
      onClose={props.onClose}
      dismissDisabled={edit.busy}
      confirm={{
        label: gt`Save`,
        onPress: () => void edit.submit(),
        disabled: !edit.ready,
        loading: edit.busy,
      }}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-2 px-5 pt-3 pb-8"
      >
        <Text className="font-t3-medium text-sm text-foreground-muted">{props.label}</Text>
        <WordsField label={props.label} edit={edit} />
      </ScrollView>
    </Sheet>
  );
}

function WordsInline(props: WordsEdit) {
  const gt = useGT();
  const edit = useWordsEdit(props);
  return (
    <View className="gap-1 py-1">
      <WordsField label={props.label} hint={props.hint} edit={edit} />
      <View className="flex-row justify-end">
        <BotLinkButton label={gt`Cancel`} disabled={edit.busy} onPress={props.onClose} />
        <BotLinkButton label={gt`Save`} disabled={!edit.ready} onPress={() => void edit.submit()} />
      </View>
    </View>
  );
}

export function BotMindNotes(props: {
  readonly bot: Bot;
  readonly rules: ReadonlyArray<BotMindEntry>;
  readonly learned: boolean;
  readonly openMind: () => void;
}) {
  const { bot } = props;
  const gt = useGT();
  const { revise, forget } = useMindCommands(bot);
  const [fixing, setFixing] = useState<BotMindEntry | null>(null);
  return (
    <>
      {props.rules.map((entry) => (
        <View
          key={entry.id}
          accessibilityLiveRegion="polite"
          className="mt-1 max-w-[85%] flex-row flex-wrap items-center justify-end self-end"
        >
          <Text className="shrink py-1 text-right text-xs text-foreground-muted">
            {gt`${{ name: bot.name }} will remember: ${{ rule: entry.text }}`}
          </Text>
          <BotLinkButton
            label={gt({ context: "correct what the bot will remember" })`Fix`}
            onPress={() => setFixing(entry)}
          />
          <BotLinkButton label={gt`Undo`} onPress={() => forget({ entry })} />
        </View>
      ))}
      {props.learned ? (
        <View accessibilityLiveRegion="polite" className="mt-1 flex-row justify-end">
          <BotLinkButton
            label={gt`${{ name: bot.name }} learned something`}
            onPress={props.openMind}
          />
        </View>
      ) : null}
      {fixing === null ? null : (
        <WordsSheet
          label={gt`What should ${{ name: bot.name }} remember?`}
          text={fixing.text}
          save={(text) => revise(fixing, { text })}
          onClose={() => setFixing(null)}
        />
      )}
    </>
  );
}

export function BotMindCue(props: { readonly name: string; readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <BotLinkButton
      label={gt({ context: "the bot used something it remembered in this reply" })`From memory`}
      accessibilityLabel={gt`What ${{ name: props.name }} remembered here`}
      onPress={props.onPress}
    />
  );
}

/** Names the skills a reply followed. */
export function BotSkillCue(props: { readonly names: string; readonly onPress: () => void }) {
  const gt = useGT();
  return <BotLinkButton label={gt`Used: ${{ names: props.names }}`} onPress={props.onPress} />;
}

export function RememberThis(
  props: Bot & {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly tintColor: ColorValue;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const remember = useAtomCommand(botMindAtoms.remember, quiet);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Remember this`}
        hitSlop={8}
        className="size-7 items-center justify-center active:opacity-60"
        onPress={() => setOpen(true)}
      >
        <SymbolView name="bookmark" size={13} tintColor={props.tintColor} type="monochrome" />
      </Pressable>
      {open ? (
        <WordsSheet
          label={gt`What should ${{ name: props.name }} remember?`}
          text={botMindDraft(props.text)}
          save={async (text) =>
            botMindFailure(
              m,
              await remember({
                environmentId: props.environmentId,
                input: { threadId: props.threadId, messageId: props.messageId, text },
              }),
            )
          }
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function MindRow({ bot, item }: { readonly bot: Bot; readonly item: BotMindItem }) {
  const gt = useGT();
  const { revise, forget } = useMindCommands(bot);
  const [editing, setEditing] = useState<"text" | "line" | null>(null);
  const { entry, notes, shared } = item;
  const close = () => setEditing(null);
  return (
    <View className="border-t border-border-subtle py-1">
      {editing === "text" ? (
        <WordsInline
          label={gt`What should ${{ name: bot.name }} remember?`}
          text={entry.text}
          save={(text) => revise(entry, { text })}
          onClose={close}
        />
      ) : (
        <View className="flex-row items-start">
          <Text className="min-w-0 flex-1 py-2 text-sm text-foreground">{entry.text}</Text>
          <BotLinkButton
            label={gt({ context: "correct what the bot will remember" })`Fix`}
            onPress={() => setEditing("text")}
          />
          <BotLinkButton label={gt`Forget`} onPress={() => forget(item)} />
        </View>
      )}
      {notes.length === 0 ? null : (
        <Text className="pb-1 text-xs text-foreground-muted">{notes.join(" · ")}</Text>
      )}
      {shared === null ? null : editing === "line" ? (
        <WordsInline
          label={gt`What may other bots hear?`}
          hint={gt`Say only what to do or avoid, without names or reasons. Leave it empty to tell them nothing.`}
          text={shared.line}
          save={(line) => revise(entry, { line: line === "" ? null : line })}
          onClose={close}
        />
      ) : (
        <View className="flex-row items-center">
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">{shared.note}</Text>
          <BotLinkButton
            label={gt({ context: "change the words other bots hear" })`Change`}
            onPress={() => setEditing("line")}
          />
        </View>
      )}
    </View>
  );
}

export function BotMindButton(props: Bot & { readonly onPress: () => void }) {
  const gt = useGT();
  const allowed = useAtomValue(botMindAtoms.forget.permissionAtom(props.environmentId));
  if (!allowed) return null;
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-12 flex-row items-center gap-3 rounded-2xl bg-card px-4 active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name="bookmark"
        size={17}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
        {gt`What ${{ name: props.name }} knows`}
      </Text>
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

export function BotMindView({ bot, onDone }: { readonly bot: Bot; readonly onDone: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(bot.environmentId));
  const profile = agentProfileSummariesOf(live).find(({ id }) => id === bot.profileId);
  const provider = useBotProviderName(
    bot.environmentId,
    profile?.projectIds[0] ?? null,
    profile?.modelPreference,
  );
  const [page, setPage] = useState(0);
  const {
    data: mind,
    error,
    refresh,
  } = useEnvironmentQuery(botMindAtoms.mind({ ...bot, momentPage: page }));
  const { forgetAll } = useMindCommands(bot);
  const sections = mind === null ? [] : botMindSections(mind, m);
  const checkIns = useBotCheckIns(bot);
  const nothing =
    sections.length === 0 && checkIns.length === 0 && (mind?.skills ?? []).length === 0;
  const [skill, setSkill] = useState<BotSkill | "new" | null>(null);
  if (skill !== null) {
    return (
      <BotSkillForm
        bot={bot}
        skill={skill === "new" ? null : skill}
        onClose={() => setSkill(null)}
      />
    );
  }
  return (
    <BotSheetBody footer={<Button fullWidth label={gt`Done`} onPress={onDone} />}>
      {mind === null && error !== null ? (
        <View accessibilityRole="alert" className="gap-2 py-6">
          <Text className="text-center text-sm text-foreground">
            <T>Could not load this.</T>
          </Text>
          <Button tone="secondary" label={gt`Try again`} onPress={refresh} />
        </View>
      ) : mind === null ? (
        <Text className="py-6 text-center text-sm text-foreground-muted">
          <T>Loading…</T>
        </Text>
      ) : (
        <>
          <Learning bot={bot} learning={mind.learning} provider={provider} />
          <BotCheckInList environmentId={bot.environmentId} checkIns={checkIns} />
          {nothing && page === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>Nothing yet. Say it in the chat, like “keep replies short”.</T>
            </Text>
          ) : (
            sections.map(({ id, title, items }) => (
              <View key={id}>
                <Text
                  accessibilityRole="header"
                  className="pb-1 font-t3-medium text-xs text-foreground-muted"
                >
                  {title}
                </Text>
                {items.map((item) => (
                  <MindRow key={item.entry.id} bot={bot} item={item} />
                ))}
              </View>
            ))
          )}
          {page > 0 ? (
            <Button tone="text" label={gt`Newer moments`} onPress={() => setPage(page - 1)} />
          ) : null}
          {mind.hasOlderMoments ? (
            <Button tone="text" label={gt`Older moments`} onPress={() => setPage(page + 1)} />
          ) : null}
          {mind.skills === undefined ? null : (
            <BotSkillList skills={mind.skills} onOpen={setSkill} />
          )}
          {nothing ? null : (
            <View className="gap-2">
              <Text className="text-xs text-foreground-muted">
                {botMindForgetNote(provider, m)}
              </Text>
              <Button tone="text" label={gt`Forget everything`} onPress={forgetAll} />
            </View>
          )}
        </>
      )}
    </BotSheetBody>
  );
}

export function BotMindSheet(props: {
  readonly bot: Bot;
  readonly used: ReadonlyArray<BotMindEntry> | null;
  readonly onClose: () => void;
}) {
  const { bot, used } = props;
  const gt = useGT();
  const m = useMessages();
  const [everything, setEverything] = useState(used === null);
  return (
    <Sheet
      title={
        everything
          ? gt`What ${{ name: bot.name }} knows`
          : gt`What ${{ name: bot.name }} remembered here`
      }
      onClose={props.onClose}
    >
      {everything || used === null ? (
        <BotMindView bot={bot} onDone={props.onClose} />
      ) : (
        <BotSheetBody
          footer={
            <Button
              fullWidth
              label={gt`Everything ${{ name: bot.name }} knows`}
              onPress={() => setEverything(true)}
            />
          }
        >
          {used.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>That is forgotten.</T>
            </Text>
          ) : (
            <View>
              {used.map((entry) => (
                <MindRow key={entry.id} bot={bot} item={botMindItem(entry, bot.profileId, m)} />
              ))}
            </View>
          )}
        </BotSheetBody>
      )}
    </Sheet>
  );
}

function Learning({
  bot,
  learning,
  provider,
}: {
  readonly bot: Bot;
  readonly learning: BotMindSnapshot["learning"];
  readonly provider: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, profileId } = bot;
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const update = useAtomCommand(agentProfilesUpdateCommand, quiet);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (change: { learnsFromChats: boolean } | { learns: BotLearns }) => {
    setBusy(true);
    const result = await update({ environmentId, input: { profileId, ...change } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Couldn’t save this bot.`);
    }
  };
  const paused = botLearningPause(learning, m);
  const use = botLearningUse(learning, m);
  return (
    <View className="gap-1">
      <LearningSwitch
        checked={learning.on}
        disabled={busy || !allowed}
        onChange={(learnsFromChats) => void save({ learnsFromChats })}
        promise={botLearningPromise({ name: bot.name, provider, learns: learning.learns }, m)}
      />
      {paused === null ? null : (
        <Text accessibilityLiveRegion="polite" className="text-xs text-warning-foreground">
          {paused}
        </Text>
      )}
      {learning.on ? (
        <>
          <MoreRow label={gt`More`} open={open} onToggle={() => setOpen(!open)} />
          {open ? (
            <View className="gap-2">
              <Text className="text-sm text-foreground">
                <T>What it may learn</T>
              </Text>
              <SegmentedControl<BotLearns>
                selected={learning.learns}
                onSelect={(learns) => {
                  if (allowed && !busy && learns !== learning.learns) void save({ learns });
                }}
                options={[
                  { value: "everything", label: gt`Everything` },
                  { value: "work", label: gt`Only how to work` },
                ]}
              />
              {use === null ? null : <Text className="text-xs text-foreground-muted">{use}</Text>}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

export function LearningSwitch(props: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (on: boolean) => void;
  readonly promise: string;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center gap-3">
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted">{props.promise}</Text>
      <ThemedSwitch
        accessibilityLabel={gt`Learn from our chats`}
        accessibilityHint={props.promise}
        value={props.checked}
        disabled={props.disabled}
        onValueChange={props.onChange}
      />
    </View>
  );
}
