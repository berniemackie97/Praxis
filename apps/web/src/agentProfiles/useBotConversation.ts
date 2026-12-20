import { useAtomValue } from "@effect/atom-react";
import { botConversationThread } from "@t3tools/client-runtime/state/bot-conversations";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AgentProfileId, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useEffect } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useQuietThreadShells } from "../state/entities";
import { olderSettledThreads, threadFamilies } from "../state/threads";

export interface BotConversation {
  readonly thread: EnvironmentThreadShell | null;
  /** The server may still hold an older conversation this client does not list. */
  readonly pending: boolean;
  readonly failed: boolean;
}

/**
 * A bot's current conversation, resolved from the loaded thread list first and then, because
 * shells leave out threads settled long ago, from the server by profile id. An idle bot therefore
 * keeps its conversation instead of appearing to forget it.
 */
export function useBotConversation(input: {
  readonly environmentId: EnvironmentId;
  readonly profileId: AgentProfileId;
  readonly projectIds: ReadonlySet<ProjectId> | undefined;
}): BotConversation {
  const threads = useQuietThreadShells();
  const projectIds = input.projectIds;
  const local = botConversationThread({
    profileId: input.profileId,
    threads,
    ...(projectIds === undefined ? {} : { projectIds }),
  });
  const scope = {
    environmentId: input.environmentId,
    projectIds: projectIds === undefined ? null : [...projectIds].sort(),
    agentProfileId: input.profileId,
  };
  // The server page stays requested for this row's life, so resolving it does not unmount it.
  const pages = useAtomValue(olderSettledThreads.pagesAtom(scope, 1));
  const rows = olderSettledThreads.pageRowsAtom(scope, 1);
  const rowsKey = olderSettledThreads.rowsKey(scope, 1);
  const reads = pages.reads.length;
  // Mounting the page merges its rows into the shell, where botConversationThread reads them.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds an older-settled page in the thread family registry until this row unmounts
  useEffect(() => {
    if (reads === 0) return;
    return threadFamilies.mountRows(appAtomRegistry, input.environmentId, rowsKey, rows);
  }, [reads, rowsKey, rows, input.environmentId]);
  const server =
    local === null && reads > 0
      ? botConversationThread({
          profileId: input.profileId,
          threads,
          ...(projectIds === undefined ? {} : { projectIds }),
        })
      : null;
  const thread = local ?? server;
  return {
    thread,
    pending:
      thread === null &&
      local === null &&
      pages.reads.length === 0 &&
      pages.frontier !== null &&
      pages.status !== "failed",
    failed: thread === null && local === null && pages.status === "failed",
  };
}
