import { isBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import type { AgentProfileId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";

import { appAtomRegistry } from "./atom-registry";
import { createThreadOutboxManager } from "./thread-outbox-manager";
import { flattenQueuedThreadMessages, type QueuedThreadMessage } from "./thread-outbox-model";
import { expoThreadOutboxStorage, flushThreadOutboxWrites } from "./thread-outbox-storage";

export * from "./thread-outbox-model";

export const threadOutboxManager = createThreadOutboxManager({
  registry: appAtomRegistry,
  storage: expoThreadOutboxStorage,
});

/** Drain queued mutations too; optimistic publication precedes the durable file write. */
export async function flushThreadOutbox(): Promise<void> {
  await threadOutboxManager.serialize(async () => {});
  await flushThreadOutboxWrites();
}

export function enqueueThreadOutboxMessage(message: QueuedThreadMessage): Promise<void> {
  return threadOutboxManager.enqueue(message);
}

export function confirmThreadOutboxMessageQueued(message: QueuedThreadMessage): Promise<boolean> {
  return threadOutboxManager.confirmQueued(message);
}

/** Returns false if removed or if expectedRevision differs from threadOutboxRevision; otherwise rewrites the message. */
export function updateThreadOutboxMessage(
  message: QueuedThreadMessage,
  expectedRevision?: number,
): Promise<boolean> {
  return threadOutboxManager.update(message, expectedRevision);
}

/** Changes the message as it is when its turn comes; false when it is gone or `change` returns null. */
export function modifyThreadOutboxMessage(
  messageId: QueuedThreadMessage["messageId"],
  change: (message: QueuedThreadMessage) => QueuedThreadMessage | null,
): Promise<boolean> {
  return threadOutboxManager.modify(messageId, change);
}

export function threadOutboxRevision(messageId: QueuedThreadMessage["messageId"]): number {
  return threadOutboxManager.revisionOf(messageId);
}

/** Finds a queued offline first send for a bot's direct chat so reopening resumes it. */
export function findQueuedBotChatThreadId(identity: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly profileId: AgentProfileId;
}): ThreadId | null {
  const queued = flattenQueuedThreadMessages(
    appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
  );
  let newest: QueuedThreadMessage | null = null;
  for (const message of queued) {
    if (
      message.environmentId !== identity.environmentId ||
      message.creation === undefined ||
      message.creation.projectId !== identity.projectId ||
      message.creation.agentProfileId !== identity.profileId ||
      !isBotChatThreadId(message.threadId)
    ) {
      continue;
    }
    if (
      newest === null ||
      message.createdAt > newest.createdAt ||
      (message.createdAt === newest.createdAt && message.threadId > newest.threadId)
    ) {
      newest = message;
    }
  }
  return newest?.threadId ?? null;
}

// Removal needs draft-state ownership to release files; keep that dependency outside this module.
