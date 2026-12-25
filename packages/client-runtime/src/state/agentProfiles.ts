import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { BotOrganization, AgentProfileSummary } from "@t3tools/contracts/agentProfile";
import type { BotPartId } from "@t3tools/contracts/botLooks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { botAppearance, type BotLook, type BotLookPart } from "./botAppearance.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const NO_PARTS: ReadonlyArray<BotLookPart> = [];
/** Art never changes under its version, so what was read once stays good. */
const PARTS_STALE_MS = 24 * 60 * 60_000;

/** A bot as a list shows it. `appearance` includes the custom parts it wears once they load. */
export interface DressedAgentProfile extends AgentProfileSummary {
  readonly appearance?: BotLook | undefined;
}

/**
 * The environment's agent profiles, live. One subscription per environment serves every bot
 * list on a client, so a change made by another client or an agent appears without a refetch.
 * The stream carries summaries: full instructions stay on the bot's own thread, and the art of
 * custom looks is read once per version, only for the parts some bot wears.
 */
export function createAgentProfileAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const live = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:agent-profiles:subscribe",
    tag: WS_METHODS.agentProfilesSubscribe,
  });
  const readParts = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agent-profiles:parts",
    tag: WS_METHODS.agentProfilesPartsGet,
    staleTimeMs: PARTS_STALE_MS,
  });
  const partsOf = (
    get: Atom.AtomContext,
    environmentId: EnvironmentId,
    input: { readonly ids?: ReadonlyArray<BotPartId>; readonly version: string },
  ): ReadonlyArray<BotLookPart> | null => {
    const result = get(readParts({ environmentId, input }));
    return AsyncResult.isSuccess(result)
      ? result.value.parts.map((part) => ({ ...part, environmentId }))
      : null;
  };

  const dressed = Atom.family((environmentId: EnvironmentId) => {
    // The latest art of each worn part. A redrawn one keeps its old art here until the new
    // arrives, so its bots never flash their built-in look.
    const known = new Map<BotPartId, BotLookPart>();
    return Atom.make((get) => {
      const result = get(live({ environmentId, input: {} }));
      return AsyncResult.map(result, (snapshot) => {
        const worn = new Map(
          snapshot.profiles.flatMap((profile) =>
            (profile.customParts ?? []).map(({ id, version }) => [id, version] as const),
          ),
        );
        for (const id of known.keys()) if (!worn.has(id)) known.delete(id);
        const missing = [...worn]
          .filter(([id, version]) => known.get(id)?.version !== version)
          .sort(([left], [right]) => (left < right ? -1 : 1));
        if (missing.length > 0) {
          const loaded = partsOf(get, environmentId, {
            ids: missing.map(([id]) => id),
            version: missing.map(([, version]) => version).join(),
          });
          for (const part of loaded ?? []) known.set(part.id, part);
        }
        const profiles: ReadonlyArray<DressedAgentProfile> = snapshot.profiles.map((profile) => {
          const custom = (profile.customParts ?? []).flatMap(({ id }) => known.get(id) ?? []);
          return custom.length === 0
            ? profile
            : { ...profile, appearance: { ...botAppearance(profile), custom } };
        });
        return { ...snapshot, profiles };
      });
    });
  });
  type LiveProfiles = Atom.Atom<Atom.Type<ReturnType<typeof dressed>>>;
  // No environment means no subscription; the hook reads this instead of a family member.
  const offline: LiveProfiles = Atom.make<Atom.Type<ReturnType<typeof dressed>>>(
    AsyncResult.initial(false),
  );

  const library = Atom.family((environmentId: EnvironmentId) => {
    let last = NO_PARTS;
    return Atom.make((get) => {
      const result = get(live({ environmentId, input: {} }));
      const version = AsyncResult.isSuccess(result) ? result.value.libraryVersion : undefined;
      if (version === undefined) return last;
      last = partsOf(get, environmentId, { version }) ?? last;
      return last;
    });
  });

  return {
    meet: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-profiles:meet",
      tag: WS_METHODS.agentProfilesMeet,
    }),
    organize: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-profiles:organize",
      tag: WS_METHODS.agentProfilesOrganize,
    }),
    /** Every profile summary in the environment, archived included, updated live. */
    profiles: (environmentId: EnvironmentId | null): LiveProfiles =>
      environmentId === null ? offline : dressed(environmentId),
    /** Every custom look part any bot may wear, for the look editor. */
    library,
    setPartRemoved: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-profiles:part-set-removed",
      tag: WS_METHODS.agentProfilesPartSetRemoved,
    }),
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
