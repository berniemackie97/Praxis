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

/** Newest first, so two clients that each started a chat at once settle on the same one. */
function isNewerChat(left: OrchestrationV2ThreadShell, right: OrchestrationV2ThreadShell): boolean {
  const difference =
    DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt);
  return difference === 0 ? left.id > right.id : difference > 0;
}

function newestBotChat(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  identity: Pick<BotChatIdentity, "projectId" | "profileId">,
): OrchestrationV2ThreadShell | null {
  let newest: OrchestrationV2ThreadShell | null = null;
  for (const thread of threads) {
    if (!isBotChat(thread, identity)) continue;
    if (newest === null || isNewerChat(thread, newest)) newest = thread;
  }
  return newest;
}

/** The bot's direct chat among loaded threads, never another thread the bot runs in. */
export function botChatThread(
  input: BotChatIdentity & { readonly threads: ReadonlyArray<EnvironmentThreadShell> },
): EnvironmentThreadShell | null {
  let newest: EnvironmentThreadShell | null = null;
  for (const thread of input.threads) {
    if (thread.environmentId !== input.environmentId || !isBotChat(thread.source, input)) continue;
    if (newest === null || isNewerChat(thread.source, newest.source)) newest = thread;
  }
  return newest;
}

export type BotChatLookup =
  | { readonly status: "found"; readonly threadId: ThreadId }
  | { readonly status: "unavailable"; readonly failedPage?: number }
  | { readonly status: "none" | "pending" };

/** Finds a bot's direct chat, reading the settled threads the shell leaves out when it must. */
export function createBotChatAtoms<E>(
  shellStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentShellState, E>>,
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
    const identity = { projectId, profileId };
    const scope = { environmentId, projectIds: [projectId], agentProfileId: profileId };
    return Atom.make((get): BotChatLookup => {
      const state = AsyncResult.getOrElse(get(shellStateAtom(environmentId)), () => null);
      const snapshot = state === null ? null : Option.getOrNull(state.snapshot);
      if (state === null || snapshot === null) return { status: "pending" };
      const loaded = newestBotChat(snapshot.threads, identity);
      if (loaded !== null) return { status: "found", threadId: loaded.id };
      // Generation 0 is a cached shell, which cannot show that no chat exists.
      if (state.generation === 0) return { status: "pending" };
      for (let count = 1; ; count += 1) {
        const pages = get(olderSettledPagesAtom(scope, count));
        const settled = newestBotChat(
          pages.reads.flatMap((read) =>
            read.threads.filter((thread) => !state.removedAt.has(thread.id)),
          ),
          identity,
        );
        if (settled !== null) return { status: "found", threadId: settled.id };
        if (pages.status === "pending") return { status: "pending" };
        if (pages.status === "failed") return { status: "unavailable", failedPage: count };
        if (pages.frontier === null) return { status: "none" };
      }
    }).pipe(Atom.withLabel(`environment-bot-chat:${key}`));
  });

  const lookup = (identity: BotChatIdentity) =>
    lookupAtom(JSON.stringify([identity.environmentId, identity.projectId, identity.profileId]));
  let latest = 0;
  return {
    lookupAtom: lookup,
    async resolve(
      registry: AtomRegistry.AtomRegistry,
      identity: BotChatIdentity,
      threads: ReadonlyArray<EnvironmentThreadShell>,
    ): Promise<BotChatLookup | { readonly status: "superseded" }> {
      const request = ++latest;
      const loaded = botChatThread({ ...identity, threads });
      if (loaded) return { status: "found", threadId: loaded.id };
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
      const result = await Effect.runPromise(
        AtomRegistry.toStream(registry, atom).pipe(
          Stream.filter((value) => value.status !== "pending"),
          Stream.runHead,
          Effect.timeoutOption("5 seconds"),
          Effect.map(Option.flatten),
          Effect.map(Option.getOrElse(() => ({ status: "unavailable" }) as const)),
        ),
      );
      return request === latest ? result : { status: "superseded" };
    },
  };
}
