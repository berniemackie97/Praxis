import {
  type AgentAuthority,
  AgentProfile,
  AgentProfileArchivedError,
  type AgentProfileCreator,
  AgentProfileId,
  AgentProfileNameConflictError,
  AgentProfileNotFoundError,
  type AgentProfileResolution,
  AgentProfilesCreateInput,
  AgentProfilesUpdateInput,
  AgentProfileStoreError,
  resolveAgentProfile,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as AgentProfileStore from "./AgentProfileStore.ts";

/** The successful half of the narrowing table, with a binding only when a profile applied. */
export type ResolvedAgentProfile = Extract<AgentProfileResolution, { readonly ok: true }>;

/**
 * Argos agent profile management and resolution. Resolution refuses an unknown or archived
 * profile with a typed error; narrowing itself is the pure contract function.
 */
export class AgentProfileService extends Context.Service<
  AgentProfileService,
  {
    readonly list: (input: {
      readonly includeArchived: boolean;
    }) => Effect.Effect<ReadonlyArray<AgentProfile>, AgentProfileStoreError>;
    readonly get: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfile, AgentProfileNotFoundError | AgentProfileStoreError>;
    readonly create: (
      input: AgentProfilesCreateInput & { readonly createdBy: AgentProfileCreator },
    ) => Effect.Effect<AgentProfile, AgentProfileNameConflictError | AgentProfileStoreError>;
    readonly update: (
      input: AgentProfilesUpdateInput,
    ) => Effect.Effect<
      AgentProfile,
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileNameConflictError
      | AgentProfileStoreError
    >;
    readonly archive: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfile, AgentProfileNotFoundError | AgentProfileStoreError>;
    /**
     * The profile a launch may run as, narrowed under `parent`. Fails, never silently falls
     * back, for an id that is unknown or archived.
     */
    readonly resolve: (input: {
      readonly parent: AgentAuthority;
      readonly profileId?: AgentProfileId | undefined;
    }) => Effect.Effect<
      ResolvedAgentProfile,
      AgentProfileNotFoundError | AgentProfileArchivedError | AgentProfileStoreError
    >;
  }
>()("t3/argos/agentProfiles/AgentProfileService") {}

const make = Effect.gen(function* () {
  const store = yield* AgentProfileStore.AgentProfileStore;
  const random = yield* SecureRandom.SecureRandom;

  const mustGet = Effect.fn("AgentProfileService.mustGet")(function* (profileId: AgentProfileId) {
    const profile = yield* store.get(profileId);
    if (Option.isNone(profile)) {
      return yield* new AgentProfileNotFoundError({ profileId });
    }
    return profile.value;
  });

  return AgentProfileService.of({
    list: Effect.fn("AgentProfileService.list")(function* (input) {
      return yield* store.list(input);
    }),

    get: Effect.fn("AgentProfileService.get")(function* (profileId) {
      return yield* mustGet(profileId);
    }),

    create: Effect.fn("AgentProfileService.create")(function* (input) {
      const now = yield* DateTime.now;
      const profile: AgentProfile = {
        id: AgentProfileId.make(`profile:${yield* random.uuidV4()}`),
        name: input.name,
        ...(input.description === undefined ? {} : { description: input.description }),
        instructions: input.instructions,
        ...(input.modelPreference === undefined ? {} : { modelPreference: input.modelPreference }),
        spawnPolicy: input.spawnPolicy,
        createdBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      yield* store.insert(profile);
      return profile;
    }),

    update: Effect.fn("AgentProfileService.update")(function* (input) {
      const current = yield* mustGet(input.profileId);
      if (current.archivedAt != null) {
        return yield* new AgentProfileArchivedError({ profileId: current.id });
      }
      const now = yield* DateTime.now;
      const next: AgentProfile = {
        ...current,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined
          ? {}
          : input.description === null
            ? { description: undefined }
            : { description: input.description }),
        ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
        ...(input.modelPreference === undefined
          ? {}
          : input.modelPreference === null
            ? { modelPreference: undefined }
            : { modelPreference: input.modelPreference }),
        ...(input.spawnPolicy === undefined ? {} : { spawnPolicy: input.spawnPolicy }),
        updatedAt: now,
      };
      yield* store.update(next);
      return next;
    }),

    archive: Effect.fn("AgentProfileService.archive")(function* (profileId) {
      const now = yield* DateTime.now;
      const archived = yield* store.archive(profileId, DateTime.formatIso(now));
      if (Option.isNone(archived)) {
        return yield* new AgentProfileNotFoundError({ profileId });
      }
      return archived.value;
    }),

    resolve: Effect.fn("AgentProfileService.resolve")(function* (input) {
      const requested = input.profileId === undefined ? undefined : yield* mustGet(input.profileId);
      const resolution = resolveAgentProfile({ parent: input.parent, requested });
      if (!resolution.ok) {
        // The pure table only refuses an archived profile.
        return yield* new AgentProfileArchivedError({
          profileId: requested?.id ?? input.profileId!,
        });
      }
      return resolution;
    }),
  });
});

export const layer = Layer.effect(AgentProfileService, make);
