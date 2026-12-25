import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";

import { m as mNow } from "../../i18n/messages.ts";
import {
  currentRouteKey,
  openAppLink,
  openNewChatWithDraft,
} from "../../navigation/rootNavigation.ts";
import { waitForComposerDraftsLoaded } from "../../state/composerDrafts.ts";
import {
  beginNewChatWithBot,
  findBotChatDraft,
  reconcileBotChatDraftsWithThread,
  restoreUnsentNewChats,
} from "../../state/newChat.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { knownBotChatThreadId, startThreadOutbox } from "../../state/threadOutbox.ts";
import { botChats, environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { alert } from "../../ui/uikit.ts";

export interface OpenBotChatNavigator {
  readonly openThread: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly title: string;
    readonly subtitle: string;
  }) => void;
  readonly openDraft: () => void;
}

let latestOpen = 0;

function openResolvedThread(
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  threadId: ThreadId,
  navigator?: OpenBotChatNavigator,
): void {
  if (navigator !== undefined) {
    const shell = appAtomRegistry.get(
      environmentThreadShells.threadShellAtom({ environmentId: project.environmentId, threadId }),
    );
    const projectTitle =
      appAtomRegistry
        .get(environmentProjects.projectsAtom)
        .find(
          (entry) =>
            entry.environmentId === project.environmentId && entry.id === project.projectId,
        )?.title ?? "";
    navigator.openThread({
      environmentId: project.environmentId,
      threadId,
      title: shell?.title ?? "",
      subtitle: projectTitle,
    });
  } else {
    openAppLink({
      kind: "thread",
      environmentId: project.environmentId,
      threadId,
    });
  }
}

/** Opens a bot's one direct chat in a project: its thread, or its draft until the first message. */
export async function openBotChat(
  bot: Pick<AgentProfileSummary, "id">,
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  navigator?: OpenBotChatNavigator,
): Promise<void> {
  const request = ++latestOpen;
  const startedOn = currentRouteKey();
  // The user opened another chat or went elsewhere while this one was looked up.
  const superseded = () => request !== latestOpen || currentRouteKey() !== startedOn;
  const identity = { ...project, profileId: bot.id };
  const [outboxLoaded] = await Promise.all([
    startThreadOutbox(),
    restoreUnsentNewChats(),
    waitForComposerDraftsLoaded(),
  ]);
  if (superseded()) return;

  let threadId = knownBotChatThreadId(identity);
  if (threadId === null) {
    const chat = await botChats.resolve(appAtomRegistry, identity);
    if (superseded()) return;
    if (chat.status === "found") threadId = chat.threadId;
    // An unread outbox may hold this chat's first message, so it cannot rule one out either.
    // Then only a draft already here may open.
    else if ((chat.status !== "none" || !outboxLoaded) && findBotChatDraft(identity) === null) {
      alert(
        mNow(msg("Couldn’t open direct chat")),
        mNow(msg("Couldn’t open the direct chat. Try again.")),
      );
      return;
    }
  }
  if (threadId !== null) {
    reconcileBotChatDraftsWithThread(identity, threadId);
    openResolvedThread(project, threadId, navigator);
    return;
  }
  beginNewChatWithBot({ ...project, agentProfileId: bot.id, botChat: true });
  if (navigator !== undefined) navigator.openDraft();
  else openNewChatWithDraft();
}
