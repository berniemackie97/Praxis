import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Argos bot spawning: profile lineage columns, the per-parent live-child counter that makes
 * the spawn limits checkable inside one transaction, idempotency receipts, and the audit log.
 * A fork migration, in its own ledger, so upstream's numbered sequence stays free.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(agent_profiles)`;
  const hasColumn = (name: string) => columns.some((column) => column.name === name);
  const addColumn = (name: string, statement: string) =>
    hasColumn(name) ? Effect.void : sql.unsafe(statement);

  yield* addColumn(
    "parent_profile_id",
    "ALTER TABLE agent_profiles ADD COLUMN parent_profile_id TEXT",
  );
  yield* addColumn(
    "depth",
    "ALTER TABLE agent_profiles ADD COLUMN depth INTEGER NOT NULL DEFAULT 0",
  );
  yield* addColumn(
    "created_by_thread_id",
    "ALTER TABLE agent_profiles ADD COLUMN created_by_thread_id TEXT",
  );
  yield* addColumn(
    "live_child_count",
    "ALTER TABLE agent_profiles ADD COLUMN live_child_count INTEGER NOT NULL DEFAULT 0",
  );

  yield* sql`
    CREATE INDEX IF NOT EXISTS agent_profiles_parent_idx
    ON agent_profiles (parent_profile_id, archived_at)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_profile_spawn_receipts (
      idempotency_key TEXT PRIMARY KEY,
      parent_profile_id TEXT NOT NULL,
      child_profile_id TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_profile_audit_events (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      profile_id TEXT NOT NULL,
      parent_profile_id TEXT,
      actor_profile_id TEXT,
      thread_id TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS agent_profile_audit_events_profile_idx
    ON agent_profile_audit_events (profile_id, created_at)
  `;
});
