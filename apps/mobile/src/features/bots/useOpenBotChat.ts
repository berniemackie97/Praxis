import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadOutboxManager } from "../../state/thread-outbox";
import { botChats, knownBotChatThreadId } from "../../state/threads";
import {
  createNewTaskDraft,
  findBotChatDraftKey,
  reconcileBotChatDraftsWithThread,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

let latestOpen = 0;
function nextRequest() {
  return ++latestOpen;
}

const routeOnScreen = () =>
  rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;

/** Opens a bot's one direct chat in a project: its thread, or its draft until the first message. */
export function useOpenBotChat() {
  const selectDetail = useSelectWorkspaceDetail();
  const gt = useGT();
  return async (
    bot: Pick<AgentProfileSummary, "id">,
    project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  ): Promise<void> => {
    const request = nextRequest();
    const startedOn = routeOnScreen();
    // The user opened another chat or went elsewhere while this one was looked up.
    const superseded = () => {
      const current = routeOnScreen();
      return (
        request !== latestOpen ||
        current?.key !== startedOn?.key ||
        current?.params !== startedOn?.params
      );
    };
    const identity = { ...project, profileId: bot.id };
    const [outboxLoaded] = await Promise.all([
      threadOutboxManager.load(),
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
      else if (
        (chat.status !== "none" || !outboxLoaded) &&
        findBotChatDraftKey(identity) === null
      ) {
        Dialog.alert(gt`Couldn’t open direct chat`, gt`Couldn’t open the direct chat. Try again.`);
        return;
      }
    }

    const environmentId = String(project.environmentId);
    if (threadId !== null) {
      reconcileBotChatDraftsWithThread(identity, threadId);
      selectDetail({ name: "Thread", params: { environmentId, threadId: String(threadId) } });
      return;
    }
    let draftId = findBotChatDraftKey(identity);
    if (draftId === null) {
      draftId = createNewTaskDraft(project);
      updateComposerDraftSettings(draftId, { agentProfileId: bot.id, botChat: true });
    }
    selectDetail({
      name: "Thread",
      params: { draft: { draftId, environmentId, projectId: String(project.projectId) } },
    });
  };
}
