import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botConversationScope,
  botConversationThread,
} from "@t3tools/client-runtime/state/bot-conversations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { type AgentProfileSummary, type EnvironmentId, ProjectId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { useEffect } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { selectSplitDetail } from "../../navigation/splitView.logic.ts";
import { useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes, SettingsRoutes } from "../../routes.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { beginNewChatWithBot } from "../../state/newChat.ts";
import { readPreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  olderSettledThreads,
  threadFamilies,
} from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { SettingsPage } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";
import {
  botRowPresentation,
  botRowPressAction,
  visibleEnvironmentBots,
} from "./botsScreen.logic.ts";

/**
 * One bot's latest conversation, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
}): EnvironmentThreadShell | null {
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const local = botConversationThread({
    environmentId: input.environmentId,
    profileId: input.profileId,
    threads,
  });
  const scope = botConversationScope({
    environmentId: input.environmentId,
    profileId: input.profileId,
  });
  const pages = useAtomValue(olderSettledThreads.pagesAtom(scope, 1));
  const rows = olderSettledThreads.pageRowsAtom(scope, 1);
  const rowsKey = olderSettledThreads.rowsKey(scope, 1);
  const reads = pages.reads.length;
  // Mounting the page merges its rows into the thread family registry until this row unmounts.
  useEffect(() => {
    if (reads === 0) return;
    return threadFamilies.mountRows(appAtomRegistry, input.environmentId, rowsKey, rows);
  }, [reads, rowsKey, rows, input.environmentId]);
  return local;
}

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: AgentProfileSummary;
  readonly profiles: ReadonlyArray<AgentProfileSummary>;
  readonly lead: AgentProfileSummary | null;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const m = useMessages();
  const thread = useBotConversation({
    environmentId: props.environmentId,
    profileId: props.bot.id,
  });
  const { subtitle, detail } = botRowPresentation(
    { bot: props.bot, profiles: props.profiles, lead: props.lead, thread },
    m,
  );
  return (
    <GroupedRow
      icon="robot"
      title={props.bot.name}
      subtitle={subtitle}
      {...(detail === undefined ? {} : { detail })}
      chevron
      onPress={() => props.onPressBot(props.bot, thread)}
    />
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly onPressBot: (bot: AgentProfileSummary, thread: EnvironmentThreadShell | null) => void;
}) {
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const { active, lead, bots } = visibleEnvironmentBots(agentProfileSummariesOf(live));
  if (bots.length === 0) {
    return <GroupedRow title={m(msg("No bots"))} disabled />;
  }
  return bots.map((bot) => (
    <BotRow
      key={bot.id}
      environmentId={props.environmentId}
      bot={bot}
      profiles={active}
      lead={lead}
      onPressBot={props.onPressBot}
    />
  ));
}

/**
 * The bots of each connected environment: who they are, whether they are the Front desk, and a
 * tap into their latest conversation (or a new conversation when none is loaded). The list updates
 * live from the server's profile stream.
 */
export function BotsScreen() {
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes & DetailRoutes>>();
  const role = useSplitRole();
  const { selectedTargets } = useSettingsScopeFilter();

  const openBot = (
    environmentId: EnvironmentId,
    bot: AgentProfileSummary,
    thread: EnvironmentThreadShell | null,
  ) => {
    const last = readPreferences().lastThreadProject;
    const preferredProjectId =
      last?.environmentId === environmentId ? ProjectId.make(last.projectId) : null;
    const action = botRowPressAction({
      environmentId,
      bot,
      thread,
      projects: appAtomRegistry.get(environmentProjects.projectsAtom),
      threads: appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
      preferredProjectId,
      scratchWorkspaceRoot: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))
        ?.scratchWorkspaceRoot,
    });
    if (action.kind === "open-thread") {
      selectSplitDetail(navigation, role, "Thread", {
        environmentId: action.thread.environmentId,
        threadId: action.thread.id,
        title: action.thread.title,
        subtitle: "",
      });
      return;
    }
    beginNewChatWithBot({
      environmentId: action.environmentId,
      projectId: action.projectId,
      agentProfileId: action.agentProfileId,
      modelPreference: action.modelPreference,
    });
    selectSplitDetail(navigation, role, "NewChat", undefined);
  };

  return (
    <SettingsPage>
      {selectedTargets.map((target) => (
        <GroupedSection key={target.environmentId} title={target.label}>
          <BotRows
            environmentId={target.environmentId}
            onPressBot={(bot, thread) => openBot(target.environmentId, bot, thread)}
          />
        </GroupedSection>
      ))}
    </SettingsPage>
  );
}
