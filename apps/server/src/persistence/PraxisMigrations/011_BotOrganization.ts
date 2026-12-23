import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The environment's bot teams: one document, because groups, tiers and memberships are only valid
 * together. The seeded row lets every write be one conditional update on `revision`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_organization (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL,
      groups_json TEXT NOT NULL
    )
  `;
  yield* sql`
    INSERT OR IGNORE INTO bot_organization (id, revision, groups_json) VALUES (1, 0, '[]')
  `;
});
