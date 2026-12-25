import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import { botAppearance } from "@t3tools/client-runtime/state/bot-appearance";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { agentProfileAtoms, agentProfilesUpdateCommand } from "../../state/agentProfiles.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { setComposerRuntimeMode } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { MenuOverlay } from "../../ui/MenuButton.tsx";
import type { HeaderMenu, MenuItem } from "../../ui/NavigationBar.tsx";
import { useTheme } from "../../ui/theme.ts";
import { runtimeModesFor, useThreadPicks } from "../modelPicker/ModelPicker.tsx";
import { BotPage } from "./BotPage.tsx";
import { BotMindButton } from "./BotMind.tsx";
import { BotStage } from "./BotStage.tsx";
import { MoreRow } from "./MoreRow.tsx";

export interface ChatBot {
  readonly profileId: AgentProfileId;
  readonly name: string;
  readonly tools: {
    readonly actions: ReadonlyArray<MenuItem>;
    readonly menus: ReadonlyArray<HeaderMenu>;
  } | null;
}

export function BotChatPage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly bot: ChatBot;
  readonly onEdit: () => void;
  readonly onMind: () => void;
  readonly onLeave: (then: () => void) => void;
}) {
  const { bot, threadRef } = props;
  const { environmentId } = threadRef;
  const theme = useTheme();
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(environmentId));
  // Undefined once the bot is deleted.
  const profile = agentProfileSummariesOf(live).find((entry) => entry.id === bot.profileId);
  const canEdit = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  return (
    <BotPage
      footer={
        profile !== undefined && canEdit ? (
          <Button fullWidth label={m(msg`Edit ${{ name: profile.name }}`)} onPress={props.onEdit} />
        ) : null
      }
    >
      <BotStage key="stage" look={botAppearance(profile ?? { id: bot.profileId })} />
      {profile?.description ? (
        <Text key="about" fontSize={14} color={theme.muted} textAlign="center" numberOfLines={0}>
          {profile.description}
        </Text>
      ) : null}
      <BotMindButton
        key="mind"
        environmentId={environmentId}
        profileId={bot.profileId}
        name={bot.name}
        onPress={props.onMind}
      />
      {canOperate ? <Permissions key="permissions" threadRef={threadRef} /> : null}
      {bot.tools === null ? null : <Tools key="tools" tools={bot.tools} onLeave={props.onLeave} />}
    </BotPage>
  );
}

function Permissions({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const theme = useTheme();
  const m = useMessages();
  const { config, current, runtimeMode } = useThreadPicks(threadRef);
  const modes = runtimeModesFor(current, config?.managedPolicy, runtimeMode);
  const chosen = modes.find((choice) => choice.mode === runtimeMode);
  return (
    <GroupedSection>
      <View>
        <GroupedRow
          title={m(msg("Permissions"))}
          {...(chosen === undefined ? {} : { detail: m(chosen.label) })}
          accessory={<Icon name="chevron.up.chevron.down" size={12} color={theme.muted} />}
        />
        <MenuOverlay
          accessibilityTitle={m(msg("Permissions"))}
          items={modes.map((choice) => ({
            id: choice.mode,
            title: m(choice.label),
            group: "",
            on: choice.mode === runtimeMode,
          }))}
          onSelect={(id) => {
            const picked = modes.find((choice) => choice.mode === id);
            if (picked !== undefined) setComposerRuntimeMode(threadRef, picked.mode);
          }}
        />
      </View>
    </GroupedSection>
  );
}

function Tools(props: {
  readonly tools: NonNullable<ChatBot["tools"]>;
  readonly onLeave: (then: () => void) => void;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { actions, menus } = props.tools;
  const filled = menus.filter((menu) => menu.items.length > 0);
  if (actions.length + filled.length === 0) return null;
  return (
    <View layout={{ gap: 4 }}>
      <MoreRow label={m(msg("More"))} open={open} onToggle={() => setOpen(!open)} />
      {open ? (
        <GroupedSection>
          {actions.map((action) => (
            <GroupedRow
              key={action.id}
              icon={action.icon}
              title={action.title}
              onPress={() => props.onLeave(action.onPress)}
            />
          ))}
          {filled.map((menu) => (
            <View key={menu.id}>
              <GroupedRow icon={menu.icon} title={menu.title} chevron />
              <MenuOverlay
                accessibilityTitle={menu.title}
                items={menu.items.map((item) => ({
                  id: item.id,
                  title: item.title,
                  systemImage: item.icon,
                  group: "",
                  on: item.selected === true,
                  destructive: item.destructive === true,
                  disabled: item.disabled === true,
                  ...(item.subtitle === undefined ? {} : { subtitle: item.subtitle }),
                }))}
                onSelect={(id) => {
                  const item = menu.items.find((entry) => entry.id === id);
                  if (item !== undefined) props.onLeave(item.onPress);
                }}
              />
            </View>
          ))}
        </GroupedSection>
      ) : null}
    </View>
  );
}
