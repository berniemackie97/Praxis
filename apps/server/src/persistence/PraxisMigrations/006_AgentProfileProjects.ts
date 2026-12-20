import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Bot project membership: a bot belongs to no project (unassigned/global), one, or many. The
 * pair is the key. `project_id` is deliberately not a foreign key, as project ids elsewhere in
 * this schema are not (`projection_threads.project_id`): a removed project must not silently
 * rewrite a bot's membership. The profile row owns the membership, so it cascades.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS agent_profile_projects (
      profile_id TEXT NOT NULL REFERENCES agent_profiles(profile_id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (profile_id, project_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS agent_profile_projects_project_idx
    ON agent_profile_projects (project_id, profile_id)
  `;
});
