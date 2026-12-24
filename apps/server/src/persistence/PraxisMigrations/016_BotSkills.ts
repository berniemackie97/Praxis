import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `looked` marks the days a bot looked through its chats for repeated work. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(bot_learning_days)`;
  if (columns.some(({ name }) => name === "looked")) return;
  yield* sql`ALTER TABLE bot_learning_days ADD COLUMN looked INTEGER NOT NULL DEFAULT 0`;
});
