import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Old records count as the owner's, unless an agent proposed them and the owner never corrected
 * them. Revision 1 is the accept.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(logos_memory_records)`;
  if (columns.some((column) => column.name === "author")) return;
  yield* sql`ALTER TABLE logos_memory_records ADD COLUMN author TEXT NOT NULL DEFAULT 'owner'`;
  yield* sql`
    UPDATE logos_memory_records SET author = 'agent'
    WHERE extractor = 'proposal:agent' AND NOT EXISTS (
      SELECT 1 FROM logos_memory_revisions AS revision
      WHERE revision.memory_id = logos_memory_records.memory_id
        AND revision.revision > 1 AND revision.actor = 'owner'
    )
  `;
});
