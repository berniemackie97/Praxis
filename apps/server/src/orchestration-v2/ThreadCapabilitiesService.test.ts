// oxlint-disable-next-line effecttsgo/node-builtin-import -- Builds a real symlink layout the Effect FileSystem cannot create.
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { deriveThreadCapabilities } from "@t3tools/contracts/workspaceContext";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import { claudeDisallowedToolsForCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as ThreadCapabilitiesService from "./ThreadCapabilitiesService.ts";

const makeLayer = (workspaceRoot: string) => {
  const db = SqlitePersistence.layerMemory;
  const projects = ProjectStore.layer.pipe(Layer.provide(db));
  const config = ServerConfig.layerTest(workspaceRoot, { prefix: "praxis-cap-test-" });
  const projectServiceLayer = RuntimeLayer.layerProjectService.pipe(
    Layer.provideMerge(ProjectEnrichmentService.layer),
    Layer.provideMerge(
      Layer.succeed(WorkspacePaths.WorkspacePaths, {
        normalizeWorkspaceRoot: (root) => Effect.succeed(root.replace(/\/$/, "")),
        resolveRelativePathWithinRoot: ({ workspaceRoot: root, relativePath }) =>
          Effect.succeed({ absolutePath: `${root}/${relativePath}`, relativePath }),
      }),
    ),
    Layer.provideMerge(
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        resolvePath: () => Effect.succeed(null),
        invalidate: () => Effect.void,
      }),
    ),
    Layer.provideMerge(
      Layer.effect(
        RepositoryIdentityResolver.RepositoryIdentityResolver,
        Effect.sync(() =>
          RepositoryIdentityResolver.RepositoryIdentityResolver.of({
            resolve: () => Effect.succeed(null),
          }),
        ),
      ),
    ),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(config),
    Layer.provideMerge(db),
    Layer.provideMerge(NodeCrypto.layerDigest),
  );

  const managedFolders = ManagedProjectFolders.layer.pipe(
    Layer.provide(config),
    Layer.provide(projectServiceLayer),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- This boundary test replaces Git; its subject is workspace capability resolution, not Git.
    Layer.provide(Layer.mock(GitWorkflow.GitWorkflowService)({})),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- This boundary test replaces Git; its subject is workspace capability resolution, not Git.
    Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
    Layer.provide(NodeServices.layer),
    Layer.provide(NodeCrypto.layerSecureRandom),
  );

  return Layer.mergeAll(config, projects, projectServiceLayer, managedFolders).pipe(
    Layer.provideMerge(NodeServices.layer),
    // The merged project service needs a secure random source, as the server runtime gives it.
    Layer.provideMerge(NodeCrypto.layerSecureRandom),
  );
};

describe("ThreadCapabilitiesService and workspace capability boundaries", () => {
  it.effect(
    "creates an idempotent personal project without Git and denies engineering capabilities",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "praxis-cap-" });
        const repoRoot = path.join(tempRoot, "repo-project");
        yield* fs.makeDirectory(repoRoot, { recursive: true });

        return yield* Effect.gen(function* () {
          const managed = yield* ManagedProjectFolders.ManagedProjectFolders;
          const projects = yield* ProjectStore.ProjectStoreV2;
          const projectService = yield* ProjectService.ProjectService;

          const first = yield* managed.ensurePersonalProject;
          const second = yield* managed.ensurePersonalProject;
          expect(second.projectId).toBe(first.projectId);

          const personalProject = yield* projects.get(first.projectId);
          expect(Option.isSome(personalProject)).toBe(true);
          if (Option.isNone(personalProject)) return;
          expect(personalProject.value.kind).toBe("personal");
          expect(yield* fs.exists(path.join(personalProject.value.workspaceRoot, ".git"))).toBe(
            false,
          );

          const repoProjectId = ProjectId.make("project:repo:engineering");
          yield* projectService.create({
            commandId: CommandId.make("cmd:create:repo"),
            projectId: repoProjectId,
            title: "Engineering Repo",
            workspaceRoot: repoRoot,
          });

          const personalThreadId = ThreadId.make("thread:personal:1");
          const repoThreadId = ThreadId.make("thread:repo:1");
          const shells = new Map([
            [
              personalThreadId,
              {
                ...liveThreadShell(personalThreadId),
                projectId: first.projectId,
                capabilities: deriveThreadCapabilities("personal"),
              },
            ],
            [
              repoThreadId,
              {
                ...liveThreadShell(repoThreadId),
                projectId: repoProjectId,
                capabilities: deriveThreadCapabilities("repository"),
              },
            ],
          ]);

          const capabilities = ThreadCapabilitiesService.makeThreadCapabilitiesService({
            projects,
            getThreadShell: (threadId) => Effect.succeed(shells.get(threadId) ?? null),
            path,
          });

          for (const deniedCapability of [
            "terminal",
            "filesystem",
            "filesystemWrite",
            "git",
            "worktrees",
            "checkpoints",
            "diffs",
            "pullRequests",
            "computerUse",
            "unknownCapability",
          ]) {
            const denied = yield* capabilities
              .assertThreadCapability(personalThreadId, deniedCapability)
              .pipe(Effect.flip);
            expect(denied._tag).toBe("ThreadCapabilityDeniedError");
            expect(denied.capability).toBe(deniedCapability);
            const rpcError = ThreadCapabilitiesService.toRpcCapabilityError(denied);
            expect(rpcError._tag).toBe("EnvironmentAuthorizationError");
            expect(rpcError.requiredPermission).toBe(`capability:${deniedCapability}`);
          }

          for (const workspaceCapability of ["filesystemWrite", "git", "worktrees", "diffs"]) {
            const deniedWorkspace = yield* capabilities
              .assertWorkspaceCapability(personalProject.value.workspaceRoot, workspaceCapability)
              .pipe(Effect.flip);
            expect(deniedWorkspace._tag).toBe("ThreadCapabilityDeniedError");
            expect(deniedWorkspace.projectKind).toBe("personal");

            yield* capabilities.assertWorkspaceCapability(repoRoot, workspaceCapability);
          }

          yield* capabilities.assertThreadCapability(repoThreadId, "terminal");
          yield* capabilities.assertThreadCapability(repoThreadId, "filesystemWrite");
          yield* capabilities.assertThreadCapability(repoThreadId, "git");
          yield* capabilities.assertThreadCapability(repoThreadId, "worktrees");

          const narrowDenied = yield* capabilities
            .assertThreadCapability(repoThreadId, "terminal", {
              scopes: [AuthOrchestrationReadScope, AuthFilesystemReadScope],
            })
            .pipe(Effect.flip);
          expect(narrowDenied._tag).toBe("ThreadCapabilityDeniedError");

          const readOnlyDenied = yield* capabilities
            .assertThreadCapability(repoThreadId, "filesystemWrite", {
              scopes: [AuthOrchestrationOperateScope],
              readOnly: true,
            })
            .pipe(Effect.flip);
          expect(readOnlyDenied._tag).toBe("ThreadCapabilityDeniedError");
        }).pipe(Effect.provide(makeLayer(tempRoot)));
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.effect(
    "fails closed on workspace authorization failures, overlaps, symlinks and deleted projects",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "praxis-cap-authz-" });
        const repoRoot = path.join(tempRoot, "repo");
        const personalRoot = path.join(repoRoot, "personal");
        const aliasRoot = path.join(tempRoot, "alias");
        yield* fs.makeDirectory(personalRoot, { recursive: true });
        yield* fs.makeDirectory(path.join(tempRoot, "elsewhere"), { recursive: true });
        yield* Effect.sync(() => NodeFS.symlinkSync(repoRoot, aliasRoot, "dir"));

        const row = (
          projectId: string,
          workspaceRoot: string,
          kind: "repository" | "personal",
          extra: { readonly archivedAt?: string | null; readonly deletedAt?: string | null } = {},
        ): ProjectStore.ProjectRow => ({
          projectId: ProjectId.make(projectId),
          title: projectId,
          hasCustomTitle: false,
          workspaceRoot,
          kind,
          defaultModelSelection: null,
          defaultThreadEnvMode: null,
          autoPull: false,
          faviconPath: null,
          projectIcon: null,
          scripts: [],
          trackedFolders: [],
          pinnedAt: null,
          archivedAt: extra.archivedAt ?? null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          deletedAt: extra.deletedAt ?? null,
        });
        const repoRow = row("project:authz:repo", repoRoot, "repository");
        const personalRow = row("project:authz:personal", personalRoot, "personal");
        const archivedRow = row(
          "project:authz:archived",
          path.join(tempRoot, "archived"),
          "repository",
          {
            archivedAt: "2026-01-02T00:00:00.000Z",
          },
        );
        const deletedRow = row(
          "project:authz:deleted",
          path.join(tempRoot, "deleted"),
          "repository",
          {
            deletedAt: "2026-01-02T00:00:00.000Z",
          },
        );
        const rows = [repoRow, personalRow, archivedRow, deletedRow];
        const makeService = (
          projects: Pick<ProjectStore.ProjectStoreV2["Service"], "get" | "list">,
        ) =>
          ThreadCapabilitiesService.makeThreadCapabilitiesService({
            projects,
            getThreadShell: () => Effect.succeed(null),
            path,
          });
        const healthyProjects: Pick<ProjectStore.ProjectStoreV2["Service"], "get" | "list"> = {
          get: (projectId: ProjectId) => {
            const found = rows.find((entry) => entry.projectId === projectId);
            return Effect.succeed(found === undefined ? Option.none() : Option.some(found));
          },
          list: () => Effect.succeed(rows),
        };
        const capabilities = makeService(healthyProjects);

        // Overlapping roots: personal nested inside the repository denies repository operations.
        const overlapDenied = yield* capabilities
          .assertWorkspaceCapability(personalRoot, "git")
          .pipe(Effect.flip);
        expect(overlapDenied._tag).toBe("ThreadCapabilityDeniedError");
        expect(overlapDenied.projectKind).toBe("personal");
        // The repository root itself (outside the personal root) stays functional.
        yield* capabilities.assertWorkspaceCapability(repoRoot, "git");

        // A symlinked alias into the restricted root cannot escape the policy.
        const aliasDenied = yield* capabilities
          .assertWorkspaceCapability(path.join(aliasRoot, "personal"), "terminal")
          .pipe(Effect.flip);
        expect(aliasDenied._tag).toBe("ThreadCapabilityDeniedError");

        // No project claims the path: standalone owner operation succeeds.
        yield* capabilities.assertWorkspaceCapability(path.join(tempRoot, "elsewhere"), "git");

        // Unknown capability fails closed even on an unclaimed path.
        const unknownDenied = yield* capabilities
          .assertWorkspaceCapability(path.join(tempRoot, "elsewhere"), "nope")
          .pipe(Effect.flip);
        expect(unknownDenied._tag).toBe("ThreadCapabilityDeniedError");

        // Archived projects narrow to read-only; deleted projects are unavailable.
        const archived = yield* capabilities.forProject(archivedRow.projectId);
        expect(archived.capabilities.terminal).toBe(false);
        expect(archived.capabilities.filesystemWrite).toBe(false);
        const deletedDenied = yield* capabilities
          .forProject(deletedRow.projectId)
          .pipe(Effect.flip);
        expect(deletedDenied._tag).toBe("ThreadCapabilityDeniedError");

        // Unknown thread fails closed.
        const unknownThreadDenied = yield* capabilities
          .assertThreadCapability(ThreadId.make("thread:missing"), "terminal")
          .pipe(Effect.flip);
        expect(unknownThreadDenied._tag).toBe("ThreadCapabilityDeniedError");

        // Explicit readOnly:false never overrides an archived project's restriction.
        const archivedForced = yield* capabilities.forProject(archivedRow.projectId, {
          readOnly: false,
        });
        expect(archivedForced.capabilities.terminal).toBe(false);
        expect(archivedForced.capabilities.filesystemWrite).toBe(false);
        expect(archivedForced.capabilities.filesystem).toBe(true);
        const archivedWsDenied = yield* capabilities
          .assertWorkspaceCapability(archivedRow.workspaceRoot, "filesystemWrite", {
            readOnly: false,
          })
          .pipe(Effect.flip);
        expect(archivedWsDenied._tag).toBe("ThreadCapabilityDeniedError");

        // A deleted project's path is denied, never a standalone-operation fallback.
        const deletedPathDenied = yield* capabilities
          .assertWorkspaceCapability(deletedRow.workspaceRoot, "git")
          .pipe(Effect.flip);
        expect(deletedPathDenied._tag).toBe("ThreadCapabilityDeniedError");

        // A dangling symlink into the restricted root still resolves to that root.
        const dangling = path.join(tempRoot, "dangling");
        yield* Effect.sync(() =>
          NodeFS.symlinkSync(path.join(personalRoot, "not-there-yet"), dangling, "dir"),
        );
        const danglingDenied = yield* capabilities
          .assertWorkspaceCapability(path.join(dangling, "file.txt"), "git")
          .pipe(Effect.flip);
        expect(danglingDenied._tag).toBe("ThreadCapabilityDeniedError");
        expect(danglingDenied.projectKind).toBe("personal");

        // Permission-denied ancestors cannot be canonicalized: deny, no lexical fallback.
        const lockedDir = path.join(tempRoot, "locked");
        yield* fs.makeDirectory(path.join(lockedDir, "inner"), { recursive: true });
        yield* Effect.gen(function* () {
          yield* Effect.sync(() => NodeFS.chmodSync(lockedDir, 0o000));
          const canStillResolve = yield* Effect.sync(() => {
            try {
              NodeFS.realpathSync(path.join(lockedDir, "inner"));
              return true;
            } catch {
              return false;
            }
          });
          if (!canStillResolve) {
            const lockedDenied = yield* capabilities
              .assertWorkspaceCapability(path.join(lockedDir, "inner"), "git")
              .pipe(Effect.flip);
            expect(lockedDenied._tag).toBe("ThreadCapabilityDeniedError");
          }
        }).pipe(Effect.ensuring(Effect.sync(() => NodeFS.chmodSync(lockedDir, 0o755))));

        // Project-store failure is unverifiable context, never "no matching project".
        const failing = makeService({
          get: () =>
            Effect.fail(
              new ProjectStore.ProjectStoreV2Error({ operation: "get", cause: "boom" as never }),
            ),
          list: () =>
            Effect.fail(
              new ProjectStore.ProjectStoreV2Error({ operation: "list", cause: "boom" as never }),
            ),
        });
        const storeDenied = yield* failing
          .assertWorkspaceCapability(repoRoot, "git")
          .pipe(Effect.flip);
        expect(storeDenied._tag).toBe("ThreadCapabilityDeniedError");
      }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it("derives Claude disallowed native tools from restricted thread capabilities", () => {
    const personalDisallowed = claudeDisallowedToolsForCapabilities(
      deriveThreadCapabilities("personal"),
    );
    expect(personalDisallowed).toContain("Bash");
    expect(personalDisallowed).toContain("Edit");
    expect(personalDisallowed).toContain("Write");
    expect(personalDisallowed).toContain("Read");
    expect(personalDisallowed).toContain("Glob");
    expect(personalDisallowed).toContain("Grep");

    const repositoryDisallowed = claudeDisallowedToolsForCapabilities(
      deriveThreadCapabilities("repository"),
    );
    expect(repositoryDisallowed).toBeUndefined();
  });
});
