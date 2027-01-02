import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { AgentProfileId, type AgentProfileBinding } from "@t3tools/contracts/agentProfile";
import {
  CommandId,
  MessageId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentProfileService from "../argos/agentProfiles/AgentProfileService.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import { seedProject } from "../../testkit/seedProject.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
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

const makeLayer = () =>
  ProviderReplayHarness.layerWithRegistry(
    { name: "bot-call-in" },
    ProviderAdapterRegistry.layerFromAdapters([makeStubAdapter()]),
    { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        NodeCrypto.layer,
        ServerSettings.layerTest(),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-bot-call-in-" }).pipe(
          Layer.provideMerge(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
        ),
      ),
    ),
  );

const parentBinding = (overrides: Partial<AgentProfileBinding> = {}): AgentProfileBinding => ({
  profileId: AgentProfileId.make("profile:lead"),
  name: "Lead",
  instructions: "Coordinate.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 3 },
  depth: 0,
  runtimeModeCeiling: "auto",
  ...overrides,
});

const send = (input: {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly text?: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
  readonly botCallIns: ReadonlyArray<AgentProfileId>;
  readonly dispatchMode?: Extract<
    OrchestrationV2Command,
    { readonly type: "message.dispatch" }
  >["dispatchMode"];
  readonly origin?: Partial<
    Pick<
      Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
      "createdBy" | "senderThreadId" | "scheduledTaskId"
    >
  >;
}) =>
  ThreadMessageIntake.dispatchCommand(
    {
      type: "message.dispatch",
      commandId: CommandId.make(`command:send:${input.messageId}`),
      threadId: input.threadId,
      messageId: input.messageId,
      text: input.text ?? "Ask @Iris to review this",
      attachments: input.attachments ?? [],
      botCallIns: input.botCallIns,
      dispatchMode: input.dispatchMode ?? { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
      ...input.origin,
    },
    { managesProviders: true },
  );

const createThread = (input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly agentProfile?: AgentProfileBinding;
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
  });

/** Runs the call-in only: it is first in line, ahead of the turn it belongs to. */
const runCallIn = Effect.gen(function* () {
  const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
  assert.equal(yield* worker.drain(1), 1);
});

/** The thread's delegated children, each with the profile it was given. */
const calledIn = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const { subagents } = yield* orchestrator.getThreadProjection(threadId);
    return yield* Effect.forEach(subagents, (subagent) =>
      Effect.map(orchestrator.getThreadProjection(subagent.childThreadId!), (child) => ({
        subagent,
        child: child.thread,
      })),
    );
  });

it.effect("a sent message calls its bot in as a narrowed delegated task", () => {
  const projectId = ProjectId.make("project:bot-call-in");
  const threadId = ThreadId.make("thread:bot-call-in");
  const messageId = MessageId.make("message:bot-call-in");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    yield* seedProject(projectId);
    const iris = yield* profiles.create({
      name: "Iris",
      instructions: "Review merges.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 4, maxChildren: 8 },
      modelPreference: { instanceId, model: "gpt-5.5" },
      runtimeModeCeiling: "full-access",
      toolAccess: { tools: ["delegate_task", "bot_save"], skills: ["review"] },
      createdBy: { kind: "owner" },
    });
    const moss = yield* profiles.create({
      name: "Moss",
      instructions: "Keep dependencies current.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      createdBy: { kind: "owner" },
    });
    yield* createThread({
      threadId,
      projectId,
      // The owner has since switched this thread off the model its bot was pinned to.
      agentProfile: parentBinding({
        modelPreference: { instanceId, model: "gpt-5.3" },
        toolAccess: { tools: ["delegate_task"], skills: [] },
      }),
    });

    yield* send({ threadId, messageId, botCallIns: [iris.id, moss.id] });
    yield* runCallIn;

    const called = yield* calledIn(threadId);
    expect(new Set(called.map(({ child }) => child.agentProfile?.profileId))).toEqual(
      new Set([iris.id, moss.id]),
    );
    const irisCall = called.find(({ child }) => child.agentProfile?.profileId === iris.id);
    expect(irisCall?.subagent).toMatchObject({ origin: "app_owned", createdBy: "user" });
    expect(irisCall?.child.agentProfile).toMatchObject({
      // The owner named Iris, so Iris runs its own model.
      modelPreference: { instanceId, model: "gpt-5.5" },
      // The parent's mode still caps its ceiling, and it gets only the tools both allow.
      runtimeModeCeiling: "auto",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 3 },
      toolAccess: { tools: ["delegate_task"], skills: [] },
    });
    expect(irisCall?.child.modelSelection).toEqual({ instanceId, model: "gpt-5.5" });
    // Moss has no model of its own, so it and its helpers run the thread's current one.
    const mossCall = called.find(({ child }) => child.agentProfile?.profileId === moss.id);
    expect(mossCall?.child.modelSelection).toEqual(modelSelection);
    expect(mossCall?.child.agentProfile?.modelPreference).toEqual(modelSelection);
    expect(irisCall?.child.lineage).toMatchObject({
      parentThreadId: threadId,
      relationshipToParent: "subagent",
    });

    // A resent message, as after a lost socket, replays instead of calling them in again.
    yield* send({ threadId, messageId, botCallIns: [iris.id, moss.id] });
    expect(yield* calledIn(threadId)).toHaveLength(2);
  }).pipe(Effect.provide(makeLayer()));
});

it.effect.each([
  { name: "an agent's message", origin: { createdBy: "agent" as const } },
  {
    name: "a message relayed from another thread",
    origin: { senderThreadId: ThreadId.make("thread:sender") },
  },
  {
    name: "a scheduled message",
    origin: { scheduledTaskId: ScheduledTaskId.make("task:nightly") },
  },
])("keeps the thread's model pin for $name", ({ origin }) => {
  const projectId = ProjectId.make("project:bot-pin");
  const threadId = ThreadId.make("thread:bot-pin");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    yield* seedProject(projectId);
    const iris = yield* profiles.create({
      name: "Iris",
      instructions: "Review merges.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      modelPreference: { instanceId, model: "gpt-5.5" },
      createdBy: { kind: "owner" },
    });
    yield* createThread({
      threadId,
      projectId,
      agentProfile: parentBinding({ modelPreference: modelSelection }),
    });
    yield* send({
      threadId,
      messageId: MessageId.make("message:bot-pin"),
      botCallIns: [iris.id],
      origin,
    });
    yield* runCallIn;
    const [call] = yield* calledIn(threadId);
    expect(call?.child.modelSelection).toEqual(modelSelection);
    expect(call?.child.agentProfile?.modelPreference).toEqual(modelSelection);
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("addressing the bot in its own chat never calls a second copy", () => {
  const projectId = ProjectId.make("project:bot-self");
  const threadId = ThreadId.make("thread:bot-self");
  return Effect.gen(function* () {
    yield* seedProject(projectId);
    const agentProfile = parentBinding({
      spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
    });
    yield* createThread({ threadId, projectId, agentProfile });
    yield* send({
      threadId,
      messageId: MessageId.make("message:bot-self"),
      text: "@Lead hi",
      botCallIns: [agentProfile.profileId],
    });
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parent = yield* orchestrator.getThreadProjection(threadId);
    expect(parent.runs).toHaveLength(1);
    expect(parent.runs[0]?.addressedBots).toBeUndefined();
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("a leading mention runs the bot's own model once without a parent turn or wake", () => {
  const projectId = ProjectId.make("project:bot-model");
  const threadId = ThreadId.make("thread:bot-model");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    yield* seedProject(projectId);
    const moss = yield* profiles.create({
      name: "Moss",
      instructions: "Keep dependencies current.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      modelPreference: { instanceId, model: "gpt-5.6" },
      createdBy: { kind: "owner" },
    });
    yield* createThread({ threadId, projectId });
    const image = {
      type: "image",
      id: "capture",
      name: "capture.png",
      sizeBytes: 512,
      mimeType: "image/png",
    } as const;
    yield* send({
      threadId,
      attachments: [image],
      messageId: MessageId.make("message:bot-model"),
      text: "@Moss hi",
      botCallIns: [moss.id, moss.id],
    });
    yield* runCallIn;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parent = yield* orchestrator.getThreadProjection(threadId);
    expect(parent.runs.map((run) => run.status)).toEqual(["completed"]);
    expect(parent.providerTurns).toHaveLength(0);
    expect(parent.subagents).toHaveLength(1);
    expect(parent.subagents[0]?.completionDelivery?.state).toBe("disposed");
    expect(parent.subagents[0]?.prompt).toBe("hi");
    const child = yield* orchestrator.getThreadProjection(parent.subagents[0]!.childThreadId!);
    expect(child.messages[0]?.attachments).toEqual([image]);
    expect((yield* calledIn(threadId))[0]?.child.modelSelection).toEqual({
      instanceId,
      model: "gpt-5.6",
    });
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("refuses the send, and so loses no message, when its bot cannot be called in", () => {
  const projectId = ProjectId.make("project:bot-refusals");
  const threadId = ThreadId.make("thread:bot-refusals");
  const restrictedThreadId = ThreadId.make("thread:bot-restricted");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* seedProject(projectId);
    const quill = yield* profiles.create({
      name: "Quill",
      instructions: "Write docs.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
      createdBy: { kind: "owner" },
    });
    yield* createThread({
      threadId: restrictedThreadId,
      projectId,
      agentProfile: parentBinding({
        spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
      }),
    });
    const denied = yield* Effect.flip(
      send({
        threadId: restrictedThreadId,
        messageId: MessageId.make("message:bot-restricted"),
        botCallIns: [quill.id],
      }),
    );
    expect(denied._tag).toBe("AgentProfileSpawnDeniedError");

    yield* createThread({ threadId, projectId });
    yield* profiles.archive(quill.id);
    const archived = yield* Effect.flip(
      send({ threadId, messageId: MessageId.make("message:bot-refused"), botCallIns: [quill.id] }),
    );
    expect(archived._tag).toBe("AgentProfileArchivedError");
    expect((yield* orchestrator.getThreadProjection(threadId)).messages).toEqual([]);
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("helper slots limit created bots, not called-in tasks", () => {
  const projectId = ProjectId.make("project:bot-slots");
  const threadId = ThreadId.make("thread:bot-slots");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    yield* seedProject(projectId);
    const parent = yield* profiles.create({
      name: "Lead",
      instructions: "Coordinate.",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 1 },
      createdBy: { kind: "owner" },
    });
    const [iris, moss] = yield* Effect.forEach(["Iris", "Moss"], (name) =>
      profiles.create({
        name,
        instructions: "Help.",
        spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
        createdBy: { kind: "owner" },
      }),
    );
    yield* createThread({
      threadId,
      projectId,
      agentProfile: parentBinding({
        profileId: parent.id,
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 1 },
      }),
    });
    // The only helper slot goes to a created bot profile.
    yield* profiles.createChild(
      parent.id,
      threadId,
      { name: "Helper", instructions: "Help." },
      "slot-1",
    );
    // Calling bots in delegates tasks; it takes no helper slot.
    yield* send({
      threadId,
      messageId: MessageId.make("message:bot-slots"),
      botCallIns: [iris!.id, moss!.id],
    });
    yield* runCallIn;
    expect(yield* calledIn(threadId)).toHaveLength(2);
    // And the full slot still refuses the next created bot.
    const refused = yield* profiles
      .createChild(parent.id, threadId, { name: "Extra", instructions: "Help." }, "slot-2")
      .pipe(Effect.flip);
    expect(refused._tag).toBe("AgentProfileSpawnDeniedError");
    expect(refused._tag === "AgentProfileSpawnDeniedError" && refused.reason).toBe("child-limit");
  }).pipe(Effect.provide(makeLayer()));
});

it.effect("a bot archived after the send is skipped, and the others are still called in", () => {
  const projectId = ProjectId.make("project:bot-race");
  const threadId = ThreadId.make("thread:bot-race");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    yield* seedProject(projectId);
    const [late, kept] = yield* Effect.forEach(["Late", "Kept"], (name) =>
      profiles.create({
        name,
        instructions: "Help.",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
        createdBy: { kind: "owner" },
      }),
    );
    yield* createThread({ threadId, projectId });
    yield* send({
      threadId,
      messageId: MessageId.make("message:bot-race"),
      botCallIns: [late!.id, kept!.id],
    });
    yield* profiles.archive(late!.id);
    yield* runCallIn;
    expect((yield* calledIn(threadId)).map(({ child }) => child.agentProfile?.profileId)).toEqual([
      kept!.id,
    ]);
    // The person who mentioned it gets a typed notice, not only a server log line.
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const notice = (yield* orchestrator.getThreadProjection(threadId)).turnItems.find(
      (item) => item.type === "system_notice",
    );
    expect(notice?.type === "system_notice" && notice.message).toContain(late!.id);
  }).pipe(Effect.provide(makeLayer()));
});

it.effect.each([
  {
    name: "a bot whose provider is off is announced, and the next one is still called in",
    // Not set up here, which the project check refuses like a provider turned off.
    otherInstanceId: ProviderInstanceId.make("codex_removed"),
    refused: true,
  },
  {
    name: "an unexpected failure is not reported as a provider that is off",
    // On by default, but no adapter serves it.
    otherInstanceId: ProviderInstanceId.make("claudeAgent"),
    refused: false,
  },
])("$name", ({ otherInstanceId, refused }) => {
  const projectId = ProjectId.make("project:bot-provider");
  const threadId = ThreadId.make("thread:bot-provider");
  return Effect.gen(function* () {
    const profiles = yield* AgentProfileService.AgentProfileService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* seedProject(projectId);
    const [blocked, kept] = yield* Effect.forEach(
      [
        { name: "Blocked", instance: otherInstanceId },
        { name: "Kept", instance: instanceId },
      ],
      ({ name, instance }) =>
        profiles.create({
          name,
          instructions: "Help.",
          spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
          modelPreference: { instanceId: instance, model: "gpt-5.5" },
          createdBy: { kind: "owner" },
        }),
    );
    yield* createThread({ threadId, projectId });
    yield* send({
      threadId,
      messageId: MessageId.make("message:bot-provider"),
      botCallIns: [blocked!.id, kept!.id],
    });
    yield* runCallIn;

    expect((yield* calledIn(threadId)).map(({ child }) => child.agentProfile?.profileId)).toEqual(
      refused ? [kept!.id] : [],
    );
    const notices = (yield* orchestrator.getThreadProjection(threadId)).turnItems.flatMap((item) =>
      item.type === "system_notice" ? [item.message] : [],
    );
    expect(notices).toEqual(
      refused
        ? [
            expect.stringContaining(
              'Blocked was not called in because the provider "codex_removed"',
            ),
          ]
        : [],
    );
  }).pipe(Effect.provide(makeLayer()));
});
