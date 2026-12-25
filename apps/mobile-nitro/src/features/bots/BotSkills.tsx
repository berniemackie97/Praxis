import { botMindFailure } from "@t3tools/client-runtime/state/bot-mind";
import {
  botSkillDraft,
  type BotSkillDraft,
  botSkillFile,
  botSkillForgetQuestion,
  botSkillNote,
  botSkillSave,
  botSkillTaught,
  botSkillTooLong,
  isBotSkillReady,
  withSkillText,
} from "@t3tools/client-runtime/state/bot-skills";
import { type AtomCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import {
  BOT_SKILL_NAME_MAX_LENGTH,
  BOT_SKILL_USE_MAX_LENGTH,
} from "@t3tools/contracts/logosMemory";
import {
  BOT_SKILL_TEXT_MAX_LENGTH,
  type BotSkill,
  type BotSkillSaveInput,
} from "@t3tools/contracts/botMind";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { botMindAtoms } from "../../state/botMind.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";
import { alert, confirmAlert, copyText } from "../../ui/uikit.ts";
import { Switch } from "../../ui/Switch.tsx";
import { BotLinkButton } from "./BotLinkButton.tsx";
import { BotNote, BotPage, BotTextField } from "./BotPage.tsx";
import { Field } from "./Field.tsx";

interface Bot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

function useSkillCommands({ environmentId, profileId }: Bot) {
  const m = useMessages();
  const run = async <I,>(
    command: AtomCommand<{ environmentId: EnvironmentId; input: I }, unknown, unknown>,
    input: I,
  ) =>
    botMindFailure(
      m,
      await runAtomCommand(
        appAtomRegistry,
        command,
        { environmentId, input },
        { reportFailure: false },
      ),
    );
  return {
    save: async (skill: BotSkill | null, draft: BotSkillDraft, state: BotSkillSaveInput["state"]) =>
      botSkillTooLong(draft, m) ??
      (await run(botMindAtoms.saveSkill, botSkillSave(profileId, skill, draft, state))),
    undo: ({ id: entryId }: BotSkill) => run(botMindAtoms.undoSkill, { profileId, entryId }),
    forget: ({ id: entryId }: BotSkill) => run(botMindAtoms.forget, { profileId, entryId }),
  };
}

/** Under the last reply, until they answer. */
export function BotSkillOffer(props: {
  readonly bot: Bot;
  readonly skill: BotSkill;
  readonly onSee: () => void;
}) {
  const { bot, skill } = props;
  const m = useMessages();
  const theme = useTheme();
  const { save } = useSkillCommands(bot);
  const [busy, setBusy] = useState(false);
  const decline = async () => {
    setBusy(true);
    const failure = await save(skill, botSkillDraft(skill), "away");
    setBusy(false);
    if (failure !== null) alert(failure, "");
  };
  return (
    <View
      layout={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
      }}
    >
      <Text
        fontSize={12}
        color={theme.muted}
        numberOfLines={0}
        layout={{ flexShrink: 1, paddingTop: 4, paddingBottom: 4 }}
      >
        {m(msg`${{ name: bot.name }} wrote down how to do this: ${{ skill: skill.name }}`)}
      </Text>
      <BotLinkButton
        label={m(msg({ context: "look at the steps a bot wrote down" })`See`)}
        onPress={props.onSee}
      />
      <BotLinkButton
        label={m(msg({ context: "do not keep the steps a bot wrote down" })`No`)}
        disabled={busy}
        onPress={() => void decline()}
      />
    </View>
  );
}

export function BotSkillList(props: {
  readonly skills: ReadonlyArray<BotSkill>;
  readonly onOpen: (skill: BotSkill | "new") => void;
}) {
  const m = useMessages();
  const theme = useTheme();
  return (
    <View>
      {props.skills.length === 0 ? null : (
        <Text
          fontSize={12}
          fontWeight="medium"
          color={theme.muted}
          numberOfLines={0}
          layout={{ paddingBottom: 4 }}
        >
          {m(msg("Knows how to do"))}
        </Text>
      )}
      {props.skills.map((skill) => {
        const note = botSkillNote(skill, m);
        return (
          <View key={skill.id} layout={{ paddingBottom: 4 }}>
            <View layout={{ height: 1, marginBottom: 4 }} style={{ background: theme.separator }} />
            <View layout={{ flexDirection: "row", alignItems: "flex-start" }}>
              <View layout={{ flex: 1, paddingTop: 10, paddingBottom: 6 }}>
                <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
                  {skill.name}
                </Text>
                <BotNote>
                  {note === null ? skill.description : `${note} · ${skill.description}`}
                </BotNote>
              </View>
              <BotLinkButton
                label={m(msg({ context: "open the steps of a skill" })`Open`)}
                onPress={() => props.onOpen(skill)}
              />
            </View>
          </View>
        );
      })}
      <View layout={{ flexDirection: "row" }}>
        <BotLinkButton label={m(msg("Add a skill"))} onPress={() => props.onOpen("new")} />
      </View>
    </View>
  );
}

export function BotSkillForm(props: {
  readonly bot: Bot;
  readonly skill: BotSkill | null;
  readonly onClose: () => void;
}) {
  const { bot, skill, onClose } = props;
  const m = useMessages();
  const theme = useTheme();
  const commands = useSkillCommands(bot);
  const [draft, setDraft] = useState(() => botSkillDraft(skill));
  // The fields keep their own text, so a pasted file shows only in new ones.
  const [pasted, setPasted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edit = (change: Partial<BotSkillDraft>) => setDraft({ ...draft, ...change });
  const run = async (work: Promise<string | null>) => {
    setBusy(true);
    const failure = await work;
    setBusy(false);
    setError(failure);
    if (failure === null) onClose();
  };
  const taught = skill === null ? null : botSkillTaught(skill, m);
  return (
    <BotPage
      footer={
        <>
          {error === null ? null : <BotNote tone="danger">{error}</BotNote>}
          <Button
            tone="primary"
            fullWidth
            disabled={busy || !isBotSkillReady(draft)}
            label={m(
              skill?.state === "away"
                ? msg("Use again")
                : skill?.state === "proposed"
                  ? msg({ context: "keep the steps a bot wrote down" })`Keep`
                  : msg("Save"),
            )}
            onPress={() => void run(commands.save(skill, draft, "on"))}
          />
          <Button tone="text" fullWidth label={m(msg("Cancel"))} onPress={onClose} />
        </>
      }
    >
      <Text key="title" fontSize={18} fontWeight="bold" color={theme.foreground} numberOfLines={0}>
        {m(skill === null ? msg("Add a skill") : msg`How ${{ name: bot.name }} does this`)}
      </Text>
      {skill === null ? (
        <BotNote key="paste">
          {m(msg("Have a SKILL.md? Paste all of it under Steps and the rest fills itself in."))}
        </BotNote>
      ) : null}
      <Field
        key={`name:${pasted}`}
        label={m(msg({ context: "the name of a job a bot knows how to do" })`Job`)}
      >
        <BotTextField
          defaultValue={draft.name}
          maxLength={BOT_SKILL_NAME_MAX_LENGTH}
          placeholder={m(msg("Payments review"))}
          onChange={(name) => edit({ name })}
        />
      </Field>
      <Field key={`use:${pasted}`} label={m(msg("When to use it"))}>
        <BotTextField
          defaultValue={draft.description}
          maxLength={BOT_SKILL_USE_MAX_LENGTH}
          placeholder={m(msg("When I ask to go through the payments"))}
          onChange={(description) => edit({ description })}
        />
      </Field>
      <Field key={`steps:${pasted}`} label={m(msg("Steps"))}>
        <BotTextField
          defaultValue={draft.text}
          maxLength={BOT_SKILL_TEXT_MAX_LENGTH * 4}
          minHeight={140}
          onChange={(text) => {
            const next = withSkillText(draft, text);
            setDraft(next);
            if (next.text !== text) setPasted(pasted + 1);
          }}
        />
      </Field>
      {taught === null ? null : <BotNote key="taught">{taught}</BotNote>}
      <View
        key="locked"
        layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
      >
        <Text fontSize={14} color={theme.foreground}>
          {m(msg("Only I change this"))}
        </Text>
        <Switch
          accessibilityTitle={m(msg("Only I change this"))}
          value={draft.locked}
          onChange={(locked) => edit({ locked })}
        />
      </View>
      {skill === null ? null : (
        <View key="more" layout={{ flexDirection: "row", flexWrap: "wrap" }}>
          {skill.canUndo ? (
            <BotLinkButton
              label={m(msg("Undo last change"))}
              disabled={busy}
              onPress={() => void run(commands.undo(skill))}
            />
          ) : null}
          <BotLinkButton
            label={m(copied ? msg("Copied") : msg("Copy as SKILL.md"))}
            onPress={() => {
              copyText(botSkillFile(draft));
              setCopied(true);
            }}
          />
          {skill.state === "on" ? (
            <BotLinkButton
              label={m(msg({ context: "stop using a skill without deleting it" })`Put away`)}
              disabled={busy}
              onPress={() => void run(commands.save(skill, botSkillDraft(skill), "away"))}
            />
          ) : null}
          <BotLinkButton
            label={m(msg("Forget"))}
            disabled={busy}
            onPress={async () => {
              const agreed = await confirmAlert({
                title: botSkillForgetQuestion(skill, m),
                message: "",
                confirmTitle: m(msg("Forget")),
                destructive: true,
              });
              if (agreed) void run(commands.forget(skill));
            }}
          />
        </View>
      )}
    </BotPage>
  );
}
