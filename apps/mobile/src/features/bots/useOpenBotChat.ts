import { botChatThread } from "@t3tools/client-runtime/state/bot-chats";
import type { AgentProfileSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { findQueuedBotChatThreadId, threadOutboxManager } from "../../state/thread-outbox";
import { botChats, environmentThreadShells } from "../../state/threads";
import {
  createNewTaskDraft,
  findBotChatDraftKey,
  reconcileBotChatDraftsWithThread,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

export interface OpenBotChatResult {
  readonly status: "opened" | "superseded" | "unavailable";
}

let latestOpen = 0;
function nextRequest() {
  return ++latestOpen;
}

const routeOnScreen = () =>
  rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;

/**
 * Opens a bot's one stable direct chat in a project: reuses its existing chat thread (checking
 * older settled threads when needed) or queued offline first send, reconciles any matching unsent
 * local draft without losing typed content, and resumes an existing local draft even offline.
 */
export function useOpenBotChat() {
  const selectDetail = useSelectWorkspaceDetail();
  const gt = useGT();
  return async (
    bot: Pick<AgentProfileSummary, "id">,
    project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  ): Promise<OpenBotChatResult> => {
    const request = nextRequest();
    const startedOn = routeOnScreen();
    const superseded = () => {
      const current = routeOnScreen();
      return (
        request !== latestOpen ||
        current?.key !== startedOn?.key ||
        current?.params !== startedOn?.params
      );
    };
    const identity = { ...project, profileId: bot.id };
    // Ensure cold-start drafts and persisted outbox sends are in memory before checking or creating.
    const [outboxLoaded] = await Promise.all([
      threadOutboxManager.load(),
      waitForComposerDraftsLoaded(),
    ]);
    if (superseded()) return { status: "superseded" };

    const loadedThreads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
    const liveChat = botChatThread({ ...identity, threads: loadedThreads });
    if (liveChat === null) {
      const queuedThreadId = findQueuedBotChatThreadId(identity);
      if (queuedThreadId !== null) {
        reconcileBotChatDraftsWithThread(identity, queuedThreadId);
        selectDetail({
          name: "Thread",
          params: {
            environmentId: String(project.environmentId),
            threadId: String(queuedThreadId),
          },
        });
        return { status: "opened" };
      }
    }

    const lookup = await botChats.resolve(appAtomRegistry, identity, loadedThreads);
    if (superseded()) return { status: "superseded" };
    if (lookup.status === "found") {
      const threadId = lookup.threadId;
      reconcileBotChatDraftsWithThread(identity, threadId);
      selectDetail({
        name: "Thread",
        params: {
          environmentId: String(project.environmentId),
          threadId: String(threadId),
        },
      });
      return { status: "opened" };
    }

    const existingDraftKey = findBotChatDraftKey(identity);
    // An unread outbox may hold this chat's first message, so it cannot rule one out either.
    if (lookup.status !== "none" || !outboxLoaded) {
      // Offline: resume an already-existing local bot-chat draft, but never speculate a new one.
      if (existingDraftKey !== null) {
        selectDetail({
          name: "Thread",
          params: {
            draft: {
              draftId: existingDraftKey,
              environmentId: String(project.environmentId),
              projectId: String(project.projectId),
            },
          },
        });
        return { status: "opened" };
      }
      Dialog.alert(gt`Couldn’t open direct chat`, gt`Couldn’t open the direct chat. Try again.`);
      return { status: "unavailable" };
    }

    const draftKey = existingDraftKey ?? createNewTaskDraft(project);
    if (existingDraftKey === null) {
      updateComposerDraftSettings(draftKey, {
        agentProfileId: bot.id,
        botChat: true,
      });
    }
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          draftId: draftKey,
          environmentId: String(project.environmentId),
          projectId: String(project.projectId),
        },
      },
    });
    return { status: "opened" };
  };
}
