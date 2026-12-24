import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `looked_at` is when a bot last looked through its chats for repeated work. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_learning_days)`;
  if (columns.some(({ name }) => name === "looked_at")) return;
  yield* sql`ALTER TABLE bot_learning_days ADD COLUMN looked_at TEXT`;
});
