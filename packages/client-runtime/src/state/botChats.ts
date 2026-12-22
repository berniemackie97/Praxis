import {
  type AgentProfileId,
  type EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentShellState } from "./environmentShells.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { OlderSettledPages, OlderSettledScope } from "./olderSettledThreads.ts";

const BOT_CHAT_THREAD_ID_PREFIX = "bot-chat-";

/** One direct chat per bot, project and environment. */
export interface BotChatIdentity {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly profileId: AgentProfileId;
}

/**
 * The id a direct chat's thread is created with. The mark, with the bot and project the thread
 * itself records, is what tells the chat from the bot's other threads. The rest is random because
 * a deleted thread keeps its id reserved, so an id derived from the bot could not be used again.
 */
export function newBotChatThreadId(uniqueId: string): ThreadId {
  return ThreadId.make(`${BOT_CHAT_THREAD_ID_PREFIX}${uniqueId}`);
}

export function isBotChatThreadId(threadId: ThreadId): boolean {
  return threadId.startsWith(BOT_CHAT_THREAD_ID_PREFIX);
}

function isBotChat(
  thread: OrchestrationV2ThreadShell,
  identity: Pick<BotChatIdentity, "projectId" | "profileId">,
): boolean {
  return (
    isBotChatThreadId(thread.id) &&
    thread.agentProfile?.profileId === identity.profileId &&
    thread.projectId === identity.projectId &&
    thread.createdBy === "user" &&
    isListedThreadLineage(thread.lineage) &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    thread.handoff?.state !== "departed"
  );
}

/** Picks the newest chat, so two clients that each started one at once settle on the same one. */
function newestBotChat<T>(
  threads: ReadonlyArray<T>,
  shellOf: (thread: T) => OrchestrationV2ThreadShell,
  identity: Pick<BotChatIdentity, "projectId" | "profileId">,
): T | null {
  let newest: T | null = null;
  for (const thread of threads) {
    const shell = shellOf(thread);
    if (!isBotChat(shell, identity)) continue;
    if (newest !== null) {
      const other = shellOf(newest);
      const difference =
        DateTime.toEpochMillis(shell.createdAt) - DateTime.toEpochMillis(other.createdAt);
      if (difference < 0 || (difference === 0 && shell.id <= other.id)) continue;
    }
    newest = thread;
  }
  return newest;
}

/** The bot's direct chat among loaded threads, never another thread the bot runs in. */
export function botChatThread(
  input: BotChatIdentity & { readonly threads: ReadonlyArray<EnvironmentThreadShell> },
): EnvironmentThreadShell | null {
  return newestBotChat(
    input.threads.filter((thread) => thread.environmentId === input.environmentId),
    (thread) => thread.source,
    input,
  );
}

/** Index once for a roster rather than scanning every loaded thread per portrait. */
export function botChatIndex(
  threads: readonly EnvironmentThreadShell[],
  environmentId: EnvironmentId,
) {
  const byBot = new Map<AgentProfileId, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const id = thread.source.agentProfile?.profileId;
    if (!id || thread.environmentId !== environmentId || !isBotChatThreadId(thread.id)) continue;
    const list = byBot.get(id) ?? [];
    list.push(thread);
    byBot.set(id, list);
  }
  return (profileId: AgentProfileId, projectId: ProjectId) =>
    newestBotChat(byBot.get(profileId) ?? [], (thread) => thread.source, { profileId, projectId });
}

/** The direct chat whose first message still waits in a device's outbox. */
export function queuedBotChatThreadId(
  identity: BotChatIdentity,
  queued: Iterable<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly agentProfileId?: AgentProfileId | undefined;
    readonly threadId: ThreadId;
    readonly createdAt: string;
  }>,
): ThreadId | null {
  let newest: { readonly threadId: ThreadId; readonly createdAt: string } | null = null;
  for (const message of queued) {
    if (
      message.environmentId !== identity.environmentId ||
      message.projectId !== identity.projectId ||
      message.agentProfileId !== identity.profileId ||
      !isBotChatThreadId(message.threadId)
    )
      continue;
    if (
      newest === null ||
      message.createdAt > newest.createdAt ||
      (message.createdAt === newest.createdAt && message.threadId > newest.threadId)
    )
      newest = message;
  }
  return newest?.threadId ?? null;
}

type SettledBotChatLookup =
  | { readonly status: "found"; readonly threadId: ThreadId }
  | { readonly status: "unavailable"; readonly failedPage?: number }
  | { readonly status: "none" };
export type BotChatLookup = SettledBotChatLookup | { readonly status: "pending" };

/** Finds a bot's direct chat, reading the settled threads the shell leaves out when it must. */
export function createBotChatAtoms<E>(
  shellStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentShellState, E>>,
  threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>,
  olderSettledPagesAtom: (scope: OlderSettledScope, pages: number) => Atom.Atom<OlderSettledPages>,
  retryPages: (
    registry: AtomRegistry.AtomRegistry,
    scope: OlderSettledScope,
    count: number,
  ) => void,
) {
  const lookupAtom = Atom.family((key: string) => {
    const [environmentId, projectId, profileId] = JSON.parse(key) as [
      EnvironmentId,
      ProjectId,
      AgentProfileId,
    ];
    const identity = { environmentId, projectId, profileId };
    const scope = { environmentId, projectIds: [projectId], agentProfileId: profileId };
    return Atom.make((get): BotChatLookup => {
      const loaded = botChatThread({ ...identity, threads: get(threadShellsAtom) });
      if (loaded !== null) return { status: "found", threadId: loaded.id };
      const state = AsyncResult.getOrElse(get(shellStateAtom(environmentId)), () => null);
      // Generation 0 is a cached shell, which cannot show that no chat exists.
      if (state === null || Option.isNone(state.snapshot) || state.generation === 0)
        return { status: "pending" };
      for (let count = 1; ; count += 1) {
        const pages = get(olderSettledPagesAtom(scope, count));
        const settled = newestBotChat(
          (pages.reads[count - 1]?.threads ?? []).filter(
            (thread) => !state.removedAt.has(thread.id),
          ),
          (thread) => thread,
          identity,
        );
        if (settled !== null) return { status: "found", threadId: settled.id };
        if (pages.status === "pending") return { status: "pending" };
        if (pages.status === "failed") return { status: "unavailable", failedPage: count };
        // Offline, the shell can miss a chat another device has started since.
        if (pages.frontier === null)
          return { status: state.status === "live" ? "none" : "pending" };
      }
    }).pipe(Atom.withLabel(`environment-bot-chat:${key}`));
  });

  const lookup = (identity: BotChatIdentity) =>
    lookupAtom(JSON.stringify([identity.environmentId, identity.projectId, identity.profileId]));
  return {
    lookupAtom: lookup,
    async resolve(
      registry: AtomRegistry.AtomRegistry,
      identity: BotChatIdentity,
    ): Promise<SettledBotChatLookup> {
      const atom = lookup(identity);
      let current = registry.get(atom);
      if (current.status === "unavailable" && current.failedPage !== undefined) {
        retryPages(
          registry,
          {
            environmentId: identity.environmentId,
            projectIds: [identity.projectId],
            agentProfileId: identity.profileId,
          },
          current.failedPage,
        );
        current = registry.get(atom);
      }
      if (current.status !== "pending") return current;
      return Effect.runPromise(
        AtomRegistry.toStream(registry, atom).pipe(
          Stream.filter((value): value is SettledBotChatLookup => value.status !== "pending"),
          Stream.runHead,
          Effect.timeoutOption("5 seconds"),
          Effect.map(Option.flatten),
          Effect.map(Option.getOrElse(() => ({ status: "unavailable" }) as const)),
        ),
      );
    },
  };
}
