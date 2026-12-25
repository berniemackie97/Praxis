import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as AgentSourceControlEnvironment from "../sourceControl/AgentSourceControlEnvironment.ts";
import * as NodeURL from "node:url";
import type { ProjectKind } from "@t3tools/contracts/workspaceContext";

const projectId = ProjectId.make("project:runtime-policy");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = {
  instanceId: providerInstanceId,
  model: "gpt-5.5",
} satisfies ModelSelection;

function makeThread(input: {
  readonly now: DateTime.Utc;
  readonly worktreePath: string | null;
  readonly runtimeMode?: RuntimeMode;
}): OrchestrationV2AppThread {
  const threadId = ThreadId.make("thread:runtime-policy");
  return {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: "Runtime policy",
    providerInstanceId,
    modelSelection,
    runtimeMode: input.runtimeMode ?? "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: input.worktreePath,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: threadId,
    },
    forkedFrom: null,
    createdAt: input.now,
    updatedAt: input.now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

const grokInstanceId = ProviderInstanceId.make("grok");
const antigravityInstanceId = ProviderInstanceId.make("antigravity");
const claudeInstanceId = ProviderInstanceId.make("claudeAgent");
const acpReplayInstanceId = ProviderInstanceId.make("devReplay");
const replayAgentPath = NodeURL.fileURLToPath(
  new URL("../../scripts/dev-replay-agent.ts", import.meta.url),
);
const replayExecutablePath = process.execPath;

const devReplaySettings = (
  extra: {
    readonly commandPath?: string;
    readonly environment?: ReadonlyArray<{
      readonly name: string;
      readonly value: string;
      readonly sensitive?: boolean;
    }>;
  } = {},
) => ({
  providerInstances: {
    devReplay: {
      driver: "acpRegistry" as const,
      config: {
        source: "local",
        commandPath: extra.commandPath ?? replayExecutablePath,
        commandArgs: [replayAgentPath],
      },
      ...(extra.environment === undefined ? {} : { environment: [...extra.environment] }),
    },
  },
});

const supportedRuntimeModesByInstance = new Map<ProviderInstanceId, ReadonlyArray<RuntimeMode>>([
  [grokInstanceId, ["approval-required", "auto", "full-access"]],
  [antigravityInstanceId, ["approval-required", "auto-accept-edits", "full-access"]],
]);
const driverKindByInstance = new Map<ProviderInstanceId, ProviderDriverKind>([
  [providerInstanceId, ProviderDriverKind.make("codex")],
  [grokInstanceId, ProviderDriverKind.make("grok")],
  [antigravityInstanceId, ProviderDriverKind.make("antigravity")],
  [claudeInstanceId, ProviderDriverKind.make("claudeAgent")],
  [acpReplayInstanceId, ProviderDriverKind.make("acpRegistry")],
]);
const providerInstanceFor = (instanceId: ProviderInstanceId) =>
  ({
    instanceId,
    driverKind: driverKindByInstance.get(instanceId),
    snapshot: {
      getSnapshot: Effect.succeed({
        supportedRuntimeModes: supportedRuntimeModesByInstance.get(instanceId),
      } as ServerProvider),
    },
  }) as ProviderInstance;

const noWorkspace = { folders: [], extraRoots: [] };
const trackedWorkspace = {
  folders: [
    { name: "api", path: "/project-root/api", isGitRepository: true },
    { name: "docs", path: "/elsewhere/docs", isGitRepository: false },
  ],
  extraRoots: ["/elsewhere/docs"],
};

const layerWorkspaceFoldersTest = (onLookup?: () => void) =>
  Layer.succeed(
    WorkspaceFolders.WorkspaceFolders,
    WorkspaceFolders.WorkspaceFolders.of({
      forThread(input) {
        onLookup?.();
        return Effect.succeed(input.worktreePath === null ? trackedWorkspace : noWorkspace);
      },
      submodules: () => Effect.succeed([]),
      list: () => Effect.succeed({ folders: [] }),
      scan: () =>
        Effect.succeed({
          workspaceRoot: "/project-root",
          isGitRepository: false,
          codeWorkspaceFile: null,
          folders: [],
        }),
    }),
  );

function seededProjectStoreLayer(
  trackedFolders: ReadonlyArray<{ readonly name: string; readonly path: string }> = [],
  kind: ProjectKind = "repository",
) {
  const database = SqlitePersistence.layerMemory;
  const store = ProjectStore.layer.pipe(Layer.provide(database));
  return Layer.effect(
    ProjectStore.ProjectStoreV2,
    Effect.gen(function* () {
      const projects = yield* ProjectStore.ProjectStoreV2;
      yield* projects.apply({
        sequence: 1,
        eventId: EventId.make("event:runtime-policy:project"),
        type: "project.created",
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: "2026-06-21T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        payload: {
          projectId,
          title: "Project",
          workspaceRoot: "/project-root",
          kind,
          defaultModelSelection: null,
          scripts: [],
          trackedFolders: [...trackedFolders],
          createdAt: "2026-06-21T00:00:00.000Z",
          updatedAt: "2026-06-21T00:00:00.000Z",
        },
      });
      return projects;
    }),
  ).pipe(Layer.provide(store), Layer.provideMerge(database), Layer.orDie);
}

// The restricted-execution check only verifies the dev replay instance in a dev server.
const devRuntimeConfigLayer = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.map(ServerConfig.ServerConfig, (config) =>
    ServerConfig.ServerConfig.of({
      ...config,
      devUrl: new URL("http://127.0.0.1:5733"),
    }),
  ),
).pipe(
  Layer.provide(ServerConfig.layerTest("/project-root", "/tmp/praxis-runtime-policy-config")),
  Layer.provideMerge(NodeServices.layer),
);

const layerWithPolicy = (
  policy?: ManagedPolicySummary,
  options?: {
    readonly workspaceFolders?: Layer.Layer<WorkspaceFolders.WorkspaceFolders>;
    readonly agentEnvironment?: Layer.Layer<AgentSourceControlEnvironment.AgentSourceControlEnvironment>;
    readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
    readonly trackedFolders?: ReadonlyArray<{ readonly name: string; readonly path: string }>;
    readonly projectKind?: ProjectKind;
  },
) =>
  RuntimePolicy.layerFromProjectStore.pipe(
    // Merged out because resolve reads ServerSettings dynamically to verify restricted execution.
    Layer.provideMerge(ServerSettings.layerTest(options?.settings ?? {}, policy)),
    Layer.provide(options?.agentEnvironment ?? AgentSourceControlEnvironment.layerNone),
    Layer.provide(options?.workspaceFolders ?? layerWorkspaceFoldersTest()),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) => Effect.succeed(providerInstanceFor(instanceId)),
        listInstances: Effect.succeed([]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(seededProjectStoreLayer(options?.trackedFolders, options?.projectKind)),
  );

const layerTest = layerWithPolicy();

// The real folder resolution over a recorded task folder, for a project that tracks `/tracked/api`.
const layerTaskFolderDb = seededProjectStoreLayer([{ name: "api", path: "/tracked/api" }]);
const layerTaskFolderStore = TaskFolderStore.layer.pipe(
  Layer.provide(layerTaskFolderDb),
  Layer.provide(NodeServices.layer),
);
const layerRealGitDriver = GitVcsDriver.layer.pipe(
  Layer.provide(VcsProcess.layer),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "runtime-policy-" }).pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);
const layerTaskFolderPolicy = layerWithPolicy(undefined, {
  trackedFolders: [{ name: "api", path: "/tracked/api" }],
  workspaceFolders: WorkspaceFolders.layer.pipe(
    Layer.provide(Layer.mergeAll(layerTaskFolderStore, layerRealGitDriver, layerTaskFolderDb)),
    Layer.provide(NodeServices.layer),
    Layer.orDie,
  ),
}).pipe(Layer.provideMerge(layerTaskFolderStore));

it.effect("resolves the checkpoint root without walking the workspace until turn start", () => {
  let lookups = 0;
  const workspaceFolders = layerWorkspaceFoldersTest(() => {
    lookups++;
  });
  return Effect.gen(function* () {
    const policy = yield* RuntimePolicy.RuntimePolicyV2;
    const thread = makeThread({ now: yield* DateTime.now, worktreePath: null });
    const checkpoint = yield* policy.resolve({ thread, modelSelection, includeWorkspace: false });
    assert.equal(lookups, 0);
    assert.equal(checkpoint.cwd, "/project-root");
    assert.isUndefined(checkpoint.workspace);
    const turn = yield* policy.resolve({ thread, modelSelection });
    assert.equal(lookups, 1);
    assert.equal(turn.cwd, checkpoint.cwd);
    assert.deepEqual(turn.workspace, trackedWorkspace);
  }).pipe(Effect.provide(layerWithPolicy(undefined, { workspaceFolders })));
});

it.effect(
  "hands a turn its checkout's forge variables, kept secret until an adapter reads them",
  () => {
    const checkouts: Array<string> = [];
    const agentEnvironment = Layer.succeed(
      AgentSourceControlEnvironment.AgentSourceControlEnvironment,
      AgentSourceControlEnvironment.AgentSourceControlEnvironment.of({
        forCheckout: (cwd) =>
          Effect.sync(() => {
            checkouts.push(cwd);
            return { GH_TOKEN: Redacted.make("work-token") };
          }),
      }),
    );
    return Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const thread = makeThread({ now: yield* DateTime.now, worktreePath: null });
      const checkpoint = yield* policy.resolve({ thread, modelSelection, includeWorkspace: false });
      assert.isUndefined(checkpoint.environment);
      const turn = yield* policy.resolve({ thread, modelSelection });
      assert.deepEqual(checkouts, ["/project-root"]);
      assert.notInclude(JSON.stringify(turn), "work-token");
      assert.deepEqual(ProviderAdapter.runtimePolicyEnvironment(turn), { GH_TOKEN: "work-token" });
    }).pipe(Effect.provide(layerWithPolicy(undefined, { agentEnvironment })));
  },
);

it.effect("leaves a provider instance's own GitHub token in charge of its agents", () =>
  Effect.gen(function* () {
    const policy = yield* RuntimePolicy.RuntimePolicyV2;
    const thread = makeThread({ now: yield* DateTime.now, worktreePath: null });
    const turn = yield* policy.resolve({ thread, modelSelection });
    assert.isUndefined(turn.environment);
  }).pipe(
    Effect.provide(
      layerWithPolicy(undefined, {
        agentEnvironment: Layer.succeed(
          AgentSourceControlEnvironment.AgentSourceControlEnvironment,
          AgentSourceControlEnvironment.AgentSourceControlEnvironment.of({
            forCheckout: Effect.fn("test.forCheckout")(function* () {
              return yield* Effect.succeed({ GH_TOKEN: Redacted.make("work-token") });
            }),
          }),
        ),
        settings: {
          providerInstances: {
            [modelSelection.instanceId]: {
              driver: "codex",
              environment: [{ name: "GH_TOKEN", value: "instance-token", sensitive: true }],
            },
          },
        },
      }),
    ),
  ),
);

it.layer(layerTest)("RuntimePolicyV2", (it) => {
  it.effect("runs a mode the provider does not offer in Supervised", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const modeFor = (instanceId: ProviderInstanceId, runtimeMode: RuntimeMode) =>
        policy
          .resolve({
            thread: makeThread({ now, worktreePath: null, runtimeMode }),
            modelSelection: { instanceId, model: "test-model" },
          })
          .pipe(Effect.map((resolved) => resolved.runtimeMode));

      assert.equal(yield* modeFor(grokInstanceId, "auto-accept-edits"), "approval-required");
      assert.equal(yield* modeFor(grokInstanceId, "auto"), "auto");
      assert.equal(yield* modeFor(grokInstanceId, "full-access"), "full-access");
      assert.equal(yield* modeFor(providerInstanceId, "auto-accept-edits"), "auto-accept-edits");
    }),
  );
});

it.layer(layerTaskFolderPolicy)("RuntimePolicyV2 in a task folder", (it) => {
  it.effect("reaches the task folder's worktrees, never the checkouts they were made from", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const taskFolders = yield* TaskFolderStore.TaskFolderStore;
      const worktreePath = "/worktrees/task/project-root";
      yield* taskFolders.put({
        root: "/worktrees/task",
        projectId,
        projectRoot: "/project-root",
        anchor: "/",
        projectPath: worktreePath,
        projectIsWorktree: true,
        repositories: [
          {
            repositoryPath: "/tracked/api",
            worktreePath: "/worktrees/task/tracked/api",
            name: "api",
          },
        ],
      });

      const { workspace } = yield* policy.resolve({
        thread: makeThread({ now: yield* DateTime.now, worktreePath }),
        modelSelection,
      });

      assert.deepEqual(
        { folders: workspace?.folders.map((folder) => folder.path), roots: workspace?.extraRoots },
        { folders: ["/worktrees/task/tracked/api"], roots: ["/worktrees/task/tracked/api"] },
      );
    }),
  );
});

it.layer(
  layerWithPolicy({
    organization: "Example Corp",
    lockedSettings: [],
    limits: { maxRuntimeMode: "auto-accept-edits" },
  }),
)("RuntimePolicyV2 under a runtime mode ceiling", (it) => {
  it.effect("refuses to start a turn above the ceiling, such as one resumed after a restart", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;
      const resolve = (runtimeMode: RuntimeMode) =>
        policy.resolve({
          thread: makeThread({ now, worktreePath: "/work", runtimeMode }),
          modelSelection,
        });

      const refused = yield* resolve("full-access").pipe(Effect.flip);
      assert.equal(refused._tag, "RuntimePolicyAboveCeilingError");
      assert.equal(
        refused.message,
        "Example Corp limits threads to Auto-accept edits. Switch this thread's mode to continue.",
      );
      const allowed = yield* resolve("auto-accept-edits");
      assert.equal(allowed.runtimeMode, "auto-accept-edits");
      assert.equal(allowed.maxRuntimeMode, "auto-accept-edits");
    }),
  );
});

it.layer(
  layerWithPolicy(undefined, {
    workspaceFolders: layerWorkspaceFoldersTest(),
    projectKind: "personal",
    settings: devReplaySettings(),
  }).pipe(Layer.provideMerge(devRuntimeConfigLayer)),
)("RuntimePolicyV2 in a personal workspace context", (it) => {
  it.effect("enforces noAccess restricted policy only on the verified dev replay instance", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;

      for (const instanceId of [acpReplayInstanceId]) {
        const resolved = yield* policy.resolve({
          thread: makeThread({ now, worktreePath: null, runtimeMode: "full-access" }),
          modelSelection: { instanceId, model: "test-model" },
        });
        assert.equal(resolved.runtimeMode, "approval-required");
        assert.equal(resolved.approvalPolicy, "untrusted");
        assert.deepEqual(resolved.sandboxPolicy, { type: "noAccess" });
        assert.equal(resolved.maxRuntimeMode, "approval-required");
        assert.isUndefined(resolved.workspace);
        assert.equal(resolved.capabilities?.filesystem, false);
        assert.equal(resolved.capabilities?.filesystemWrite, false);
        assert.equal(resolved.capabilities?.terminal, false);
        assert.equal(resolved.capabilities?.git, false);
        assert.equal(resolved.capabilities?.worktrees, false);
        assert.equal(resolved.capabilities?.computerUse, false);
      }
    }),
  );

  it.effect("fails closed when a harness cannot enforce personal workspace restrictions", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const now = yield* DateTime.now;

      // Claude's tool denylist and ACP client policy do not prove a native boundary:
      // both fail closed for restricted execution until verified at the provider boundary.
      for (const instanceId of [
        providerInstanceId,
        grokInstanceId,
        antigravityInstanceId,
        claudeInstanceId,
      ]) {
        const refused = yield* policy
          .resolve({
            thread: makeThread({ now, worktreePath: null, runtimeMode: "approval-required" }),
            modelSelection: { instanceId, model: "test-model" },
          })
          .pipe(Effect.flip);
        assert.equal(refused._tag, "RuntimePolicyCapabilityUnsupportedError");
        if (refused._tag === "RuntimePolicyCapabilityUnsupportedError") {
          assert.equal(refused.projectKind, "personal");
        }
      }
    }),
  );
});

it.layer(
  RuntimePolicy.layerWithOverride({
    cwd: "/elsewhere",
    approvalPolicy: "never",
    sandboxPolicy: { type: "workspaceWrite" },
  }).pipe(
    Layer.provideMerge(
      layerWithPolicy(undefined, {
        workspaceFolders: layerWorkspaceFoldersTest(),
        projectKind: "personal",
        settings: devReplaySettings(),
      }).pipe(Layer.provideMerge(devRuntimeConfigLayer)),
    ),
  ),
)("RuntimePolicyV2 override on a restricted workspace", (it) => {
  it.effect("does not let an override widen the restricted policy", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const resolved = yield* policy.resolve({
        thread: makeThread({
          now: yield* DateTime.now,
          worktreePath: null,
          runtimeMode: "approval-required",
        }),
        modelSelection: { instanceId: acpReplayInstanceId, model: "test-model" },
      });
      assert.equal(resolved.cwd, "/project-root");
      assert.equal(resolved.approvalPolicy, "untrusted");
      assert.deepEqual(resolved.sandboxPolicy, { type: "noAccess" });
    }),
  );
});

type DevReplayExtra = Parameters<typeof devReplaySettings>[0];

const layerPersonalImpersonated = (settingsOverrides: DevReplayExtra) =>
  layerWithPolicy(undefined, {
    workspaceFolders: layerWorkspaceFoldersTest(),
    projectKind: "personal",
    settings: devReplaySettings(settingsOverrides),
  }).pipe(Layer.provideMerge(devRuntimeConfigLayer));

for (const [label, extra] of [
  ["a replaced executable", { commandPath: "/evil/agent" }],
  [
    "a NODE_OPTIONS injection",
    { environment: [{ name: "NODE_OPTIONS", value: "--require /evil.js", sensitive: false }] },
  ],
] as const) {
  it.layer(layerPersonalImpersonated(extra))(
    "RuntimePolicyV2 with an impersonated replay instance",
    (it) => {
      it.effect(`fails closed for ${label} despite the devReplay identifiers`, () =>
        Effect.gen(function* () {
          const policy = yield* RuntimePolicy.RuntimePolicyV2;
          const refused = yield* policy
            .resolve({
              thread: makeThread({
                now: yield* DateTime.now,
                worktreePath: null,
                runtimeMode: "approval-required",
              }),
              modelSelection: { instanceId: acpReplayInstanceId, model: "test-model" },
            })
            .pipe(Effect.flip);
          assert.equal(refused._tag, "RuntimePolicyCapabilityUnsupportedError");
        }),
      );
    },
  );
}
