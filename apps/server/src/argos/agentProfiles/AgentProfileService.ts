import {
  AGENT_PROFILE_MAX_CHILD_DEPTH,
  type AgentAuthority,
  AgentProfile,
  AgentProfileArchivedError,
  AgentProfileAuditEvent,
  AgentProfileChildCreateInput,
  BotAppearance,
  type AgentProfileCreator,
  AgentProfileId,
  AgentProfileNameConflictError,
  AgentProfileNotFoundError,
  type AgentProfileResolution,
  AgentProfileSpawnDeniedError,
  type AgentProfileSpawnError,
  AgentProfileStoreError,
  AgentProfilesCreateInput,
  AgentProfilesUpdateInput,
  type BotOrganization,
  type BotOrganizeError,
  type AgentProfilesSubscribeResult,
  type AgentSpawnPolicy,
  agentProfileSummaryOf,
  agentSpawnRefusal,
  childSpawnPolicyWithin,
  DEFAULT_AGENT_ORCHESTRATION_HINT,
  inheritedChildSpawnPolicy,
  isAgentProfileEligibleInProject,
  isAgentToolAccessSubset,
  narrowAgentToolAccess,
  resolveAgentProfile,
  sameModelSelection,
} from "@t3tools/contracts/agentProfile";
import {
  type BotPart,
  BotPartId,
  type BotPartInvalidError,
  type BotPartKind,
  type BotPartNotFoundError,
  type BotPartSetRemovedInput,
  type BotWornParts,
  wearBotParts,
} from "@t3tools/contracts/botLooks";
import { isRuntimeModeAbove, narrowRuntimeMode } from "@t3tools/contracts/providerPolicy";
import { ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { teamStanding } from "@t3tools/shared/botTeams";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as AgentProfileStore from "./AgentProfileStore.ts";
import type { AgentProfileSpawnRecord, BotPartIndex, StoredBotPart } from "./AgentProfileStore.ts";

/** The successful half of the narrowing table, with a binding only when a profile applied. */
export type ResolvedAgentProfile = Extract<AgentProfileResolution, { readonly ok: true }>;

/** A profile with the rows a lineage view needs, read under one id. */
export interface AgentProfileLineage {
  readonly profile: AgentProfile;
  readonly parent: AgentProfile | null;
  readonly children: ReadonlyArray<AgentProfile>;
  readonly auditEvents: ReadonlyArray<AgentProfileAuditEvent>;
}

/** A custom part an agent drew. With an `id` it replaces that part on every bot wearing it. */
export interface BotPartDraft {
  readonly id?: BotPartId | undefined;
  readonly kind: BotPart["kind"];
  readonly name: BotPart["name"];
  readonly art: BotPart["art"];
  /** The sheet of a picture character. */
  readonly picture?: Uint8Array | undefined;
}

/**
 * A new built-in look takes off the custom parts it replaces, so an app that only knows built-in
 * looks still shows what the person just picked. A new color alone keeps them all.
 */
const coveredByAppearance = (
  previous: BotAppearance | undefined,
  next: BotAppearance | null,
): ReadonlySet<BotPartKind> => {
  const changed = (key: "character" | "accessory" | "gesture") =>
    previous === undefined || next === null || String(previous[key]) !== String(next[key]);
  return new Set<BotPartKind>([
    ...(changed("character") ? (["character", "face"] as const) : []),
    ...(changed("accessory") ? (["accessory"] as const) : []),
    ...(changed("gesture") ? (["tap"] as const) : []),
  ]);
};

/** What a bot wears after an edit, or its unchanged set when the edit is not about its look. */
const wornAfter = (
  current: AgentProfile,
  input: Pick<AgentProfilesUpdateInput, "appearance" | "customLook">,
  drawn: ReadonlyArray<BotPartId>,
  library: BotPartIndex["parts"],
): BotWornParts | undefined => {
  if (input.appearance === undefined && input.customLook === undefined && drawn.length === 0) {
    return current.customLook;
  }
  const covered =
    input.appearance === undefined || input.customLook !== undefined
      ? new Set<BotPartKind>()
      : coveredByAppearance(current.appearance, input.appearance);
  const kept = (input.customLook === undefined ? current.customLook : input.customLook) ?? [];
  const parts = [...kept, ...drawn].flatMap((id) => {
    const part = library.get(id);
    return part === undefined || (kept.includes(id) && covered.has(part.kind)) ? [] : [part];
  });
  const worn = wearBotParts([], parts).map((part) => part.id);
  return worn.length === 0 ? undefined : worn;
};

/** One membership per project: a duplicate in the request is the same pair, not an error. */
const uniqueProjectIds = (projectIds: ReadonlyArray<ProjectId>): ReadonlyArray<ProjectId> => [
  ...new Set(projectIds),
];

const canonicalModel = (selection: AgentProfileChildCreateInput["modelPreference"]) =>
  selection === undefined
    ? null
    : [
        selection.instanceId,
        selection.model,
        (selection.options ?? [])
          .map((option) => [option.id, option.value] as const)
          .toSorted(([left], [right]) => left.localeCompare(right)),
      ];

const canonicalAccess = (access: AgentProfileChildCreateInput["toolAccess"]) =>
  access === undefined
    ? null
    : { tools: [...access.tools].sort(), skills: [...access.skills].sort() };

const canonicalLook = (look: BotAppearance) => [
  look.character,
  look.color,
  look.accessory,
  look.gesture,
];

/**
 * The request a spawn receipt replays: every field that decides the child, in a fixed order, so
 * an unchanged retry matches and a changed one conflicts. The parent and caller are included so
 * one key cannot replay across threads.
 */
const agentProfileSpawnFingerprint = (input: {
  readonly parentProfileId: AgentProfileId;
  readonly callerThreadId: ThreadId;
  readonly request: AgentProfileChildCreateInput;
}): string =>
  JSON.stringify([
    input.parentProfileId,
    input.callerThreadId,
    // A model names a described bot, and a retry may get another name.
    ...(input.request.brief === undefined
      ? [input.request.name, input.request.description ?? null]
      : [{ brief: input.request.brief }]),
    input.request.instructions,
    input.request.spawnPolicy ?? null,
    input.request.runtimeModeCeiling ?? null,
    canonicalModel(input.request.modelPreference),
    canonicalAccess(input.request.toolAccess),
    // Only when present, so a receipt written before looks existed still matches its retry.
    ...(input.request.appearance === undefined || input.request.brief !== undefined
      ? []
      : [canonicalLook(input.request.appearance)]),
    ...(input.request.customLook === undefined ? [] : [{ customLook: input.request.customLook }]),
  ]);

/** The stored parent as its calling thread may use it: the narrower of the two in every limit. */
const withinCallerAuthority = (
  parent: AgentProfile,
  caller: AgentAuthority | undefined,
): AgentProfile => {
  if (caller === undefined) return parent;
  const modelPreference = caller.modelPreference ?? parent.modelPreference;
  const toolAccess = narrowAgentToolAccess(caller.toolAccess, parent.toolAccess);
  return {
    ...parent,
    spawnPolicy: {
      canCreateAgents: parent.spawnPolicy.canCreateAgents && caller.spawnPolicy.canCreateAgents,
      maxChildDepth: Math.min(parent.spawnPolicy.maxChildDepth, caller.spawnPolicy.maxChildDepth),
      maxChildren: Math.min(parent.spawnPolicy.maxChildren, caller.spawnPolicy.maxChildren),
    },
    runtimeModeCeiling: narrowRuntimeMode(parent.runtimeModeCeiling, caller.runtimeMode),
    ...(modelPreference === undefined ? {} : { modelPreference }),
    ...(toolAccess === undefined ? {} : { toolAccess }),
  };
};

/**
 * Argos agent profile management and resolution. Resolution refuses an unknown or archived
 * profile with a typed error; narrowing itself is the pure contract function. Bot spawning is
 * the one write that reads another profile's authority, so its limits are decided and recorded
 * in one store transaction.
 */
export class AgentProfileService extends Context.Service<
  AgentProfileService,
  {
    readonly list: (input: {
      readonly includeArchived: boolean;
    }) => Effect.Effect<ReadonlyArray<AgentProfile>, AgentProfileStoreError>;
    /**
     * Every profile and the bot teams, live: the current summaries (archived included) first,
     * then one snapshot after each change. Summaries, not full profiles: instructions stay on the bot's
     * own thread.
     */
    readonly changes: Stream.Stream<AgentProfilesSubscribeResult, AgentProfileStoreError>;
    readonly organization: Effect.Effect<BotOrganization, AgentProfileStoreError>;
    /** Replaces the bot teams. Refuses a stale revision and any invalid arrangement. */
    readonly organize: (input: BotOrganization) => Effect.Effect<BotOrganization, BotOrganizeError>;
    readonly get: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfile, AgentProfileNotFoundError | AgentProfileStoreError>;
    readonly create: (
      input: AgentProfilesCreateInput &
        Pick<AgentProfile, "hello" | "learns"> & { readonly createdBy: AgentProfileCreator },
    ) => Effect.Effect<AgentProfile, AgentProfileNameConflictError | AgentProfileStoreError>;
    /** Edits a bot, and puts on it the parts drawn for it in the same transaction. */
    readonly update: (
      input: AgentProfilesUpdateInput,
      drafts?: ReadonlyArray<BotPartDraft>,
    ) => Effect.Effect<
      AgentProfile,
      | BotPartInvalidError
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileNameConflictError
      | AgentProfileStoreError
    >;
    /** The custom looks any bot may wear, with their art, or only the named ones. */
    readonly parts: (
      ids?: ReadonlyArray<BotPartId>,
    ) => Effect.Effect<ReadonlyArray<BotPart>, AgentProfileStoreError>;
    readonly partIndex: Effect.Effect<BotPartIndex, AgentProfileStoreError>;
    /** The image of a picture character, while that version of it is in the library. */
    readonly picture: AgentProfileStore.AgentProfileStore["Service"]["picture"];
    readonly setPartRemoved: (
      input: BotPartSetRemovedInput,
    ) => Effect.Effect<void, BotPartNotFoundError | AgentProfileStoreError>;
    /**
     * Returns the hello once, and again only for the same thread, so a retried launch still gets
     * it.
     */
    readonly takeHello: (input: {
      readonly profileId: AgentProfileId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<string | undefined, AgentProfileStoreError>;
    readonly archive: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfile, AgentProfileNotFoundError | AgentProfileStoreError>;
    readonly unarchive: (
      profileId: AgentProfileId,
    ) => Effect.Effect<
      AgentProfile,
      AgentProfileNotFoundError | AgentProfileNameConflictError | AgentProfileStoreError
    >;
    /**
     * The profile a launch may run as, narrowed under `parent`. Fails, never silently falls
     * back, for an id that is unknown or archived, or for a bot not eligible in `projectId`
     * (`null` permits only unassigned/global bots).
     */
    readonly resolve: (input: {
      readonly parent: AgentAuthority;
      readonly profileId?: AgentProfileId | undefined;
      readonly projectId: ProjectId | null;
    }) => Effect.Effect<
      ResolvedAgentProfile,
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileSpawnDeniedError
      | AgentProfileStoreError
    >;
    /**
     * What `parent` holds over `requested`. A model pin does not reach the bots below the bot
     * whose pin it is: they run on their own model. Every other limit applies.
     */
    readonly authorityOver: (input: {
      readonly parent: AgentAuthority;
      readonly requested: AgentProfile | undefined;
    }) => Effect.Effect<AgentAuthority, AgentProfileStoreError>;
    /**
     * Refuses a message that names a bot its thread may not call in, before anything is sent.
     * `callerPolicy` is the thread's own spawn budget, absent when no bot runs there;
     * `projectId` is the thread's project (`null` permits only unassigned/global bots).
     */
    readonly assertCallable: (input: {
      readonly callerPolicy: AgentSpawnPolicy | undefined;
      readonly profileIds: ReadonlyArray<AgentProfileId>;
      readonly projectId: ProjectId | null;
    }) => Effect.Effect<
      void,
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileSpawnDeniedError
      | AgentProfileStoreError
    >;
    /**
     * A bot creating a child bot from `callerThreadId`. Every dimension only narrows, limits are
     * enforced in one transaction, and a replay returns the original child. `callerAuthority` is
     * the calling thread's own: a helper running as the bot can hold less than its profile.
     * `callerProjectId`, when supplied, requires the parent bot to be eligible in that project.
     */
    readonly createChild: (
      parentProfileId: AgentProfileId,
      callerThreadId: ThreadId,
      input: AgentProfileChildCreateInput,
      idempotencyKey: string,
      callerAuthority?: AgentAuthority,
      callerProjectId?: ProjectId | null,
    ) => Effect.Effect<AgentProfileSpawnRecord, AgentProfileSpawnError>;
    readonly listChildren: (input: {
      readonly parentProfileId: AgentProfileId;
      readonly includeArchived: boolean;
    }) => Effect.Effect<
      ReadonlyArray<AgentProfile>,
      AgentProfileNotFoundError | AgentProfileStoreError
    >;
    readonly lineage: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfileLineage, AgentProfileNotFoundError | AgentProfileStoreError>;
    /**
     * The archived profile that blocks spawning under `profileId`: itself or an ancestor.
     * Children of an archived bot stay usable, but the subtree cannot create more agents.
     */
    readonly archivedInLineage: (
      profileId: AgentProfileId,
    ) => Effect.Effect<AgentProfile | null, AgentProfileNotFoundError | AgentProfileStoreError>;
    /**
     * Whether two profiles are on one lineage: equal, or one an ancestor of the other. A bot may
     * read the full instructions of its own lineage, and only summaries outside it.
     */
    readonly sharesLineageWith: (input: {
      readonly profileId: AgentProfileId;
      readonly callerProfileId: AgentProfileId;
    }) => Effect.Effect<boolean, AgentProfileNotFoundError | AgentProfileStoreError>;
  }
>()("t3/argos/agentProfiles/AgentProfileService") {}

const make = Effect.gen(function* () {
  const store = yield* AgentProfileStore.AgentProfileStore;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<AgentProfilesSubscribeResult>();
  // Reads and publishes as one step, so an older snapshot never lands after a newer one.
  const announceSemaphore = yield* Semaphore.make(1);

  const newAuditEventId = Effect.map(random.uuidV4(), (id) => `agent-profile-event:${id}`);

  const snapshot = Effect.gen(function* () {
    const library = yield* store.partIndex;
    const profiles = yield* store.list({ includeArchived: true });
    return {
      profiles: profiles.map((profile) => agentProfileSummaryOf(profile, library.parts)),
      organization: yield* store.organization,
      libraryVersion: library.version,
    } satisfies AgentProfilesSubscribeResult;
  });

  // A subscriber that misses this still lists on its next mount; never fail the write for it.
  const announce = snapshot.pipe(
    Effect.flatMap((current) => PubSub.publish(changes, current)),
    announceSemaphore.withPermits(1),
    Effect.asVoid,
    Effect.catchCause((cause) =>
      Effect.logWarning("agent-profile.change-not-published", { cause }),
    ),
  );

  const mustGet = Effect.fn("AgentProfileService.mustGet")(function* (profileId: AgentProfileId) {
    const profile = yield* store.get(profileId);
    if (Option.isNone(profile)) {
      return yield* new AgentProfileNotFoundError({ profileId });
    }
    return profile.value;
  });

  // Depth is bounded by the contract, and the seen set stops a corrupt cycle.
  const isAncestorOf = Effect.fn("AgentProfileService.isAncestorOf")(function* (
    ancestorId: AgentProfileId,
    descendantId: AgentProfileId,
  ) {
    let current = yield* mustGet(descendantId);
    const seen = new Set<string>([current.id]);
    for (;;) {
      const next = current.parentProfileId;
      if (next === undefined || seen.has(next)) return false;
      if (next === ancestorId) return true;
      seen.add(next);
      current = yield* mustGet(next);
    }
  });

  const authorityOver: AgentProfileService["Service"]["authorityOver"] = Effect.fn(
    "AgentProfileService.authorityOver",
  )(function* ({ parent, requested }) {
    if (
      parent.modelPinnedBy === undefined ||
      parent.modelPreference === undefined ||
      requested?.modelPreference === undefined
    ) {
      return parent;
    }
    const { groups } = yield* store.organization;
    if (teamStanding(groups, parent.modelPinnedBy)?.relations.get(requested.id) !== "below") {
      return parent;
    }
    const { modelPreference: _pin, modelPinnedBy: _owner, ...unpinned } = parent;
    return unpinned;
  });

  const denied = (
    parentProfileId: AgentProfileId,
    reason: AgentProfileSpawnDeniedError["reason"],
    detail: string,
  ) => new AgentProfileSpawnDeniedError({ parentProfileId, reason, detail });

  return AgentProfileService.of({
    list: Effect.fn("AgentProfileService.list")(function* (input) {
      return yield* store.list(input);
    }),

    changes: Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before the snapshot, so a change between the two is queued, not lost.
        const subscription = yield* PubSub.subscribe(changes);
        const initial = yield* snapshot;
        return Stream.concat(Stream.make(initial), Stream.fromSubscription(subscription));
      }).pipe(announceSemaphore.withPermits(1)),
    ),

    get: Effect.fn("AgentProfileService.get")(function* (profileId) {
      return yield* mustGet(profileId);
    }),

    create: Effect.fn("AgentProfileService.create")(function* (input) {
      const now = yield* DateTime.now;
      const profile: AgentProfile = {
        id: AgentProfileId.make(`profile:${yield* random.uuidV4()}`),
        name: input.name,
        ...(input.appearance === undefined ? {} : { appearance: input.appearance }),
        ...(input.customLook === undefined ? {} : { customLook: input.customLook }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.brief === undefined ? {} : { brief: input.brief }),
        instructions: input.instructions,
        ...(input.hello === undefined ? {} : { hello: input.hello }),
        ...(input.learns === undefined ? {} : { learns: input.learns }),
        ...(input.learnsFromChats === undefined ? {} : { learnsFromChats: input.learnsFromChats }),
        ...(input.modelPreference === undefined ? {} : { modelPreference: input.modelPreference }),
        spawnPolicy: input.spawnPolicy,
        depth: 0,
        runtimeModeCeiling: input.runtimeModeCeiling ?? "full-access",
        ...(input.toolAccess === undefined ? {} : { toolAccess: input.toolAccess }),
        projectIds: uniqueProjectIds(input.projectIds ?? []),
        orchestration: input.orchestration ?? DEFAULT_AGENT_ORCHESTRATION_HINT,
        createdBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      yield* store.insert(profile);
      yield* announce;
      return profile;
    }),

    update: Effect.fn("AgentProfileService.update")(function* (input, drafts = []) {
      const now = yield* DateTime.now;
      const parts = yield* Effect.forEach(drafts, ({ id, picture, ...draft }) =>
        Effect.map(random.uuidV4(), (uuid): StoredBotPart => ({
          part: { id: id ?? BotPartId.make(`look:${uuid}`), version: uuid.slice(0, 8), ...draft },
          picture,
        })),
      );
      const change = (current: AgentProfile, library: BotPartIndex["parts"]): AgentProfile => ({
        ...current,
        ...(input.name === undefined
          ? {}
          : {
              name: input.name,
              ...(current.hello === undefined
                ? {}
                : { hello: current.hello.replaceAll(current.name, () => input.name ?? "") }),
            }),
        ...(input.description === undefined
          ? {}
          : input.description === null
            ? { description: undefined }
            : { description: input.description }),
        ...(input.brief === undefined ? {} : { brief: input.brief ?? undefined }),
        ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
        ...(input.modelPreference === undefined
          ? {}
          : input.modelPreference === null
            ? { modelPreference: undefined }
            : { modelPreference: input.modelPreference }),
        ...(input.spawnPolicy === undefined ? {} : { spawnPolicy: input.spawnPolicy }),
        ...(input.runtimeModeCeiling === undefined
          ? {}
          : { runtimeModeCeiling: input.runtimeModeCeiling }),
        ...(input.toolAccess === undefined
          ? {}
          : input.toolAccess === null
            ? { toolAccess: undefined }
            : { toolAccess: input.toolAccess }),
        ...(input.projectIds === undefined
          ? {}
          : { projectIds: uniqueProjectIds(input.projectIds) }),
        ...(input.appearance === undefined ? {} : { appearance: input.appearance ?? undefined }),
        customLook: wornAfter(
          current,
          input,
          parts.map(({ part }) => part.id),
          library,
        ),
        ...(input.orchestration === undefined ? {} : { orchestration: input.orchestration }),
        ...(input.learns === undefined ? {} : { learns: input.learns }),
        ...(input.learnsFromChats === undefined ? {} : { learnsFromChats: input.learnsFromChats }),
        ...(input.dailySpend === undefined ? {} : { dailySpend: input.dailySpend ?? undefined }),
        updatedAt: now,
      });
      const updated = yield* store.update({
        profileId: input.profileId,
        parts,
        change,
        at: now,
      });
      yield* announce;
      return updated;
    }),

    takeHello: Effect.fn("AgentProfileService.takeHello")(function* ({ profileId, threadId }) {
      const taken = yield* store.takeHello({ profileId, threadId });
      if (taken === undefined) return undefined;
      if (taken.first) yield* announce;
      return taken.hello;
    }),

    partIndex: store.partIndex,
    picture: store.picture,

    parts: Effect.fn("AgentProfileService.parts")(function* (ids) {
      return yield* store.parts(ids);
    }),

    setPartRemoved: Effect.fn("AgentProfileService.setPartRemoved")(function* (input) {
      yield* store.setPartRemoved({ ...input, at: yield* DateTime.now });
      yield* announce;
    }),

    archive: Effect.fn("AgentProfileService.archive")(function* (profileId) {
      const archived = yield* (
        store
          .setArchived({
            profileId,
            archived: true,
            at: yield* DateTime.now,
            eventId: yield* newAuditEventId,
          })
          // Only a restore can meet a taken name.
          .pipe(
            Effect.catchTags({
              AgentProfileNameConflictError: (cause) =>
                new AgentProfileStoreError({ operation: "archive", cause }),
            }),
          )
      );
      yield* announce;
      return archived;
    }),

    unarchive: Effect.fn("AgentProfileService.unarchive")(function* (profileId) {
      const restored = yield* store.setArchived({
        profileId,
        archived: false,
        at: yield* DateTime.now,
        eventId: yield* newAuditEventId,
      });
      yield* announce;
      return restored;
    }),

    organization: store.organization,

    organize: Effect.fn("AgentProfileService.organize")(function* (input) {
      const organization = yield* store.organize(input);
      yield* announce;
      return organization;
    }),

    resolve: Effect.fn("AgentProfileService.resolve")(function* (input) {
      const requested = input.profileId === undefined ? undefined : yield* mustGet(input.profileId);
      if (requested !== undefined && !isAgentProfileEligibleInProject(requested, input.projectId)) {
        return yield* new AgentProfileSpawnDeniedError({
          parentProfileId: null,
          requestedProfileId: requested.id,
          reason: "project-scope",
          detail:
            input.projectId === null
              ? `Bot ${requested.id} is restricted to specific projects and cannot work in a thread without a project.`
              : `Bot ${requested.id} is not assigned to project ${input.projectId}, so it cannot work in this thread.`,
        });
      }
      const parent = yield* authorityOver({ parent: input.parent, requested });
      const resolution = resolveAgentProfile({ parent, requested });
      if (!resolution.ok) {
        // The pure table only refuses an archived profile.
        return yield* new AgentProfileArchivedError({
          profileId: requested?.id ?? input.profileId!,
        });
      }
      return resolution;
    }),

    authorityOver,

    assertCallable: Effect.fn("AgentProfileService.assertCallable")(function* (input) {
      const refusal =
        input.callerPolicy === undefined ? null : agentSpawnRefusal(input.callerPolicy);
      if (refusal !== null) {
        return yield* new AgentProfileSpawnDeniedError({ parentProfileId: null, detail: refusal });
      }
      for (const profileId of input.profileIds) {
        const profile = yield* mustGet(profileId);
        if (profile.archivedAt != null) return yield* new AgentProfileArchivedError({ profileId });
        if (!isAgentProfileEligibleInProject(profile, input.projectId)) {
          return yield* new AgentProfileSpawnDeniedError({
            parentProfileId: null,
            requestedProfileId: profileId,
            reason: "project-scope",
            detail:
              input.projectId === null
                ? `Bot ${profileId} is restricted to specific projects and cannot be called into a thread without a project.`
                : `Bot ${profileId} is not assigned to project ${input.projectId}, so it cannot be called into this thread.`,
          });
        }
      }
    }),

    createChild: Effect.fn("AgentProfileService.createChild")(
      function* (
        parentProfileId,
        callerThreadId,
        input,
        idempotencyKey,
        callerAuthority,
        callerProjectId,
      ) {
        const requestFingerprint = agentProfileSpawnFingerprint({
          parentProfileId,
          callerThreadId,
          request: input,
        });
        const now = yield* DateTime.now;
        const childId = AgentProfileId.make(`profile:${yield* random.uuidV4()}`);
        const eventId = yield* newAuditEventId;
        const record = yield* store.createChild({
          parentProfileId,
          callerThreadId,
          idempotencyKey,
          requestFingerprint,
          build: Effect.fn("AgentProfileService.createChild.build")(function* ({
            parent: storedParent,
            ancestors,
            liveChildren,
          }) {
            if (
              callerProjectId !== undefined &&
              !isAgentProfileEligibleInProject(storedParent, callerProjectId)
            ) {
              return yield* denied(
                parentProfileId,
                "project-scope",
                callerProjectId === null
                  ? `Bot ${parentProfileId} is restricted to specific projects and cannot create bots from a thread without a project.`
                  : `Bot ${parentProfileId} is not assigned to project ${callerProjectId}, so it cannot create bots from this thread.`,
              );
            }
            const parent = withinCallerAuthority(storedParent, callerAuthority);
            const refusal = agentSpawnRefusal(parent.spawnPolicy);
            if (refusal !== null) {
              const reason =
                parent.spawnPolicy.maxChildDepth < 1
                  ? "depth-limit"
                  : !parent.spawnPolicy.canCreateAgents
                    ? "spawn-disabled"
                    : "child-limit";
              return yield* denied(parentProfileId, reason, refusal);
            }
            const archivedAncestor = ancestors.find((ancestor) => ancestor.archivedAt != null);
            if (archivedAncestor !== undefined) {
              return yield* denied(
                parentProfileId,
                "ancestor-archived",
                `Bot ${archivedAncestor.id} above ${parentProfileId} is archived, so this bot may not create more bots.`,
              );
            }
            if (parent.depth >= AGENT_PROFILE_MAX_CHILD_DEPTH) {
              return yield* denied(
                parentProfileId,
                "depth-limit",
                `Bot ${parentProfileId} is already the deepest allowed bot.`,
              );
            }
            if (liveChildren >= parent.spawnPolicy.maxChildren) {
              return yield* denied(
                parentProfileId,
                "child-limit",
                `Bot ${parentProfileId} has ${liveChildren} live children, its maximum.`,
              );
            }
            const spawnPolicy =
              input.spawnPolicy === undefined
                ? inheritedChildSpawnPolicy(parent.spawnPolicy, liveChildren)
                : childSpawnPolicyWithin(parent.spawnPolicy, input.spawnPolicy, liveChildren);
            if (spawnPolicy === null) {
              return yield* denied(
                parentProfileId,
                "spawn-policy",
                `The requested spawn policy is broader than ${parentProfileId}'s: depth must decrease and children must fit what it has left.`,
              );
            }
            const runtimeModeCeiling = input.runtimeModeCeiling ?? parent.runtimeModeCeiling;
            if (isRuntimeModeAbove(runtimeModeCeiling, parent.runtimeModeCeiling)) {
              return yield* denied(
                parentProfileId,
                "runtime-mode",
                `The requested runtime-mode ceiling ${runtimeModeCeiling} is above ${parentProfileId}'s ${parent.runtimeModeCeiling}.`,
              );
            }
            if (
              parent.modelPreference !== undefined &&
              input.modelPreference !== undefined &&
              !sameModelSelection(input.modelPreference, parent.modelPreference)
            ) {
              return yield* denied(
                parentProfileId,
                "model-not-allowed",
                `Bot ${parentProfileId} is pinned to ${parent.modelPreference.model}; a child may inherit it but not pick another.`,
              );
            }
            const modelPreference = input.modelPreference ?? parent.modelPreference;
            if (
              input.toolAccess !== undefined &&
              !isAgentToolAccessSubset(input.toolAccess, parent.toolAccess)
            ) {
              return yield* denied(
                parentProfileId,
                "tool-access",
                `The requested tool or skill access is not a subset of ${parentProfileId}'s.`,
              );
            }
            const toolAccess = input.toolAccess ?? parent.toolAccess;
            const child: AgentProfile = {
              id: childId,
              name: input.name,
              ...(input.appearance === undefined ? {} : { appearance: input.appearance }),
              ...(input.customLook === undefined ? {} : { customLook: input.customLook }),
              ...(input.description === undefined ? {} : { description: input.description }),
              ...(input.brief === undefined ? {} : { brief: input.brief }),
              instructions: input.instructions,
              ...(input.hello === undefined ? {} : { hello: input.hello }),
              learns: parent.learns === "work" ? "work" : input.learns,
              learnsFromChats: parent.learnsFromChats === true && input.learnsFromChats !== false,
              ...(modelPreference === undefined ? {} : { modelPreference }),
              spawnPolicy,
              parentProfileId: parent.id,
              depth: parent.depth + 1,
              createdByThreadId: callerThreadId,
              runtimeModeCeiling,
              ...(toolAccess === undefined ? {} : { toolAccess }),
              // A helper belongs where its parent belongs: same project scope, or none.
              projectIds: parent.projectIds,
              orchestration: DEFAULT_AGENT_ORCHESTRATION_HINT,
              createdBy: { kind: "agent", profileId: parent.id, threadId: callerThreadId },
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
            };
            const auditEvent: AgentProfileAuditEvent = {
              id: eventId,
              type: "profile.spawned",
              profileId: child.id,
              parentProfileId: parent.id,
              actorProfileId: parent.id,
              threadId: callerThreadId,
              depth: child.depth,
              spawnPolicy,
              runtimeModeCeiling,
              ...(toolAccess === undefined ? {} : { toolAccess }),
              createdAt: now,
            };
            return { child, auditEvent, idempotencyKey, requestFingerprint };
          }),
        });
        yield* announce;
        return record;
      },
    ),

    listChildren: Effect.fn("AgentProfileService.listChildren")(function* (input) {
      yield* mustGet(input.parentProfileId);
      return yield* store.listChildren(input);
    }),

    lineage: Effect.fn("AgentProfileService.lineage")(function* (profileId) {
      const profile = yield* mustGet(profileId);
      const parent =
        profile.parentProfileId === undefined
          ? null
          : Option.getOrNull(yield* store.get(profile.parentProfileId));
      const [children, auditEvents] = yield* Effect.all(
        [
          store.listChildren({ parentProfileId: profileId, includeArchived: true }),
          store.auditEvents(profileId),
        ],
        { concurrency: 1 },
      );
      return { profile, parent, children, auditEvents };
    }),

    archivedInLineage: Effect.fn("AgentProfileService.archivedInLineage")(function* (profileId) {
      let current = yield* mustGet(profileId);
      const seen = new Set<string>([current.id]);
      for (;;) {
        if (current.archivedAt != null) return current;
        const next = current.parentProfileId;
        if (next === undefined || seen.has(next)) return null;
        seen.add(next);
        current = yield* mustGet(next);
      }
    }),

    sharesLineageWith: Effect.fn("AgentProfileService.sharesLineageWith")(function* ({
      profileId,
      callerProfileId,
    }) {
      if (profileId === callerProfileId) return true;
      return (
        (yield* isAncestorOf(profileId, callerProfileId)) ||
        (yield* isAncestorOf(callerProfileId, profileId))
      );
    }),
  });
});

export const layer = Layer.effect(AgentProfileService, make);
