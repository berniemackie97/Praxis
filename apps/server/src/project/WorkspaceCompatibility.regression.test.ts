import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CommandId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const decodeProjectShell = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationProjectShell));

const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;

const makeTestLayer = () => {
  const sqliteLayer = SqlitePersistence.layerMemory;
  const storesLayer = Layer.mergeAll(
    ProjectStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
  ).pipe(Layer.provideMerge(sqliteLayer));
  const projectServiceLayer = RuntimeLayer.layerProjectService.pipe(
    Layer.provideMerge(ProjectEnrichmentService.layer),
    Layer.provideMerge(
      Layer.succeed(WorkspacePaths.WorkspacePaths, {
        normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot.replace(/\/$/, "")),
        resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
          Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
      }),
    ),
    Layer.provideMerge(
      Layer.effect(
        RepositoryIdentityResolver.RepositoryIdentityResolver,
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          return {
            resolve: (workspaceRoot) =>
              Effect.gen(function* () {
                const hasGit = yield* fs
                  .exists(path.join(workspaceRoot, ".git"))
                  .pipe(Effect.orElseSucceed(() => false));
                if (!hasGit) return null;
                return {
                  canonicalKey: `github.com/praxis/${path.basename(workspaceRoot)}`,
                  locator: {
                    source: "git-remote" as const,
                    remoteName: "origin",
                    remoteUrl: `git@github.com:praxis/${path.basename(workspaceRoot)}.git`,
                  },
                  rootPath: workspaceRoot,
                };
              }),
          };
        }),
      ),
    ),
    Layer.provideMerge(
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        invalidate: () => Effect.void,
        resolvePath: () => Effect.succeed(null),
      }),
    ),
    Layer.provideMerge(storesLayer),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "workspace-compat-" })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return Layer.mergeAll(projectServiceLayer, NodeServices.layer);
};

describe("workspace compatibility regression matrix", () => {
  it.effect(
    "preserves single-folder Git, multi-folder Git, non-Git directories, and archived projects with historical threads",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const projects = yield* ProjectService.ProjectService;
        const projectStore = yield* ProjectStore.ProjectStoreV2;
        const projectionStore = yield* ProjectionStore.ProjectionStoreV2;

        const root = yield* fs.makeTempDirectoryScoped({ prefix: "praxis-compat-matrix-" });
        const singleGitDir = path.join(root, "single-git");
        const multiGitDir = path.join(root, "multi-git");
        const extraFolderA = path.join(root, "extra-a");
        const nonGitDir = path.join(root, "plain-notes");
        const archivedDir = path.join(root, "archived-repo");

        for (const dir of [
          path.join(singleGitDir, ".git"),
          path.join(multiGitDir, ".git"),
          extraFolderA,
          nonGitDir,
          path.join(archivedDir, ".git"),
        ]) {
          yield* fs.makeDirectory(dir, { recursive: true });
        }

        const singleGit = yield* projects.create({
          commandId: CommandId.make("cmd:compat:single-git"),
          projectId: ProjectId.make("project:compat:single-git"),
          title: "Single Git Repo",
          workspaceRoot: singleGitDir,
        });
        assert.strictEqual(singleGit.workspaceRoot, singleGitDir);

        const multiGit = yield* projects.create({
          commandId: CommandId.make("cmd:compat:multi-git"),
          projectId: ProjectId.make("project:compat:multi-git"),
          title: "Multi Folder Repo",
          workspaceRoot: multiGitDir,
          trackedFolders: [{ path: extraFolderA, name: "Extra A" }],
        });
        assert.deepStrictEqual(multiGit.trackedFolders, [{ path: extraFolderA, name: "Extra A" }]);

        const nonGit = yield* projects.create({
          commandId: CommandId.make("cmd:compat:non-git"),
          projectId: ProjectId.make("project:compat:non-git"),
          title: "Plain Notes Directory",
          workspaceRoot: nonGitDir,
        });
        assert.strictEqual(nonGit.repositoryIdentity, null);

        const archived = yield* projects.create({
          commandId: CommandId.make("cmd:compat:archived"),
          projectId: ProjectId.make("project:compat:archived"),
          title: "Archived Project",
          workspaceRoot: archivedDir,
        });
        const archivedThreadId = ThreadId.make("thread:compat:archived-history");
        const createdAt = DateTime.makeUnsafe("2026-10-01T00:00:00.000Z");
        yield* projectionStore.apply({
          id: EventId.make("event:compat:archived-thread-created"),
          type: "thread.created",
          threadId: archivedThreadId,
          occurredAt: createdAt,
          payload: {
            createdBy: "user",
            creationSource: "web",
            id: archivedThreadId,
            projectId: archived.id,
            title: "Historical thread",
            providerInstanceId: modelSelection.instanceId,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            activeProviderThreadId: null,
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: archivedThreadId,
            },
            forkedFrom: null,
            createdAt,
            updatedAt: createdAt,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
        });

        const updatedArchived = yield* projects.update({
          commandId: CommandId.make("cmd:compat:archive-project"),
          projectId: archived.id,
          archived: true,
        });
        assert.isNotNull(updatedArchived.archivedAt);

        const renamedArchived = yield* projects.update({
          commandId: CommandId.make("cmd:compat:rename-archived"),
          projectId: archived.id,
          title: "Archived Project Renamed",
        });
        assert.strictEqual(renamedArchived.archivedAt, updatedArchived.archivedAt);

        const shells = yield* projectStore.listShells();
        assert.strictEqual(shells.length, 4);
        for (const shell of shells) {
          const decoded = decodeProjectShell(JSON.parse(JSON.stringify(shell)));
          assert.strictEqual(decoded.id, shell.id);
        }

        const storedThread = yield* projectionStore.getThreadShell(archivedThreadId);
        assert.isNotNull(storedThread);
        assert.strictEqual(storedThread?.projectId, archived.id);
      }).pipe(Effect.scoped, Effect.provide(makeTestLayer())),
  );

  it.effect(
    "replays historical project events lacking newer optional fields through migrated SQLite projections",
    () =>
      Effect.gen(function* () {
        const projectStore = yield* ProjectStore.ProjectStoreV2;
        const legacyProjectId = ProjectId.make("project:compat:legacy-replay");
        const at = "2026-01-15T12:00:00.000Z";

        yield* projectStore.apply({
          sequence: 1,
          eventId: EventId.make("event:compat:legacy-created"),
          aggregateKind: "project",
          aggregateId: legacyProjectId,
          occurredAt: at,
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.created",
          payload: {
            projectId: legacyProjectId,
            title: "Legacy Replayed Project",
            workspaceRoot: "/tmp/legacy-replayed-project",
            defaultModelSelection: null,
            scripts: [],
            createdAt: at,
            updatedAt: at,
          },
        });

        const row = Option.getOrNull(yield* projectStore.get(legacyProjectId));
        assert.isNotNull(row);
        assert.deepStrictEqual(row?.trackedFolders, []);
        assert.strictEqual(row?.archivedAt, null);
        assert.strictEqual(row?.pinnedAt, null);

        const shell = Option.getOrNull(yield* projectStore.getShell(legacyProjectId));
        assert.isNotNull(shell);
        const wireDecoded = decodeProjectShell(JSON.parse(JSON.stringify(shell)));
        assert.strictEqual(wireDecoded.id, legacyProjectId);
        assert.strictEqual(wireDecoded.workspaceRoot, "/tmp/legacy-replayed-project");
      }).pipe(
        Effect.provide(ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory))),
      ),
  );
});
