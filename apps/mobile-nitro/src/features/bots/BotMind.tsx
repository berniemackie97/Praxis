import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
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
  botMindOf,
  botMindSections,
  botProviderName,
} from "@t3tools/client-runtime/state/bot-mind";
import {
  type AtomCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId, BotLearns } from "@t3tools/contracts/agentProfile";
import {
  BOT_MIND_TEXT_MAX_LENGTH,
  type BotMindEntry,
  type BotMindRememberInput,
  type BotMindReviseInput,
  type BotMindSnapshot,
  type BotSkill,
} from "@t3tools/contracts/botMind";
import type { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MemoryId } from "@t3tools/contracts/logosMemory";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type ReactNode, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { botMindAtoms } from "../../state/botMind.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, confirmAlert } from "../../ui/uikit.ts";
import { buildModelOptions } from "../modelPicker/modelOptions.ts";
import { Switch } from "../../ui/Switch.tsx";
import { BotCheckInList, useBotCheckIns } from "./BotCheckIns.tsx";
import { BotLinkButton } from "./BotLinkButton.tsx";
import { BotNote, BotPage, BotTextField, focusInput } from "./BotPage.tsx";
import { BotSkillForm, BotSkillList } from "./BotSkills.tsx";
import { MoreRow } from "./MoreRow.tsx";

export interface MindBot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

export interface WordsEdit {
  readonly label: string;
  readonly text: string;
  readonly hint?: string;
  readonly save: (text: string) => Promise<string | null>;
}

export function useBotProviderName(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  preference: ModelSelection | null | undefined,
): string | null {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const ready = buildModelOptions(config, preference ?? null, projectId).map((option) => ({
    instanceId: option.selection.instanceId,
    name: option.providerLabel,
  }));
  return botProviderName(ready, preference);
}

const quiet = { reportFailure: false } as const;

function useMindCommands(bot: MindBot) {
  const { environmentId, profileId } = bot;
  const m = useMessages();
  const run = async <I,>(
    command: AtomCommand<{ environmentId: EnvironmentId; input: I }, unknown, unknown>,
    input: I,
  ): Promise<string | null> => {
    const result = await runAtomCommand(appAtomRegistry, command, { environmentId, input }, quiet);
    return botMindFailure(m, result);
  };
  const confirmed = (title: string, confirmTitle: string) =>
    confirmAlert({ title, message: "", confirmTitle, destructive: true });
  const tell = (failure: string | null) => {
    if (failure !== null) alert(m(msg("Could not forget it")), failure);
  };
  return {
    remember: (input: BotMindRememberInput) => run(botMindAtoms.remember, input),
    revise: ({ id: entryId }: BotMindEntry, change: Pick<BotMindReviseInput, "text" | "line">) =>
      run(botMindAtoms.revise, { profileId, entryId, ...change }),
    forget: async (item: Pick<BotMindItem, "entry">) => {
      const question = botMindForgetQuestion(item, bot, m);
      if (question !== null && !(await confirmed(question, m(msg("Forget"))))) return;
      tell(await run(botMindAtoms.forget, { profileId, entryId: item.entry.id }));
    },
    forgetAll: async () => {
      const question = botMindForgetAllQuestion(bot.name, m);
      if (!(await confirmed(question, m(msg("Forget everything"))))) return;
      tell(await run(botMindAtoms.forgetAll, { profileId }));
    },
  };
}

function useWordsEdit({
  text: initial,
  hint,
  save,
  onClose,
}: WordsEdit & { readonly onClose: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !busy && (hint !== undefined || text.trim() !== "");
  return {
    busy,
    error,
    initial,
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
  readonly hint?: string | undefined;
  readonly edit: ReturnType<typeof useWordsEdit>;
}) {
  const { edit } = props;
  return (
    <>
      <BotTextField
        inputRef={focusInput}
        defaultValue={edit.initial}
        maxLength={BOT_MIND_TEXT_MAX_LENGTH}
        minHeight={48}
        onChange={edit.setText}
        onSubmit={() => void edit.submit()}
      />
      {props.hint === undefined ? null : <BotNote>{props.hint}</BotNote>}
      {edit.error === null ? null : <BotNote tone="danger">{edit.error}</BotNote>}
    </>
  );
}

export function BotWordsForm(props: WordsEdit & { readonly onClose: () => void }) {
  const m = useMessages();
  const theme = useTheme();
  const edit = useWordsEdit(props);
  return (
    <BotPage
      footer={
        <Button
          tone="primary"
          fullWidth
          disabled={!edit.ready}
          label={m(msg("Save"))}
          onPress={() => void edit.submit()}
        />
      }
    >
      <View key="words" layout={{ gap: 8 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.muted} numberOfLines={0}>
          {props.label}
        </Text>
        <WordsField edit={edit} />
      </View>
    </BotPage>
  );
}

function WordsInline(props: WordsEdit & { readonly onClose: () => void }) {
  const m = useMessages();
  const edit = useWordsEdit(props);
  return (
    <View layout={{ gap: 4, paddingTop: 4, paddingBottom: 4 }}>
      <WordsField hint={props.hint} edit={edit} />
      <View layout={{ flexDirection: "row", justifyContent: "flex-end" }}>
        <BotLinkButton label={m(msg("Cancel"))} disabled={edit.busy} onPress={props.onClose} />
        <BotLinkButton
          label={m(msg("Save"))}
          disabled={!edit.ready}
          onPress={() => void edit.submit()}
        />
      </View>
    </View>
  );
}

export function BotMindNotes(props: {
  readonly bot: MindBot;
  readonly rules: ReadonlyArray<BotMindEntry>;
  readonly learned: boolean;
  readonly openEdit: (edit: WordsEdit) => void;
  readonly openMind: () => void;
}) {
  const { bot } = props;
  const m = useMessages();
  const theme = useTheme();
  const { revise, forget } = useMindCommands(bot);
  return (
    <>
      {props.rules.map((entry) => (
        <View
          key={entry.id}
          layout={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "flex-end",
            paddingLeft: 56,
            paddingRight: 8,
          }}
        >
          <Text
            fontSize={12}
            color={theme.muted}
            numberOfLines={0}
            layout={{ flexShrink: 1, paddingTop: 4, paddingBottom: 4 }}
          >
            {m(msg`${{ name: bot.name }} will remember: ${{ rule: entry.text }}`)}
          </Text>
          <BotLinkButton
            label={m(msg({ context: "correct what the bot will remember" })`Fix`)}
            onPress={() =>
              props.openEdit({
                label: m(msg`What should ${{ name: bot.name }} remember?`),
                text: entry.text,
                save: (text) => revise(entry, { text }),
              })
            }
          />
          <BotLinkButton label={m(msg("Undo"))} onPress={() => void forget({ entry })} />
        </View>
      ))}
      {props.learned ? (
        <View layout={{ flexDirection: "row", justifyContent: "flex-end", paddingRight: 8 }}>
          <BotLinkButton
            label={m(msg`${{ name: bot.name }} learned something`)}
            onPress={props.openMind}
          />
        </View>
      ) : null}
    </>
  );
}

export function BotMindCue(props: { readonly onPress: () => void }) {
  const m = useMessages();
  return (
    <BotLinkButton
      label={m(
        msg({
          context: "the bot used something it remembered in this reply",
        })`From memory`,
      )}
      onPress={props.onPress}
    />
  );
}

/** Names the skills a reply followed. */
export function BotSkillCue(props: { readonly names: string; readonly onPress: () => void }) {
  const m = useMessages();
  return <BotLinkButton label={m(msg`Used: ${{ names: props.names }}`)} onPress={props.onPress} />;
}

export function RememberThis(
  props: MindBot & {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly text: string;
    readonly openEdit: (edit: WordsEdit) => void;
  },
) {
  const m = useMessages();
  const theme = useTheme();
  const { remember } = useMindCommands(props);
  const { threadId, messageId } = props;
  return (
    <Pressable
      onPress={() =>
        props.openEdit({
          label: m(msg`What should ${{ name: props.name }} remember?`),
          text: botMindDraft(props.text),
          save: (text) => remember({ threadId, messageId, text }),
        })
      }
      layout={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
    >
      <Icon name="bookmark" size={13} color={theme.iconSubtle} />
    </Pressable>
  );
}

function MindRow({ bot, item }: { readonly bot: MindBot; readonly item: BotMindItem }) {
  const m = useMessages();
  const theme = useTheme();
  const { revise, forget } = useMindCommands(bot);
  const [editing, setEditing] = useState<"text" | "line" | null>(null);
  const { entry, notes, shared } = item;
  const close = () => setEditing(null);
  return (
    <View layout={{ paddingBottom: 4 }}>
      <View layout={{ height: 1, marginBottom: 4 }} style={{ background: theme.separator }} />
      {editing === "text" ? (
        <WordsInline
          label={m(msg`What should ${{ name: bot.name }} remember?`)}
          text={entry.text}
          save={(text) => revise(entry, { text })}
          onClose={close}
        />
      ) : (
        <View layout={{ flexDirection: "row", alignItems: "flex-start" }}>
          <Text
            fontSize={14}
            color={theme.foreground}
            numberOfLines={0}
            layout={{ flex: 1, paddingTop: 10, paddingBottom: 6 }}
          >
            {entry.text}
          </Text>
          <BotLinkButton
            label={m(msg({ context: "correct what the bot will remember" })`Fix`)}
            onPress={() => setEditing("text")}
          />
          <BotLinkButton label={m(msg("Forget"))} onPress={() => void forget(item)} />
        </View>
      )}
      {notes.length === 0 ? null : <BotNote>{notes.join(" · ")}</BotNote>}
      {shared === null ? null : editing === "line" ? (
        <WordsInline
          label={m(msg("What may other bots hear?"))}
          hint={m(
            msg(
              "Say only what to do or avoid, without names or reasons. Leave it empty to tell them nothing.",
            ),
          )}
          text={shared.line}
          save={(line) => revise(entry, { line: line === "" ? null : line })}
          onClose={close}
        />
      ) : (
        <View layout={{ flexDirection: "row", alignItems: "center" }}>
          <View layout={{ flex: 1 }}>
            <BotNote>{shared.note}</BotNote>
          </View>
          <BotLinkButton
            label={m(msg({ context: "change the words other bots hear" })`Change`)}
            onPress={() => setEditing("line")}
          />
        </View>
      )}
    </View>
  );
}

export function BotMindButton(props: MindBot & { readonly onPress: () => void }) {
  const m = useMessages();
  const theme = useTheme();
  const allowed = useAtomValue(botMindAtoms.forget.permissionAtom(props.environmentId));
  if (!allowed) return null;
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        minHeight: 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: 16,
        paddingRight: 16,
      }}
      style={{ background: theme.card, cornerRadius: 16 }}
    >
      <Icon name="bookmark" size={17} color={theme.muted} />
      <Text fontSize={16} color={theme.foreground} numberOfLines={1} layout={{ flex: 1 }}>
        {m(msg`What ${{ name: props.name }} knows`)}
      </Text>
      <Icon name="chevron.right" size={12} color={theme.muted} />
    </Pressable>
  );
}

export function BotMindView(props: {
  readonly bot: MindBot;
  readonly back?: ReactNode;
  readonly used?: ReadonlyArray<MemoryId> | undefined;
  readonly onDone: () => void;
}) {
  const { bot, used } = props;
  const m = useMessages();
  const theme = useTheme();
  const [everything, setEverything] = useState(used === undefined);
  const live = useAtomValue(agentProfileAtoms.profiles(bot.environmentId));
  const profile = agentProfileSummariesOf(live).find(({ id }) => id === bot.profileId);
  const provider = useBotProviderName(
    bot.environmentId,
    profile?.projectIds[0] ?? null,
    profile?.modelPreference,
  );
  const [page, setPage] = useState(0);
  const known = botMindAtoms.mind({ ...bot, momentPage: everything ? page : undefined });
  const result = useAtomValue(known);
  const refresh = useAtomRefresh(known);
  const mind = botMindOf(result);
  const { forgetAll } = useMindCommands(bot);
  const checkIns = useBotCheckIns(bot);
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
  if (mind !== null && !everything && used !== undefined) {
    const shown = mind.entries.filter(({ id }) => used.includes(id));
    return (
      <BotPage
        footer={
          <Button
            fullWidth
            label={m(msg`Everything ${{ name: bot.name }} knows`)}
            onPress={() => setEverything(true)}
          />
        }
      >
        <Text
          key="title"
          fontSize={18}
          fontWeight="bold"
          color={theme.foreground}
          numberOfLines={0}
        >
          {m(msg`What ${{ name: bot.name }} remembered here`)}
        </Text>
        {shown.length === 0 ? (
          <BotNote key="gone">{m(msg("That is forgotten."))}</BotNote>
        ) : (
          <View key="used">
            {shown.map((entry) => (
              <MindRow key={entry.id} bot={bot} item={botMindItem(entry, bot.profileId, m)} />
            ))}
          </View>
        )}
      </BotPage>
    );
  }
  const sections = mind === null ? [] : botMindSections(mind, m);
  const nothing =
    sections.length === 0 && checkIns.length === 0 && (mind?.skills ?? []).length === 0;
  return (
    <BotPage footer={<Button fullWidth label={m(msg("Done"))} onPress={props.onDone} />}>
      {props.back ?? (
        <Text
          key="title"
          fontSize={18}
          fontWeight="bold"
          color={theme.foreground}
          numberOfLines={0}
        >
          {m(
            everything
              ? msg`What ${{ name: bot.name }} knows`
              : msg`What ${{ name: bot.name }} remembered here`,
          )}
        </Text>
      )}
      {mind === null && result._tag === "Failure" ? (
        <View key="failed" layout={{ gap: 8 }}>
          <BotNote tone="danger">{m(msg("Could not load this."))}</BotNote>
          <Button fullWidth label={m(msg("Try again"))} onPress={refresh} />
        </View>
      ) : mind === null ? (
        <BotNote key="loading">{m(msg("Loading…"))}</BotNote>
      ) : (
        <Learning key="learning" bot={bot} learning={mind.learning} provider={provider} />
      )}
      {mind === null || checkIns.length === 0 ? null : (
        <BotCheckInList key="check-ins" environmentId={bot.environmentId} checkIns={checkIns} />
      )}
      {mind !== null && nothing && page === 0 ? (
        <Text key="empty" fontSize={14} color={theme.muted} numberOfLines={0}>
          {m(msg("Nothing yet. Say it in the chat, like “keep replies short”."))}
        </Text>
      ) : null}
      {sections.map(({ id, title, items }) => (
        <View key={id}>
          <Text
            fontSize={12}
            fontWeight="medium"
            color={theme.muted}
            numberOfLines={0}
            layout={{ paddingBottom: 4 }}
          >
            {title}
          </Text>
          {items.map((item) => (
            <MindRow key={item.entry.id} bot={bot} item={item} />
          ))}
        </View>
      ))}
      {page > 0 ? (
        <Button
          key="previous"
          tone="text"
          label={m(msg("Newer moments"))}
          onPress={() => setPage(page - 1)}
        />
      ) : null}
      {mind?.hasOlderMoments ? (
        <Button
          key="next"
          tone="text"
          label={m(msg("Older moments"))}
          onPress={() => setPage(page + 1)}
        />
      ) : null}
      {mind?.skills === undefined ? null : (
        <BotSkillList key="skills" skills={mind.skills} onOpen={setSkill} />
      )}
      {mind === null || nothing ? null : (
        <View key="forget" layout={{ gap: 8 }}>
          <BotNote>{botMindForgetNote(provider, m)}</BotNote>
          <Button
            tone="text"
            label={m(msg("Forget everything"))}
            onPress={() => void forgetAll()}
          />
        </View>
      )}
    </BotPage>
  );
}

function Learning({
  bot,
  learning,
  provider,
}: {
  readonly bot: MindBot;
  readonly learning: BotMindSnapshot["learning"];
  readonly provider: string | null;
}) {
  const m = useMessages();
  const theme = useTheme();
  const { environmentId, profileId } = bot;
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (change: { learnsFromChats: boolean } | { learns: BotLearns }) => {
    setBusy(true);
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId, ...change } },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      alert(m(msg("Couldn’t save this bot.")), "");
    }
  };
  const paused = botLearningPause(learning, m);
  const use = botLearningUse(learning, m);
  return (
    <View layout={{ gap: 4 }}>
      <LearningSwitch
        checked={learning.on}
        disabled={busy || !allowed}
        onChange={(learnsFromChats) => void save({ learnsFromChats })}
        promise={botLearningPromise({ name: bot.name, provider, learns: learning.learns }, m)}
      />
      {paused === null ? null : (
        <Text fontSize={12} color={theme.warningForeground} numberOfLines={0}>
          {paused}
        </Text>
      )}
      {learning.on ? (
        <MoreRow label={m(msg("More"))} open={open} onToggle={() => setOpen(!open)} />
      ) : null}
      {learning.on && open ? (
        <View layout={{ gap: 8 }}>
          <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
            {m(msg("What it may learn"))}
          </Text>
          <SegmentedControl<BotLearns>
            selected={learning.learns}
            onSelect={(learns) => {
              if (allowed && !busy && learns !== learning.learns) void save({ learns });
            }}
            options={[
              { value: "everything", label: m(msg("Everything")) },
              { value: "work", label: m(msg("Only how to work")) },
            ]}
          />
          {use === null ? null : <BotNote>{use}</BotNote>}
        </View>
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
  const m = useMessages();
  return (
    <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View layout={{ flex: 1 }}>
        <BotNote>{props.promise}</BotNote>
      </View>
      <Switch
        accessibilityTitle={m(msg("Learn from our chats"))}
        value={props.checked}
        disabled={props.disabled}
        onChange={props.onChange}
      />
    </View>
  );
}
