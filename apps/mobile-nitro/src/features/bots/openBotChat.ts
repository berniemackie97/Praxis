import { botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import type { AgentProfileSummary, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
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
import { findQueuedBotChatThreadId, startThreadOutbox } from "../../state/threadOutbox.ts";
import { botChats, environmentProjects, environmentThreadShells } from "../../state/threads.ts";
import { alert } from "../../ui/uikit.ts";

export interface OpenBotChatResult {
  readonly status: "opened" | "superseded" | "unavailable";
}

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

/**
 * Opens a bot's one stable direct chat in a project: reuses its existing chat thread (checking
 * older settled threads when needed) or queued offline first send, reconciles any matching unsent
 * local draft without losing typed content, and resumes an existing local draft even offline.
 */
export async function openBotChat(
  bot: Pick<AgentProfileSummary, "id">,
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  navigator?: OpenBotChatNavigator,
): Promise<OpenBotChatResult> {
  const request = ++latestOpen;
  const startedOn = currentRouteKey();
  const superseded = () => request !== latestOpen || currentRouteKey() !== startedOn;
  const identity = { ...project, profileId: bot.id };
  // Ensure cold-start drafts, cached new-chat picks, and persisted outbox sends are loaded first.
  const [outboxLoaded] = await Promise.all([
    startThreadOutbox(),
    restoreUnsentNewChats(),
    waitForComposerDraftsLoaded(),
  ]);
  if (superseded()) return { status: "superseded" };

  const loadedThreads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
  const liveChat = botChatThread({ ...identity, threads: loadedThreads });
  if (liveChat === null) {
    const queuedThreadId = findQueuedBotChatThreadId(identity);
    if (queuedThreadId !== null) {
      reconcileBotChatDraftsWithThread(identity, queuedThreadId);
      openResolvedThread(project, queuedThreadId, navigator);
      return { status: "opened" };
    }
  }

  const lookup = await botChats.resolve(appAtomRegistry, identity, loadedThreads);
  if (superseded()) return { status: "superseded" };
  if (lookup.status === "found") {
    reconcileBotChatDraftsWithThread(identity, lookup.threadId);
    openResolvedThread(project, lookup.threadId, navigator);
    return { status: "opened" };
  }

  // An unread outbox may hold this chat's first message, so it cannot rule one out either.
  if (lookup.status !== "none" || !outboxLoaded) {
    // Offline: resume an already-existing local bot-chat draft, but never speculate a new one.
    const existingDraft = findBotChatDraft(identity);
    if (existingDraft !== null) {
      beginNewChatWithBot({
        environmentId: project.environmentId,
        projectId: project.projectId,
        agentProfileId: bot.id,
        botChat: true,
      });
      if (navigator !== undefined) navigator.openDraft();
      else openNewChatWithDraft();
      return { status: "opened" };
    }
    alert(
      mNow(msg("Couldn’t open direct chat")),
      mNow(msg("Couldn’t open the direct chat. Try again.")),
    );
    return { status: "unavailable" };
  }

  beginNewChatWithBot({
    environmentId: project.environmentId,
    projectId: project.projectId,
    agentProfileId: bot.id,
    botChat: true,
  });
  if (navigator !== undefined) {
    navigator.openDraft();
  } else {
    openNewChatWithDraft();
  }
  return { status: "opened" };
}
