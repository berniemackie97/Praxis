import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import AgentProfilesMigration from "./PraxisMigrations/002_AgentProfiles.ts";
import AgentProfileLineageMigration from "./PraxisMigrations/003_AgentProfileLineage.ts";
import AgentProfileLiveNamesMigration from "./PraxisMigrations/004_AgentProfileLiveNames.ts";
import { praxisMigrationManifest, runMigrations } from "./Migrations.ts";

describe("fork migration ledger", () => {
  it.effect("records fork migrations in their own table, apart from upstream's", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();

      const praxis = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM praxis_sql_migrations ORDER BY migration_id
      `;
      assert.deepStrictEqual(
        praxis.map((row) => [row.migration_id, row.name]),
        praxisMigrationManifest.map(([id, name]) => [id, name]),
      );
      // The fork's migration never enters upstream's ledger, so upstream numbers stay free.
      const upstream = yield* sql`
        SELECT migration_id FROM effect_sql_migrations WHERE name = 'ProjectionProjectsKind'
      `;
      assert.deepStrictEqual(upstream, []);

      // Idempotent: a second run records nothing new.
      assert.deepStrictEqual(yield* runMigrations(), []);
      const again = yield* sql`SELECT migration_id FROM praxis_sql_migrations`;
      assert.lengthOf(again, praxisMigrationManifest.length);

      // The fork columns exist on a fresh database.
      const columns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(projection_projects)
      `;
      assert.isTrue(columns.some((column) => column.name === "kind"));
      const profileColumns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(agent_profiles)
      `;
      for (const column of [
        "parent_profile_id",
        "depth",
        "created_by_thread_id",
        "live_child_count",
      ]) {
        assert.isTrue(profileColumns.some((candidate) => candidate.name === column));
      }
      const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table'
      `;
      for (const table of [
        "agent_profile_spawn_receipts",
        "agent_profile_audit_events",
        "agent_profile_projects",
        "logos_memory_records",
        "logos_memory_revisions",
        "logos_memory_evidence",
        "logos_memory_usage",
        "logos_memory_proposals",
        "workflow_step_attempts",
      ]) {
        assert.isTrue(tables.some((candidate) => candidate.name === table));
      }
      const indexes = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'index'
      `;
      assert.isTrue(
        indexes.some((candidate) => candidate.name === "agent_profile_projects_project_idx"),
      );
      // One extraction per settled turn and text: the proposal replay key.
      assert.isTrue(
        indexes.some((candidate) => candidate.name === "logos_memory_proposals_turn_text_idx"),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("the live-name rebuild keeps every profile and its child count", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* sql`
        INSERT INTO agent_profiles (
          profile_id, name_key, archived_at, created_at, updated_at, payload_json,
          parent_profile_id, depth, created_by_thread_id, live_child_count
        ) VALUES
          ('lead', 'lead', NULL, 'c', 'u', '{"a":1}', NULL, 0, NULL, 3),
          ('old', 'old', 'x', 'c', 'u', '{"b":2}', 'lead', 1, 'thread:1', 0)
      `;
      const before = yield* sql`SELECT * FROM agent_profiles ORDER BY profile_id`;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileLiveNamesMigration;
      const after = yield* sql`SELECT * FROM agent_profiles ORDER BY profile_id`;
      assert.deepStrictEqual(after, before);

      // An archived bot's name is free; a live one's is not.
      const insert = (id: string, name: string) => sql`
        INSERT INTO agent_profiles (profile_id, name_key, created_at, updated_at, payload_json)
        VALUES (${id}, ${name}, 'c', 'u', '{}')
      `;
      yield* insert("new", "old");
      assert.equal((yield* Effect.exit(insert("clash", "lead")))._tag, "Failure");
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
