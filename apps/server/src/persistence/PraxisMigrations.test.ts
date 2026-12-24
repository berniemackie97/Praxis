import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import AgentProfilesMigration from "./PraxisMigrations/002_AgentProfiles.ts";
import AgentProfileLineageMigration from "./PraxisMigrations/003_AgentProfileLineage.ts";
import AgentProfileLiveNamesMigration from "./PraxisMigrations/004_AgentProfileLiveNames.ts";
import LogosMemoryMigration from "./PraxisMigrations/008_LogosMemory.ts";
import LogosMemoryAuthorMigration from "./PraxisMigrations/013_LogosMemoryAuthor.ts";
import { checkMigrations, praxisMigrationManifest, runMigrations } from "./Migrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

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
        "bot_organization",
        "bot_parts",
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

  const openRolledBackDatabase = (
    rollBack: (sql: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>,
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-praxis-upgrade-" });
      const dbPath = path.join(directory, "state.sqlite");
      // A full install, rolled back to an older build's fork ledger while upstream stays current.
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations();
        yield* rollBack(sql);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      return dbPath;
    });

  const assertForkLedgerCurrent = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ledger = yield* sql<{ readonly migration_id: number }>`
      SELECT migration_id FROM praxis_sql_migrations ORDER BY migration_id
    `;
    assert.deepStrictEqual(
      ledger.map(({ migration_id }) => migration_id),
      praxisMigrationManifest.map(([id]) => id),
    );
  });

  it.effect("startup applies fork migrations the upstream ledger already skipped", () =>
    Effect.gen(function* () {
      const dbPath = yield* openRolledBackDatabase((sql) =>
        Effect.gen(function* () {
          yield* sql`DROP TABLE logos_memory_records`;
          yield* sql`DROP TABLE workflow_step_attempts`;
          yield* sql`DELETE FROM praxis_sql_migrations WHERE migration_id >= 8`;
        }),
      );

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master
          WHERE type = 'table' AND name IN ('logos_memory_records', 'workflow_step_attempts')
        `;
        assert.deepStrictEqual(tables.map(({ name }) => name).sort(), [
          "logos_memory_records",
          "workflow_step_attempts",
        ]);
        yield* assertForkLedgerCurrent;
      }).pipe(Effect.provide(SqlitePersistence.layerFromPath(dbPath)));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("startup applies a fork migration recorded behind a newer one", () =>
    Effect.gen(function* () {
      const dbPath = yield* openRolledBackDatabase((sql) =>
        Effect.gen(function* () {
          yield* sql`DROP TABLE logos_memory_records`;
          yield* sql`DELETE FROM praxis_sql_migrations WHERE migration_id = 8`;
        }),
      );

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [table] = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'logos_memory_records'
        `;
        assert.strictEqual(table?.name, "logos_memory_records");
        yield* assertForkLedgerCurrent;
      }).pipe(Effect.provide(SqlitePersistence.layerFromPath(dbPath)));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the owner's words from agents when memory gains an author", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* LogosMemoryMigration;
      const at = "2026-12-20T00:00:00.000Z";
      const seed = [
        ["owner-rule", "proposal:owner", ["owner"]],
        ["extracted", "proposal:extraction", ["owner"]],
        ["bot-note", "proposal:agent", ["owner"]],
        ["bot-note-fixed-by-bot", "proposal:agent", ["owner", "bot:profile:iris"]],
        ["bot-note-fixed-by-owner", "proposal:agent", ["owner", "owner"]],
      ] as const;
      for (const [id, extractor, actors] of seed) {
        yield* sql`
          INSERT INTO logos_memory_records (
            memory_id, scope_kind, scope_ref, kind, text, status, sensitivity, confidence,
            importance, revision, extractor, created_at, updated_at
          ) VALUES (${id}, 'bot', 'profile:iris', 'procedural.rule', 'Text.', 'active', 'internal',
                    1, 1, ${actors.length}, ${extractor}, ${at}, ${at})
        `;
        for (const [index, actor] of actors.entries()) {
          yield* sql`
            INSERT INTO logos_memory_revisions (memory_id, revision, text, actor, created_at)
            VALUES (${id}, ${index + 1}, 'Text.', ${actor}, ${at})
          `;
        }
      }
      yield* LogosMemoryAuthorMigration;
      const rows = yield* sql<{ readonly memory_id: string }>`
        SELECT memory_id FROM logos_memory_records WHERE author = 'agent' ORDER BY memory_id
      `;
      assert.deepStrictEqual(
        rows.map((row) => row.memory_id),
        ["bot-note", "bot-note-fixed-by-bot"],
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  const assertBadState = (
    error: { readonly _tag: string; readonly message: string },
    snippet: string,
  ) => {
    assert.strictEqual(error._tag, "MigrationError");
    assert.isTrue("kind" in error && error.kind === "BadState");
    assert.include(error.message, snippet);
  };

  it.effect("treats the never-shipped gap id 7 as current and rejects a stray row at 7", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      assert.isFalse(new Set<number>(praxisMigrationManifest.map(([id]) => id)).has(7));

      const state = yield* checkMigrations();
      assert.isFalse(state.pending);
      assert.deepStrictEqual(state.praxisPending, []);

      // Current DB with the manifest gap succeeds without write locks or DDL.
      yield* sql`PRAGMA query_only = ON`;
      assert.deepStrictEqual(yield* runMigrations(), []);
      yield* sql`PRAGMA query_only = OFF`;

      yield* sql`INSERT INTO praxis_sql_migrations (migration_id, name) VALUES (7, 'NeverShipped')`;
      assertBadState(
        yield* Effect.flip(runMigrations()),
        "7_NeverShipped (this build has no fork migration 7)",
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("refuses renamed or unknown fork migrations before writing or checkpointing WAL", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      // 1. Renamed fork migration: refused before journal_mode = WAL or any upstream migration.
      const renamedDbPath = yield* openRolledBackDatabase((sql) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = (SELECT MAX(migration_id) FROM effect_sql_migrations)`;
          yield* sql`UPDATE praxis_sql_migrations SET name = 'OldLogosMemory' WHERE migration_id = 8`;
        }),
      );
      const renamedBefore = yield* fs.readFile(renamedDbPath);
      assertBadState(
        yield* Effect.void.pipe(
          Effect.provide(SqlitePersistence.layerFromPath(renamedDbPath)),
          Effect.flip,
        ),
        "8_LogosMemory (recorded: OldLogosMemory)",
      );
      assert.deepEqual(yield* fs.readFile(renamedDbPath), renamedBefore);

      // 2. Newer fork migration committed only in WAL: refused read-only without checkpointing.
      const walDbPath = yield* openRolledBackDatabase(() => Effect.void);
      const { main, wal } = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA journal_mode = WAL`;
        const main = yield* fs.readFile(walDbPath);
        yield* sql`INSERT INTO praxis_sql_migrations (migration_id, name) VALUES (9999, 'FutureForkFeature')`;
        return { main, wal: yield* fs.readFile(`${walDbPath}-wal`) };
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: walDbPath })));
      yield* fs.writeFile(walDbPath, main);
      yield* fs.writeFile(`${walDbPath}-wal`, wal);

      const opened: Array<NodeSqliteClient.SqliteClientConfig> = [];
      const recordingLayer = Layer.succeed(SqlitePersistence.SqliteClientLayer, (config) => {
        opened.push(config);
        return NodeSqliteClient.layer(config);
      });
      assertBadState(
        yield* Effect.void.pipe(
          Effect.provide(
            SqlitePersistence.layerFromPath(walDbPath).pipe(Layer.provide(recordingLayer)),
          ),
          Effect.flip,
        ),
        "9999_FutureForkFeature (this build has no fork migration 9999)",
      );
      assert.isTrue(
        opened.some((config) => config.filename === walDbPath && config.readonly === true),
      );
      assert.isFalse(opened.some((config) => !config.readonly));
      assert.deepEqual(yield* fs.readFile(walDbPath), main);
      assert.deepEqual(yield* fs.readFile(`${walDbPath}-wal`), wal);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
