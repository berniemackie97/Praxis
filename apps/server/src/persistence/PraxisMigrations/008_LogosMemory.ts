import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Logos memory v0: reviewed records with immutable revisions and evidence, the usage trail recall
 * leaves, and proposals that never enter recall until accepted. Memory ids are the record's whole
 * identity; scope columns are the only index a search needs. Tombstones stay rows: forgetting
 * revokes and keeps history, it never deletes.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_records (
      memory_id TEXT PRIMARY KEY,
      scope_kind TEXT NOT NULL,
      scope_ref TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL,
      sensitivity TEXT NOT NULL,
      confidence REAL NOT NULL,
      importance REAL NOT NULL,
      revision INTEGER NOT NULL,
      superseded_by TEXT,
      revoked_at TEXT,
      revoked_reason TEXT,
      extractor TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_records_scope_idx
    ON logos_memory_records (scope_kind, scope_ref, status, updated_at, memory_id)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_records_status_idx
    ON logos_memory_records (status, updated_at, memory_id)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_revisions (
      memory_id TEXT NOT NULL REFERENCES logos_memory_records(memory_id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      text TEXT NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (memory_id, revision)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_evidence (
      memory_id TEXT NOT NULL REFERENCES logos_memory_records(memory_id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      quote TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (memory_id, revision, kind, ref)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_usage (
      memory_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      rank INTEGER NOT NULL,
      used_at TEXT NOT NULL,
      PRIMARY KEY (memory_id, thread_id, turn_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_usage_turn_idx
    ON logos_memory_usage (thread_id, turn_id, rank)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS logos_memory_proposals (
      proposal_id TEXT PRIMARY KEY,
      thread_id TEXT,
      turn_id TEXT,
      scope_kind TEXT NOT NULL,
      scope_ref TEXT NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      confidence REAL NOT NULL,
      importance REAL NOT NULL,
      status TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by TEXT,
      review_reason TEXT,
      memory_id TEXT
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS logos_memory_proposals_status_idx
    ON logos_memory_proposals (status, created_at, proposal_id)
  `;
  // One extraction per settled turn and text is idempotent; a reviewed row still blocks a replay.
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS logos_memory_proposals_turn_text_idx
    ON logos_memory_proposals (thread_id, turn_id, text)
    WHERE thread_id IS NOT NULL AND turn_id IS NOT NULL
  `;
});
