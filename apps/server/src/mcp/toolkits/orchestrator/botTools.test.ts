import { describe, expect, it } from "@effect/vitest";
import {
  AgentProfileId,
  EnvironmentId,
  EventId,
  BOT_CHARACTERS,
  BOT_COLORS,
  MessageId,
  NodeId,
  OWNER_AGENT_SPAWN_POLICY,
  ProviderDriverKind,
  ProviderInstanceId,
  ProjectId,
  RunId,
  ThreadId,
  type AgentProfileBinding,
  type OrchestrationV2Run,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2Subagent,
  type OrchestratorMcpFailure,
  type ServerProvider,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { McpSchema } from "effect/ai";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import { seedProject } from "../../../../testkit/seedProject.ts";
import * as AgentProfileService from "../../../argos/agentProfiles/AgentProfileService.ts";
import { CodexProviderCapabilities } from "../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistryMock from "../../../provider/testUtils/providerRegistryMock.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import * as Mcp from "../../OrchestratorMcpService.ts";
import { OrchestratorToolkit } from "./tools.ts";

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("bot-tools-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "t3-bot-tools-test-",
  name: "bot-tools-test",
});

const refusalCode = <A>(call: Effect.Effect<A, OrchestratorMcpFailure>) =>
  call.pipe(
    Effect.flip,
    Effect.map((error) => error.code),
  );

const callerThreadId = ThreadId.make("thread:bot-tools-caller");

const callerScope: McpInvocationScope = {
  ...client,
  thread: {
    threadId: callerThreadId,
    providerSessionId: "provider-session:bot-tools-caller",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};

describe("bot tools", () => {
  it("are offered to bot threads only", () => {
    for (const name of ["bot_create", "bot_set_look", "bot_list", "bot_get"] as const) {
      const tool = OrchestratorToolkit.tools[name];
      expect(tool).toBeDefined();
      expect(Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen)).toBe(
        McpInvocationContext.hiddenFromNonBots,
      );
    }
  });

  it.effect("refuse a client outside a thread before reading anything", () =>
    Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      expect(
        yield* refusalCode(
          service.botCreate(client, { name: "Child", instructions: "Do the work." }),
        ),
      ).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botList(client, {}))).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botGet(client, {}))).toBe("thread_credential_required");
      expect(
        yield* refusalCode(
          service.botSetLook(client, {
            appearance: { character: "Sprout", color: "Mint", accessory: "None", gesture: ["Hop"] },
          }),
        ),
      ).toBe("thread_credential_required");
    }).pipe(Effect.provide(Mcp.layer.pipe(Layer.provideMerge(layerCore)))),
  );

  it.effect(
    "lists and reads bots eligible in the caller's project, hiding out-of-project lineage and refusing reassigned callers",
    () => {
      let callerBinding: AgentProfileBinding | undefined;
      const layerThreads = Layer.effect(
        ThreadManagementService.ThreadManagementService,
        Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
          ThreadManagementService.ThreadManagementService.of({
            ...real,
            getThreadRecords: (threadId, fields, filter) =>
              threadId === callerThreadId && callerBinding !== undefined
                ? Effect.succeed({
                    ...idleThreadProjection(liveThreadShell(callerThreadId)),
                    thread: {
                      ...idleThreadProjection(liveThreadShell(callerThreadId)).thread,
                      agentProfile: callerBinding,
                    },
                  })
                : real.getThreadRecords(threadId, fields, filter),
          }),
        ),
      );
      return Effect.gen(function* () {
        const service = yield* Mcp.OrchestratorMcpService;
        const profiles = yield* AgentProfileService.AgentProfileService;
        const owner = { kind: "owner" } as const;
        const lead = yield* profiles.create({
          name: "Lead",
          instructions: "Coordinate the others.",
          spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
          createdBy: owner,
        });
        const root = yield* profiles.create({
          name: "Owner Root",
          instructions: "Ship it.",
          spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
          createdBy: owner,
        });
        const child = yield* profiles.createChild(
          root.id,
          callerThreadId,
          { name: "Owner Child", instructions: "Help." },
          "bot-tools-child",
        );
        const elsewhere = yield* profiles.create({
          name: "Elsewhere",
          instructions: "Works in another project.",
          spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
          createdBy: owner,
          projectIds: [ProjectId.make("project:other")],
        });
        callerBinding = {
          profileId: lead.id,
          name: lead.name,
          instructions: lead.instructions,
          spawnPolicy: lead.spawnPolicy,
          depth: 0,
          runtimeModeCeiling: lead.runtimeModeCeiling,
        };

        // The caller's project scopes the list: an unassigned bot is everywhere, a bot
        // assigned elsewhere is not this task's to use.
        const listed = yield* service.botList(callerScope, {});
        expect(new Set(listed.profiles.map((profile) => profile.id))).toEqual(
          new Set([lead.id, root.id, child.child.id]),
        );
        expect(yield* refusalCode(service.botGet(callerScope, { profileId: elsewhere.id }))).toBe(
          "capability_denied",
        );

        // A bot picks its own look; the tool has no way to name another profile.
        const look = {
          character: BOT_CHARACTERS[1],
          color: BOT_COLORS[2],
          accessory: "Star",
          gesture: ["Hop"],
        } as const;
        const looked = yield* service.botSetLook(callerScope, { appearance: look });
        expect(looked.profile).toMatchObject({ id: lead.id, appearance: look });
        expect((yield* profiles.get(root.id)).appearance).toBeUndefined();

        // Archived bots leave the default list and come back on request.
        yield* profiles.archive(child.child.id);
        expect(
          new Set((yield* service.botList(callerScope, {})).profiles.map((p) => p.id)),
        ).toEqual(new Set([lead.id, root.id]));
        expect(
          new Set(
            (yield* service.botList(callerScope, { includeArchived: true })).profiles.map(
              (p) => p.id,
            ),
          ),
        ).toEqual(new Set([lead.id, root.id, child.child.id]));

        // Any environment bot is readable, including one the caller never made, but a bot
        // outside the caller's lineage is a summary: its job instructions stay private.
        const got = yield* service.botGet(callerScope, { profileId: root.id });
        expect(got.profile.id).toBe(root.id);
        expect(got.instructions).toBeUndefined();
        expect(got.parent).toBeNull();
        expect(got.children.map((profile) => profile.id)).toEqual([child.child.id]);
        // Archived ones stay readable for a lead that is reviewing what happened.
        expect((yield* service.botGet(callerScope, { profileId: child.child.id })).profile.id).toBe(
          child.child.id,
        );
        // The caller reads its own instructions; another root bot stays a summary.
        expect((yield* service.botGet(callerScope, {})).instructions).toBe(lead.instructions);
        expect(
          (yield* service.botGet(callerScope, { profileId: root.id })).instructions,
        ).toBeUndefined();

        // A child stays within what the caller's thread still holds, not the stored profile.
        callerBinding = {
          ...callerBinding,
          runtimeModeCeiling: "approval-required",
          spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
        };
        const made = yield* service.botCreate(callerScope, {
          name: "Helper",
          instructions: "Help.",
          clientRequestId: "helper",
        });
        expect(made.profile.runtimeModeCeiling).toBe("approval-required");
        expect(made.profile.spawnPolicy.canCreateAgents).toBe(false);
        // A child of the caller is in its lineage, so its instructions are readable.
        expect(
          (yield* service.botGet(callerScope, { profileId: made.profile.id })).instructions,
        ).toBe("Help.");
        // Another caller's reuse of the same request id is its own request, not a conflict.
        const other = yield* service.botCreate(
          { ...callerScope, requestNamespace: "another-session" },
          { name: "Other Helper", instructions: "Help.", clientRequestId: "helper" },
        );
        expect(other.profile.id).not.toBe(made.profile.id);

        // A profile from another environment is simply not in this environment's store.
        const missing = yield* service
          .botGet(callerScope, { profileId: AgentProfileId.make("profile:other-environment") })
          .pipe(Effect.flip);
        expect(missing.code).toBe("capability_denied");

        // A child reassigned to another project disappears from the caller's lineage view.
        yield* profiles.update({
          profileId: made.profile.id,
          projectIds: [ProjectId.make("project:other")],
        });
        expect((yield* service.botGet(callerScope, {})).children.map((p) => p.id)).toEqual([
          other.profile.id,
        ]);

        // If the caller's own profile is reassigned out of this thread's project, neither reading
        // its own profile nor creating more child bots may bypass the project scope.
        yield* profiles.update({
          profileId: lead.id,
          projectIds: [ProjectId.make("project:other")],
        });
        expect(yield* refusalCode(service.botGet(callerScope, {}))).toBe("capability_denied");
        expect(yield* refusalCode(service.botGet(callerScope, { profileId: lead.id }))).toBe(
          "capability_denied",
        );
        expect(
          yield* refusalCode(
            service.botCreate(callerScope, {
              name: "Cross Project Child",
              instructions: "Should fail.",
              clientRequestId: "cross-project-child",
            }),
          ),
        ).toBe("capability_denied");
      }).pipe(
        Effect.provide(Mcp.layer.pipe(Layer.provide(layerThreads), Layer.provideMerge(layerCore))),
      );
    },
  );

  it.effect("a coordinator delegates to a picked bot and gets the narrowed task back", () => {
    const codexInstanceId = ProviderInstanceId.make("codex");
    const childThreadId = ThreadId.make("thread:coordinator-child");
    const taskId = NodeId.make("node:coordinator-task");
    const parentRunId = RunId.make("run:coordinator-parent");
    const childRunId = RunId.make("run:coordinator-child");
    const parentNodeId = NodeId.make("node:coordinator-parent");
    const epoch = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
    let callerBinding: AgentProfileBinding | undefined;
    const dispatched: Array<{ readonly agentProfile: AgentProfileBinding | undefined }> = [];

    const run = (id: RunId, threadId: ThreadId, rootNodeId: NodeId | null): OrchestrationV2Run => ({
      id,
      threadId,
      ordinal: 1,
      providerInstanceId: codexInstanceId,
      modelSelection: { instanceId: codexInstanceId, model: "gpt-5" },
      providerThreadId: null,
      userMessageId: MessageId.make(`message:${id}`),
      rootNodeId,
      activeAttemptId: null,
      status: "running",
      requestedAt: epoch,
      startedAt: epoch,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    });
    const task: OrchestrationV2Subagent = {
      id: taskId,
      threadId: callerThreadId,
      runId: parentRunId,
      parentNodeId,
      origin: "app_owned",
      createdBy: "agent",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: codexInstanceId,
      providerThreadId: null,
      childThreadId,
      nativeTaskRef: null,
      prompt: "Brief the picked bot.",
      title: null,
      model: "gpt-5",
      status: "running",
      result: null,
      startedAt: null,
      completedAt: null,
      updatedAt: epoch,
    };
    const storedSubagent: OrchestrationV2StoredEvent = {
      sequence: 1,
      commandId: null,
      event: {
        id: EventId.make("event:coordinator-subagent"),
        type: "subagent.updated",
        threadId: callerThreadId,
        occurredAt: epoch,
        payload: task,
      },
    };
    const parentProjection = () => ({
      ...idleThreadProjection(liveThreadShell(callerThreadId)),
      thread: {
        ...idleThreadProjection(liveThreadShell(callerThreadId)).thread,
        projectId: ProjectId.make("project:coordinator"),
        runtimeMode: "auto" as const,
        ...(callerBinding === undefined ? {} : { agentProfile: callerBinding }),
      },
      runs: [run(parentRunId, callerThreadId, parentNodeId)],
      subagents: [task],
    });
    const childProjection = {
      ...idleThreadProjection(liveThreadShell(childThreadId)),
      runs: [{ ...run(childRunId, childThreadId, null), delegatedTaskId: taskId }],
    };
    const provider: ServerProvider = {
      instanceId: codexInstanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "test",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        { slug: "gpt-5", name: "gpt-5", isCustom: false, capabilities: null },
        { slug: "gpt-6", name: "gpt-6", isCustom: false, capabilities: null },
      ],
      slashCommands: [],
      skills: [],
    };
    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId: codexInstanceId,
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: () => Effect.die("No provider process needed in this test."),
    };
    const layerCoreWithProvider = McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: "t3-bot-delegation-test-",
      name: "bot-delegation-test",
      providerRegistry: ProviderRegistryMock.layer([provider]),
      adapterRegistry: ProviderAdapterRegistry.layerFromAdapters([adapter]),
    });
    const layerThreads = Layer.effect(
      ThreadManagementService.ThreadManagementService,
      Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
        ThreadManagementService.ThreadManagementService.of({
          ...real,
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: (threadId, fields, filter) =>
            threadId === callerThreadId
              ? Effect.succeed(parentProjection())
              : threadId === childThreadId
                ? Effect.succeed(childProjection)
                : real.getThreadRecords(threadId, fields, filter),
          isProviderInstanceEnabledForProject: () => Effect.succeed(true),
          assertProviderInstanceEnabled: () => Effect.void,
          delegatedTaskResultPending: () => Effect.succeed(false),
          dispatch: (command) =>
            command.type === "delegated_task.request"
              ? Effect.sync(() => {
                  dispatched.push({ agentProfile: command.agentProfile });
                  return { sequence: 2, storedEvents: [storedSubagent] };
                })
              : Effect.succeed({ sequence: 3, storedEvents: [] }),
        }),
      ),
    );

    return Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      const profiles = yield* AgentProfileService.AgentProfileService;
      const owner = { kind: "owner" } as const;
      const lead = yield* profiles.create({
        name: "Lead",
        instructions: "Coordinate the others.",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
        runtimeModeCeiling: "auto",
        modelPreference: { instanceId: codexInstanceId, model: "gpt-5" },
        toolAccess: { tools: ["delegate_task", "bot_list"], skills: [] },
        // Orchestration is a hint only: even "never" still delegates when spawnPolicy allows it.
        orchestration: "never",
        createdBy: owner,
      });
      const picked = yield* profiles.create({
        name: "Owner Root",
        instructions: "Ship it.",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 8, maxChildren: 32 },
        runtimeModeCeiling: "full-access",
        modelPreference: { instanceId: ProviderInstanceId.make("claude"), model: "opus" },
        toolAccess: { tools: ["deploy", "delegate_task"], skills: ["research"] },
        orchestration: "never",
        createdBy: owner,
      });
      const outsider = yield* profiles.create({
        name: "Outsider",
        instructions: "Works elsewhere.",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
        projectIds: [ProjectId.make("project:elsewhere")],
        orchestration: "preferred",
        createdBy: owner,
      });
      callerBinding = {
        profileId: lead.id,
        name: lead.name,
        instructions: lead.instructions,
        spawnPolicy: lead.spawnPolicy,
        depth: 0,
        runtimeModeCeiling: lead.runtimeModeCeiling,
        modelPreference: lead.modelPreference,
        toolAccess: lead.toolAccess,
      };

      const result = yield* service.delegateTask(callerScope, {
        task: "Brief the picked bot.",
        agentProfileId: picked.id,
        mode: "async",
        clientRequestId: "coordinator-delegation-1",
      });
      expect(result.taskId).toBe(taskId);
      expect(result.childThreadId).toBe(childThreadId);
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]?.agentProfile).toMatchObject({
        profileId: picked.id,
        // The picked bot's own broad settings do not survive the lead's authority.
        runtimeModeCeiling: "auto",
        modelPreference: { instanceId: codexInstanceId, model: "gpt-5" },
        toolAccess: { tools: ["delegate_task"], skills: [] },
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
      });

      // A bot assigned to another project is refused even when marked as a preferred orchestrator.
      expect(
        yield* refusalCode(
          service.delegateTask(callerScope, {
            task: "Cross project.",
            agentProfileId: outsider.id,
            mode: "async",
          }),
        ),
      ).toBe("capability_denied");
      expect(
        yield* refusalCode(
          service.createThreads(callerScope, {
            threads: [{ agentProfileId: outsider.id }],
          }),
        ),
      ).toBe("capability_denied");

      // The lead's own model pin is a limit, so naming a target does not get around it.
      expect(
        yield* refusalCode(
          service.delegateTask(callerScope, {
            task: "Use the bigger model.",
            target: { providerInstanceId: codexInstanceId, model: "gpt-6" },
            mode: "async",
          }),
        ),
      ).toBe("capability_denied");
      expect(
        yield* refusalCode(
          service.createThreads(callerScope, {
            threads: [{ target: { providerInstanceId: codexInstanceId, model: "gpt-6" } }],
          }),
        ),
      ).toBe("capability_denied");

      // A scheduled new thread has no profile, so a bot schedules only into its own thread.
      yield* seedProject(ProjectId.make("project:coordinator"));
      expect(
        yield* refusalCode(
          service.scheduleTask(callerScope, {
            prompt: "Run without my limits.",
            schedule: { type: "interval", everyMs: 60_000 },
            bindToCurrentThread: false,
          }),
        ),
      ).toBe("capability_denied");

      // Nor is there a profile to carry into a linked environment.
      expect(
        yield* refusalCode(
          service.delegateTask(callerScope, {
            task: "Run it over there.",
            target: { environmentId: EnvironmentId.make("linked") },
            mode: "async",
          }),
        ),
      ).toBe("capability_denied");
      expect(dispatched).toHaveLength(1);
    }).pipe(
      Effect.provide(
        Mcp.layer.pipe(Layer.provide(layerThreads), Layer.provideMerge(layerCoreWithProvider)),
      ),
    );
  });
});
