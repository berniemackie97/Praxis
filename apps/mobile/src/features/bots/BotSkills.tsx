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
import {
  type AgentProfileId,
  BOT_SKILL_NAME_MAX_LENGTH,
  BOT_SKILL_USE_MAX_LENGTH,
  type BotSkill,
  type BotSkillSaveInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Sheet } from "../../components/ui/Sheet";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { botMindAtoms } from "../../state/botMind";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotLinkButton } from "./BotLinkButton";
import { BotSheetBody } from "./BotSheetBody";
import { Field } from "./Field";

interface Bot {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly name: string;
}

const quiet = { reportFailure: false } as const;

function useSkillCommands({ environmentId, profileId }: Bot) {
  const m = useMessages();
  const saveSkill = useAtomCommand(botMindAtoms.saveSkill, quiet);
  const undoSkill = useAtomCommand(botMindAtoms.undoSkill, quiet);
  const forgetSkill = useAtomCommand(botMindAtoms.forget, quiet);
  return {
    save: async (skill: BotSkill | null, draft: BotSkillDraft, state: BotSkillSaveInput["state"]) =>
      botSkillTooLong(draft, m) ??
      botMindFailure(
        m,
        await saveSkill({ environmentId, input: botSkillSave(profileId, skill, draft, state) }),
      ),
    undo: async ({ id: entryId }: BotSkill) =>
      botMindFailure(m, await undoSkill({ environmentId, input: { profileId, entryId } })),
    forget: async ({ id: entryId }: BotSkill) =>
      botMindFailure(m, await forgetSkill({ environmentId, input: { profileId, entryId } })),
  };
}

/** Under the last reply, until they answer. */
export function BotSkillOffer({ bot, skill }: { readonly bot: Bot; readonly skill: BotSkill }) {
  const gt = useGT();
  const { save } = useSkillCommands(bot);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const answer = async (state: BotSkillSaveInput["state"]) => {
    setBusy(true);
    const failure = await save(skill, botSkillDraft(skill), state);
    setBusy(false);
    if (failure !== null) Dialog.alert(failure);
  };
  return (
    <View accessibilityLiveRegion="polite" className="mt-1 flex-row flex-wrap items-center">
      <Text className="shrink py-1 text-xs text-foreground-muted">
        {gt`${{ name: bot.name }} wrote down how to do this: ${{ skill: skill.name }}`}
      </Text>
      <BotLinkButton
        label={gt({ context: "look at the steps a bot wrote down" })`See`}
        onPress={() => setOpen(true)}
      />
      <BotLinkButton
        label={gt({ context: "keep the steps a bot wrote down" })`Keep`}
        disabled={busy}
        onPress={() => void answer("on")}
      />
      <BotLinkButton
        label={gt({ context: "do not keep the steps a bot wrote down" })`No`}
        disabled={busy}
        onPress={() => void answer("away")}
      />
      {open ? (
        <Sheet title={gt`How ${{ name: bot.name }} does this`} onClose={() => setOpen(false)}>
          <BotSkillForm bot={bot} skill={skill} onClose={() => setOpen(false)} />
        </Sheet>
      ) : null}
    </View>
  );
}

export function BotSkillList(props: {
  readonly skills: ReadonlyArray<BotSkill>;
  readonly onOpen: (skill: BotSkill | "new") => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View>
      {props.skills.length === 0 ? null : (
        <Text
          accessibilityRole="header"
          className="pb-1 font-t3-medium text-xs text-foreground-muted"
        >
          <T>Knows how to do</T>
        </Text>
      )}
      {props.skills.map((skill) => {
        const note = botSkillNote(skill, m);
        return (
          <View key={skill.id} className="flex-row items-start border-t border-border-subtle py-1">
            <View className="min-w-0 flex-1 py-2">
              <Text className="text-sm text-foreground">{skill.name}</Text>
              <Text className="text-xs text-foreground-muted">
                {note === null ? skill.description : `${note} · ${skill.description}`}
              </Text>
            </View>
            <BotLinkButton
              label={gt({ context: "open the steps of a skill" })`Open`}
              onPress={() => props.onOpen(skill)}
            />
          </View>
        );
      })}
      <View className="flex-row">
        <BotLinkButton label={gt`Add a skill`} onPress={() => props.onOpen("new")} />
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
  const gt = useGT();
  const m = useMessages();
  const commands = useSkillCommands(bot);
  const [draft, setDraft] = useState(() => botSkillDraft(skill));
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
    <BotSheetBody
      footer={
        <>
          {error === null ? null : (
            <Text accessibilityRole="alert" className="text-xs text-danger-foreground">
              {error}
            </Text>
          )}
          <Button
            fullWidth
            disabled={busy || !isBotSkillReady(draft)}
            label={
              skill?.state === "away"
                ? gt`Use again`
                : skill?.state === "proposed"
                  ? gt({ context: "keep the steps a bot wrote down" })`Keep`
                  : gt`Save`
            }
            onPress={() => void run(commands.save(skill, draft, "on"))}
          />
          <Button tone="text" fullWidth label={gt`Cancel`} onPress={onClose} />
        </>
      }
    >
      {skill === null ? (
        <Text className="text-xs text-foreground-muted">
          <T>Have a SKILL.md? Paste all of it under Steps and the rest fills itself in.</T>
        </Text>
      ) : null}
      <Field label={gt({ context: "the name of a job a bot knows how to do" })`Job`}>
        <AppTextInput
          accessibilityLabel={gt({ context: "the name of a job a bot knows how to do" })`Job`}
          value={draft.name}
          maxLength={BOT_SKILL_NAME_MAX_LENGTH}
          placeholder={gt`Payments review`}
          onChangeText={(name) => edit({ name })}
        />
      </Field>
      <Field label={gt`When to use it`}>
        <AppTextInput
          accessibilityLabel={gt`When to use it`}
          value={draft.description}
          maxLength={BOT_SKILL_USE_MAX_LENGTH}
          placeholder={gt`When I ask to go through the payments`}
          onChangeText={(description) => edit({ description })}
        />
      </Field>
      <Field label={gt`Steps`}>
        <AppTextInput
          multiline
          className="min-h-32"
          textAlignVertical="top"
          accessibilityLabel={gt`Steps`}
          value={draft.text}
          onChangeText={(text) => setDraft(withSkillText(draft, text))}
        />
      </Field>
      {taught === null ? null : <Text className="text-xs text-foreground-muted">{taught}</Text>}
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-sm text-foreground">
          <T>Only I change this</T>
        </Text>
        <ThemedSwitch
          accessibilityLabel={gt`Only I change this`}
          value={draft.locked}
          onValueChange={(locked) => edit({ locked })}
        />
      </View>
      {skill === null ? null : (
        <View className="flex-row flex-wrap">
          {skill.canUndo ? (
            <BotLinkButton
              label={gt`Undo last change`}
              disabled={busy}
              onPress={() => void run(commands.undo(skill))}
            />
          ) : null}
          <BotLinkButton
            label={copied ? gt`Copied` : gt`Copy as SKILL.md`}
            onPress={() => void tryCopyTextWithHaptic(botSkillFile(draft)).then(setCopied)}
          />
          {skill.state === "on" ? (
            <BotLinkButton
              label={gt({ context: "stop using a skill without deleting it" })`Put away`}
              disabled={busy}
              onPress={() => void run(commands.save(skill, botSkillDraft(skill), "away"))}
            />
          ) : null}
          <BotLinkButton
            label={gt`Forget`}
            disabled={busy}
            onPress={() =>
              void Dialog.confirm({
                title: botSkillForgetQuestion(skill, m),
                confirmText: gt`Forget`,
                destructive: true,
                onConfirm: () => void run(commands.forget(skill)),
              })
            }
          />
        </View>
      )}
    </BotSheetBody>
  );
}
