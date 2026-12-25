import {
  type AuthEnvironmentScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type ProjectKind,
  type ThreadCapabilities,
  ThreadCapabilityDeniedError,
  deriveThreadCapabilities,
  hasThreadCapability,
  narrowThreadCapabilities,
  resolveProjectKind,
} from "@t3tools/contracts/workspaceContext";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { canonicalizePath, PraxisIsolationError } from "@t3tools/shared/praxisIsolation";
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
      options?: ThreadCapabilityContextOptions & { readonly requireProject?: boolean },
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

/**
 * Canonicalizes through symlinks via the shared isolation utility: a missing suffix walks
 * to the deepest existing ancestor, dangling links are followed, and any other failure
 * (permission, loop, unresolvable) throws — callers deny instead of falling back to lexical
 * matching, so an unverifiable path can never slip past a restricted workspace.
 */
const canonicalizeForComparison = (input: string, path: Path.Path): string =>
  canonicalizePath(path.resolve(input));

const effectiveOptionsFor = (
  row: ProjectStore.ProjectRow,
  options: ThreadCapabilityContextOptions | undefined,
): ThreadCapabilityContextOptions | undefined =>
  // Archived projects are read-only history; an explicit readOnly:false never overrides that.
  row.archivedAt !== null ? { ...options, readOnly: true } : options;

export function makeThreadCapabilitiesService<E = never>(deps: {
  readonly projects: Pick<ProjectStore.ProjectStoreV2["Service"], "get" | "list">;
  readonly getThreadShell: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadShell | null, E>;
  readonly path: Path.Path;
}): ThreadCapabilitiesService["Service"] {
  const { projects, getThreadShell, path } = deps;

  const resolveContext = Effect.fn("ThreadCapabilitiesService.resolveContext")(function* (
    projectId: ProjectId,
    options: ThreadCapabilityContextOptions | undefined,
    thread?: OrchestrationV2ThreadShell,
  ) {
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
    if (project.value.deletedAt !== null) {
      return yield* new ThreadCapabilityDeniedError({
        capability: "project",
        projectId,
        detail: `Workspace context for deleted project '${projectId}' is unavailable.`,
      });
    }
    const kind = resolveProjectKind(project.value.kind);
    const capabilities = narrowThreadCapabilities(
      deriveThreadCapabilities(kind, thread),
      effectiveOptionsFor(project.value, options),
    );
    return { kind, capabilities };
  });

  const forProject: ThreadCapabilitiesService["Service"]["forProject"] = (projectId, options) =>
    resolveContext(projectId, options);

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
    return yield* resolveContext(
      thread.projectId,
      { ...options, runtimeMode: options?.runtimeMode ?? thread.runtimeMode },
      thread,
    ).pipe(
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
        // A store failure is unverifiable context: fail closed, never treat it as "no project".
        const allProjects = yield* projects.list({ includeDeleted: true }).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Workspace context could not be verified.", { cause }),
          ),
          Effect.mapError(
            () =>
              new ThreadCapabilityDeniedError({
                capability,
                detail: "Workspace context could not be verified.",
              }),
          ),
        );
        // Canonical identity or denial: never fall back to lexical matching when a path
        // cannot be resolved (permission errors, symlink loops, dangling unresolvable links).
        const canonicalCwd = yield* Effect.try({
          try: () => canonicalizeForComparison(cwd, path),
          catch: (cause) =>
            new ThreadCapabilityDeniedError({
              capability,
              detail:
                cause instanceof PraxisIsolationError
                  ? "Workspace path could not be verified."
                  : "Workspace path could not be verified.",
            }),
        });
        const matched: Array<ProjectStore.ProjectRow> = [];
        for (const project of allProjects) {
          const roots = [
            project.workspaceRoot,
            ...project.trackedFolders.map((folder) => folder.path),
          ];
          for (const root of roots) {
            const canonicalRoot = yield* Effect.try({
              try: () => canonicalizeForComparison(root, path),
              catch: () =>
                new ThreadCapabilityDeniedError({
                  capability,
                  projectId: project.projectId,
                  detail: "Workspace context could not be verified.",
                }),
            });
            if (pathMatchesRoot(canonicalCwd, canonicalRoot, path)) {
              matched.push(project);
              break;
            }
          }
        }
        // No project claims this path: a standalone owner operation. The RPC layer has
        // already scope-checked the caller; there is no restricted thread context to widen.
        // Deleted projects are in the list above precisely so their paths never land here.
        if (matched.length === 0) {
          if (options?.requireProject)
            return yield* new ThreadCapabilityDeniedError({
              capability,
              detail: "This folder does not belong to a registered project.",
            });
          return;
        }
        for (const project of matched) {
          if (project.deletedAt !== null) {
            return yield* new ThreadCapabilityDeniedError({
              capability,
              projectId: project.projectId,
              detail: "Workspace context for a deleted project is unavailable.",
            });
          }
        }
        // Overlapping roots are ambiguous: the most restrictive matching kind wins, so a
        // restricted context nested inside (or containing) a repository still fails closed.
        for (const project of matched) {
          const kind = resolveProjectKind(project.kind);
          const capabilities = narrowThreadCapabilities(
            deriveThreadCapabilities(kind),
            effectiveOptionsFor(project, options),
          );
          if (!hasThreadCapability(capabilities, capability)) {
            return yield* new ThreadCapabilityDeniedError({
              capability,
              projectKind: kind,
              projectId: project.projectId,
            });
          }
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
      const rowByProjectId = new Map<ProjectId, ProjectStore.ProjectRow>(
        rows.map((row) => [row.projectId, row]),
      );
      return shells.map((shell) => {
        const row = rowByProjectId.get(shell.projectId);
        // Fail closed when a thread's project is unresolved or deleted; archived is read-only.
        const capabilities =
          row === undefined || row.deletedAt !== null
            ? narrowThreadCapabilities(deriveThreadCapabilities("personal"), {
                ...options,
                readOnly: true,
              })
            : narrowThreadCapabilities(
                deriveThreadCapabilities(resolveProjectKind(row.kind), shell),
                effectiveOptionsFor(row, {
                  ...options,
                  runtimeMode: options?.runtimeMode ?? shell.runtimeMode,
                }),
              );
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
