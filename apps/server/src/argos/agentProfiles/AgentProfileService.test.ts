import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  AgentProfileId,
  OWNER_AGENT_SPAWN_POLICY,
  ThreadId,
  type AgentProfileChildCreateInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import AgentProfilesMigration from "../../persistence/PraxisMigrations/002_AgentProfiles.ts";
import AgentProfileLineageMigration from "../../persistence/PraxisMigrations/003_AgentProfileLineage.ts";
import * as AgentProfileService from "./AgentProfileService.ts";
import * as AgentProfileStore from "./AgentProfileStore.ts";

const database = NodeSqliteClient.layer({ filename: ":memory:" });
const dependencies = Layer.mergeAll(database, NodeServices.layer, NodeCrypto.layer);
const storeLayer = AgentProfileStore.layer.pipe(Layer.provideMerge(dependencies));
const serviceLayer = AgentProfileService.layer.pipe(Layer.provideMerge(storeLayer));

/** The worker-backed client a server runs, whose statements really interleave across fibers. */
const fileServiceLayer = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agent-profiles-" });
    const path = yield* Path.Path;
    return AgentProfileService.layer.pipe(
      Layer.provideMerge(AgentProfileStore.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          NodeSqliteClient.layer({
            filename: path.join(directory, "profiles.sqlite"),
            writerWorker: true,
          }),
          NodeCrypto.layer,
        ),
      ),
    );
  }),
).pipe(Layer.provide(NodeServices.layer));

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
      yield* AgentProfileLineageMigration;
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;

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
      yield* AgentProfileLineageMigration;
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
      yield* AgentProfileLineageMigration;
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
      yield* AgentProfileLineageMigration;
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

  it.effect("keeps one front desk and clears it when the lead is archived or unpinned", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const first = yield* service.create({ ...createInput, name: "First" });
      const second = yield* service.create({ ...createInput, name: "Second" });

      expect((yield* service.update({ profileId: first.id, frontDesk: true })).frontDesk).toBe(
        true,
      );
      // Pinning another root moves the front desk; the old one is cleared in the same write.
      yield* service.update({ profileId: second.id, frontDesk: true });
      expect((yield* service.get(first.id)).frontDesk).toBe(false);
      expect((yield* service.get(second.id)).frontDesk).toBe(true);

      // Reversible: unpinning leaves no front desk.
      yield* service.update({ profileId: second.id, frontDesk: false });
      expect((yield* service.get(second.id)).frontDesk).toBe(false);

      // An archived lead stays out of every live list, whatever its stored flag says.
      yield* service.update({ profileId: first.id, frontDesk: true });
      yield* service.archive(first.id);
      expect((yield* service.list({ includeArchived: false })).map((p) => p.id)).toEqual([
        second.id,
      ]);
      expect(
        (yield* service.list({ includeArchived: true })).find((p) => p.id === first.id),
      ).toMatchObject({ frontDesk: true });
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("an edit racing an archive or another pin never undoes it", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const names = ["A", "B", "C"];
      const bots = yield* Effect.forEach(names, (name) => service.create({ ...createInput, name }));

      yield* Effect.forEach(bots, (bot) => service.update({ profileId: bot.id, frontDesk: true }), {
        concurrency: "unbounded",
      });
      const pinned = (yield* service.list({ includeArchived: true })).filter(
        (bot) => bot.frontDesk === true,
      );
      expect(pinned).toHaveLength(1);

      // The edit may land first or be refused, but the bot stays archived.
      const target = bots[0]!;
      yield* Effect.all(
        [
          service.update({ profileId: target.id, instructions: "Late edit." }).pipe(Effect.result),
          service.archive(target.id),
        ],
        { concurrency: "unbounded" },
      );
      expect((yield* service.get(target.id)).archivedAt).not.toBeNull();
    }).pipe(Effect.provide(fileServiceLayer)),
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

const callerThreadId = ThreadId.make("thread:caller");

const childInput = (
  overrides: Partial<AgentProfileChildCreateInput> = {},
): AgentProfileChildCreateInput => ({
  name: "Child Reviewer",
  instructions: "Review one dimension.",
  ...overrides,
});

const spawnLayer = serviceLayer;

describe("AgentProfile bot spawning", () => {
  it.effect("a bot creates a bot: lineage, narrowed policy, and an audit event", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 3 },
        runtimeModeCeiling: "auto",
        toolAccess: { tools: ["delegate_task", "t3_thread_read"], skills: ["research"] },
      });

      const spawned = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput(),
        "request-1",
      );
      expect(spawned.child.parentProfileId).toBe(parent.id);
      expect(spawned.child.depth).toBe(1);
      expect(spawned.child.createdByThreadId).toBe(callerThreadId);
      expect(spawned.child.createdBy).toMatchObject({
        kind: "agent",
        profileId: parent.id,
        threadId: callerThreadId,
      });
      // Inherited: one level less deep, the parent's ceiling, tools and model.
      expect(spawned.child.spawnPolicy).toEqual({
        canCreateAgents: true,
        maxChildDepth: 2,
        maxChildren: 3,
      });
      expect(spawned.child.runtimeModeCeiling).toBe("auto");
      expect(spawned.child.toolAccess).toEqual(parent.toolAccess);

      const lineage = yield* service.lineage(spawned.child.id);
      expect(lineage.parent?.id).toBe(parent.id);
      expect(lineage.auditEvents.map((event) => event.type)).toContain("profile.spawned");
      expect(lineage.auditEvents[0]?.threadId).toBe(callerThreadId);
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("refuses a child that adds a tool or skill", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Limited Parent",
        toolAccess: { tools: ["delegate_task"], skills: ["research"] },
      });
      const addedTool = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ toolAccess: { tools: ["delegate_task", "bot_create"], skills: [] } }),
          "request-2",
        )
        .pipe(Effect.flip);
      expect(addedTool._tag).toBe("AgentProfileSpawnDeniedError");
      expect(addedTool._tag === "AgentProfileSpawnDeniedError" && addedTool.reason).toBe(
        "tool-access",
      );
      const addedSkill = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ toolAccess: { tools: [], skills: ["research", "deploy"] } }),
          "request-3",
        )
        .pipe(Effect.flip);
      expect(addedSkill._tag).toBe("AgentProfileSpawnDeniedError");
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("refuses a child that raises the runtime-mode ceiling", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Capped Parent",
        runtimeModeCeiling: "auto",
      });
      const refused = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ runtimeModeCeiling: "full-access" }),
          "request-4",
        )
        .pipe(Effect.flip);
      expect(refused._tag).toBe("AgentProfileSpawnDeniedError");
      expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe(
        "runtime-mode",
      );
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("refuses a child that picks a model outside the parent's pin", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Pinned Parent",
        modelPreference: { instanceId: "codex" as never, model: "gpt-5" },
      });
      const refused = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({
            modelPreference: { instanceId: "claudeAgent" as never, model: "opus" },
          }),
          "request-5",
        )
        .pipe(Effect.flip);
      expect(refused._tag).toBe("AgentProfileSpawnDeniedError");
      expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe(
        "model-not-allowed",
      );
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("a helper running as a bot creates no child beyond its own thread's limits", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const broad = yield* service.create({
        ...createInput,
        name: "Broad Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 3 },
      });
      const spent = yield* service
        .createChild(broad.id, callerThreadId, childInput(), "helper-spent", {
          runtimeMode: "full-access",
          spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 3 },
        })
        .pipe(Effect.flip);
      expect(spent._tag === "AgentProfileSpawnDeniedError" && spent.reason).toBe("depth-limit");

      const limited = {
        runtimeMode: "approval-required" as const,
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
        toolAccess: { tools: ["delegate_task"], skills: [] },
      };
      const raised = yield* service
        .createChild(
          broad.id,
          callerThreadId,
          childInput({ runtimeModeCeiling: "full-access" }),
          "helper-raised",
          limited,
        )
        .pipe(Effect.flip);
      expect(raised._tag === "AgentProfileSpawnDeniedError" && raised.reason).toBe("runtime-mode");

      const { child } = yield* service.createChild(
        broad.id,
        callerThreadId,
        childInput(),
        "helper-inherits",
        limited,
      );
      expect(child).toMatchObject({
        runtimeModeCeiling: "approval-required",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
        toolAccess: { tools: ["delegate_task"], skills: [] },
      });
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("refuses a child spawn policy that is not strictly narrower", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Policy Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 3 },
      });
      const sameDepth = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 1 } }),
          "request-6",
        )
        .pipe(Effect.flip);
      expect(sameDepth._tag).toBe("AgentProfileSpawnDeniedError");
      expect(sameDepth._tag === "AgentProfileSpawnDeniedError" && sameDepth.reason).toBe(
        "spawn-policy",
      );
      const tooManyChildren = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 9 } }),
          "request-7",
        )
        .pipe(Effect.flip);
      expect(tooManyChildren._tag).toBe("AgentProfileSpawnDeniedError");
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("a grandchild at the depth limit is refused", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Depth Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
      });
      const child = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ name: "Depth Child" }),
        "request-8",
      );
      expect(child.child.spawnPolicy.canCreateAgents).toBe(false);
      const grandchild = yield* service
        .createChild(
          child.child.id,
          callerThreadId,
          childInput({ name: "Depth Grandchild" }),
          "request-9",
        )
        .pipe(Effect.flip);
      expect(grandchild._tag).toBe("AgentProfileSpawnDeniedError");
      expect(grandchild._tag === "AgentProfileSpawnDeniedError" && grandchild.reason).toBe(
        "depth-limit",
      );
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("concurrent creates cannot exceed the child limit", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Busy Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 2 },
      });
      const attempts = yield* Effect.all(
        Array.from({ length: 5 }, (_, index) =>
          service
            .createChild(
              parent.id,
              callerThreadId,
              childInput({ name: `Concurrent Child ${index}` }),
              `concurrent-${index}`,
            )
            .pipe(Effect.result),
        ),
        { concurrency: "unbounded" },
      );
      const created = attempts.filter((attempt) => attempt._tag === "Success");
      const refused = attempts.filter((attempt) => attempt._tag === "Failure");
      expect(created).toHaveLength(2);
      expect(refused).toHaveLength(3);
      for (const attempt of refused) {
        expect(
          attempt._tag === "Failure" && attempt.failure._tag === "AgentProfileSpawnDeniedError",
        ).toBe(true);
      }
      expect((yield* service.lineage(parent.id)).children).toHaveLength(2);
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("replays an idempotent request and conflicts on a changed one", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({ ...createInput, name: "Replay Parent" });
      const first = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ name: "Replay Child" }),
        "request-replay",
      );
      const replay = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ name: "Replay Child" }),
        "request-replay",
      );
      expect(replay.child.id).toBe(first.child.id);
      expect(replay.auditEvent.id).toBe(first.auditEvent.id);
      const conflict = yield* service
        .createChild(
          parent.id,
          callerThreadId,
          childInput({ name: "Replay Child", instructions: "Changed." }),
          "request-replay",
        )
        .pipe(Effect.flip);
      expect(conflict._tag).toBe("AgentProfileSpawnConflictError");
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("archiving a parent keeps its children usable but stops their spawns", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Archived Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 3 },
      });
      const child = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ name: "Kept Child" }),
        "request-10",
      );
      yield* service.archive(parent.id);

      // The child is not archived, and a launch may still resolve it.
      expect((yield* service.get(child.child.id)).archivedAt).toBeNull();
      // The ancestry check the spawn surfaces use names the archived ancestor.
      expect((yield* service.archivedInLineage(child.child.id))?.id).toBe(parent.id);
      expect(yield* service.archivedInLineage(parent.id)).not.toBeNull();
      const resolved = yield* service.resolve({
        parent: { runtimeMode: "full-access", spawnPolicy: OWNER_AGENT_SPAWN_POLICY },
        profileId: child.child.id,
      });
      expect(resolved.binding?.profileId).toBe(child.child.id);

      const refused = yield* service
        .createChild(
          child.child.id,
          callerThreadId,
          childInput({ name: "Orphan Grandchild" }),
          "request-11",
        )
        .pipe(Effect.flip);
      expect(refused._tag).toBe("AgentProfileSpawnDeniedError");
      expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe(
        "ancestor-archived",
      );
    }).pipe(Effect.provide(spawnLayer)),
  );
});
