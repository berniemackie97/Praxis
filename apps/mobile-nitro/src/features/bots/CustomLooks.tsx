import { useAtomValue } from "@effect/atom-react";
import {
  BOT_REACTION_LABEL,
  type BotLook,
  type BotLookPart,
  botLookRequest,
  botPartGroups,
  botPartPreview,
  botPartReaction,
  restoreBotPart,
  toggleBotPart,
} from "@t3tools/client-runtime/state/bot-appearance";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { BotLookPortrait } from "../../ui/BotPortrait.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { BotNote, BotTextField } from "./BotPage.tsx";

const WISH_MAX_CHARS = 400;

/** Looks bots and people have added, offered beside the built-in ones. */
export function CustomLooks(props: {
  readonly environmentId: EnvironmentId;
  readonly look: BotLook;
  readonly choose: (look: BotLook, reaction?: BotReaction) => void;
  readonly change: (edit: (look: BotLook) => BotLook) => void;
}) {
  const { environmentId, look, choose, change } = props;
  const theme = useTheme();
  const m = useMessages();
  const library = useAtomValue(agentProfileAtoms.library(environmentId));
  const removable = useAtomValue(agentProfileAtoms.setPartRemoved.permissionAtom(environmentId));
  const [removed, setRemoved] = useState<{
    readonly part: BotLookPart;
    readonly before: BotLook;
  } | null>(null);
  const isWorn = (part: BotLookPart) => look.custom?.some(({ id }) => id === part.id) === true;

  const setPart = async (part: BotLookPart, gone: boolean) => {
    const before = removed?.before ?? look;
    const result = await runAtomCommand(appAtomRegistry, agentProfileAtoms.setPartRemoved, {
      environmentId,
      input: { partId: part.id, removed: gone },
    });
    if (result._tag === "Failure") return;
    setRemoved(gone ? { part, before: look } : null);
    if (!gone) change((latest) => restoreBotPart(latest, before, part));
    else if (isWorn(part)) change((latest) => toggleBotPart(latest, part));
  };

  return (
    <>
      {botPartGroups(library, look).map(({ label, parts }) => (
        <View key={m(label)} layout={{ gap: 8 }}>
          <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
            {m(label)}
          </Text>
          <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {parts.map((part) => {
              const reaction = botPartReaction(part);
              return (
                <View key={part.id} layout={{ width: 104 }}>
                  <Pressable
                    onPress={() => choose(toggleBotPart(look, part), reaction ?? undefined)}
                    layout={{
                      minHeight: 56,
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                      paddingLeft: 8,
                      paddingRight: 8,
                      paddingTop: 8,
                      paddingBottom: 8,
                      borderWidth: 2,
                    }}
                    style={{
                      background: theme.subtle,
                      cornerRadius: 12,
                      borderColor: isWorn(part) ? theme.primary : "transparent",
                    }}
                  >
                    {reaction === null ? (
                      <BotLookPortrait look={botPartPreview(look, part)} size={48} />
                    ) : null}
                    <Text fontSize={12} color={theme.foreground} numberOfLines={1}>
                      {part.name}
                    </Text>
                    {reaction === null ? null : (
                      <Text fontSize={11} color={theme.muted} numberOfLines={1}>
                        {m(BOT_REACTION_LABEL[reaction])}
                      </Text>
                    )}
                  </Pressable>
                  {removable ? (
                    <Pressable
                      onPress={() => void setPart(part, true)}
                      layout={{
                        position: "absolute",
                        top: 0,
                        right: 0,
                        width: 36,
                        height: 36,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="xmark" size={11} color={theme.muted} />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      ))}
      {removed === null ? null : (
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text fontSize={14} color={theme.muted} numberOfLines={0} layout={{ flex: 1 }}>
            {m(msg`Removed ${{ name: removed.part.name }}. Bots that wore it no longer do.`)}
          </Text>
          <Button
            compact
            tone="text"
            label={m(msg("Undo"))}
            onPress={() => void setPart(removed.part, false)}
          />
        </View>
      )}
    </>
  );
}

/** Asks a bot, in the person's own words, to change how it looks. */
export function DesignRequest(props: {
  readonly name: string;
  readonly ask: (prompt: string) => void;
}) {
  const { name } = props;
  const theme = useTheme();
  const m = useMessages();
  const [wish, setWish] = useState("");
  return (
    <View layout={{ gap: 8 }}>
      <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
        {m(msg`What should ${{ name }} look like?`)}
      </Text>
      <BotTextField
        defaultValue=""
        placeholder={m(msg("A grandma with a red scarf"))}
        maxLength={WISH_MAX_CHARS}
        minHeight={64}
        onChange={setWish}
      />
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View layout={{ flex: 1 }}>
          <BotNote>{m(msg`${{ name }} draws it in a new thread.`)}</BotNote>
        </View>
        <Button
          compact
          disabled={wish.trim() === ""}
          label={m(msg`Ask ${{ name }}`)}
          onPress={() => props.ask(botLookRequest(wish))}
        />
      </View>
    </View>
  );
}
