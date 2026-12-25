import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { managedRuntimeModeCeilingMessage } from "@t3tools/contracts/managedPolicy";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { isRuntimeModeAbove, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";
import {
  deriveThreadCapabilities,
  ProjectKind,
  resolveProjectKind,
} from "@t3tools/contracts/workspaceContext";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Path from "effect/Path";
import * as ServerConfig from "../config.ts";

export class RuntimePolicyResolveError extends Schema.TaggedError<RuntimePolicyResolveError>()(
  "RuntimePolicyResolveError",
  {
    projectId: ProjectId,
    providerInstanceId: ProviderInstanceId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to resolve runtime policy for provider instance ${this.providerInstanceId} in project ${this.projectId}.`;
  }
}

/**
 * A turn would start in a mode above the policy's ceiling. The orchestrator refuses those when
 * they are dispatched; this catches the ones it never saw, such as a run resumed after a restart
 * on a thread whose mode predates the policy.
 */
export class RuntimePolicyAboveCeilingError extends Schema.TaggedError<RuntimePolicyAboveCeilingError>()(
  "RuntimePolicyAboveCeilingError",
  {
    threadId: ThreadId,
    runtimeMode: RuntimeMode,
    maxRuntimeMode: RuntimeMode,
    organization: Schema.String,
  },
) {
  override get message(): string {
    return `${managedRuntimeModeCeilingMessage(this.organization, this.maxRuntimeMode)} Switch this thread's mode to continue.`;
  }
}

export const isRuntimePolicyAboveCeilingError = Schema.is(RuntimePolicyAboveCeilingError);

export class RuntimePolicyCapabilityUnsupportedError extends Schema.TaggedError<RuntimePolicyCapabilityUnsupportedError>()(
  "RuntimePolicyCapabilityUnsupportedError",
  {
    threadId: ThreadId,
    projectId: ProjectId,
    projectKind: ProjectKind,
    driver: Schema.optional(ProviderDriverKind),
    providerInstanceId: ProviderInstanceId,
  },
) {
  override get message(): string {
    const driverLabel = this.driver ?? this.providerInstanceId;
    return `Provider '${driverLabel}' cannot enforce ${this.projectKind} workspace capability restrictions (no filesystem or terminal access). Start a new thread in a project to use this provider.`;
  }
}

export const RuntimePolicyV2Error = Schema.Union([
  RuntimePolicyResolveError,
  RuntimePolicyAboveCeilingError,
  RuntimePolicyCapabilityUnsupportedError,
]);
export type RuntimePolicyV2Error = typeof RuntimePolicyV2Error.Type;

/**
 * Restricted execution is allowed only for the seeded dev replay fixture, verified against
 * its live configuration (exact executable/script, no injecting env, dev-only). ACP `noAccess`
 * and tool denylists prove no boundary for real providers, so they fail closed.
 */
const DEV_REPLAY_INSTANCE_ID = "devReplay";
const DEV_REPLAY_DRIVER_KIND = "acpRegistry";
const RESTRICTED_ENV_DENYLIST = new Set([
  "NODE_OPTIONS",
  "NODE_PATH",
  "LD_PRELOAD",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
]);

const isVerifiedRestrictedExecutionInstance = Effect.fn(
  "RuntimePolicyV2.isVerifiedRestrictedExecutionInstance",
)(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind | undefined;
}) {
  if (
    String(input.instanceId) !== DEV_REPLAY_INSTANCE_ID ||
    input.driverKind !== DEV_REPLAY_DRIVER_KIND
  ) {
    return false;
  }
  const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (Option.isNone(serverConfig) || serverConfig.value.devUrl === undefined) {
    return false;
  }
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const pathService = yield* Effect.serviceOption(Path.Path);
  if (Option.isNone(settingsService) || Option.isNone(pathService)) {
    return false;
  }
  const settings = yield* settingsService.value.getSettings.pipe(Effect.option);
  if (Option.isNone(settings)) {
    return false;
  }
  const instance = settings.value.providerInstances[input.instanceId];
  if (
    instance === undefined ||
    instance.driver !== DEV_REPLAY_DRIVER_KIND ||
    instance.enabled === false
  ) {
    return false;
  }
  if (
    (instance.environment ?? []).some((entry) =>
      RESTRICTED_ENV_DENYLIST.has(entry.name.toUpperCase()),
    )
  ) {
    return false;
  }
  const config = instance.config as
    | {
        readonly source?: unknown;
        readonly commandPath?: unknown;
        readonly commandArgs?: unknown;
      }
    | undefined;
  if (config === undefined || config.source !== "local") {
    return false;
  }
  const executablePath = yield* HostProcess.ExecutablePath;
  const agentPathOption = yield* pathService.value
    .fromFileUrl(new URL("../../scripts/dev-replay-agent.ts", import.meta.url))
    .pipe(Effect.option);
  if (Option.isNone(agentPathOption)) {
    return false;
  }
  const agentPath = agentPathOption.value;
  return (
    config.commandPath === executablePath &&
    Array.isArray(config.commandArgs) &&
    config.commandArgs.length === 1 &&
    config.commandArgs[0] === agentPath
  );
});

export const RuntimePolicyV2Override = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  approvalPolicy: Schema.optional(Schema.Unknown),
  sandboxPolicy: Schema.optional(Schema.Unknown),
  reasoningEffort: Schema.optional(Schema.String),
});
export type RuntimePolicyV2Override = typeof RuntimePolicyV2Override.Type;

export interface RuntimePolicyV2Shape {
  readonly resolve: (input: {
    readonly thread: OrchestrationV2AppThread;
    readonly modelSelection: ModelSelection;
    readonly includeWorkspace?: boolean;
  }) => Effect.Effect<ProviderAdapter.ProviderAdapterRuntimePolicy, RuntimePolicyV2Error>;
}

export class RuntimePolicyV2 extends Context.Service<RuntimePolicyV2, RuntimePolicyV2Shape>()(
  "t3/orchestration-v2/RuntimePolicy/RuntimePolicyV2",
) {}

export function providerRuntimeMode(
  runtimeMode: RuntimeMode,
  supportedRuntimeModes: ReadonlyArray<RuntimeMode> | undefined,
): RuntimeMode {
  return supportedRuntimeModes === undefined ||
    supportedRuntimeModes.length === 0 ||
    supportedRuntimeModes.includes(runtimeMode)
    ? runtimeMode
    : "approval-required";
}

const refuseAboveCeiling = (
  managedPolicy: ServerSettings.ServerSettingsService["Service"]["managedPolicy"],
  thread: OrchestrationV2AppThread,
) => {
  const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
  return managedPolicy !== undefined &&
    maxRuntimeMode !== undefined &&
    isRuntimeModeAbove(thread.runtimeMode, maxRuntimeMode)
    ? Effect.fail(
        new RuntimePolicyAboveCeilingError({
          threadId: thread.id,
          runtimeMode: thread.runtimeMode,
          maxRuntimeMode,
          organization: managedPolicy.organization,
        }),
      )
    : Effect.void;
};

/** Lays the policy's ceiling over another runtime policy, as `layerFromProjectStore` does. */
export const layerEnforcingCeiling: Layer.Layer<
  RuntimePolicyV2,
  never,
  RuntimePolicyV2 | ServerSettings.ServerSettingsService
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const base = yield* RuntimePolicyV2;
    const { managedPolicy } = yield* ServerSettings.ServerSettingsService;
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolveWithinCeiling")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        return yield* base.resolve(input);
      }),
    });
  }),
);

export const layerFromProjectStore: Layer.Layer<
  RuntimePolicyV2,
  never,
  | ProjectStore.ProjectStoreV2
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ServerSettings.ServerSettingsService
  | WorkspaceFolders.WorkspaceFolders
  | AgentSourceControlEnvironment.AgentSourceControlEnvironment
> = Layer.effect(
  RuntimePolicyV2,
  Effect.gen(function* () {
    const projects = yield* ProjectStore.ProjectStoreV2;
    const agentEnvironment = yield* AgentSourceControlEnvironment.AgentSourceControlEnvironment;
    const workspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
    const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    // The same ceiling the orchestrator enforces, fixed for the server's life.
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const { managedPolicy } = serverSettings;
    const maxRuntimeMode = managedPolicy?.limits?.maxRuntimeMode;
    return RuntimePolicyV2.of({
      resolve: Effect.fn("RuntimePolicyV2.resolve")(function* (input) {
        yield* refuseAboveCeiling(managedPolicy, input.thread);
        const instance = yield* providerInstances.getInstance(input.modelSelection.instanceId);
        const supportedRuntimeModes =
          instance === undefined
            ? undefined
            : (yield* instance.snapshot.getSnapshot).supportedRuntimeModes;
        const project = yield* projects.get(input.thread.projectId).pipe(
          Effect.mapError(
            (cause) =>
              new RuntimePolicyResolveError({
                projectId: input.thread.projectId,
                providerInstanceId: input.modelSelection.instanceId,
                cause,
              }),
          ),
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Effect.fail(
                  new RuntimePolicyResolveError({
                    projectId: input.thread.projectId,
                    providerInstanceId: input.modelSelection.instanceId,
                    cause: "Project not found.",
                  }),
                ),
              onSome: Effect.succeed,
            }),
          ),
        );
        const projectKind = resolveProjectKind(project.kind);
        const capabilities = deriveThreadCapabilities(projectKind);
        const requiresRestrictedExecution =
          !capabilities.filesystem || !capabilities.filesystemWrite || !capabilities.terminal;

        // A restricted workspace gets no environment (which can carry GH_TOKEN), no workspace
        // roots and no caller overrides: it returns before any of them is resolved.
        if (requiresRestrictedExecution) {
          const driver = instance?.driverKind;
          const verified =
            instance !== undefined &&
            (yield* isVerifiedRestrictedExecutionInstance({
              instanceId: input.modelSelection.instanceId,
              driverKind: driver,
            }));
          if (!verified) {
            return yield* new RuntimePolicyCapabilityUnsupportedError({
              threadId: input.thread.id,
              projectId: input.thread.projectId,
              projectKind,
              ...(driver === undefined ? {} : { driver }),
              providerInstanceId: input.modelSelection.instanceId,
            });
          }
          return ProviderAdapter.ProviderAdapterRuntimePolicy.make({
            runtimeMode: "approval-required",
            interactionMode: input.thread.interactionMode,
            cwd: project.workspaceRoot,
            approvalPolicy: "untrusted",
            sandboxPolicy: { type: "noAccess" },
            maxRuntimeMode: "approval-required",
            capabilities,
          });
        }

        const cwd = input.thread.worktreePath ?? project.workspaceRoot;
        const policy = {
          runtimeMode: providerRuntimeMode(input.thread.runtimeMode, supportedRuntimeModes),
          interactionMode: input.thread.interactionMode,
          cwd,
          ...(maxRuntimeMode === undefined ? {} : { maxRuntimeMode }),
        };
        if (input.includeWorkspace === false)
          return ProviderAdapter.ProviderAdapterRuntimePolicy.make({ ...policy, capabilities });
        // The turn can still run in its own cwd, as a single-folder thread does.
        const readWorkspace = workspaceFolders
          .forThread({
            projectId: input.thread.projectId,
            worktreePath: input.thread.worktreePath,
          })
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not resolve the thread's tracked folders.", cause).pipe(
                Effect.as(undefined),
              ),
            ),
          );
        // A GitHub token set on the provider instance itself names who that agent is.
        const readEnvironment = serverSettings.getSettings.pipe(
          Effect.map((settings) =>
            (settings.providerInstances[input.modelSelection.instanceId]?.environment ?? []).some(
              (variable) => variable.name === "GH_TOKEN" || variable.name === "GITHUB_TOKEN",
            ),
          ),
          Effect.orElseSucceed(() => false),
          Effect.flatMap((instanceSetsToken) =>
            instanceSetsToken ? Effect.succeed({}) : agentEnvironment.forCheckout(cwd),
          ),
        );
        const [workspace, environment] = yield* Effect.all([readWorkspace, readEnvironment], {
          concurrency: 2,
        });
        return ProviderAdapter.ProviderAdapterRuntimePolicy.make({
          ...policy,
          ...(workspace === undefined || workspace.folders.length === 0 ? {} : { workspace }),
          capabilities,
          ...(Object.keys(environment).length === 0 ? {} : { environment }),
        });
      }),
    });
  }),
);

export function layerWithOverride(
  override: RuntimePolicyV2Override,
): Layer.Layer<RuntimePolicyV2, never, RuntimePolicyV2> {
  return Layer.effect(
    RuntimePolicyV2,
    Effect.gen(function* () {
      const base = yield* RuntimePolicyV2;
      return {
        resolve: (input) =>
          base.resolve(input).pipe(
            Effect.map((policy) => {
              // An override must never widen a restricted workspace: on a policy that denies
              // filesystem/terminal, cwd/approval/sandbox overrides are dropped, not applied.
              const restricted =
                policy.capabilities !== undefined &&
                (!policy.capabilities.filesystem || !policy.capabilities.terminal);
              return ProviderAdapter.ProviderAdapterRuntimePolicy.make({
                ...policy,
                ...(restricted || override.cwd === undefined ? {} : { cwd: override.cwd }),
                ...(restricted || override.approvalPolicy === undefined
                  ? {}
                  : { approvalPolicy: override.approvalPolicy }),
                ...(restricted || override.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: override.sandboxPolicy }),
                ...(override.reasoningEffort === undefined
                  ? {}
                  : { reasoningEffort: override.reasoningEffort }),
              });
            }),
          ),
      } satisfies RuntimePolicyV2Shape;
    }),
  );
}
