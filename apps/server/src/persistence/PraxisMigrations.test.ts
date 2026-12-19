import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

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

      // The fork column exists on a fresh database.
      const columns = yield* sql<{ readonly name: string }>`
        PRAGMA table_info(projection_projects)
      `;
      assert.isTrue(columns.some((column) => column.name === "kind"));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
