import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  type AgentProfile,
  AgentProfileId,
  DEFAULT_AGENT_ORCHESTRATION_HINT,
  OWNER_AGENT_SPAWN_POLICY,
  type AgentProfileChildCreateInput,
  type AgentProfilesSubscribeResult,
  type BotGroup,
} from "@t3tools/contracts/agentProfile";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import AgentProfilesMigration from "../../persistence/PraxisMigrations/002_AgentProfiles.ts";
import AgentProfileLineageMigration from "../../persistence/PraxisMigrations/003_AgentProfileLineage.ts";
import AgentProfileLiveNamesMigration from "../../persistence/PraxisMigrations/004_AgentProfileLiveNames.ts";
import AgentProfileProjectsMigration from "../../persistence/PraxisMigrations/006_AgentProfileProjects.ts";
import BotOrganizationMigration from "../../persistence/PraxisMigrations/011_BotOrganization.ts";
import BotPartsMigration from "../../persistence/PraxisMigrations/012_BotParts.ts";
import * as AgentProfileService from "./AgentProfileService.ts";
import * as AgentProfileStore from "./AgentProfileStore.ts";
import * as BotMeeting from "./BotMeeting.ts";
import { botPlace, newBotRuntimeModeCeiling } from "./botManagement.ts";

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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;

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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const first = yield* service.create({
        ...createInput,
        toolAccess: { tools: ["delegate_task"], skills: [] },
      });
      const second = yield* service.create({ ...createInput, name: "Builder" });

      const updated = yield* service.update({
        profileId: first.id,
        instructions: "Review even more carefully.",
        appearance: {
          character: "Moth",
          color: "Honey",
          accessory: "Glasses",
          gesture: ["Tilt", "Bow"],
        },
        description: null,
        toolAccess: { tools: [], skills: ["research"] },
      });
      expect(updated.instructions).toBe("Review even more carefully.");
      expect(updated.description).toBeUndefined();
      expect((yield* service.get(first.id)).appearance).toEqual({
        character: "Moth",
        color: "Honey",
        accessory: "Glasses",
        gesture: ["Tilt", "Bow"],
      });
      expect(
        (yield* service.update({ profileId: first.id, appearance: null })).appearance,
      ).toBeUndefined();
      expect(updated.toolAccess).toEqual({ tools: [], skills: ["research"] });
      expect((yield* service.update({ profileId: first.id, toolAccess: null })).toolAccess).toBe(
        undefined,
      );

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

  it.effect("an archived bot frees its name and comes back once the name is free again", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const first = yield* service.create(createInput);
      yield* service.archive(first.id);
      const second = yield* service.create(createInput);

      const taken = yield* service.unarchive(first.id).pipe(Effect.flip);
      expect(taken._tag).toBe("AgentProfileNameConflictError");
      expect((yield* service.get(first.id)).archivedAt).not.toBeNull();

      yield* service.update({ profileId: second.id, name: "Second Reviewer" });
      expect((yield* service.unarchive(first.id)).archivedAt).toBeNull();
      // Restored, it is editable and can be retired again; each change keeps its own audit row.
      yield* service.update({ profileId: first.id, instructions: "Back." });
      yield* service.archive(first.id);
      expect(
        (yield* service.lineage(first.id)).auditEvents.map((event) => event.type).sort(),
      ).toEqual(["profile.archived", "profile.archived", "profile.unarchived"]);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("the owner moves a bot's mode ceiling either way", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const bot = yield* service.create(createInput);
      const owner = { runtimeMode: "full-access" as const, spawnPolicy: OWNER_AGENT_SPAWN_POLICY };
      for (const runtimeModeCeiling of ["approval-required", "full-access"] as const) {
        yield* service.update({ profileId: bot.id, runtimeModeCeiling });
        expect(
          (yield* service.resolve({ parent: owner, profileId: bot.id, projectId: null }))
            .runtimeMode,
        ).toBe(runtimeModeCeiling);
      }
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("resolves a profile under the parent and refuses unknown or archived ids", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const profile = yield* service.create(createInput);

      const plain = yield* service.resolve({ parent, projectId: null });
      expect(plain).toEqual({
        ok: true,
        runtimeMode: "approval-required",
        spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
        binding: null,
      });

      const resolved = yield* service.resolve({ parent, profileId: profile.id, projectId: null });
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
        (yield* service.resolve({ parent, profileId: profile.id, projectId: null })).binding
          ?.instructions,
      ).toBe("Edited later.");
      expect(taken.instructions).toBe("Review carefully.");

      const unknown = yield* service
        .resolve({ parent, profileId: AgentProfileId.make("profile:missing"), projectId: null })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("AgentProfileNotFoundError");

      yield* service.archive(profile.id);
      const archived = yield* service
        .resolve({ parent, profileId: profile.id, projectId: null })
        .pipe(Effect.flip);
      expect(archived._tag).toBe("AgentProfileArchivedError");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("a bot works in many projects, or everywhere when unassigned", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const projectA = ProjectId.make("project:a");
      const projectB = ProjectId.make("project:b");
      const bot = yield* service.create({ ...createInput, projectIds: [projectA, projectB] });

      expect((yield* service.get(bot.id)).projectIds).toEqual([projectA, projectB]);
      expect((yield* service.list({ includeArchived: false }))[0]?.projectIds).toEqual([
        projectA,
        projectB,
      ]);

      // The update replaces the whole set, and an empty one makes the bot global again.
      expect(
        (yield* service.update({ profileId: bot.id, projectIds: [projectB] })).projectIds,
      ).toEqual([projectB]);
      expect((yield* service.update({ profileId: bot.id, projectIds: [] })).projectIds).toEqual([]);

      // Archive and restore keep the membership they read, not an empty default.
      yield* service.update({ profileId: bot.id, projectIds: [projectA] });
      expect((yield* service.archive(bot.id)).projectIds).toEqual([projectA]);
      expect((yield* service.unarchive(bot.id)).projectIds).toEqual([projectA]);

      // A helper belongs where its parent belongs.
      const child = yield* service.createChild(
        bot.id,
        ThreadId.make("thread:caller"),
        { name: "Scoped Helper", instructions: "Help." },
        "scoped-helper",
      );
      expect(child.child.projectIds).toEqual([projectA]);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("refuses a bot outside its projects, and lets any eligible bot orchestrate", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const projectA = ProjectId.make("project:a");
      const projectB = ProjectId.make("project:b");
      const scoped = yield* service.create({
        ...createInput,
        name: "Scoped",
        projectIds: [projectA],
      });
      const global = yield* service.create({ ...createInput, name: "Global" });

      // Empty means everywhere; a non-empty set must contain the thread's project.
      expect(
        (yield* service.resolve({ parent, profileId: global.id, projectId: projectB })).binding
          ?.profileId,
      ).toBe(global.id);
      expect(
        (yield* service.resolve({ parent, profileId: scoped.id, projectId: projectA })).binding
          ?.profileId,
      ).toBe(scoped.id);
      const refused = yield* service
        .resolve({ parent, profileId: scoped.id, projectId: projectB })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("AgentProfileSpawnDeniedError");
      expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe(
        "project-scope",
      );

      yield* service.assertCallable({
        callerPolicy: undefined,
        profileIds: [scoped.id],
        projectId: projectA,
      });
      const callRefused = yield* service
        .assertCallable({ callerPolicy: undefined, profileIds: [scoped.id], projectId: projectB })
        .pipe(Effect.flip);
      expect(callRefused._tag).toBe("AgentProfileSpawnDeniedError");

      // Orchestration is a hint only: a "never" bot still resolves and can orchestrate its task.
      yield* service.update({ profileId: scoped.id, orchestration: "never" });
      expect(
        (yield* service.resolve({ parent, profileId: scoped.id, projectId: projectA })).binding
          ?.profileId,
      ).toBe(scoped.id);

      // Project-less contexts (`projectId: null`) fail closed for project-scoped bots while
      // still allowing unassigned/global bots.
      expect(
        (yield* service.resolve({ parent, profileId: global.id, projectId: null })).binding
          ?.profileId,
      ).toBe(global.id);
      const projectLessResolve = yield* service
        .resolve({ parent, profileId: scoped.id, projectId: null })
        .pipe(Effect.flip);
      expect(projectLessResolve._tag).toBe("AgentProfileSpawnDeniedError");
      expect(
        projectLessResolve._tag === "AgentProfileSpawnDeniedError" && projectLessResolve.reason,
      ).toBe("project-scope");
      const projectLessCall = yield* service
        .assertCallable({ callerPolicy: undefined, profileIds: [scoped.id], projectId: null })
        .pipe(Effect.flip);
      expect(projectLessCall._tag).toBe("AgentProfileSpawnDeniedError");

      // A parent reassigned out of the calling thread's project cannot create a child bot.
      const childRefused = yield* service
        .createChild(
          scoped.id,
          ThreadId.make("thread:wrong-project"),
          { name: "Cross-Project Child", instructions: "Help." },
          "cross-project-child",
          undefined,
          projectB,
        )
        .pipe(Effect.flip);
      expect(childRefused._tag).toBe("AgentProfileSpawnDeniedError");
      expect(childRefused._tag === "AgentProfileSpawnDeniedError" && childRefused.reason).toBe(
        "project-scope",
      );
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("insert is transactional: a failed project write never leaves a global profile", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const sql = yield* SqlClient.SqlClient;
      const service = yield* AgentProfileService.AgentProfileService;
      const badProject = ProjectId.make("project:abort-insert");
      yield* sql`
        CREATE TRIGGER abort_project_insert
        BEFORE INSERT ON agent_profile_projects
        WHEN NEW.project_id = 'project:abort-insert'
        BEGIN
          SELECT RAISE(ABORT, 'simulated project insert failure');
        END
      `;
      const error = yield* service
        .create({ ...createInput, name: "ScopedRollback", projectIds: [badProject] })
        .pipe(Effect.flip);
      expect(error._tag).toBe("AgentProfileStoreError");
      expect(error._tag === "AgentProfileStoreError" && error.operation).toBe("create");
      // Neither table may hold a partial row (which would silently make the bot global).
      expect(yield* service.list({ includeArchived: true })).toEqual([]);
      const links = yield* sql`SELECT * FROM agent_profile_projects`;
      expect(links).toEqual([]);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect(
    "hydrates membership solely from agent_profile_projects and ignores legacy or stale payload fields",
    () =>
      Effect.gen(function* () {
        yield* AgentProfilesMigration;
        yield* AgentProfileLineageMigration;
        yield* AgentProfileLiveNamesMigration;
        yield* AgentProfileProjectsMigration;
        yield* BotPartsMigration;
        const sql = yield* SqlClient.SqlClient;
        const service = yield* AgentProfileService.AgentProfileService;
        const staleProject = ProjectId.make("project:stale");
        const realProject = ProjectId.make("project:real");
        const legacyId = AgentProfileId.make("profile:legacy");
        const legacyPayload = JSON.stringify({
          id: legacyId,
          name: "Legacy",
          instructions: "Keep working.",
          spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
          frontDesk: true,
          projectIds: [staleProject],
          createdBy: { kind: "owner" },
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          archivedAt: null,
        });
        yield* sql`
          INSERT INTO agent_profiles (profile_id, name_key, created_at, updated_at, payload_json)
          VALUES (${legacyId}, 'legacy', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ${legacyPayload})
        `;
        yield* sql`
          INSERT INTO agent_profile_projects (profile_id, project_id, created_at)
          VALUES (${legacyId}, ${realProject}, '2026-01-01T00:00:00.000Z')
        `;

        const loaded = yield* service.get(legacyId);
        expect(loaded.projectIds).toEqual([realProject]);
        expect(loaded.orchestration).toBe("capable");
        expect("frontDesk" in loaded).toBe(false);
        expect((yield* service.list({ includeArchived: false }))[0]?.projectIds).toEqual([
          realProject,
        ]);
        // Stale project in payload_json is never accepted; realProject in join table is enforced.
        const staleRefused = yield* service
          .resolve({ parent, profileId: legacyId, projectId: staleProject })
          .pipe(Effect.flip);
        expect(staleRefused._tag).toBe("AgentProfileSpawnDeniedError");
        expect(
          (yield* service.resolve({ parent, profileId: legacyId, projectId: realProject })).binding
            ?.profileId,
        ).toBe(legacyId);
      }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("concurrent membership edits settle cleanly on one complete set", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const projectA = ProjectId.make("project:a");
      const projectB = ProjectId.make("project:b");
      const projectC = ProjectId.make("project:c");
      const bot = yield* service.create({ ...createInput, name: "Concurrent" });

      const sets: ReadonlyArray<ReadonlyArray<ProjectId>> = [
        [projectA],
        [projectB, projectC],
        [],
        [projectA, projectC],
      ];
      yield* Effect.forEach(
        sets,
        (projectIds) => service.update({ profileId: bot.id, projectIds }),
        { concurrency: "unbounded" },
      );
      const finalSet = [...(yield* service.get(bot.id)).projectIds].sort();
      expect(sets.map((candidate) => [...candidate].sort())).toContainEqual(finalSet);
    }).pipe(Effect.provide(fileServiceLayer)),
  );

  it.effect("the orchestration hint defaults to capable and is owner-editable", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const bot = yield* service.create(createInput);
      expect(bot.orchestration).toBe("capable");
      expect(
        (yield* service.update({ profileId: bot.id, orchestration: "preferred" })).orchestration,
      ).toBe("preferred");
      expect((yield* service.get(bot.id)).orchestration).toBe("preferred");
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("an edit racing an archive never undoes it", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const bot = yield* service.create({ ...createInput, name: "Racing" });

      // The edit may land first or be refused, but the bot stays archived.
      yield* Effect.all(
        [
          service.update({ profileId: bot.id, instructions: "Late edit." }).pipe(Effect.result),
          service.archive(bot.id),
        ],
        { concurrency: "unbounded" },
      );
      expect((yield* service.get(bot.id)).archivedAt).not.toBeNull();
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Parent",
        learns: "work",
        learnsFromChats: true,
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 3 },
        runtimeModeCeiling: "auto",
        toolAccess: { tools: ["delegate_task", "t3_thread_read"], skills: ["research"] },
      });

      const spawned = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ learns: "everything" }),
        "request-1",
      );
      expect(spawned.child.parentProfileId).toBe(parent.id);
      expect(spawned.child.depth).toBe(1);
      expect(spawned.child.learns).toBe("work");
      expect(spawned.child.learnsFromChats).toBe(true);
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
      expect(lineage.auditEvents[0]?.toolAccess).toEqual(parent.toolAccess);
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("refuses a child that adds a tool or skill", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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

  it.effect("a restored child takes its slot back, so its parent cannot exceed its limit", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const parent = yield* service.create({
        ...createInput,
        name: "Full Parent",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 1 },
      });
      const { child } = yield* service.createChild(
        parent.id,
        callerThreadId,
        childInput({ name: "Only Child" }),
        "slot-1",
      );
      yield* service.archive(child.id);
      yield* service.unarchive(child.id);
      const refused = yield* service
        .createChild(parent.id, callerThreadId, childInput({ name: "Extra" }), "slot-2")
        .pipe(Effect.flip);
      expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe("child-limit");
    }).pipe(Effect.provide(spawnLayer)),
  );

  it.effect("a subscriber sees every profile change without asking again", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      yield* BotOrganizationMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const seen = yield* Queue.unbounded<AgentProfilesSubscribeResult>();
      yield* Stream.runForEach(service.changes.pipe(Stream.take(4)), (change) =>
        Queue.offer(seen, change),
      ).pipe(Effect.forkChild);
      // The first snapshot proves the subscription is live before the write.
      expect(yield* Queue.take(seen)).toEqual({
        profiles: [],
        organization: { revision: 0, groups: [] },
        libraryVersion: "0:",
      });
      const created = yield* service.create(createInput);
      expect((yield* Queue.take(seen)).profiles.map((profile) => profile.id)).toEqual([created.id]);
      const updated = yield* service.update({ profileId: created.id, name: "Renamed" });
      expect((yield* Queue.take(seen)).profiles.map((profile) => profile.name)).toEqual([
        updated.name,
      ]);
      const organized = yield* service.organize({
        revision: 0,
        groups: [{ id: "a", name: "A", parentId: null, botIds: [created.id], tiers: [] }],
      });
      expect((yield* Queue.take(seen)).organization).toEqual(organized);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("stores bot teams whole, and a refused edit changes nothing", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      yield* BotOrganizationMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const store = yield* AgentProfileStore.AgentProfileStore;
      const lead = yield* service.create(createInput);
      const peer = yield* service.create({ ...createInput, name: "Peer" });
      const group = (id: string, fields: Partial<BotGroup> = {}): BotGroup => ({
        id,
        name: id,
        parentId: null,
        botIds: [],
        tiers: [],
        ...fields,
      });
      const tier = (id: string, botIds: BotGroup["botIds"] = []) => ({ id, name: id, botIds });

      const groups = [
        group("review", { parentId: "engineering", botIds: [peer.id] }),
        group("engineering", { tiers: [tier("leads", [lead.id]), tier("crew")] }),
      ];
      const saved = yield* service.organize({ revision: 0, groups });
      expect(saved).toEqual({ revision: 1, groups });

      const stale = yield* service.organize({ revision: 0, groups: [] }).pipe(Effect.flip);
      expect(stale).toMatchObject({
        _tag: "BotOrganizationConflictError",
        expectedRevision: 0,
        currentRevision: 1,
      });

      const refused: ReadonlyArray<readonly [string, ReadonlyArray<BotGroup>]> = [
        ["duplicate-group", [group("a"), group("a")]],
        ["duplicate-group", [group("a"), group("A")]],
        ["duplicate-tier", [group("a", { tiers: [tier("t"), tier("T")] })]],
        [
          "duplicate-tier",
          [group("a", { tiers: [tier("t")] }), group("b", { tiers: [tier("t")] })],
        ],
        ["missing-parent", [group("a", { parentId: "gone" })]],
        ["cycle", [group("a", { parentId: "a" })]],
        ["cycle", [group("root"), group("a", { parentId: "b" }), group("b", { parentId: "a" })]],
        ["duplicate-bot", [group("a", { botIds: [peer.id], tiers: [tier("t", [peer.id])] })]],
        ["duplicate-bot", [group("a", { botIds: [peer.id] }), group("b", { botIds: [peer.id] })]],
        ["unknown-bot", [group("a", { botIds: [AgentProfileId.make("profile:gone")] })]],
      ];
      for (const [reason, invalid] of refused) {
        const error = yield* service.organize({ revision: 1, groups: invalid }).pipe(Effect.flip);
        expect(error).toMatchObject({ _tag: "BotOrganizationInvalidError", reason });
      }
      expect(yield* store.organization).toEqual(saved);

      // An archived bot keeps its place, so a later edit that still names it is accepted.
      yield* service.archive(peer.id);
      expect((yield* service.organize(saved)).revision).toBe(2);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it.effect("a described bot takes the first free name; a name the person typed is theirs", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      yield* BotOrganizationMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const answer = {
        names: ["Rosie", "Wren"],
        job: "Good listener.",
        character: "bun",
        color: "Rose",
        accessory: "a tiny hat",
        gesture: "Hop",
        hello: "Oh, hello! I'm {name}. Tell me everything.",
        learns: "everything",
      };
      const introduceBot = yield* BotMeeting.makeIntroduceBot.pipe(
        Effect.provideService(BotMeeting.BotMeeting, {
          imagine: () => Effect.succeed(BotMeeting.met(answer)),
        }),
      );
      const brief = "a nice happy friend who listens";
      const meet = (name?: string) =>
        introduceBot({ brief, name }, (bot) =>
          service.create({ ...bot, spawnPolicy: OWNER_AGENT_SPAWN_POLICY, createdBy: owner }),
        );
      expect(yield* meet()).toMatchObject({
        name: "Rosie",
        brief,
        instructions: "",
        description: "Good listener",
        appearance: { character: "Bun", color: "Rose", accessory: "None", gesture: ["Hop"] },
        hello: "Oh, hello! I'm Rosie. Tell me everything.",
        learns: "everything",
      });
      const second = yield* meet();
      expect(second.hello).toBe("Oh, hello! I'm Wren. Tell me everything.");
      expect(yield* service.update({ profileId: second.id, name: "Robin" })).toMatchObject({
        hello: "Oh, hello! I'm Robin. Tell me everything.",
      });
      expect(yield* meet("rosie").pipe(Effect.flip)).toMatchObject({
        _tag: "AgentProfileNameConflictError",
      });

      const unaided = yield* BotMeeting.makeIntroduceBot;
      const plain = yield* unaided({ brief }, (bot) =>
        service.create({ ...bot, spawnPolicy: OWNER_AGENT_SPAWN_POLICY, createdBy: owner }),
      );
      expect(plain.name).not.toBe("Rosie");
      expect(plain.hello).toBe(`Hi, I'm ${plain.name}.`);
    }).pipe(Effect.provide(serviceLayer)),
  );

  it("places a bot between its direct leads and direct reports", () => {
    const at = DateTime.makeUnsafe("2026-12-23T10:00:00.000Z");
    const bot = (name: string, createdBy?: string): AgentProfile => ({
      id: AgentProfileId.make(name),
      name,
      description: `${name}'s job`,
      instructions: "",
      projectIds: [],
      orchestration: DEFAULT_AGENT_ORCHESTRATION_HINT,
      spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
      depth: 0,
      runtimeModeCeiling: "full-access",
      createdBy: owner,
      createdAt: at,
      updatedAt: at,
      ...(createdBy === undefined ? {} : { parentProfileId: AgentProfileId.make(createdBy) }),
    });
    const ids = (...names: ReadonlyArray<string>) => names.map((name) => AgentProfileId.make(name));
    const profiles = [
      ...["Nova", "Vera", "Pixel", "Ivy", "Rex", "Bolt", "Solo"].map((name) => bot(name)),
      bot("Helper", "Pixel"),
    ];
    const groups: ReadonlyArray<BotGroup> = [
      { id: "all", name: "All", parentId: null, botIds: ids("Nova"), tiers: [] },
      {
        id: "design",
        name: "Design",
        parentId: "all",
        botIds: [],
        tiers: [
          { id: "lead", name: "Lead", botIds: ids("Vera") },
          { id: "gone", name: "Gone", botIds: ids("Archived") },
          { id: "crew", name: "Crew", botIds: ids("Pixel", "Ivy") },
        ],
      },
      { id: "empty", name: "Empty", parentId: "all", botIds: [], tiers: [] },
      { id: "code", name: "Code", parentId: "empty", botIds: ids("Rex", "Bolt"), tiers: [] },
    ];
    const placeOf = (name: string) => {
      const place = botPlace({ profileId: AgentProfileId.make(name) }, profiles, groups);
      const names = (entries: ReadonlyArray<{ readonly name: string }>) =>
        entries.map((entry) => entry.name);
      return (
        place && {
          above: place.above.map(names),
          below: names(place.below),
          equals: names(place.equals),
        }
      );
    };
    expect(placeOf("Nova")).toEqual({ above: [], below: ["Vera", "Rex", "Bolt"], equals: [] });
    expect(placeOf("Vera")).toEqual({ above: [["Nova"]], below: ["Pixel", "Ivy"], equals: [] });
    expect(placeOf("Pixel")).toEqual({
      above: [["Vera"], ["Nova"]],
      below: ["Helper"],
      equals: ["Ivy"],
    });
    expect(placeOf("Helper")).toEqual({
      above: [["Pixel"], ["Vera"], ["Nova"]],
      below: [],
      equals: [],
    });
    expect(placeOf("Rex")).toEqual({ above: [["Nova"]], below: [], equals: ["Bolt"] });
    expect(placeOf("Solo")).toBeNull();
  });

  it.effect("concurrent team edits from one revision accept exactly one", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
      yield* BotOrganizationMigration;
      const service = yield* AgentProfileService.AgentProfileService;
      const store = yield* AgentProfileStore.AgentProfileStore;
      const results = yield* Effect.forEach(
        ["a", "b", "c", "d"],
        (id) =>
          service
            .organize({
              revision: 0,
              groups: [{ id, name: id, parentId: null, botIds: [], tiers: [] }],
            })
            .pipe(Effect.result),
        { concurrency: "unbounded" },
      );
      const saved = results.flatMap((result) =>
        result._tag === "Success" ? [result.success] : [],
      );
      expect(saved).toHaveLength(1);
      expect(
        results.flatMap((result) => (result._tag === "Failure" ? [result.failure._tag] : [])),
      ).toEqual(Array.from({ length: 3 }, () => "BotOrganizationConflictError"));
      expect(yield* store.organization).toEqual(saved[0]);
    }).pipe(Effect.provide(fileServiceLayer)),
  );

  it.effect("archiving a parent keeps its children usable but stops their spawns", () =>
    Effect.gen(function* () {
      yield* AgentProfilesMigration;
      yield* AgentProfileLineageMigration;
      yield* AgentProfileLiveNamesMigration;
      yield* AgentProfileProjectsMigration;
      yield* BotPartsMigration;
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
        projectId: null,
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

  it("defaults unscoped bots to approval-required and project bots to the narrowest project default", () => {
    const projectA = ProjectId.make("project:a");
    const projectB = ProjectId.make("project:b");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      defaultRuntimeMode: "full-access" as const,
      projectSettingsOverrides: {
        [projectB]: { defaultRuntimeMode: "auto-accept-edits" as const },
      },
    };
    expect(newBotRuntimeModeCeiling(null, [projectA])).toBe("approval-required");
    expect(newBotRuntimeModeCeiling(settings, [])).toBe("approval-required");
    expect(newBotRuntimeModeCeiling(settings, [projectA])).toBe("full-access");
    expect(newBotRuntimeModeCeiling(settings, [projectA, projectB])).toBe("auto-accept-edits");
  });
});
