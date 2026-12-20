import { useAtomValue } from "@effect/atom-react";
import { agentProfileSummariesOf } from "@t3tools/client-runtime/state/agent-profiles";
import {
  botActivity,
  botConversationScope,
  botConversationThread,
  botRowMeta,
  frontDeskBot,
  sidebarBots,
} from "@t3tools/client-runtime/state/bot-conversations";
import type { AgentProfileSummary, EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { useEffect } from "react";

import { useMessages } from "../../i18n/messages.ts";
import { selectSplitDetail } from "../../navigation/splitView.logic.ts";
import { useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes, SettingsRoutes } from "../../routes.ts";
import { agentProfileAtoms } from "../../state/agentProfiles.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  environmentThreadShells,
  olderSettledThreads,
  threadFamilies,
} from "../../state/threads.ts";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Note, SettingsPage } from "./controls.tsx";
import { useSettingsScopeFilter } from "./EnvironmentPicker.tsx";

/**
 * One bot's latest conversation, from the loaded thread list and then from the server by profile
 * id: shells leave out threads settled long ago, and an idle bot should keep its conversation.
 */
function useBotConversation(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileSummary["id"];
}): ReturnType<typeof botConversationThread> {
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const local = botConversationThread({ profileId: input.profileId, threads });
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
  readonly onOpenThread: (thread: NonNullable<ReturnType<typeof botConversationThread>>) => void;
}) {
  const m = useMessages();
  const thread = useBotConversation({
    environmentId: props.environmentId,
    profileId: props.bot.id,
  });
  const meta = botRowMeta({ profile: props.bot, profiles: props.profiles, thread });
  const activity = botActivity(thread);
  const subtitle =
    props.lead?.id === props.bot.id
      ? m(msg("Front desk"))
      : activity === "working"
        ? m(msg("Working"))
        : activity === "needs"
          ? m(msg("Needs you"))
          : thread === null
            ? m(msg("No conversation loaded"))
            : (meta.lastMessage?.text ?? meta.title ?? m(msg("Conversation")));
  return (
    <GroupedRow
      icon="robot"
      title={props.bot.name}
      subtitle={subtitle}
      {...(meta.helperCount === 0
        ? {}
        : { detail: m(msg`${{ count: meta.helperCount }} helpers`) })}
      chevron={thread !== null}
      disabled={thread === null}
      {...(thread === null ? {} : { onPress: () => props.onOpenThread(thread) })}
    />
  );
}

function BotRows(props: {
  readonly environmentId: EnvironmentId;
  readonly onOpenThread: (thread: NonNullable<ReturnType<typeof botConversationThread>>) => void;
}) {
  const m = useMessages();
  const live = useAtomValue(agentProfileAtoms.profiles(props.environmentId));
  const profiles = agentProfileSummariesOf(live).filter((profile) => profile.archivedAt == null);
  const lead = frontDeskBot(profiles);
  const bots = sidebarBots(profiles);
  if (bots.length === 0) {
    return <GroupedRow title={m(msg("No bots"))} disabled />;
  }
  return bots.map((bot) => (
    <BotRow
      key={bot.id}
      environmentId={props.environmentId}
      bot={bot}
      profiles={profiles}
      lead={lead}
      onOpenThread={props.onOpenThread}
    />
  ));
}

/**
 * The bots of each connected environment: who they are, whether they are the Front desk, and a
 * tap into their latest conversation. The list updates live from the server's profile stream.
 */
export function BotsScreen() {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes & DetailRoutes>>();
  const role = useSplitRole();
  const { selectedTargets } = useSettingsScopeFilter();

  return (
    <SettingsPage>
      {selectedTargets.map((target) => (
        <GroupedSection key={target.environmentId} title={target.label}>
          <BotRows
            environmentId={target.environmentId}
            onOpenThread={(thread) =>
              selectSplitDetail(navigation, role, "Thread", {
                environmentId: thread.environmentId,
                threadId: thread.id,
                title: thread.title,
                subtitle: "",
              })
            }
          />
        </GroupedSection>
      ))}
      <Note>
        {m(
          msg(
            "A bot's conversation opens here. Starting a new bot conversation from mobile is not built yet.",
          ),
        )}
      </Note>
    </SettingsPage>
  );
}
