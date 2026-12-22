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
  runAtomCommand,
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
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type ReactNode, useRef, useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { copyText } from "../../platform/native.ts";
import {
  agentProfilesCreateCommand,
  agentProfilesGetCommand,
  agentProfilesUpdateCommand,
} from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { Chip } from "../thread/AgentRequestCards.tsx";
import { BotNote, BotPage, BotTextField } from "./BotPage.tsx";
import { BotImage, BotStage, type BotStageHandle } from "./BotStage.tsx";

type Tab = "customize" | "design" | "role";

const quiet = { reportFailure: false } as const;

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
  readonly back: ReactNode;
  readonly onClose: () => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const { profile, environmentId } = props;
  const theme = useTheme();
  const m = useMessages();
  const stage = useRef<BotStageHandle>(null);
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
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesGetCommand,
      { environmentId, input: { profileId: profile.id } },
      quiet,
    );
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t load this bot."))));
      return;
    }
    setSaved(botRoleDraftOf(result.value));
    setDraft(botRoleDraftOf(result.value));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    const before = profile.appearance ?? null;
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      {
        environmentId,
        input: {
          profileId: profile.id,
          ...(lookChanged ? { appearance: look } : {}),
          ...(roleChanged ? botRoleInput(draft) : {}),
        },
      },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t save this bot."))));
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
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesUpdateCommand,
      { environmentId, input: { profileId: profile.id, appearance: previous } },
      quiet,
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(failureOf(result, m(msg("Couldn’t undo the new look."))));
      return;
    }
    setPrevious(undefined);
    setLook(
      botAppearance({ id: profile.id, ...(previous === null ? {} : { appearance: previous }) }),
    );
  };

  return (
    <BotPage
      footer={
        lookChanged || roleChanged ? (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View layout={{ flex: 1 }}>
              <Button
                tone="primary"
                fullWidth
                disabled={busy || (roleChanged && draft.name.trim() === "")}
                label={roleChanged ? m(msg("Save changes")) : m(msg("Apply look"))}
                onPress={() => void save()}
              />
            </View>
            {lookChanged ? (
              <Button
                compact
                tone="text"
                disabled={busy}
                label={m(msg("Reset look"))}
                onPress={() => choose(current)}
              />
            ) : null}
          </View>
        ) : previous === undefined ? (
          <Button fullWidth label={m(msg("Done"))} onPress={props.onClose} />
        ) : (
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text fontSize={14} color={theme.muted} numberOfLines={2} layout={{ flex: 1 }}>
              {m(msg`${{ name: profile.name }} has a new look`)}
            </Text>
            <Button
              compact
              tone="text"
              disabled={busy}
              label={m(msg("Undo"))}
              onPress={() => void undo()}
            />
            <Button compact label={m(msg("Done"))} onPress={props.onClose} />
          </View>
        )
      }
    >
      {props.back}
      <BotStage key="stage" ref={stage} look={comparing ? current : look} />
      <View key="compare" layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <CompareButton
          look={current}
          selected={comparing}
          label={m(
            msg({ context: "the look a bot has now, next to a preview of a new one" })`Current`,
          )}
          onPress={() => setComparing(true)}
        />
        <Icon name="arrow.right" size={12} color={theme.muted} />
        <CompareButton
          look={look}
          selected={!comparing}
          label={m(msg("Preview"))}
          onPress={() => setComparing(false)}
        />
        <View layout={{ flex: 1 }} />
        <Button
          compact
          tone="text"
          icon="play"
          label={m(msg({ context: "play an animation" })`Play`)}
          onPress={() => stage.current?.play()}
        />
      </View>
      <SegmentedControl
        key="tabs"
        selected={tab}
        onSelect={(next) => void openTab(next)}
        options={[
          { value: "customize", label: m(msg("Customize")) },
          { value: "design", label: m(msg("Design")) },
          { value: "role", label: m(msg("Role")) },
        ]}
      />
      {tab === "customize" ? (
        <Customize key="customize" look={look} choose={choose} />
      ) : tab === "design" ? (
        <Design
          key="design"
          profile={profile}
          current={current}
          look={look}
          choose={choose}
          onAskBot={props.onAskBot}
        />
      ) : draft === null ? (
        error === null ? (
          <BotNote key="loading">{m(msg("Loading…"))}</BotNote>
        ) : null
      ) : (
        <BotRoleFields
          key="role"
          draft={draft}
          change={(patch) =>
            setDraft((latest) => (latest === null ? latest : { ...latest, ...patch }))
          }
        />
      )}
      {error === null ? null : (
        <BotNote key="error" tone="danger">
          {error}
        </BotNote>
      )}
    </BotPage>
  );
}

/** Makes a bot from its job alone; its look comes from the server until someone changes it. */
export function BotCreateForm(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: import("@t3tools/contracts").ProjectId | null;
  readonly back: ReactNode;
  readonly onCreated: (profileId: AgentProfileId) => void;
}) {
  const m = useMessages();
  const theme = useTheme();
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
    const result = await runAtomCommand(
      appAtomRegistry,
      agentProfilesCreateCommand,
      {
        environmentId: props.environmentId,
        input: {
          ...role,
          ...(starter && props.projectId ? { projectIds: [props.projectId] } : {}),
          ...(description === null ? {} : { description }),
          spawnPolicy: starter
            ? { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 }
            : { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
        },
      },
      quiet,
    );
    if (starter && result._tag === "Success")
      await runAtomCommand(
        appAtomRegistry,
        agentProfilesUpdateCommand,
        {
          environmentId: props.environmentId,
          input: { profileId: result.value.id, appearance: starter.look },
        },
        { reportFailure: true },
      );
    setBusy(false);
    if (result._tag === "Success") props.onCreated(result.value.id);
    else setError(failureOf(result, m(msg("Couldn’t create the bot."))));
  };
  return (
    <BotPage
      footer={
        <Button
          tone="primary"
          fullWidth
          disabled={busy || draft.name.trim() === ""}
          label={m(msg("Create bot"))}
          onPress={() => void save()}
        />
      }
    >
      {props.back}
      {sameBotRoleDraft(draft, starter ? starterDraft(starter, m) : EMPTY_BOT_ROLE_DRAFT) ? (
        <View key="starters" layout={{ flexDirection: "row", gap: 4 }}>
          {BOT_STARTERS.map((item) => (
            <Pressable
              key={item.name}
              layout={{ flex: 1, alignItems: "center", paddingTop: 6, paddingBottom: 6 }}
              style={{ cornerRadius: 12, background: starter === item ? theme.subtle : undefined }}
              onPress={() => selectStarter(item)}
            >
              <BotImage svg={botPortrait(item.look)} size={40} />
              <Text color={theme.foreground} fontSize={12}>
                {item.name}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {starter ? <BotStage key="starter" look={starter.look} /> : null}
      <BotRoleFields
        key={starter?.name ?? "role"}
        draft={draft}
        change={(patch) => setDraft((latest) => ({ ...latest, ...patch }))}
      />
      {error === null ? null : (
        <BotNote key="error" tone="danger">
          {error}
        </BotNote>
      )}
    </BotPage>
  );
}

function CompareButton(props: {
  readonly look: BotAppearance;
  readonly selected: boolean;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 10,
        paddingRight: 10,
      }}
      style={{ background: props.selected ? theme.subtle : undefined, cornerRadius: 12 }}
    >
      <BotImage svg={botPortrait(props.look)} size={24} />
      <Text
        fontSize={14}
        fontWeight="medium"
        color={props.selected ? theme.foreground : theme.muted}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 8 }}>
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
          {props.label}
        </Text>
        {props.value === undefined ? null : (
          <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}

const WRAP = { flexDirection: "row", flexWrap: "wrap", gap: 8 } as const;

function Customize(props: {
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
}) {
  const { look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  return (
    <View layout={{ gap: 20 }}>
      <Field label={m(msg("Character"))} value={look.character}>
        <View layout={WRAP}>
          {BOT_CHARACTERS.map((character) => (
            <Pressable
              key={character}
              onPress={() => choose({ ...look, character })}
              layout={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 2,
              }}
              style={{
                background: theme.subtle,
                cornerRadius: 12,
                borderColor: look.character === character ? theme.primary : "transparent",
              }}
            >
              <BotImage svg={botPortrait(botCharacterPreview(look, character))} size={36} />
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label={m(msg("Color"))} value={look.color}>
        <View layout={WRAP}>
          {BOT_COLORS.map((color) => (
            <Pressable
              key={color}
              onPress={() => choose({ ...look, color })}
              layout={{
                width: 40,
                height: 40,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 2,
              }}
              style={{
                cornerRadius: 20,
                borderColor: look.color === color ? theme.foreground : "transparent",
              }}
            >
              <View
                layout={{ width: 26, height: 26 }}
                style={{ background: botTint(color), cornerRadius: 13 }}
              />
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label={m(msg("Accessory"))} value={look.accessory}>
        <View layout={WRAP}>
          {BOT_ACCESSORIES.map((accessory) => (
            <Chip
              key={accessory}
              label={accessory}
              disabled={false}
              selected={look.accessory === accessory}
              onPress={() => choose({ ...look, accessory })}
            />
          ))}
        </View>
      </Field>
      <Field label={m(msg("Reaction, up to three in order"))} value={look.gesture.join(" + ")}>
        <View layout={WRAP}>
          {BOT_GESTURES.map((gesture) => (
            <Chip
              key={gesture}
              label={gesture}
              disabled={false}
              selected={look.gesture.includes(gesture)}
              onPress={() => choose({ ...look, gesture: toggleBotGesture(look.gesture, gesture) })}
            />
          ))}
        </View>
      </Field>
    </View>
  );
}

function Design(props: {
  readonly profile: AgentProfileSummary;
  readonly current: BotAppearance;
  readonly look: BotAppearance;
  readonly choose: (look: BotAppearance) => void;
  readonly onAskBot: (prompt: string) => void;
}) {
  const { profile, current, look, choose } = props;
  const theme = useTheme();
  const m = useMessages();
  const [round, setRound] = useState(0);
  const [advanced, setAdvanced] = useState(false);
  const [recipe, setRecipe] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <View layout={{ gap: 16 }}>
      <View layout={{ gap: 4 }}>
        <View
          layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
            {m(msg("Ready-made looks"))}
          </Text>
          <Button
            compact
            tone="text"
            icon="arrow.clockwise"
            label={m(msg("More"))}
            onPress={() => setRound(round + 1)}
          />
        </View>
        {botLookIdeas(current, round).map((idea) => {
          const picked = sameBotLook(idea.look, look);
          const summary = botLookSummary(idea.look);
          return (
            <Pressable
              key={summary}
              onPress={() => choose(idea.look)}
              layout={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 8,
                paddingBottom: 8,
              }}
              style={{ background: picked ? theme.subtle : undefined, cornerRadius: 16 }}
            >
              <BotImage svg={botPortrait(idea.look)} size={44} />
              <View layout={{ flex: 1, gap: 2 }}>
                <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                  {m(idea.name)}
                </Text>
                <Text fontSize={12} color={theme.muted} numberOfLines={0}>
                  {summary}
                </Text>
              </View>
              {picked ? <Icon name="checkmark" size={14} color={theme.foreground} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text fontSize={12} color={theme.muted} numberOfLines={0} layout={{ flex: 1 }}>
          {m(msg`${{ name: profile.name }} can also choose its own look in a new thread.`)}
        </Text>
        <Button
          compact
          label={m(msg`Ask ${{ name: profile.name }}`)}
          onPress={() => props.onAskBot(m(msg("Design a look that suits you and set it.")))}
        />
      </View>
      <Pressable
        onPress={() => setAdvanced(!advanced)}
        layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Icon name={advanced ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Use a design from any model"))}
        </Text>
      </Pressable>
      {advanced ? (
        <View layout={{ gap: 12 }}>
          <BotNote>
            {m(msg("Copy the brief into any model, then paste the JSON it answers with."))}
          </BotNote>
          <Button
            compact
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={m(msg("Copy brief"))}
            onPress={() => {
              copyText(botLookBrief(profile));
              setCopied(true);
            }}
          />
          <BotTextField
            defaultValue={recipe}
            placeholder={JSON.stringify(look)}
            maxLength={600}
            minHeight={88}
            onChange={(text) => {
              setRecipe(text);
              setInvalid(false);
            }}
          />
          {invalid ? (
            <BotNote tone="danger">
              {m(msg("Use a listed character, color and accessory, and one to three reactions."))}
            </BotNote>
          ) : null}
          <Button
            compact
            disabled={recipe.trim() === ""}
            label={m(msg("Preview design"))}
            onPress={() => {
              const next = parseBotLook(recipe);
              setInvalid(next === null);
              if (next !== null) choose(next);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

function BotRoleFields(props: {
  readonly draft: BotRoleDraft;
  readonly change: (patch: Partial<BotRoleDraft>) => void;
}) {
  const m = useMessages();
  const { draft, change } = props;
  return (
    <View layout={{ gap: 16 }}>
      <Field label={m(msg("Name"))}>
        <BotTextField
          defaultValue={draft.name}
          maxLength={AGENT_PROFILE_NAME_MAX_LENGTH}
          onChange={(name) => change({ name })}
        />
      </Field>
      <Field label={m(msg("Role"))}>
        <BotTextField
          defaultValue={draft.role}
          maxLength={BOT_ROLE_MAX_CHARS}
          placeholder={m(msg("Reviewer"))}
          onChange={(role) => change({ role })}
        />
      </Field>
      <Field label={m(msg("About"))}>
        <BotTextField
          defaultValue={draft.about}
          maxLength={AGENT_PROFILE_DESCRIPTION_MAX_LENGTH - 40}
          minHeight={72}
          placeholder={m(msg("Looks for edge cases and missing tests."))}
          onChange={(about) => change({ about })}
        />
      </Field>
      <Field label={m(msg("Instructions"))}>
        <BotTextField
          defaultValue={draft.instructions}
          maxLength={AGENT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
          minHeight={128}
          onChange={(instructions) => change({ instructions })}
        />
        <BotNote>
          {m(msg("Threads that already started keep the instructions they began with."))}
        </BotNote>
      </Field>
    </View>
  );
}
