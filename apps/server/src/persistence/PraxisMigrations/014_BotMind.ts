import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { memoryTerms } from "../../logos/memoryTerms.ts";

/**
 * Forgetting now deletes, so memories that were only hidden are deleted here.
 * `logos_memory_forgotten` holds message ids, never text.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(logos_memory_records)`;
  if (!columns.some((column) => column.name === "mind_json")) {
    yield* sql`ALTER TABLE logos_memory_records ADD COLUMN mind_json TEXT`;
  }
  // Recall offers a memory to a turn. `shown` means the reply used it.
  const usage = yield* sql<{ readonly name: string }>`PRAGMA table_info(logos_memory_usage)`;
  if (!usage.some((column) => column.name === "shown")) {
    yield* sql`ALTER TABLE logos_memory_usage ADD COLUMN shown INTEGER NOT NULL DEFAULT 0`;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_usage_shown_idx
    ON logos_memory_usage (used_at) WHERE shown = 1
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_terms (
      term TEXT NOT NULL,
      memory_id TEXT NOT NULL,
      PRIMARY KEY (term, memory_id)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_terms_memory_idx ON logos_memory_terms (memory_id)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_forgotten (
      scope_kind TEXT NOT NULL,
      scope_ref TEXT NOT NULL,
      message_ref TEXT NOT NULL,
      forgotten_at TEXT NOT NULL,
      PRIMARY KEY (scope_kind, scope_ref, message_ref)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_learning_jobs (
      thread_id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL,
      due_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      lease_until TEXT,
      learned_to TEXT NOT NULL,
      context_from TEXT NOT NULL DEFAULT '',
      waiting INTEGER NOT NULL DEFAULT 0
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS bot_learning_jobs_due_idx ON bot_learning_jobs (due_at)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_learning_days (
      profile_id TEXT NOT NULL,
      day TEXT NOT NULL,
      calls INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      learned_at TEXT,
      paused TEXT,
      PRIMARY KEY (profile_id, day)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_mind_sessions (
      provider_thread_id TEXT NOT NULL,
      native_id TEXT NOT NULL,
      given_json TEXT NOT NULL,
      PRIMARY KEY (provider_thread_id, native_id)
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_handover_asks (
      request_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      receiver TEXT NOT NULL,
      task TEXT NOT NULL,
      does_json TEXT NOT NULL,
      who_json TEXT NOT NULL,
      asked_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS bot_task_origins (
      thread_id TEXT PRIMARY KEY,
      giver_thread_id TEXT NOT NULL,
      givers_json TEXT NOT NULL,
      does_json TEXT NOT NULL,
      who_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    INSERT OR IGNORE INTO logos_memory_forgotten (scope_kind, scope_ref, message_ref, forgotten_at)
    SELECT record.scope_kind, record.scope_ref, evidence.ref, COALESCE(record.revoked_at, record.updated_at)
    FROM logos_memory_records AS record
    JOIN logos_memory_evidence AS evidence ON evidence.memory_id = record.memory_id
    WHERE record.status = 'revoked' AND evidence.kind = 'message'
  `;
  for (const table of [
    "logos_memory_evidence",
    "logos_memory_revisions",
    "logos_memory_usage",
    "logos_memory_proposals",
  ]) {
    yield* sql`
      DELETE FROM ${sql(table)} WHERE memory_id IN (
        SELECT memory_id FROM logos_memory_records WHERE status = 'revoked'
      )
    `;
  }
  yield* sql`DELETE FROM logos_memory_records WHERE status = 'revoked'`;

  const records = yield* sql<{ readonly memory_id: string; readonly text: string }>`
    SELECT memory_id, text FROM logos_memory_records WHERE status = 'active'
  `;
  for (const record of records) {
    const terms = memoryTerms(record.text).map<Record<string, unknown>>((term) => ({
      term,
      memory_id: record.memory_id,
    }));
    if (Arr.isReadonlyArrayNonEmpty(terms)) {
      yield* sql`INSERT OR IGNORE INTO logos_memory_terms ${sql.insert(terms)}`;
    }
  }
});
