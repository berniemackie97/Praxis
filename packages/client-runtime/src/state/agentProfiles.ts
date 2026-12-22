import {
  WS_METHODS,
  type BotOrganization,
  type AgentProfileSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/**
 * The environment's agent profiles, live. One subscription per environment serves every bot
 * list on a client, so a change made by another client or an agent appears without a refetch.
 * The stream carries summaries: full instructions stay on the bot's own thread.
 */
export function createAgentProfileAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const live = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:agent-profiles:subscribe",
    tag: WS_METHODS.agentProfilesSubscribe,
  });
  type LiveProfiles = Atom.Atom<Atom.Type<ReturnType<typeof live>>>;
  // No environment means no subscription; the hook reads this instead of a family member.
  const offline: LiveProfiles = Atom.make<Atom.Type<ReturnType<typeof live>>>(
    AsyncResult.initial(false),
  );
  return {
    organize: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-profiles:organize",
      tag: WS_METHODS.agentProfilesOrganize,
    }),
    /** Every profile summary in the environment, archived included, updated live. */
    profiles: (environmentId: EnvironmentId | null): LiveProfiles =>
      environmentId === null ? offline : live({ environmentId, input: {} }),
  };
}

/** The live summaries, or none before the first snapshot or while disconnected. */
export function agentProfileSummariesOf(
  result: AsyncResult.AsyncResult<
    { readonly profiles: ReadonlyArray<AgentProfileSummary> },
    unknown
  >,
): ReadonlyArray<AgentProfileSummary> {
  return AsyncResult.getOrElse(result, () => ({ profiles: [] })).profiles;
}

export function botOrganizationOf(
  result: AsyncResult.AsyncResult<
    {
      readonly profiles: readonly AgentProfileSummary[];
      readonly organization?: BotOrganization | undefined;
    },
    unknown
  >,
) {
  return AsyncResult.isSuccess(result) ? result.value.organization : undefined;
}
