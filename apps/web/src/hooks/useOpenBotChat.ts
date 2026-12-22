import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AgentProfileSummary, ScopedProjectRef } from "@t3tools/contracts";
import { type AnyRouter, useRouter } from "@tanstack/react-router";

import { isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readThreadShells } from "../state/entities";
import { botChats } from "../state/threads";
import { buildThreadRouteParams } from "../threadRoutes";
import { createNewThreadHandler } from "./useHandleNewThread";

/**
 * `superseded`: the user went elsewhere while the chat was looked up, so nothing opened.
 * `unavailable`: an existing chat could not be ruled out, so no second one was started.
 */
export interface OpenBotChatResult {
  readonly status: "opened" | "superseded" | "unavailable";
}

// Per router, since each window has its own: opening a chat in one must not cancel another's.
const latestOpen = new WeakMap<AnyRouter, symbol>();

/** Opens a bot's one direct chat in a project: its thread, or its draft until the first message. */
export function useOpenBotChat() {
  const router = useRouter();

  return async (
    bot: Pick<AgentProfileSummary, "id">,
    projectRef: ScopedProjectRef,
  ): Promise<OpenBotChatResult> => {
    const startedAt = router.state.location.href;
    const request = Symbol();
    latestOpen.set(router, request);
    const result = await botChats.resolve(
      appAtomRegistry,
      { ...projectRef, profileId: bot.id },
      readThreadShells(),
    );
    if (router.state.location.href !== startedAt || latestOpen.get(router) !== request)
      return { status: "superseded" };
    if (result.status === "unavailable" || result.status === "pending") {
      const state = useComposerDraftStore.getState();
      const draft = Object.entries(state.draftThreadsByThreadKey).find(
        ([id, d]) =>
          d.promotedTo == null &&
          d.environmentId === projectRef.environmentId &&
          d.projectId === projectRef.projectId &&
          isBotChatThreadId(d.threadId) &&
          state.getComposerDraft(DraftId.make(id))?.agentProfileId === bot.id,
      );
      if (!draft) return { status: "unavailable" };
      await router.navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(draft[0]) } });
      return { status: "opened" };
    }
    if (result.status === "found") {
      const threadId = result.threadId;
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(projectRef.environmentId, threadId)),
      });
      return { status: "opened" };
    }
    await createNewThreadHandler(router)(projectRef, {
      bot: {
        profileId: bot.id,
        chat: true,
      },
    });
    return { status: "opened" };
  };
}
