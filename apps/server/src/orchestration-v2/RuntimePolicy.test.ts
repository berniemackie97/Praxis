import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type ManagedPolicySummary,
  type ModelSelection,
  type OrchestrationV2AppThread,
  ProjectId,
  type ProjectKind,
  ProviderDriverKind,
  ProviderInstanceId,
  type RuntimeMode,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as TaskFolderStore from "../workspace/TaskFolderStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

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
const driverKindByInstance = new Map<ProviderInstanceId, ProviderDriverKind>([
  [providerInstanceId, ProviderDriverKind.make("codex")],
  [grokInstanceId, ProviderDriverKind.make("grok")],
  [antigravityInstanceId, ProviderDriverKind.make("antigravity")],
  [claudeInstanceId, ProviderDriverKind.make("claudeAgent")],
  [acpReplayInstanceId, ProviderDriverKind.make("acpRegistry")],
]);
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
const providerInstanceFor = (instanceId: ProviderInstanceId) =>
  ({
    driverKind: driverKindByInstance.get(instanceId) ?? ProviderDriverKind.make("codex"),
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

const layerWorkspaceFoldersTest = Layer.mock(WorkspaceFolders.WorkspaceFolders)({
  forThread: (input) =>
    Effect.succeed(input.worktreePath === null ? trackedWorkspace : noWorkspace),
});

type SettingsOverrides = Parameters<typeof ServerSettings.layerTest>[0];

// A dev-runtime config (devUrl set) so the seeded replay fixture exists, mirroring hydration.
const devRuntimeConfigLayer = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return ServerConfig.ServerConfig.of({
      ...config,
      devUrl: new URL("http://127.0.0.1:5733"),
    });
  }),
).pipe(Layer.provide(ServerConfig.layerTest("/project-root", "/tmp/praxis-runtime-policy-config")));

const layerWithPolicy = (
  policy?: ManagedPolicySummary,
  layerWorkspaceFolders: Layer.Layer<WorkspaceFolders.WorkspaceFolders> = layerWorkspaceFoldersTest,
  projectKind: ProjectKind = "repository",
  settingsOverrides: SettingsOverrides = {},
) =>
  RuntimePolicy.layerFromProjectStore.pipe(
    Layer.provideMerge(ServerSettings.layerTest(settingsOverrides, policy)),
    Layer.provideMerge(devRuntimeConfigLayer),
    Layer.provideMerge(NodeServices.layer),
    Layer.provide(layerWorkspaceFolders),
    Layer.provide(
      Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
        getInstance: (instanceId) => Effect.succeed(providerInstanceFor(instanceId)),
        listInstances: Effect.succeed([]),
        listUnavailable: Effect.succeed([]),
        streamChanges: Stream.empty,
        subscribeChanges: Effect.never,
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectStore.ProjectStoreV2)({
        get: () =>
          Effect.succeedSome({
            projectId,
            title: "Project",
            workspaceRoot: "/project-root",
            kind: projectKind,
            defaultModelSelection: null,
            defaultThreadEnvMode: null,
            hasCustomTitle: false,
            autoPull: false,
            faviconPath: null,
            projectIcon: null,
            scripts: [],
            trackedFolders: [],
            pinnedAt: null,
            archivedAt: null,
            createdAt: "2026-06-21T00:00:00.000Z",
            updatedAt: "2026-06-21T00:00:00.000Z",
            deletedAt: null,
          }),
      }),
    ),
  );

const layerTest = layerWithPolicy();

// The real folder resolution over a recorded task folder, for a project that tracks `/tracked/api`.
const layerTaskFolderStore = TaskFolderStore.layer.pipe(
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provideMerge(NodeServices.layer),
);
const layerTaskFolderPolicy = layerWithPolicy(
  undefined,
  WorkspaceFolders.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerTaskFolderStore,
        Layer.mock(GitVcsDriver.GitVcsDriver)({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () =>
            Effect.succeedSome({
              projectId,
              workspaceRoot: "/project-root",
              trackedFolders: [{ name: "api", path: "/tracked/api" }],
            } as never),
        }),
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
    Layer.orDie,
  ),
).pipe(Layer.provideMerge(layerTaskFolderStore));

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

it.layer(layerWithPolicy(undefined, layerWorkspaceFoldersTest, "personal", devReplaySettings()))(
  "RuntimePolicyV2 in a personal workspace context",
  (it) => {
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
  },
);

it.layer(
  RuntimePolicy.layerWithOverride({
    cwd: "/elsewhere",
    approvalPolicy: "never",
    sandboxPolicy: { type: "workspaceWrite" },
  }).pipe(
    Layer.provideMerge(
      layerWithPolicy(undefined, layerWorkspaceFoldersTest, "personal", devReplaySettings()),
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
  layerWithPolicy(
    undefined,
    layerWorkspaceFoldersTest,
    "personal",
    devReplaySettings(settingsOverrides),
  );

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
