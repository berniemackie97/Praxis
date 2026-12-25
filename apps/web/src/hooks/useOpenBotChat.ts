import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import type { AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { botChats } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { createNewThreadHandler } from "./useHandleNewThread";

// Per router, since each window has its own: opening a chat in one must not cancel another's.
const latestOpen = new WeakMap<AnyRouter, symbol>();

/** Opens a bot's one direct chat in a project: its thread, or its draft until the first message. */
export function useOpenBotChat() {
  const router = useRouter();
  const gt = useGT();

  return async (bot: Pick<AgentProfileSummary, "id">, projectRef: ScopedProjectRef) => {
    const startedAt = router.state.location.href;
    const request = Symbol();
    latestOpen.set(router, request);
    const chat = await botChats.resolve(appAtomRegistry, { ...projectRef, profileId: bot.id });
    // The user went elsewhere while the chat was looked up.
    if (router.state.location.href !== startedAt || latestOpen.get(router) !== request) return;
    if (chat.status === "found") {
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(projectRef.environmentId, chat.threadId)),
      });
      return;
    }
    if (chat.status === "none") {
      await createNewThreadHandler(router)(projectRef, { bot: { profileId: bot.id, chat: true } });
      return;
    }
    // An existing chat could not be ruled out, so only a draft already here may open.
    const state = useComposerDraftStore.getState();
    const draft = Object.entries(state.draftThreadsByThreadKey).find(
      ([id, entry]) =>
        entry.promotedTo == null &&
        entry.environmentId === projectRef.environmentId &&
        entry.projectId === projectRef.projectId &&
        isBotChatThreadId(entry.threadId) &&
        state.getComposerDraft(DraftId.make(id))?.agentProfileId === bot.id,
    );
    if (draft === undefined) {
      toastManager.add({ type: "error", title: gt`Couldn’t open the direct chat. Try again.` });
      return;
    }
    await router.navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(draft[0]) } });
  };
}
