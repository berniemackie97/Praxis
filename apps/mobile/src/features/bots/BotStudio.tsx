import {
  botAppearance,
  BOT_STARTERS,
  starterDraft,
  type BotStarter,
  botCharacterPreview,
  botLookBrief,
  botLookIdeas,
  botLookSummary,
  botPortrait,
  botTint,
  parseBotLook,
  sameBotLook,
  toggleBotGesture,
} from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_ROLE_MAX_CHARS,
  botRoleDraftOf,
  botRoleInput,
  EMPTY_BOT_ROLE_DRAFT,
  sameBotRoleDraft,
  type BotRoleDraft,
} from "@t3tools/client-runtime/state/bot-conversations";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AGENT_PROFILE_DESCRIPTION_MAX_LENGTH,
  AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
  AGENT_PROFILE_NAME_MAX_LENGTH,
  BOT_ACCESSORIES,
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_GESTURES,
  type AgentProfileId,
  type AgentProfileSummary,
  type BotAppearance,
  type EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { SvgXml } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import {
  agentProfilesCreateCommand,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotSheetBody } from "./BotSheetBody";
import { BotStage, type BotStageHandle } from "./BotStage";

type Tab = "customize" | "design" | "role";

/** Turns a failed profile command into the sentence to show, or null when it was interrupted. */
function failureOf(result: AtomCommandResult<unknown, unknown>, fallback: string): string | null {
  if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

/** How a bot looks and what it is for, with the look it has now one tap away from the new one. */
export function BotStudio(props: {
  readonly profile: AgentProfileSummary;
  readonly environmentId: EnvironmentId;
  readonly onClose: () => void;
  /** Starts a thread as this bot; without a project to start it in, asking is not offered. */
  readonly onAskBot?: (prompt: string) => void;
}) {
  const { profile, environmentId } = props;
  const gt = useGT();
  const stage = useRef<BotStageHandle>(null);
  const get = useAtomCommand(agentProfilesGetCommand, { reportFailure: false });
  const update = useAtomCommand(agentProfilesUpdateCommand, { reportFailure: false });
  const current = botAppearance(profile);
  const [look, setLook] = useState(current);
  const [comparing, setComparing] = useState(false);
  const [tab, setTab] = useState<Tab>("customize");
  const [saved, setSaved] = useState<BotRoleDraft | null>(null);
  const [draft, setDraft] = useState<BotRoleDraft | null>(null);
  const [previous, setPrevious] = useState<BotAppearance | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lookChanged = !sameBotLook(look, current);
  const roleChanged = draft !== null && saved !== null && !sameBotRoleDraft(draft, saved);

  const choose = (next: BotAppearance) => {
    setComparing(false);
    setPrevious(undefined);
    setLook(next);
  };
  const openTab = async (next: Tab) => {
    setTab(next);
    if (next !== "role" || draft !== null) return;
    setError(null);
    const result = await get({ environmentId, input: { profileId: profile.id } });
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t load this bot.`));
      return;
    }
    setSaved(botRoleDraftOf(result.value));
    setDraft(botRoleDraftOf(result.value));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const before = profile.appearance ?? null;
    const result = await update({
      environmentId,
      input: {
        profileId: profile.id,
        ...(lookChanged ? { appearance: look } : {}),
        ...(roleChanged ? botRoleInput(draft) : {}),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t save this bot.`));
      return;
    }
    if (roleChanged) setSaved(draft);
    if (lookChanged) {
      setPrevious(before);
      stage.current?.play();
    }
  };
  const undo = async () => {
    if (previous === undefined) return;
    setBusy(true);
    const result = await update({
      environmentId,
      input: { profileId: profile.id, appearance: previous },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, gt`Couldn’t undo the new look.`));
      return;
    }
    setPrevious(undefined);
    setLook(
      botAppearance({ id: profile.id, ...(previous === null ? {} : { appearance: previous }) }),
    );
  };
  const changed = lookChanged || roleChanged;

  return (
    <BotSheetBody
      footer={
        <View className="flex-row items-center gap-2">
          {changed ? (
            <>
              <View className="min-w-0 flex-1">
                <Button
                  tone="primary"
                  fullWidth
                  loading={busy}
                  disabled={roleChanged && draft.name.trim() === ""}
                  label={roleChanged ? gt`Save changes` : gt`Apply look`}
                  onPress={() => void save()}
                />
              </View>
              {lookChanged ? (
                <Button
                  tone="text"
                  disabled={busy}
                  label={gt`Reset look`}
                  onPress={() => choose(current)}
                />
              ) : null}
            </>
          ) : previous === undefined ? (
            <View className="min-w-0 flex-1">
              <Button fullWidth label={gt`Done`} onPress={props.onClose} />
            </View>
          ) : (
            <>
              <Text
                accessibilityLiveRegion="polite"
                className="min-w-0 flex-1 text-sm text-foreground-muted"
                numberOfLines={2}
              >
                {gt`${{ name: profile.name }} has a new look`}
              </Text>
              <Button tone="text" disabled={busy} label={gt`Undo`} onPress={() => void undo()} />
              <Button label={gt`Done`} onPress={props.onClose} />
            </>
          )}
        </View>
      }
    >
      <BotStage ref={stage} look={comparing ? current : look} name={profile.name} />
      <View className="flex-row items-center gap-1">
        <CompareButton look={current} selected={comparing} onPress={() => setComparing(true)}>
          <T context="the look a bot has now, next to a preview of a new one">Current</T>
        </CompareButton>
        <SymbolView
          name="arrow.right"
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <CompareButton look={look} selected={!comparing} onPress={() => setComparing(false)}>
          <T>Preview</T>
        </CompareButton>
        <View className="flex-1" />
        <Button
          size="compact"
          tone="text"
          icon="play"
          label={gt({ context: "play an animation" })`Play`}
          onPress={() => stage.current?.play()}
        />
      </View>
      <SegmentedControl
        selected={tab}
        onSelect={(next) => void openTab(next)}
        options={[
          { value: "customize", label: gt`Customize` },
          {
            value: "design",
            label: gt`Design`,
            accessibilityLabel: gt`Design with ${{ name: profile.name }}`,
          },
          { value: "role", label: gt`Role` },
        ]}
      />
      {tab === "customize" ? (
        <Customize look={look} choose={choose} />
      ) : tab === "design" ? (
        <Design
          profile={profile}
          current={current}
          look={look}
          choose={choose}
          onAskBot={props.onAskBot}
        />
      ) : draft === null ? (
        error === null ? (
          <Text className="py-6 text-center text-sm text-foreground-muted">
            <T>Loading…</T>
          </Text>
        ) : null
      ) : (
        <BotRoleFields draft={draft} change={(patch) => setDraft({ ...draft, ...patch })} />
      )}
      <Failure message={error} />
    </BotSheetBody>
  );
}

/** Makes a bot from its job alone; its look comes from the server until someone changes it. */
export function BotCreateForm(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: import("@t3tools/contracts").ProjectId | null;
  readonly onCreated: (profileId: AgentProfileId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(agentProfilesUpdateCommand);
  const create = useAtomCommand(agentProfilesCreateCommand, { reportFailure: false });
  const [starter, setStarter] = useState<BotStarter | null>(null);
  const [draft, setDraft] = useState(EMPTY_BOT_ROLE_DRAFT);
  const selectStarter = (item: BotStarter) => {
    if (busy) return;
    const next = starter === item ? null : item;
    setStarter(next);
    setDraft(next ? starterDraft(next, m) : EMPTY_BOT_ROLE_DRAFT);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const { description, ...role } = botRoleInput(draft);
    setBusy(true);
    setError(null);
    const result = await create({
      environmentId: props.environmentId,
      input: {
        ...role,
        ...(starter && props.projectId ? { projectIds: [props.projectId] } : {}),
        ...(description === null ? {} : { description }),
        spawnPolicy: starter
          ? { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 }
          : { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
      },
    });
    if (starter && result._tag === "Success")
      await update({
        environmentId: props.environmentId,
        input: { profileId: result.value.id, appearance: starter.look },
      });
    setBusy(false);
    if (result._tag === "Success") props.onCreated(result.value.id);
    else setError(failureOf(result, gt`Couldn’t create the bot.`));
  };
  return (
    <BotSheetBody
      footer={
        <Button
          tone="primary"
          fullWidth
          loading={busy}
          disabled={draft.name.trim() === ""}
          label={gt`Create bot`}
          onPress={() => void save()}
        />
      }
    >
      {sameBotRoleDraft(draft, starter ? starterDraft(starter, m) : EMPTY_BOT_ROLE_DRAFT) ? (
        <View className="flex-row gap-1">
          {BOT_STARTERS.map((item) => (
            <Pressable
              key={item.name}
              accessibilityRole="button"
              accessibilityState={{ selected: starter === item }}
              className={cn("flex-1 items-center rounded-xl py-2", starter === item && "bg-subtle")}
              onPress={() => selectStarter(item)}
            >
              <SvgXml xml={botPortrait(item.look)} width={40} height={40} />
              <Text className="text-xs text-foreground">{item.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {starter ? <BotStage look={starter.look} name={starter.name} /> : null}
      <BotRoleFields draft={draft} change={(patch) => setDraft({ ...draft, ...patch })} />
      <Failure message={error} />
    </BotSheetBody>
  );
}

function Failure({ message }: { readonly message: string | null }) {
  return message === null ? null : (
    <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
      {message}
    </Text>
  );
}

function CompareButton(props: {
  readonly look: BotAppearance;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      className={cn(
        "min-h-11 flex-row items-center gap-1.5 rounded-xl px-2.5 active:opacity-60",
        props.selected && "bg-subtle",
      )}
      onPress={props.onPress}
    >
      <SvgXml xml={botPortrait(props.look)} width={24} height={24} />
      <Text
        className={cn(
          "font-t3-medium text-sm",
          props.selected ? "text-foreground" : "text-foreground-muted",
        )}
      >
        {props.children}
      </Text>
    </Pressable>
  );
}

function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row justify-between gap-3">
        <Text className="font-t3-medium text-sm text-foreground">{props.label}</Text>
        {props.value === undefined ? null : (
          <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}

function Customize({
  look,
  choose,
}: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
}) {
  const gt = useGT();
  return (
    <>
      <Field label={gt`Character`} value={look.character}>
        <View className="-m-0.5 flex-row flex-wrap">
          {BOT_CHARACTERS.map((character) => (
            <View key={character} className="w-1/6 p-0.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={character}
                accessibilityState={{ selected: look.character === character }}
                className={cn(
                  "aspect-square items-center justify-center rounded-xl border-2 bg-subtle active:opacity-60",
                  look.character === character ? "border-primary" : "border-transparent",
                )}
                onPress={() => choose({ ...look, character })}
              >
                <SvgXml
                  xml={botPortrait(botCharacterPreview(look, character))}
                  width={38}
                  height={38}
                />
              </Pressable>
            </View>
          ))}
        </View>
      </Field>
      <Field label={gt`Color`} value={look.color}>
        <View className="flex-row justify-between">
          {BOT_COLORS.map((color) => (
            <Pressable
              key={color}
              accessibilityRole="button"
              accessibilityLabel={color}
              accessibilityState={{ selected: look.color === color }}
              hitSlop={4}
              className={cn(
                "size-9 items-center justify-center rounded-full border-2 active:opacity-60",
                look.color === color ? "border-foreground" : "border-transparent",
              )}
              onPress={() => choose({ ...look, color })}
            >
              <View className="size-6 rounded-full" style={{ backgroundColor: botTint(color) }} />
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label={gt`Accessory`} value={look.accessory}>
        <View className="flex-row flex-wrap gap-2">
          {BOT_ACCESSORIES.map((accessory) => (
            <Chip
              key={accessory}
              label={accessory}
              selected={look.accessory === accessory}
              onPress={() => choose({ ...look, accessory })}
            />
          ))}
        </View>
      </Field>
      <Field label={gt`Reaction, up to three in order`} value={look.gesture.join(" + ")}>
        <View className="flex-row flex-wrap gap-2">
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              selected={look.gesture.includes(gesture)}
              onPress={() => choose({ ...look, gesture: toggleBotGesture(look.gesture, gesture) })}
            />
          ))}
        </View>
      </Field>
    </>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotAppearance;
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
  readonly onAskBot: ((prompt: string) => void) | undefined;
}) {
  const { profile, current, look, choose, onAskBot } = props;
  const gt = useGT();
  const m = useMessages();
  const [round, setRound] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [recipe, setRecipe] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <View className="gap-1">
        <View className="flex-row items-center justify-between">
          <Text className="font-t3-medium text-sm text-foreground">
            <T>Ready-made looks</T>
          </Text>
          <Button
            size="compact"
            tone="text"
            icon="arrow.clockwise"
            label={gt`More`}
            onPress={() => setRound(round + 1)}
          />
        </View>
        {botLookIdeas(current, round).map((idea) => {
          const picked = sameBotLook(idea.look, look);
          return (
            <Pressable
              key={botLookSummary(idea.look)}
              accessibilityRole="button"
              accessibilityState={{ selected: picked }}
              className={cn(
                "flex-row items-center gap-3 rounded-2xl px-3 py-2 active:opacity-60",
                picked && "bg-subtle",
              )}
              onPress={() => choose(idea.look)}
            >
              <SvgXml xml={botPortrait(idea.look)} width={44} height={44} />
              <View className="min-w-0 flex-1">
                <Text className="font-t3-medium text-base text-foreground">{m(idea.name)}</Text>
                <Text className="text-xs text-foreground-muted">{botLookSummary(idea.look)}</Text>
              </View>
              {picked ? (
                <SymbolView
                  name="checkmark"
                  size={14}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {onAskBot === undefined ? null : (
        <View className="flex-row items-center gap-3 border-t border-border-subtle pt-4">
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            {gt`${{ name: profile.name }} can also choose its own look in a new thread.`}
          </Text>
          <Button
            size="compact"
            label={gt`Ask ${{ name: profile.name }}`}
            onPress={() => onAskBot(gt`Design a look that suits you and set it.`)}
          />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: advanced }}
        className="min-h-11 flex-row items-center gap-1.5 active:opacity-60"
        onPress={() => setAdvanced(!advanced)}
      >
        <SymbolView
          name={advanced ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <Text className="text-sm text-foreground-muted">
          <T>Use a design from any model</T>
        </Text>
      </Pressable>
      {advanced ? (
        <View className="gap-3">
          <Text className="text-xs text-foreground-muted">
            <T>Copy the brief into any model, then paste the JSON it answers with.</T>
          </Text>
          <Button
            size="compact"
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={gt`Copy brief`}
            onPress={() => void tryCopyTextWithHaptic(botLookBrief(profile)).then(setCopied)}
          />
          <AppTextInput
            multiline
            accessibilityLabel={gt`Model design`}
            placeholder={JSON.stringify(look)}
            maxLength={600}
            value={recipe}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(text) => {
              setRecipe(text);
              setInvalid(false);
            }}
          />
          <Failure
            message={
              invalid
                ? gt`Use a listed character, color and accessory, and one to three reactions.`
                : null
            }
          />
          <Button
            size="compact"
            disabled={recipe.trim() === ""}
            label={gt`Preview design`}
            onPress={() => {
              const next = parseBotLook(recipe);
              setInvalid(next === null);
              if (next !== null) choose(next);
            }}
          />
        </View>
      ) : null}
    </>
  );
}

function BotRoleFields(props: {
  readonly draft: BotRoleDraft;
  readonly change: (patch: Partial<BotRoleDraft>) => void;
}) {
  const gt = useGT();
  const { draft, change } = props;
  return (
    <>
      <Field label={gt`Name`}>
        <AppTextInput
          accessibilityLabel={gt`Name`}
          value={draft.name}
          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
          onChangeText={(name) => change({ name })}
        />
      </Field>
      <Field label={gt`Role`}>
        <AppTextInput
          accessibilityLabel={gt`Role`}
          value={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={gt`Reviewer`}
          onChangeText={(role) => change({ role })}
        />
      </Field>
      <Field label={gt`About`}>
        <AppTextInput
          multiline
          accessibilityLabel={gt`About`}
          value={draft.about}
          maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
          placeholder={gt`Looks for edge cases and missing tests.`}
          onChangeText={(about) => change({ about })}
        />
      </Field>
      <Field label={gt`Instructions`}>
        <AppTextInput
          multiline
          className="min-h-32"
          textAlignVertical="top"
          accessibilityLabel={gt`Instructions`}
          value={draft.instructions}
          maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
          onChangeText={(instructions) => change({ instructions })}
        />
        <Text className="text-xs text-foreground-muted">
          <T>Threads that already started keep the instructions they began with.</T>
        </Text>
      </Field>
    </>
  );
}
