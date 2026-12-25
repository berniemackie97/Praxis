import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import {
  menuActionsFromAppBarItems,
  selectAppBarMenuItem,
} from "../../components/ui/menuActionItems";
import { Sheet } from "../../components/ui/Sheet";
import { SheetCloseContext } from "../../components/ui/SheetOpenContext";
import { cn } from "../../lib/cn";
import { buildModelOptions, serverConfigForCwd } from "../../lib/modelOptions";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles";
import { serverEnvironment } from "../../state/server";
import { OptionMenu } from "../threads/OptionMenu";
import { useRuntimeModeChoices } from "../threads/useRuntimeModeChoices";
import { BotMindButton, BotMindView } from "./BotMind";
import { BotSheetBody } from "./BotSheetBody";
import { BotStage } from "./BotStage";
import { BotStudio } from "./BotStudio";
import { MoreRow } from "./MoreRow";

export interface ChatBot {
  readonly profileId: AgentProfileId;
  readonly name: string;
  readonly plain: boolean;
  readonly projectId: ProjectId | null;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
}

export interface ChatTools {
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly menus: ReadonlyArray<AppBarMenu>;
}

interface ChatSheetProps {
  readonly environmentId: EnvironmentId;
  readonly bot: ChatBot;
  readonly cwd: string | null;
  readonly canOperate: boolean;
  readonly tools: ChatTools | null;
}

export function BotChatSheet(props: ChatSheetProps & { readonly onClose: () => void }) {
  const { environmentId, bot } = props;
  const gt = useGT();
  const [view, setView] = useState<"chat" | "edit" | "mind">("chat");
  const showChat = () => setView("chat");
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  // Undefined once the bot is deleted.
  const profile = agentProfileSummariesOf(live).find((entry) => entry.id === bot.profileId);
  const canEdit = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const known = { environmentId, profileId: bot.profileId, name: bot.name };
  if (view === "mind") {
    return (
      <Sheet title={gt`What ${{ name: bot.name }} knows`} onClose={props.onClose}>
        <BotMindView bot={known} onDone={showChat} />
      </Sheet>
    );
  }
  if (view === "edit" && profile !== undefined) {
    return (
      <Sheet title={gt`Edit ${{ name: profile.name }}`} onClose={props.onClose}>
        <BotStudio profile={profile} environmentId={environmentId} onClose={showChat} />
      </Sheet>
    );
  }
  return (
    <Sheet title={bot.name} onClose={props.onClose}>
      <BotSheetBody
        footer={
          profile !== undefined && canEdit ? (
            <Button
              fullWidth
              label={gt`Edit ${{ name: profile.name }}`}
              onPress={() => setView("edit")}
            />
          ) : null
        }
      >
        <BotStage name={bot.name} look={botAppearance(profile ?? { id: bot.profileId })} />
        {profile?.description ? (
          <Text className="text-center text-sm text-foreground-muted">{profile.description}</Text>
        ) : null}
        <BotMindButton {...known} onPress={() => setView("mind")} />
        {props.canOperate ? <Permissions {...props} /> : null}
        {props.tools === null ? null : <Tools {...props.tools} />}
      </BotSheetBody>
    </Sheet>
  );
}

function Permissions({ environmentId, bot, cwd }: ChatSheetProps) {
  const gt = useGT();
  const m = useMessages();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const { modelSelection } = bot;
  const model =
    buildModelOptions(
      serverConfigForCwd(config, cwd),
      modelSelection,
      undefined,
      bot.projectId,
      true,
    ).find(
      ({ selection }) =>
        selection.instanceId === modelSelection?.instanceId &&
        selection.model === modelSelection.model,
    ) ?? null;
  const { choices, mode } = useRuntimeModeChoices({
    environmentId,
    cwd,
    model,
    managedPolicy: config?.managedPolicy,
    runtimeMode: bot.runtimeMode,
  });
  const current = choices.find((choice) => choice.mode === mode);
  return (
    <View className="overflow-hidden rounded-2xl bg-card">
      <OptionMenu
        isLast
        label={gt`Permissions`}
        value={current === undefined ? undefined : m(current.label)}
        choices={choices.map((choice) => ({
          id: choice.mode,
          label: m(choice.label),
          description: choice.disabledReason ?? m(choice.description),
          disabled: choice.disabledReason !== undefined,
          selected: choice.mode === mode,
          onPress: () => bot.onUpdateRuntimeMode(choice.mode),
        }))}
      />
    </View>
  );
}

function Tools({ actions, menus }: ChatTools) {
  const gt = useGT();
  const closeSheet = use(SheetCloseContext);
  const [open, setOpen] = useState(false);
  if (actions.length + menus.length === 0) return null;
  return (
    <View className="gap-1">
      <MoreRow label={gt`More`} open={open} onToggle={() => setOpen(!open)} />
      {open ? (
        <View className="overflow-hidden rounded-2xl bg-card">
          {actions.map((action, index) => (
            <Pressable
              key={action.accessibilityLabel}
              accessibilityRole="button"
              accessibilityState={{ disabled: Boolean(action.disabled) }}
              disabled={action.disabled}
              className="active:opacity-60"
              onPress={() => closeSheet(action.onPress)}
            >
              <ToolRow
                label={action.accessibilityLabel}
                icon={action.icon}
                disabled={action.disabled}
                last={index === actions.length + menus.length - 1}
              />
            </Pressable>
          ))}
          {menus.map((menu, index) => (
            <Menu
              key={menu.title}
              accessible
              accessibilityRole="button"
              accessibilityLabel={menu.title}
              actions={menuActionsFromAppBarItems(menu.items)}
              onPressAction={({ nativeEvent }) =>
                closeSheet(() => selectAppBarMenuItem(menu.items, nativeEvent.event))
              }
            >
              <ToolRow label={menu.title} icon={menu.icon} last={index === menus.length - 1} />
            </Menu>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ToolRow(props: {
  readonly label: string;
  readonly icon: AppBarAction["icon"];
  readonly disabled?: boolean | undefined;
  readonly last: boolean;
}) {
  return (
    <View
      className={cn(
        "ml-4 min-h-12 flex-row items-center gap-3 py-2 pr-3.5",
        !props.last && "border-b border-border-subtle",
        props.disabled && "opacity-50",
      )}
    >
      <SymbolView
        name={props.icon}
        size={17}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <Text className="shrink text-base text-foreground" numberOfLines={1}>
        {props.label}
      </Text>
    </View>
  );
}
