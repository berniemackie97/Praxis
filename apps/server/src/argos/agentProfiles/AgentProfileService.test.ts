import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { AgentProfileId, OWNER_AGENT_SPAWN_POLICY } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import AgentProfilesMigration from "../../persistence/PraxisMigrations/002_AgentProfiles.ts";
import * as AgentProfileService from "./AgentProfileService.ts";
import * as AgentProfileStore from "./AgentProfileStore.ts";

const database = NodeSqliteClient.layer({ filename: ":memory:" });
const dependencies = Layer.mergeAll(database, NodeServices.layer, NodeCrypto.layer);
const storeLayer = AgentProfileStore.layer.pipe(Layer.provideMerge(dependencies));
const serviceLayer = AgentProfileService.layer.pipe(Layer.provideMerge(storeLayer));

const owner = { kind: "owner" } as const;
const parent = {
  runtimeMode: "approval-required" as const,
  spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
};

const createInput = {
  name: "Reviewer",
  description: "Reviews changes",
  instructions: "Review carefully.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 3 },
  createdBy: owner,
};

describe("AgentProfile store and service", () => {
  it.effect("creates, reads and lists profiles; the migration is idempotent", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* AgentProfilesMigration;
      yield* AgentProfilesMigration;

      const service = yield* AgentProfileService.AgentProfileService;
      const created = yield* service.create(createInput);
      expect(created.name).toBe("Reviewer");
      expect(created.archivedAt).toBeNull();

      const read = yield* service.get(created.id);
      expect(read.id).toBe(created.id);
      expect((yield* service.list({ includeArchived: false })).map((p) => p.id)).toEqual([
        created.id,
      ]);
      // A row written before the payload was read proves the table, not just the cache.
      const rows = yield* sql<{ readonly profile_id: string }>`
        SELECT profile_id FROM agent_profiles
      `;
      expect(rows.map((row) => row.profile_id)).toEqual([created.id]);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("refuses a duplicate name regardless of case", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      yield* service.create(createInput);
      const error = yield* service
        .create({ ...createInput, name: "  reviewer " })
        .pipe(Effect.flip);
      expect(error._tag).toBe("AgentProfileNameConflictError");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("updates, renames with uniqueness, archives and hides", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const first = yield* service.create(createInput);
      const second = yield* service.create({ ...createInput, name: "Builder" });

      const updated = yield* service.update({
        profileId: first.id,
        instructions: "Review even more carefully.",
        description: null,
      });
      expect(updated.instructions).toBe("Review even more carefully.");
      expect(updated.description).toBeUndefined();

      const renameConflict = yield* service
        .update({ profileId: second.id, name: "Reviewer" })
        .pipe(Effect.flip);
      expect(renameConflict._tag).toBe("AgentProfileNameConflictError");

      const archived = yield* service.archive(first.id);
      expect(archived.archivedAt).not.toBeNull();
      expect((yield* service.list({ includeArchived: false })).map((p) => p.id)).toEqual([
        second.id,
      ]);
      expect((yield* service.list({ includeArchived: true })).map((p) => p.id).sort()).toEqual(
        [first.id, second.id].sort(),
      );
      // Archiving again is idempotent and keeps the first timestamp.
      expect((yield* service.archive(first.id)).archivedAt).toEqual(archived.archivedAt);
      const editArchived = yield* service
        .update({ profileId: first.id, instructions: "new" })
        .pipe(Effect.flip);
      expect(editArchived._tag).toBe("AgentProfileArchivedError");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("resolves a profile under the parent and refuses unknown or archived ids", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const profile = yield* service.create(createInput);

      const plain = yield* service.resolve({ parent });
      expect(plain).toEqual({
        ok: true,
        runtimeMode: "approval-required",
        spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
        binding: null,
      });

      const resolved = yield* service.resolve({ parent, profileId: profile.id });
      expect(resolved.binding?.profileId).toBe(profile.id);
      expect(resolved.binding?.spawnPolicy).toEqual({
        canCreateAgents: true,
        maxChildDepth: 2,
        maxChildren: 3,
      });

      // Editing the profile feeds later resolutions; the binding a live thread took is a snapshot.
      const taken = resolved.binding!;
      yield* service.update({ profileId: profile.id, instructions: "Edited later." });
      expect(
        (yield* service.resolve({ parent, profileId: profile.id })).binding?.instructions,
      ).toBe("Edited later.");
      expect(taken.instructions).toBe("Review carefully.");

      const unknown = yield* service
        .resolve({ parent, profileId: AgentProfileId.make("profile:missing") })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("AgentProfileNotFoundError");

      yield* service.archive(profile.id);
      const archived = yield* service.resolve({ parent, profileId: profile.id }).pipe(Effect.flip);
      expect(archived._tag).toBe("AgentProfileArchivedError");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("propagates a store error rather than returning an empty list", () =>
    Effect.gen(function* () {
      // No migration ran on this database, so the table is missing.
      const service = yield* AgentProfileService.AgentProfileService;
      const error = yield* service.list({ includeArchived: false }).pipe(Effect.flip);
      expect(error._tag).toBe("AgentProfileStoreError");
      expect(error.operation).toBe("list");
    }).pipe(Effect.provide(serviceLayer)),
  );
});
