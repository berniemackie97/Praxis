import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import {
  AgentProfileArchivedError,
  AgentProfileId,
  BotCallInDeniedError,
  BotCallInNoTurnError,
  CommandId,
  EventId,
  MessageId,
  type AgentProfileBinding,
  type ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as BotCallInService from "./BotCallInService.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection: ModelSelection = { instanceId, model: "gpt-5.4" };

const makeStubAdapter = (): ProviderAdapter.ProviderAdapter["Service"] => ({
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("BotCallInService test does not execute provider turns"),
});

const seedProject = (projectId: ProjectId) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make("seed:bot-call-in"),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: "2026-01-01T00:00:00.000Z",
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: "Project",
        workspaceRoot: process.cwd(),
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    }),
  );

const makeLayer = () =>
  ProviderReplayHarness.layerWithRegistry(
    { name: "bot-call-in" },
    ProviderAdapterRegistry.layerFromAdapters([makeStubAdapter()]),
    { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
  ).pipe(Layer.provideMerge(NodeCrypto.layer));

const parentBinding = (overrides: Partial<AgentProfileBinding> = {}): AgentProfileBinding => ({
  profileId: AgentProfileId.make("profile:lead"),
  name: "Lead",
  instructions: "Coordinate.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 3 },
  depth: 0,
  runtimeModeCeiling: "auto",
  ...overrides,
});

const createThread = (input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly agentProfile?: AgentProfileBinding;
  readonly messageId: MessageId;
}) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`command:create:${input.threadId}`),
      threadId: input.threadId,
      projectId: input.projectId,
      title: "Call-in",
      modelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      ...(input.agentProfile === undefined ? {} : { agentProfile: input.agentProfile }),
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`command:send:${input.messageId}`),
      threadId: input.threadId,
      messageId: input.messageId,
      text: `Ask @bot:profile:iris to review this`,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
  });

it.effect("calls a mentioned bot in as a narrowed delegated task", () => {
  const projectId = ProjectId.make("project:bot-call-in");
  const threadId = ThreadId.make("thread:bot-call-in");
  const messageId = MessageId.make("message:bot-call-in");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const callIn = yield* BotCallInService.BotCallInService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;

    yield* seedProject(projectId);
    const iris = yield* profiles.create({
      name: "Iris",
      instructions: "Review merges.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 4, maxChildren: 8 },
      modelPreference: { instanceId, model: "gpt-5.5" },
      runtimeModeCeiling: "full-access",
      toolAccess: { tools: ["delegate_task", "bot_create"], skills: ["review"] },
      createdBy: { kind: "owner" },
    });
    yield* createThread({
      threadId,
      projectId,
      messageId,
      agentProfile: parentBinding({
        modelPreference: modelSelection,
        toolAccess: { tools: ["delegate_task"], skills: [] },
      }),
    });

    const called = yield* callIn.callIn({
      threadId,
      messageId,
      profileId: iris.id,
    });

    const parent = yield* orchestrator.getThreadProjection(threadId);
    expect(parent.subagents).toMatchObject([
      {
        origin: "app_owned",
        childThreadId: called.childThreadId,
        createdBy: "user",
        status: expect.any(String),
      },
    ]);
    const child = yield* orchestrator.getThreadProjection(called.childThreadId);
    expect(child.thread.agentProfile).toMatchObject({
      profileId: iris.id,
      // The parent's pin wins over the bot's preference...
      modelPreference: modelSelection,
      // ...its mode caps the child's ceiling, and its tools are the intersection.
      runtimeModeCeiling: "auto",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 3 },
      toolAccess: { tools: ["delegate_task"], skills: [] },
    });
    expect(child.thread.lineage).toMatchObject({
      parentThreadId: threadId,
      relationshipToParent: "subagent",
    });
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("refuses a message the thread does not hold, whatever else is running", () => {
  const projectId = ProjectId.make("project:bot-unknown-message");
  const threadId = ThreadId.make("thread:bot-unknown-message");
  const messageId = MessageId.make("message:bot-known");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const callIn = yield* BotCallInService.BotCallInService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;

    yield* seedProject(projectId);
    const fern = yield* profiles.create({
      name: "Fern",
      instructions: "Watch the build.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      createdBy: { kind: "owner" },
    });
    yield* createThread({ threadId, projectId, messageId });

    const refused = yield* Effect.flip(
      callIn.callIn({
        threadId,
        messageId: MessageId.make("message:from-another-thread"),
        profileId: fern.id,
      }),
    );
    expect(refused).toBeInstanceOf(BotCallInNoTurnError);
    expect((yield* orchestrator.getThreadProjection(threadId)).subagents).toEqual([]);
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("uses the bot's own model when the parent pins none", () => {
  const projectId = ProjectId.make("project:bot-model");
  const threadId = ThreadId.make("thread:bot-model");
  const messageId = MessageId.make("message:bot-model");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const callIn = yield* BotCallInService.BotCallInService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;

    yield* seedProject(projectId);
    const moss = yield* profiles.create({
      name: "Moss",
      instructions: "Keep dependencies current.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      modelPreference: { instanceId, model: "gpt-5.6" },
      createdBy: { kind: "owner" },
    });
    yield* createThread({ threadId, projectId, messageId });

    const called = yield* callIn.callIn({
      threadId,
      messageId,
      profileId: moss.id,
    });
    const child = yield* orchestrator.getThreadProjection(called.childThreadId);
    expect(child.thread.modelSelection).toEqual({ instanceId, model: "gpt-5.6" });
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("refuses an archived bot and a parent with no spawn authority", () => {
  const projectId = ProjectId.make("project:bot-refusals");
  const threadId = ThreadId.make("thread:bot-refusals");
  const messageId = MessageId.make("message:bot-refusals");
  const restrictedThreadId = ThreadId.make("thread:bot-restricted");
  const restrictedMessageId = MessageId.make("message:bot-restricted");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const callIn = yield* BotCallInService.BotCallInService;

    yield* seedProject(projectId);
    const quill = yield* profiles.create({
      name: "Quill",
      instructions: "Write docs.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      createdBy: { kind: "owner" },
    });
    yield* createThread({ threadId, projectId, messageId });
    yield* profiles.archive(quill.id);

    const archived = yield* Effect.flip(
      callIn.callIn({
        threadId,
        messageId,
        profileId: quill.id,
      }),
    );
    expect(archived).toBeInstanceOf(AgentProfileArchivedError);

    yield* createThread({
      threadId: restrictedThreadId,
      projectId,
      messageId: restrictedMessageId,
      agentProfile: parentBinding({
        spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
      }),
    });
    const denied = yield* Effect.flip(
      callIn.callIn({
        threadId: restrictedThreadId,
        messageId: restrictedMessageId,
        profileId: quill.id,
      }),
    );
    expect(denied).toBeInstanceOf(BotCallInDeniedError);
    expect(denied).toMatchObject({ reason: "spawn-policy" });
  }).pipe(Effect.provide(makeLayer()));
});
