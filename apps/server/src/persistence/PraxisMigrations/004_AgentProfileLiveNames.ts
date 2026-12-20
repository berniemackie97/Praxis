import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Scopes bot names to live profiles, so an archived bot does not hold its name forever. SQLite
 * cannot drop the column's UNIQUE constraint, so the table is rebuilt with a partial index.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const indexes = yield* sql<{ readonly name: string }>`PRAGMA index_list(agent_profiles)`;
  if (indexes.some((index) => index.name === "agent_profiles_live_name_idx")) return;

  yield* sql`
    CREATE TABLE agent_profiles_rebuilt (
      profile_id TEXT PRIMARY KEY,
      name_key TEXT NOT NULL,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      parent_profile_id TEXT,
      depth INTEGER NOT NULL DEFAULT 0,
      created_by_thread_id TEXT,
      live_child_count INTEGER NOT NULL DEFAULT 0
    )
  `;
  yield* sql`
    INSERT INTO agent_profiles_rebuilt (
      profile_id, name_key, archived_at, created_at, updated_at, payload_json,
      parent_profile_id, depth, created_by_thread_id, live_child_count
    )
    SELECT
      profile_id, name_key, archived_at, created_at, updated_at, payload_json,
      parent_profile_id, depth, created_by_thread_id, live_child_count
    FROM agent_profiles
  `;
  yield* sql`DROP TABLE agent_profiles`;
  yield* sql`ALTER TABLE agent_profiles_rebuilt RENAME TO agent_profiles`;
  yield* sql`
    CREATE INDEX agent_profiles_archived_idx ON agent_profiles (archived_at, created_at)
  `;
  yield* sql`
    CREATE INDEX agent_profiles_parent_idx ON agent_profiles (parent_profile_id, archived_at)
  `;
  yield* sql`
    CREATE UNIQUE INDEX agent_profiles_live_name_idx ON agent_profiles (name_key)
    WHERE archived_at IS NULL
  `;
});
