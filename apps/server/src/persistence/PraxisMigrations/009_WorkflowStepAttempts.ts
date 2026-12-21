import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Every try of a workflow step, kept after the step's own row moves on: when it started and
 * ended, what it produced and why it failed. The step row has the latest state; this has the
 * history a person reads to see whether a step failed once or five times, and what each try said.
 * Runs are pruned with their steps, so the rows of a run go together.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS workflow_step_attempts (
      run_id TEXT NOT NULL,
      step_name TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT,
      result_json TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      PRIMARY KEY (run_id, step_name, attempt)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS workflow_step_attempts_run
    ON workflow_step_attempts (run_id, started_at)
  `;
});
