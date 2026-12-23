import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The environment's custom bot looks. A removed part stays for a while so a person can undo it;
 * the bots that wore it keep its id and skip it until then. A picture is kept in its row so that
 * it is saved and dropped with it; the column is last, so reading the others never loads it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_parts (
      part_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      version TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      removed_at TEXT,
      picture BLOB
    )
  `;
});
