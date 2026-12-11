import {
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  EnvironmentAuthorizationError,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ProjectKind,
  type RuntimeMode,
  type ThreadCapabilities,
  ThreadCapabilityDeniedError,
  type ThreadId,
  deriveThreadCapabilities,
  hasThreadCapability,
  narrowThreadCapabilities,
  resolveProjectKind,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

export interface ThreadCapabilityContextOptions {
  readonly scopes?: ReadonlySet<string> | ReadonlyArray<string> | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly readOnly?: boolean | undefined;
}

function requiredScopeForThreadCapability(capability: string): AuthEnvironmentScope {
  switch (capability) {
    case "terminal":
      return AuthTerminalOperateScope;
    case "filesystemWrite":
      return AuthFilesystemWriteScope;
    case "filesystem":
    case "git":
    case "diffs":
      return AuthFilesystemReadScope;
    case "pullRequests":
      return AuthSourceControlWriteScope;
    case "computerUse":
      return AuthPreviewOperateScope;
    default:
      return AuthOrchestrationOperateScope;
  }
}

export function toRpcCapabilityError(
  error: ThreadCapabilityDeniedError,
): EnvironmentAuthorizationError {
  return new EnvironmentAuthorizationError({
    message: error.message,
    requiredScope: requiredScopeForThreadCapability(error.capability),
    requiredPermission: `capability:${error.capability}`,
  });
}

export class ThreadCapabilitiesService extends Context.Service<
  ThreadCapabilitiesService,
  {
    readonly forProject: (
      projectId: ProjectId,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<
      { readonly kind: ProjectKind; readonly capabilities: ThreadCapabilities },
      ThreadCapabilityDeniedError
    >;
    readonly forThread: (
      threadId: ThreadId,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<
      { readonly kind: ProjectKind; readonly capabilities: ThreadCapabilities },
      ThreadCapabilityDeniedError
    >;
    readonly assertProjectCapability: (
      projectId: ProjectId,
      capability: string,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<void, ThreadCapabilityDeniedError>;
    readonly assertThreadCapability: (
      threadId: ThreadId,
      capability: string,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<void, ThreadCapabilityDeniedError>;
    readonly assertWorkspaceCapability: (
      cwd: string,
      capability: string,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<void, ThreadCapabilityDeniedError>;
    readonly attachToThreadShell: (
      shell: OrchestrationV2ThreadShell,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<OrchestrationV2ThreadShell>;
    readonly attachToThreadShells: (
      shells: ReadonlyArray<OrchestrationV2ThreadShell>,
      options?: ThreadCapabilityContextOptions,
    ) => Effect.Effect<ReadonlyArray<OrchestrationV2ThreadShell>>;
  }
>()("t3/orchestration-v2/ThreadCapabilitiesService") {}

const pathMatchesRoot = (candidate: string, root: string, path: Path.Path): boolean => {
  const normalizedCandidate = normalizeProjectPathForComparison(path.resolve(candidate));
  const normalizedRoot = normalizeProjectPathForComparison(path.resolve(root));
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}/`) ||
    normalizedCandidate.startsWith(`${normalizedRoot}\\`)
  );
};

export function makeThreadCapabilitiesService<E = never>(deps: {
  readonly projects: Pick<ProjectStore.ProjectStoreV2["Service"], "get" | "list">;
  readonly getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E>;
  readonly path: Path.Path;
}): ThreadCapabilitiesService["Service"] {
  const { projects, getThreadShell, path } = deps;

  const forProject: ThreadCapabilitiesService["Service"]["forProject"] = Effect.fn(
    "ThreadCapabilitiesService.forProject",
  )(function* (projectId, options) {
    const project = yield* projects
      .get(projectId, { includeDeleted: true })
      .pipe(Effect.orElseSucceed(() => Option.none<ProjectStore.ProjectRow>()));
    if (Option.isNone(project)) {
      return yield* new ThreadCapabilityDeniedError({
        capability: "project",
        projectId,
        detail: `Workspace context for project '${projectId}' could not be verified.`,
      });
    }
    const kind = resolveProjectKind(project.value.kind);
    const capabilities = narrowThreadCapabilities(deriveThreadCapabilities(kind), options);
    return { kind, capabilities };
  });

  const forThread: ThreadCapabilitiesService["Service"]["forThread"] = Effect.fn(
    "ThreadCapabilitiesService.forThread",
  )(function* (threadId, options) {
    const thread = yield* getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    if (thread === null) {
      return yield* new ThreadCapabilityDeniedError({
        capability: "thread",
        threadId,
        detail: `Workspace context for thread '${threadId}' could not be verified.`,
      });
    }
    return yield* forProject(thread.projectId, {
      ...options,
      runtimeMode: options?.runtimeMode ?? thread.runtimeMode,
    }).pipe(
      Effect.mapError(
        (error) =>
          new ThreadCapabilityDeniedError({
            capability: error.capability,
            ...(error.projectKind ? { projectKind: error.projectKind } : {}),
            threadId,
            projectId: thread.projectId,
            detail: error.message,
          }),
      ),
    );
  });

  const assertProjectCapability: ThreadCapabilitiesService["Service"]["assertProjectCapability"] =
    Effect.fn("ThreadCapabilitiesService.assertProjectCapability")(
      function* (projectId, capability, options) {
        const { kind, capabilities } = yield* forProject(projectId, options).pipe(
          Effect.mapError(
            (error) =>
              new ThreadCapabilityDeniedError({
                capability,
                ...(error.projectKind ? { projectKind: error.projectKind } : {}),
                projectId,
                detail: error.message,
              }),
          ),
        );
        if (!hasThreadCapability(capabilities, capability)) {
          return yield* new ThreadCapabilityDeniedError({
            capability,
            projectKind: kind,
            projectId,
          });
        }
      },
    );

  const assertThreadCapability: ThreadCapabilitiesService["Service"]["assertThreadCapability"] =
    Effect.fn("ThreadCapabilitiesService.assertThreadCapability")(
      function* (threadId, capability, options) {
        const { kind, capabilities } = yield* forThread(threadId, options).pipe(
          Effect.mapError(
            (error) =>
              new ThreadCapabilityDeniedError({
                capability,
                ...(error.projectKind ? { projectKind: error.projectKind } : {}),
                threadId,
                ...(error.projectId ? { projectId: error.projectId } : {}),
                detail: error.message,
              }),
          ),
        );
        if (!hasThreadCapability(capabilities, capability)) {
          return yield* new ThreadCapabilityDeniedError({
            capability,
            projectKind: kind,
            threadId,
          });
        }
      },
    );

  const assertWorkspaceCapability: ThreadCapabilitiesService["Service"]["assertWorkspaceCapability"] =
    Effect.fn("ThreadCapabilitiesService.assertWorkspaceCapability")(
      function* (cwd, capability, options) {
        // Unknown capabilities always fail closed regardless of workspace path.
        const repoCaps = narrowThreadCapabilities(deriveThreadCapabilities("repository"), options);
        if (!hasThreadCapability(repoCaps, capability)) {
          return yield* new ThreadCapabilityDeniedError({
            capability,
            projectKind: "repository",
          });
        }
        const allProjects = yield* projects
          .list({ includeDeleted: false })
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectStore.ProjectRow>));
        const matched = allProjects.find(
          (project) =>
            pathMatchesRoot(cwd, project.workspaceRoot, path) ||
            project.trackedFolders.some((folder) => pathMatchesRoot(cwd, folder.path, path)),
        );
        if (matched === undefined) {
          return;
        }
        const kind = resolveProjectKind(matched.kind);
        const capabilities = narrowThreadCapabilities(deriveThreadCapabilities(kind), options);
        if (!hasThreadCapability(capabilities, capability)) {
          return yield* new ThreadCapabilityDeniedError({
            capability,
            projectKind: kind,
            projectId: matched.projectId,
          });
        }
      },
    );

  const attachToThreadShells: ThreadCapabilitiesService["Service"]["attachToThreadShells"] =
    Effect.fn("ThreadCapabilitiesService.attachToThreadShells")(function* (shells, options) {
      if (shells.length === 0) return shells;
      const projectIds = [...new Set(shells.map((shell) => shell.projectId))];
      const rows = yield* projects
        .list({ projectIds, includeDeleted: true })
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<ProjectStore.ProjectRow>));
      const kindByProjectId = new Map<ProjectId, ProjectKind>(
        rows.map((row) => [row.projectId, resolveProjectKind(row.kind)]),
      );
      return shells.map((shell) => {
        const kind = kindByProjectId.get(shell.projectId);
        // Fail closed when a thread's project cannot be resolved.
        const capabilities =
          kind === undefined
            ? narrowThreadCapabilities(deriveThreadCapabilities("personal"), {
                ...options,
                readOnly: true,
              })
            : narrowThreadCapabilities(deriveThreadCapabilities(kind), {
                ...options,
                runtimeMode: options?.runtimeMode ?? shell.runtimeMode,
              });
        return {
          ...shell,
          capabilities,
        };
      });
    });

  const attachToThreadShell: ThreadCapabilitiesService["Service"]["attachToThreadShell"] =
    Effect.fn("ThreadCapabilitiesService.attachToThreadShell")(function* (shell, options) {
      const [attached] = yield* attachToThreadShells([shell], options);
      return attached ?? shell;
    });

  return ThreadCapabilitiesService.of({
    forProject,
    forThread,
    assertProjectCapability,
    assertThreadCapability,
    assertWorkspaceCapability,
    attachToThreadShell,
    attachToThreadShells,
  });
}

const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const path = yield* Path.Path;
  return makeThreadCapabilitiesService({
    projects,
    getThreadShell: (threadId) => projections.getThreadShell(threadId),
    path,
  });
});

export const layer = Layer.effect(ThreadCapabilitiesService, make);
