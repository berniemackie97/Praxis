import {
  AgentProfile,
  AgentProfileId,
  AgentProfileNameConflictError,
  type AgentProfileOperation,
  AgentProfileStoreError,
  agentProfileNameKey,
} from "@t3tools/contracts";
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
const encodeProfile = (profile: AgentProfile): string => JSON.stringify(encodeProfileJson(profile));
const decodeProfile = (payload: string): AgentProfile => decodeProfileJson(JSON.parse(payload));
const encodeTimestamp = DateTime.formatIso;
const decodeTimestamp = DateTime.makeUnsafe;

interface ProfileRow {
  readonly payload_json: string;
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

/**
 * SQLite persistence for Argos agent profiles. The contract payload is stored whole, so a new
 * profile field needs no migration; `name_key` is the case-folded unique name.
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
    readonly update: (
      profile: AgentProfile,
    ) => Effect.Effect<void, AgentProfileStoreError | AgentProfileNameConflictError>;
    /** Idempotent: archiving an archived profile returns it unchanged. */
    readonly archive: (
      profileId: AgentProfileId,
      archivedAt: string,
    ) => Effect.Effect<Option.Option<AgentProfile>, AgentProfileStoreError>;
  }
>()("t3/argos/agentProfiles/AgentProfileStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readOne = (profileId: AgentProfileId) =>
    sql<ProfileRow>`
      SELECT payload_json FROM agent_profiles WHERE profile_id = ${profileId}
    `.pipe(at("get"));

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
      return rows.map((row) => decodeProfile(row.payload_json));
    }),

    get: Effect.fn("AgentProfileStore.get")(function* (profileId) {
      const rows = yield* readOne(profileId);
      return Option.map(Option.fromIterable(rows), (row) => decodeProfile(row.payload_json));
    }),

    insert: Effect.fn("AgentProfileStore.insert")(function* (profile) {
      yield* sql`
        INSERT INTO agent_profiles (
          profile_id, name_key, archived_at, created_at, updated_at, payload_json
        ) VALUES (
          ${profile.id},
          ${agentProfileNameKey(profile.name)},
          ${archivedAtColumn(profile)},
          ${encodeTimestamp(profile.createdAt)},
          ${encodeTimestamp(profile.updatedAt)},
          ${encodeProfile(profile)}
        )
      `.pipe(Effect.mapError((cause) => toWriteError("create", profile, cause)));
    }),

    update: Effect.fn("AgentProfileStore.update")(function* (profile) {
      yield* sql`
        UPDATE agent_profiles SET
          name_key = ${agentProfileNameKey(profile.name)},
          archived_at = ${archivedAtColumn(profile)},
          updated_at = ${encodeTimestamp(profile.updatedAt)},
          payload_json = ${encodeProfile(profile)}
        WHERE profile_id = ${profile.id}
      `.pipe(Effect.mapError((cause) => toWriteError("update", profile, cause)));
    }),

    archive: Effect.fn("AgentProfileStore.archive")(function* (profileId, archivedAt) {
      const rows = yield* readOne(profileId);
      const row = Option.fromIterable(rows);
      if (Option.isNone(row)) return Option.none();
      const profile = decodeProfile(row.value.payload_json);
      if (profile.archivedAt != null) return Option.some(profile);
      const archived = {
        ...profile,
        archivedAt: decodeTimestamp(archivedAt),
        updatedAt: decodeTimestamp(archivedAt),
      };
      yield* sql`
        UPDATE agent_profiles SET
          archived_at = ${archivedAt},
          updated_at = ${archivedAt},
          payload_json = ${encodeProfile(archived)}
        WHERE profile_id = ${profileId}
      `.pipe(at("archive"));
      return Option.some(archived);
    }),
  });
});

export const layer = Layer.effect(AgentProfileStore, make);
