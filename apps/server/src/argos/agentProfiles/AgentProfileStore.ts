import {
  AgentProfile,
  AgentProfileArchivedError,
  AgentProfileAuditEvent,
  AgentProfileId,
  AgentProfileNameConflictError,
  AgentProfileNotFoundError,
  type AgentProfileOperation,
  AgentProfileSpawnConflictError,
  AgentProfileSpawnDeniedError,
  type AgentProfileSpawnError,
  AgentProfileStoreError,
  agentProfileNameKey,
  BotOrganization,
  BotOrganizationConflictError,
  BotOrganizationInvalidError,
  type BotOrganizeError,
} from "@t3tools/contracts/agentProfile";
import {
  BOT_LIBRARY_MAX_PARTS,
  BotPart,
  BotPartId,
  BotPartInvalidError,
  type BotPartKind,
  BotPartNotFoundError,
} from "@t3tools/contracts/botLooks";
import { ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

const AgentProfileJson = Schema.toCodecJson(AgentProfile);
const encodeProfileJson = Schema.encodeSync(AgentProfileJson);
const decodeProfileJson = Schema.decodeUnknownSync(AgentProfileJson);
const encodeProfile = (profile: AgentProfile): string =>
  // Project membership lives in agent_profile_projects, the one authority; the payload keeps
  // every other field so an old row stays readable.
  JSON.stringify(encodeProfileJson({ ...profile, projectIds: [] }));
const decodeProfile = (payload: string): AgentProfile => decodeProfileJson(JSON.parse(payload));

const AuditEventJson = Schema.toCodecJson(AgentProfileAuditEvent);
const encodeAuditEventJson = Schema.encodeSync(AuditEventJson);
const decodeAuditEventJson = Schema.decodeUnknownSync(AuditEventJson);
const encodeAuditEvent = (event: AgentProfileAuditEvent): string =>
  JSON.stringify(encodeAuditEventJson(event));
const decodeAuditEvent = (payload: string): AgentProfileAuditEvent =>
  decodeAuditEventJson(JSON.parse(payload));

const BotGroupsJson = Schema.fromJsonString(Schema.toCodecJson(BotOrganization.fields.groups));
const encodeBotGroups = Schema.encodeSync(BotGroupsJson);
const decodeBotGroups = Schema.decodeEffect(BotGroupsJson);

const BotPartJson = Schema.fromJsonString(Schema.toCodecJson(BotPart));
const encodeBotPart = Schema.encodeSync(BotPartJson);
const decodeBotPart = Schema.decodeUnknownOption(BotPartJson);

const encodeTimestamp = DateTime.formatIso;

/** How long a removed part can still be brought back. */
const REMOVED_PART_KEPT_DAYS = 1;

/** A custom part without its art, enough to say who wears what. */
export interface BotPartIndexEntry {
  readonly id: BotPartId;
  readonly kind: BotPartKind;
  readonly version: string;
}

/** A part to save, with the sheet of a picture character. */
export interface StoredBotPart {
  readonly part: BotPart;
  readonly picture?: Uint8Array | undefined;
}

export interface BotPartIndex {
  readonly parts: ReadonlyMap<BotPartId, BotPartIndexEntry>;
  /** Changes whenever any part does. */
  readonly version: string;
}

interface ProfileRow {
  readonly payload_json: string;
}

interface ReceiptRow {
  readonly idempotency_key: string;
  readonly parent_profile_id: string;
  readonly child_profile_id: string;
  readonly request_fingerprint: string;
}

interface AuditRow {
  readonly payload_json: string;
}

/** What a spawn decision sees, read inside the same transaction that records it. */
export interface AgentProfileSpawnSnapshot {
  readonly parent: AgentProfile;
  /** The parent's own ancestors, nearest first. An archived one blocks the whole subtree. */
  readonly ancestors: ReadonlyArray<AgentProfile>;
  readonly liveChildren: number;
}

/** A decided spawn: the child, its audit row, and the request the receipt replays. */
export interface AgentProfileSpawnRecord {
  readonly child: AgentProfile;
  readonly auditEvent: AgentProfileAuditEvent;
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
}

const failed = (operation: AgentProfileOperation, cause: unknown) =>
  new AgentProfileStoreError({ operation, cause });

const at = (operation: AgentProfileOperation) =>
  Effect.mapError((cause: SqlError.SqlError) => failed(operation, cause));

// SQLite reports a violated UNIQUE column as a UniqueViolation naming the constraint.
const isNameConflict = (cause: unknown) =>
  SqlError.isSqlError(cause) &&
  cause.reason._tag === "UniqueViolation" &&
  (cause.reason as { readonly constraint?: string }).constraint === "agent_profiles.name_key";

const toWriteError = (operation: AgentProfileOperation, profile: AgentProfile, cause: unknown) =>
  isNameConflict(cause)
    ? new AgentProfileNameConflictError({ profileName: profile.name })
    : failed(operation, cause);

const archivedAtColumn = (profile: AgentProfile): string | null =>
  profile.archivedAt == null ? null : encodeTimestamp(profile.archivedAt);

/** The first rule the teams break that the wire schema cannot express, or null. */
const botOrganizationProblem = (
  groups: BotOrganization["groups"],
  knownBotIds: ReadonlySet<string>,
): BotOrganizationInvalidError | null => {
  const invalid = (reason: BotOrganizationInvalidError["reason"], detail: string) =>
    new BotOrganizationInvalidError({ reason, detail });
  const byId = new Map(groups.map((group) => [group.id, group]));
  if (byId.size !== groups.length) {
    return invalid("duplicate-group", "Two groups share one id.");
  }
  const names = new Map<string | null, Set<string>>();
  const tierIds = new Set<string>();
  const placedBotIds = new Set<string>();
  for (const group of groups) {
    if (group.parentId !== null && !byId.has(group.parentId)) {
      return invalid("missing-parent", `The group above "${group.name}" does not exist.`);
    }
    const siblings = names.get(group.parentId) ?? new Set<string>();
    const name = group.name.toLowerCase();
    if (siblings.has(name))
      return invalid(
        "duplicate-group",
        `Two groups would be named "${group.name}" at the same level. Rename one first.`,
      );
    siblings.add(name);
    names.set(group.parentId, siblings);
    const tierNames = new Set<string>();
    for (const tier of group.tiers) {
      const label = tier.name.toLowerCase();
      if (tierNames.has(label))
        return invalid("duplicate-tier", `Two tiers in "${group.name}" have the same name.`);
      tierNames.add(label);
      if (tierIds.has(tier.id)) return invalid("duplicate-tier", "Two tiers share one id.");
      tierIds.add(tier.id);
    }
    for (const botId of [group.botIds, ...group.tiers.map((tier) => tier.botIds)].flat()) {
      if (placedBotIds.has(botId)) {
        return invalid("duplicate-bot", `Bot ${botId} is in more than one place.`);
      }
      if (!knownBotIds.has(botId)) return invalid("unknown-bot", `Bot ${botId} does not exist.`);
      placedBotIds.add(botId);
    }
  }
  const rooted = new Set<string>();
  for (const group of groups) {
    const path = new Set<string>();
    let next: string | null = group.id;
    while (next !== null && !rooted.has(next)) {
      if (path.has(next)) return invalid("cycle", `"${group.name}" would be inside itself.`);
      path.add(next);
      next = byId.get(next)?.parentId ?? null;
    }
    for (const id of path) rooted.add(id);
  }
  return null;
};

/**
 * SQLite persistence for Argos agent profiles. The contract payload is stored whole, so a new
 * profile field needs no migration; the columns mirror the fields that are queried or counted
 * (name uniqueness, lineage, archive state, and the live-child counter).
 */
export class AgentProfileStore extends Context.Service<
  AgentProfileStore,
  {
    readonly list: (input: {
      readonly includeArchived: boolean;
    }) => Effect.Effect<ReadonlyArray<AgentProfile>, AgentProfileStoreError>;
    readonly get: (
      profileId: AgentProfileId,
    ) => Effect.Effect<Option.Option<AgentProfile>, AgentProfileStoreError>;
    readonly insert: (
      profile: AgentProfile,
    ) => Effect.Effect<void, AgentProfileStoreError | AgentProfileNameConflictError>;
    /**
     * Applies `change` to the stored profile in one transaction, so a concurrent archive or
     * edit is never overwritten by a stale copy. Project membership is replaced with the
     * changed profile's set in the same transaction, and so are the `parts` drawn for it.
     */
    readonly update: (input: {
      readonly profileId: AgentProfileId;
      readonly parts: ReadonlyArray<StoredBotPart>;
      readonly change: (current: AgentProfile, library: BotPartIndex["parts"]) => AgentProfile;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<
      AgentProfile,
      | BotPartInvalidError
      | AgentProfileNotFoundError
      | AgentProfileArchivedError
      | AgentProfileNameConflictError
      | AgentProfileStoreError
    >;
    /** `first` is true for the call that claimed it. */
    readonly takeHello: (input: {
      readonly profileId: AgentProfileId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<
      { readonly hello: string; readonly first: boolean } | undefined,
      AgentProfileStoreError
    >;
    /**
     * Archives or restores a profile. Idempotent: one already in that state comes back unchanged.
     * Restoring fails when a live profile took the name meanwhile.
     */
    readonly setArchived: (input: {
      readonly profileId: AgentProfileId;
      readonly archived: boolean;
      readonly at: DateTime.Utc;
      readonly eventId: string;
    }) => Effect.Effect<
      AgentProfile,
      AgentProfileNotFoundError | AgentProfileNameConflictError | AgentProfileStoreError
    >;
    /**
     * One transaction reads the parent and its ancestors, checks the live-child count, lets
     * `build` decide the child, increments the counter conditionally, and records the child,
     * its receipt, and its audit row. Concurrent creates cannot exceed a limit.
     */
    readonly createChild: (input: {
      readonly parentProfileId: AgentProfileId;
      readonly callerThreadId: ThreadId;
      readonly idempotencyKey: string;
      readonly requestFingerprint: string;
      readonly build: (
        snapshot: AgentProfileSpawnSnapshot,
      ) => Effect.Effect<AgentProfileSpawnRecord, AgentProfileSpawnError>;
    }) => Effect.Effect<AgentProfileSpawnRecord, AgentProfileSpawnError>;
    readonly listChildren: (input: {
      readonly parentProfileId: AgentProfileId;
      readonly includeArchived: boolean;
    }) => Effect.Effect<ReadonlyArray<AgentProfile>, AgentProfileStoreError>;
    readonly auditEvents: (
      profileId: AgentProfileId,
    ) => Effect.Effect<ReadonlyArray<AgentProfileAuditEvent>, AgentProfileStoreError>;
    readonly partIndex: Effect.Effect<BotPartIndex, AgentProfileStoreError>;
    /** The library with its art, oldest first, or the named parts that are in it, as ordered. */
    readonly parts: (
      ids: ReadonlyArray<BotPartId> | undefined,
    ) => Effect.Effect<ReadonlyArray<BotPart>, AgentProfileStoreError>;
    readonly picture: (input: {
      readonly partId: BotPartId;
      readonly version: string;
    }) => Effect.Effect<Option.Option<Uint8Array>, AgentProfileStoreError>;
    /** Takes a part out of the library, or brings back one that left it a short while ago. */
    readonly setPartRemoved: (input: {
      readonly partId: BotPartId;
      readonly removed: boolean;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void, BotPartNotFoundError | AgentProfileStoreError>;
    readonly organization: Effect.Effect<BotOrganization, AgentProfileStoreError>;
    /**
     * Replaces the bot teams when `input.revision` is still current, and returns them at the next
     * revision. A refused write changes nothing.
     */
    readonly organize: (input: BotOrganization) => Effect.Effect<BotOrganization, BotOrganizeError>;
  }
>()("t3/argos/agentProfiles/AgentProfileStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readOne = (profileId: AgentProfileId) =>
    sql<ProfileRow>`
      SELECT payload_json FROM agent_profiles WHERE profile_id = ${profileId}
    `.pipe(at("get"));

  const replaceProjects = Effect.fn("AgentProfileStore.replaceProjects")(function* (
    profile: AgentProfile,
    operation: AgentProfileOperation,
  ) {
    yield* sql`DELETE FROM agent_profile_projects WHERE profile_id = ${profile.id}`.pipe(
      at(operation),
    );
    if (profile.projectIds.length === 0) return;
    const createdAt = encodeTimestamp(profile.updatedAt);
    yield* Effect.forEach(
      profile.projectIds,
      (projectId) =>
        sql`
          INSERT INTO agent_profile_projects (profile_id, project_id, created_at)
          VALUES (${profile.id}, ${projectId}, ${createdAt})
        `.pipe(at(operation)),
      { discard: true },
    );
  });

  const projectsByProfile = (
    profileIds: ReadonlyArray<AgentProfileId>,
  ): Effect.Effect<ReadonlyMap<string, ReadonlyArray<ProjectId>>, AgentProfileStoreError> =>
    profileIds.length === 0
      ? Effect.succeed(new Map<string, ReadonlyArray<ProjectId>>())
      : sql<{ readonly profile_id: string; readonly project_id: string }>`
          SELECT profile_id, project_id FROM agent_profile_projects
          WHERE profile_id IN ${sql.in(profileIds)}
          ORDER BY profile_id, project_id
        `.pipe(
          at("list"),
          Effect.map((rows): ReadonlyMap<string, ReadonlyArray<ProjectId>> => {
            const byProfile = new Map<string, Array<ProjectId>>();
            for (const row of rows) {
              const list = byProfile.get(row.profile_id) ?? [];
              list.push(ProjectId.make(row.project_id));
              byProfile.set(row.profile_id, list);
            }
            return byProfile;
          }),
        );

  const hydrate = (profiles: ReadonlyArray<AgentProfile>) =>
    profiles.length === 0
      ? Effect.succeed(profiles)
      : projectsByProfile(profiles.map((profile) => profile.id)).pipe(
          Effect.map((byProfile) =>
            profiles.map((profile) => ({
              ...profile,
              projectIds: byProfile.get(profile.id) ?? [],
            })),
          ),
        );

  const readProfile = (profileId: AgentProfileId) =>
    readOne(profileId).pipe(
      Effect.flatMap((rows) => {
        const found = Option.map(Option.fromIterable(rows), (row) =>
          decodeProfile(row.payload_json),
        );
        return Option.isNone(found)
          ? Effect.succeed(Option.none<AgentProfile>())
          : Effect.map(hydrate([found.value]), (profiles) => Option.fromIterable(profiles));
      }),
    );

  const insertProfile = (profile: AgentProfile, operation: AgentProfileOperation) =>
    sql`
      INSERT INTO agent_profiles (
        profile_id, name_key, archived_at, created_at, updated_at,
        parent_profile_id, depth, created_by_thread_id, live_child_count, payload_json
      ) VALUES (
        ${profile.id},
        ${agentProfileNameKey(profile.name)},
        ${archivedAtColumn(profile)},
        ${encodeTimestamp(profile.createdAt)},
        ${encodeTimestamp(profile.updatedAt)},
        ${profile.parentProfileId ?? null},
        ${profile.depth},
        ${profile.createdByThreadId ?? null},
        0,
        ${encodeProfile(profile)}
      )
    `.pipe(
      Effect.mapError((cause) => toWriteError(operation, profile, cause)),
      Effect.andThen(replaceProjects(profile, operation)),
    );

  /** Lineage and archive state have their own writes; an edit never touches their columns. */
  const writeEditable = (profile: AgentProfile) =>
    sql`
      UPDATE agent_profiles SET
        name_key = ${agentProfileNameKey(profile.name)},
        updated_at = ${encodeTimestamp(profile.updatedAt)},
        payload_json = ${encodeProfile(profile)}
      WHERE profile_id = ${profile.id}
    `.pipe(
      Effect.mapError((cause) => toWriteError("update", profile, cause)),
      Effect.andThen(replaceProjects(profile, "update")),
    );

  const insertAuditEvent = (event: AgentProfileAuditEvent) =>
    sql`
      INSERT INTO agent_profile_audit_events (
        event_id, event_type, profile_id, parent_profile_id, actor_profile_id,
        thread_id, payload_json, created_at
      ) VALUES (
        ${event.id},
        ${event.type},
        ${event.profileId},
        ${event.parentProfileId ?? null},
        ${event.actorProfileId ?? null},
        ${event.threadId ?? null},
        ${encodeAuditEvent(event)},
        ${encodeTimestamp(event.createdAt)}
      )
    `.pipe(at("audit"));

  const readAuditEvents = (profileId: AgentProfileId) =>
    sql<AuditRow>`
      SELECT payload_json FROM agent_profile_audit_events
      WHERE profile_id = ${profileId}
      ORDER BY created_at, event_id
    `.pipe(
      at("audit"),
      Effect.map((rows) => rows.map((row) => decodeAuditEvent(row.payload_json))),
    );

  const ancestorChain = Effect.fn("AgentProfileStore.ancestorChain")(function* (
    parent: AgentProfile,
  ) {
    const ancestors: Array<AgentProfile> = [];
    const seen = new Set<string>([parent.id]);
    let next = parent.parentProfileId;
    while (next !== undefined && ancestors.length < 8) {
      if (seen.has(next)) break;
      seen.add(next);
      const rows = yield* readOne(next);
      const found = Option.map(Option.fromIterable(rows), (row) => decodeProfile(row.payload_json));
      if (Option.isNone(found)) break;
      ancestors.push(found.value);
      next = found.value.parentProfileId;
    }
    return yield* hydrate(ancestors);
  });

  const partIndex = Effect.gen(function* () {
    const rows = yield* sql<{
      readonly part_id: string;
      readonly kind: BotPartKind;
      readonly version: string;
      readonly updated_at: string;
      readonly removed_at: string | null;
    }>`
      SELECT part_id, kind, version, updated_at, removed_at FROM bot_parts
      ORDER BY created_at, rowid
    `.pipe(at("looks"));
    const parts = new Map<BotPartId, BotPartIndexEntry>();
    let latest = "";
    for (const row of rows) {
      if (row.updated_at > latest) latest = row.updated_at;
      if (row.removed_at !== null) continue;
      const id = BotPartId.make(row.part_id);
      parts.set(id, { id, kind: row.kind, version: row.version });
    }
    return { parts, version: `${parts.size}:${latest}` } satisfies BotPartIndex;
  }).pipe(Effect.withSpan("AgentProfileStore.partIndex"));

  const saveParts = Effect.fn("AgentProfileStore.saveParts")(function* (
    parts: ReadonlyArray<StoredBotPart>,
    changedAt: DateTime.Utc,
  ) {
    const now = encodeTimestamp(changedAt);
    for (const { part, picture = null } of parts) {
      yield* sql`
        INSERT INTO bot_parts (
          part_id, kind, version, payload_json, created_at, updated_at, picture
        ) VALUES (
          ${part.id}, ${part.kind}, ${part.version}, ${encodeBotPart(part)}, ${now}, ${now},
          ${picture}
        )
        ON CONFLICT (part_id) DO UPDATE SET
          kind = excluded.kind,
          version = excluded.version,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at,
          removed_at = NULL,
          picture = excluded.picture
      `.pipe(at("looks"));
    }
    const index = yield* partIndex;
    if (parts.length > 0 && index.parts.size > BOT_LIBRARY_MAX_PARTS) {
      return yield* new BotPartInvalidError({
        detail: `The library holds at most ${BOT_LIBRARY_MAX_PARTS} custom parts. Remove some first.`,
      });
    }
    return index;
  });

  return AgentProfileStore.of({
    list: Effect.fn("AgentProfileStore.list")(function* ({ includeArchived }) {
      const rows = yield* (
        includeArchived
          ? sql<ProfileRow>`SELECT payload_json FROM agent_profiles ORDER BY created_at, profile_id`
          : sql<ProfileRow>`
            SELECT payload_json FROM agent_profiles
            WHERE archived_at IS NULL
            ORDER BY created_at, profile_id
          `
      ).pipe(at("list"));
      return yield* hydrate(rows.map((row) => decodeProfile(row.payload_json)));
    }),

    get: Effect.fn("AgentProfileStore.get")(function* (profileId) {
      return yield* readProfile(profileId);
    }),

    insert: Effect.fn("AgentProfileStore.insert")(function* (profile) {
      yield* sql
        .withTransaction(insertProfile(profile, "create"))
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause) ? failed("create", cause) : cause,
          ),
        );
    }),

    update: Effect.fn("AgentProfileStore.update")(function* ({
      profileId,
      parts,
      change,
      at: changedAt,
    }) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const current = yield* readProfile(profileId);
            if (Option.isNone(current)) {
              return yield* new AgentProfileNotFoundError({ profileId });
            }
            if (current.value.archivedAt != null) {
              return yield* new AgentProfileArchivedError({ profileId });
            }
            const library = yield* saveParts(parts, changedAt);
            const next = change(current.value, library.parts);
            yield* writeEditable(next);
            return next;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause) ? failed("update", cause) : cause,
          ),
        );
    }),

    takeHello: Effect.fn("AgentProfileStore.takeHello")(function* ({ profileId, threadId }) {
      const taken = yield* sql<{ readonly hello: string }>`
        UPDATE agent_profiles
        SET payload_json = json_set(payload_json, '$.helloThreadId', ${threadId})
        WHERE profile_id = ${profileId}
          AND json_extract(payload_json, '$.hello') IS NOT NULL
          AND json_extract(payload_json, '$.helloThreadId') IS NULL
        RETURNING json_extract(payload_json, '$.hello') AS hello
      `.pipe(at("update"));
      if (taken[0] !== undefined) return { hello: taken[0].hello, first: true };
      const [kept] = yield* sql<{ readonly hello: string }>`
        SELECT json_extract(payload_json, '$.hello') AS hello FROM agent_profiles
        WHERE profile_id = ${profileId}
          AND json_extract(payload_json, '$.helloThreadId') = ${threadId}
      `.pipe(at("get"));
      return kept === undefined ? undefined : { hello: kept.hello, first: false };
    }),

    setArchived: Effect.fn("AgentProfileStore.setArchived")(function* ({
      profileId,
      archived,
      at: changedAt,
      eventId,
    }) {
      const operation = archived ? "archive" : "unarchive";
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const current = yield* readProfile(profileId);
            if (Option.isNone(current)) {
              return yield* new AgentProfileNotFoundError({ profileId });
            }
            const profile = current.value;
            if ((profile.archivedAt != null) === archived) return profile;
            const next: AgentProfile = {
              ...profile,
              archivedAt: archived ? changedAt : null,
              updatedAt: changedAt,
            };
            yield* sql`
              UPDATE agent_profiles SET
                archived_at = ${archivedAtColumn(next)},
                updated_at = ${encodeTimestamp(changedAt)},
                payload_json = ${encodeProfile(next)}
              WHERE profile_id = ${profileId}
            `.pipe(Effect.mapError((cause) => toWriteError(operation, next, cause)));
            // A retired child frees its slot and a restored one takes it back, past the limit if
            // the owner says so: the count then only refuses further children.
            if (profile.parentProfileId !== undefined) {
              yield* sql`
                UPDATE agent_profiles
                SET live_child_count = MAX(0, live_child_count + ${archived ? -1 : 1})
                WHERE profile_id = ${profile.parentProfileId}
              `;
            }
            yield* insertAuditEvent({
              id: eventId,
              type: archived ? "profile.archived" : "profile.unarchived",
              profileId,
              ...(profile.parentProfileId === undefined
                ? {}
                : { parentProfileId: profile.parentProfileId }),
              depth: profile.depth,
              spawnPolicy: profile.spawnPolicy,
              runtimeModeCeiling: profile.runtimeModeCeiling,
              ...(profile.toolAccess === undefined ? {} : { toolAccess: profile.toolAccess }),
              createdAt: changedAt,
            });
            return next;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause) ? failed(operation, cause) : cause,
          ),
        );
    }),

    createChild: Effect.fn("AgentProfileStore.createChild")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const [receipt] = yield* sql<ReceiptRow>`
              SELECT idempotency_key, parent_profile_id, child_profile_id, request_fingerprint
              FROM agent_profile_spawn_receipts
              WHERE idempotency_key = ${input.idempotencyKey}
            `;
            if (receipt !== undefined) {
              if (receipt.request_fingerprint !== input.requestFingerprint) {
                return yield* new AgentProfileSpawnConflictError({
                  parentProfileId: input.parentProfileId,
                  idempotencyKey: input.idempotencyKey,
                });
              }
              const childProfileId = AgentProfileId.make(receipt.child_profile_id);
              const child = yield* readProfile(childProfileId);
              if (Option.isNone(child)) {
                return yield* failed("spawn", "Spawn receipt names a missing child.");
              }
              const [audit] = yield* readAuditEvents(childProfileId);
              if (audit === undefined) {
                return yield* failed("spawn", "Spawn receipt has no audit event.");
              }
              return {
                child: child.value,
                auditEvent: audit,
                idempotencyKey: input.idempotencyKey,
                requestFingerprint: input.requestFingerprint,
              } satisfies AgentProfileSpawnRecord;
            }

            const parent = yield* readProfile(input.parentProfileId);
            if (Option.isNone(parent)) {
              return yield* new AgentProfileNotFoundError({ profileId: input.parentProfileId });
            }
            if (parent.value.archivedAt != null) {
              return yield* new AgentProfileArchivedError({ profileId: input.parentProfileId });
            }
            const ancestors = yield* ancestorChain(parent.value);
            const [counter] = yield* sql<{ readonly live_child_count: number }>`
              SELECT live_child_count FROM agent_profiles WHERE profile_id = ${input.parentProfileId}
            `;
            const record = yield* input.build({
              parent: parent.value,
              ancestors,
              liveChildren: counter?.live_child_count ?? 0,
            });

            // The conditional increment is the concurrency guard: even two transactions that
            // both read the same count cannot both pass it.
            const claimed = yield* sql<{ readonly profile_id: string }>`
              UPDATE agent_profiles SET live_child_count = live_child_count + 1
              WHERE profile_id = ${input.parentProfileId}
                AND archived_at IS NULL
                AND live_child_count < ${parent.value.spawnPolicy.maxChildren}
              RETURNING profile_id
            `;
            if (claimed.length === 0) {
              return yield* new AgentProfileSpawnDeniedError({
                parentProfileId: input.parentProfileId,
                reason: "child-limit",
                detail: `Bot ${input.parentProfileId} has no child slots left.`,
              });
            }
            yield* insertProfile(record.child, "spawn");
            yield* sql`
              INSERT INTO agent_profile_spawn_receipts (
                idempotency_key, parent_profile_id, child_profile_id, request_fingerprint, created_at
              ) VALUES (
                ${input.idempotencyKey},
                ${input.parentProfileId},
                ${record.child.id},
                ${input.requestFingerprint},
                ${encodeTimestamp(record.child.createdAt)}
              )
            `.pipe(at("spawn"));
            yield* insertAuditEvent(record.auditEvent);
            return record;
          }),
        )
        .pipe(
          Effect.mapError((cause) => (SqlError.isSqlError(cause) ? failed("spawn", cause) : cause)),
        );
    }),

    listChildren: Effect.fn("AgentProfileStore.listChildren")(function* (input) {
      const rows = yield* (
        input.includeArchived
          ? sql<ProfileRow>`
              SELECT payload_json FROM agent_profiles
              WHERE parent_profile_id = ${input.parentProfileId}
              ORDER BY created_at, profile_id
            `
          : sql<ProfileRow>`
              SELECT payload_json FROM agent_profiles
              WHERE parent_profile_id = ${input.parentProfileId} AND archived_at IS NULL
              ORDER BY created_at, profile_id
            `
      ).pipe(at("children"));
      return yield* hydrate(rows.map((row) => decodeProfile(row.payload_json)));
    }),

    auditEvents: Effect.fn("AgentProfileStore.auditEvents")(function* (profileId) {
      return yield* readAuditEvents(profileId);
    }),

    partIndex,

    parts: Effect.fn("AgentProfileStore.parts")(function* (ids) {
      if (ids?.length === 0) return [];
      const rows = yield* sql<ProfileRow>`
        SELECT payload_json FROM bot_parts
        WHERE removed_at IS NULL ${ids === undefined ? sql`` : sql`AND part_id IN ${sql.in(ids)}`}
        ORDER BY created_at, rowid
      `.pipe(at("looks"));
      // A part this version cannot read is left out: its bots fall back to their built-in look.
      const parts = rows.flatMap((row) => Option.toArray(decodeBotPart(row.payload_json)));
      return ids === undefined
        ? parts
        : ids.flatMap((id) => parts.find((part) => part.id === id) ?? []);
    }),

    picture: Effect.fn("AgentProfileStore.picture")(function* ({ partId, version }) {
      const [row] = yield* sql<{ readonly picture: Uint8Array | null }>`
        SELECT picture FROM bot_parts
        WHERE part_id = ${partId} AND version = ${version} AND removed_at IS NULL
      `.pipe(at("looks"));
      return Option.fromNullishOr(row?.picture);
    }),

    setPartRemoved: Effect.fn("AgentProfileStore.setPartRemoved")(function* (input) {
      const now = encodeTimestamp(input.at);
      const changed = yield* sql<{ readonly part_id: string }>`
        UPDATE bot_parts
        SET removed_at = ${input.removed ? now : null}, updated_at = ${now}
        WHERE part_id = ${input.partId}
        RETURNING part_id
      `.pipe(at("looks"));
      if (changed.length === 0) return yield* new BotPartNotFoundError({ partId: input.partId });
      if (!input.removed) return;
      const expired = encodeTimestamp(
        DateTime.subtract(input.at, { days: REMOVED_PART_KEPT_DAYS }),
      );
      yield* sql`DELETE FROM bot_parts WHERE removed_at < ${expired}`.pipe(at("looks"));
    }),

    organization: Effect.gen(function* () {
      const [row] = yield* sql<{ readonly revision: number; readonly groups_json: string }>`
        SELECT revision, groups_json FROM bot_organization WHERE id = 1
      `.pipe(at("list"));
      if (row === undefined) return yield* failed("list", "The bot organization row is missing.");
      const groups = yield* decodeBotGroups(row.groups_json).pipe(
        Effect.mapError((cause) => failed("list", cause)),
      );
      return { revision: row.revision, groups };
    }).pipe(Effect.withSpan("AgentProfileStore.organization")),

    organize: Effect.fn("AgentProfileStore.organize")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const revision = input.revision + 1;
            const claimed = yield* sql`
              UPDATE bot_organization
              SET revision = ${revision}, groups_json = ${encodeBotGroups(input.groups)}
              WHERE id = 1 AND revision = ${input.revision}
              RETURNING revision
            `;
            if (claimed.length === 0) {
              const [current] = yield* sql<{ readonly revision: number }>`
                SELECT revision FROM bot_organization WHERE id = 1
              `;
              if (current === undefined) {
                return yield* failed("organize", "The bot organization row is missing.");
              }
              return yield* new BotOrganizationConflictError({
                expectedRevision: input.revision,
                currentRevision: current.revision,
              });
            }
            // Archived bots count: they keep their place until restored.
            const bots = yield* sql<{ readonly profile_id: string }>`
              SELECT profile_id FROM agent_profiles
            `;
            const problem = botOrganizationProblem(
              input.groups,
              new Set(bots.map((bot) => bot.profile_id)),
            );
            if (problem !== null) return yield* problem;
            return { revision, groups: input.groups };
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause) ? failed("organize", cause) : cause,
          ),
        );
    }),
  });
});

export const layer = Layer.effect(AgentProfileStore, make);
