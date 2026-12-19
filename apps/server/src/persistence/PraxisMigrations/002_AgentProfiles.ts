import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Argos agent profiles: named agent identities with instructions, an optional model
 * preference, and a spawn policy. The payload keeps the contract shape so later profile
 * fields need no migration; the columns exist for uniqueness, listing and archive reads.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_profiles (
      profile_id TEXT PRIMARY KEY,
      name_key TEXT NOT NULL UNIQUE,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS agent_profiles_archived_idx
    ON agent_profiles (archived_at, created_at)
  `;
});
