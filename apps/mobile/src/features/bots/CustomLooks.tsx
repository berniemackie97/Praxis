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
import type { BotReaction } from "@t3tools/contracts/botLooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { BotLookPortrait } from "../../components/BotPicture";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { agentProfileAtoms } from "../../state/agentProfiles";
import { useAtomCommand } from "../../state/use-atom-command";

const WISH_MAX_CHARS = 400;

/** Looks bots and people have added, offered beside the built-in ones. */
export function CustomLooks({
  environmentId,
  look,
  choose,
  change,
}: {
  readonly environmentId: EnvironmentId;
  readonly look: BotLook;
  readonly choose: (look: BotLook, reaction?: BotReaction) => void;
  readonly change: (edit: (look: BotLook) => BotLook) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const library = useAtomValue(agentProfileAtoms.library(environmentId));
  const removable = useAtomValue(agentProfileAtoms.setPartRemoved.permissionAtom(environmentId));
  const setPartRemoved = useAtomCommand(agentProfileAtoms.setPartRemoved);
  const [removed, setRemoved] = useState<{
    readonly part: BotLookPart;
    readonly before: BotLook;
  } | null>(null);
  const isWorn = (part: BotLookPart) => look.custom?.some(({ id }) => id === part.id) === true;

  const setPart = async (part: BotLookPart, gone: boolean) => {
    const before = removed?.before ?? look;
    const result = await setPartRemoved({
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
        <View key={m(label)} className="gap-2">
          <Text className="font-t3-medium text-sm text-foreground">{m(label)}</Text>
          <View className="-m-0.5 flex-row flex-wrap">
            {parts.map((part) => {
              const reaction = botPartReaction(part);
              const worn = isWorn(part);
              return (
                <View key={part.id} className="w-1/3 p-0.5">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: worn }}
                    className={cn(
                      "min-h-14 flex-1 items-center justify-center gap-1 rounded-xl border-2 bg-subtle px-2 py-2 active:opacity-60",
                      worn ? "border-primary" : "border-transparent",
                    )}
                    onPress={() => choose(toggleBotPart(look, part), reaction ?? undefined)}
                  >
                    {reaction === null ? (
                      <BotLookPortrait look={botPartPreview(look, part)} size={48} />
                    ) : null}
                    <Text className="text-xs text-foreground" numberOfLines={1}>
                      {part.name}
                    </Text>
                    {reaction === null ? null : (
                      <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                        {m(BOT_REACTION_LABEL[reaction])}
                      </Text>
                    )}
                  </Pressable>
                  {removable ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Remove ${{ name: part.name }}`}
                      className="absolute top-0.5 right-0.5 size-8 items-center justify-center active:opacity-60"
                      hitSlop={6}
                      onPress={() => void setPart(part, true)}
                    >
                      <SymbolView
                        name="xmark"
                        size={11}
                        tintColorClassName="accent-foreground-muted"
                        type="monochrome"
                      />
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
      ))}
      {removed === null ? null : (
        <View className="flex-row items-center gap-3">
          <Text
            accessibilityLiveRegion="polite"
            className="min-w-0 flex-1 text-sm text-foreground-muted"
          >
            {gt`Removed ${{ name: removed.part.name }}. Bots that wore it no longer do.`}
          </Text>
          <Button
            size="compact"
            tone="text"
            label={gt`Undo`}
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
  const gt = useGT();
  const [wish, setWish] = useState("");
  const question = gt`What should ${{ name }} look like?`;
  return (
    <View className="gap-2 border-b border-border-subtle pb-4">
      <Text className="font-t3-medium text-sm text-foreground">{question}</Text>
      <AppTextInput
        multiline
        accessibilityLabel={question}
        placeholder={gt`A grandma with a red scarf`}
        maxLength={WISH_MAX_CHARS}
        value={wish}
        onChangeText={setWish}
      />
      <View className="flex-row items-center gap-3">
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
          {gt`${{ name }} draws it in a new thread.`}
        </Text>
        <Button
          size="compact"
          disabled={wish.trim() === ""}
          label={gt`Ask ${{ name }}`}
          onPress={() => props.ask(botLookRequest(wish))}
        />
      </View>
    </View>
  );
}
