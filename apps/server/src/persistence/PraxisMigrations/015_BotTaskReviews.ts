import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_task_reviews (
      thread_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      worker TEXT NOT NULL,
      accepted INTEGER NOT NULL,
      reviewed_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, run_id)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_task_reviews_worker_idx
    ON bot_task_reviews (worker, reviewed_at)
  `;
});
