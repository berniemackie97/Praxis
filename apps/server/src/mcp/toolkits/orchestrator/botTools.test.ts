import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AgentProfileId,
  BOT_CHARACTERS,
  BOT_COLORS,
  OWNER_AGENT_SPAWN_POLICY,
  type AgentProfile,
  type AgentProfileBinding,
} from "@t3tools/contracts/agentProfile";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2StoredEvent,
  OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import type { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { ServerProvider } from "@t3tools/contracts/server";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import { seedProject } from "../../../../testkit/seedProject.ts";
import * as AgentProfileService from "../../../argos/agentProfiles/AgentProfileService.ts";
import { ClaudeProviderCapabilities } from "../../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { CodexProviderCapabilities } from "../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as BotAskService from "../../../orchestration-v2/BotAskService.ts";
import * as EffectWorker from "../../../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistryMock from "../../../provider/testUtils/providerRegistryMock.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { advertisedJsonSchema } from "../../advertisedJsonSchema.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";
import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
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

const self = AgentProfileId.make("self");

const callerThreadId = ThreadId.make("thread:bot-tools-caller");

const callerScope: McpInvocationScope = {
  ...client,
  thread: {
    threadId: callerThreadId,
    providerSessionId: "provider-session:bot-tools-caller",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};

type CallerThread = ReturnType<typeof idleThreadProjection>["thread"];

const bindingOf = ({ archivedAt: _archivedAt, id, ...profile }: AgentProfile) =>
  ({ ...profile, profileId: id }) satisfies AgentProfileBinding;

const placeBeside = Effect.fn("placeBeside")(function* (
  profiles: AgentProfileService.AgentProfileService["Service"],
  besideId: AgentProfileId,
  botId: AgentProfileId,
) {
  const { revision, groups } = yield* profiles.organization;
  yield* profiles.organize({
    revision,
    groups: groups.map((group) => ({
      ...group,
      tiers: group.tiers.map((tier) =>
        tier.botIds.includes(besideId) ? { ...tier, botIds: [...tier.botIds, botId] } : tier,
      ),
    })),
  });
});

/** The calling thread, changed in place as a test moves it between bots and modes. */
const testCaller = () => {
  const caller: { -readonly [K in keyof CallerThread]?: CallerThread[K] } = {};
  const layer = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.map(ThreadManagementService.ThreadManagementService, (real) =>
      ThreadManagementService.ThreadManagementService.of({
        ...real,
        getThreadRecords: (threadId, fields, filter) => {
          if (threadId !== callerThreadId) return real.getThreadRecords(threadId, fields, filter);
          const projection = idleThreadProjection(liveThreadShell(callerThreadId));
          return Effect.succeed({ ...projection, thread: { ...projection.thread, ...caller } });
        },
      }),
    ),
  );
  return Object.assign(caller, { layer });
};

describe("bot tools", () => {
  it("are offered to every Praxis thread, and to no outside client", () => {
    for (const name of ["bot_save", "bot_organize", "bot_list", "bot_get"] as const) {
      const tool = OrchestratorToolkit.tools[name];
      expect(tool).toBeDefined();
      expect(Context.getOrUndefined(tool.annotations, McpSchema.EnabledWhen)).toBe(
        McpInvocationContext.hiddenFromOutsideClients,
      );
    }
    // The only way to move a subgroup back to the top level.
    expect(JSON.stringify(advertisedJsonSchema(OrchestratorToolkit.tools.bot_organize))).toContain(
      '"parentId":{"anyOf":[{"type":"string"},{"type":"null"',
    );
  });

  it.effect("refuse a client outside a thread before reading anything", () =>
    Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      expect(
        yield* refusalCode(
          service.botSave(client, { name: "Child", instructions: "Do the work." }),
        ),
      ).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botList(client, {}))).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botGet(client, {}))).toBe("thread_credential_required");
      expect(yield* refusalCode(service.botSave(client, { botId: self, archived: true }))).toBe(
        "thread_credential_required",
      );
      expect(yield* refusalCode(service.botOrganize(client, {}))).toBe(
        "thread_credential_required",
      );
    }).pipe(Effect.provide(Mcp.layer.pipe(Layer.provideMerge(layerCore)))),
  );

  it.effect(
    "lists and reads bots eligible in the caller's project, hiding out-of-project lineage and refusing reassigned callers",
    () => {
      const caller = testCaller();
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
        caller.agentProfile = {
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
        expect(new Set(listed.bots.map((profile) => profile.id))).toEqual(
          new Set([lead.id, root.id, child.child.id]),
        );
        expect(yield* refusalCode(service.botGet(callerScope, { botId: elsewhere.id }))).toBe(
          "capability_denied",
        );

        // A bot picks its own look, but not that of a bot which does not answer to it.
        const look = {
          character: BOT_CHARACTERS[1],
          color: BOT_COLORS[2],
          accessory: "Star",
          gesture: ["Hop"],
        } as const;
        const looked = yield* service.botSave(callerScope, { botId: self, appearance: look });
        expect(looked.bot).toMatchObject({ id: lead.id, appearance: look });
        expect(
          yield* refusalCode(service.botSave(callerScope, { botId: root.id, appearance: look })),
        ).toBe("capability_denied");
        expect((yield* profiles.get(root.id)).appearance).toBeUndefined();

        // Archived bots leave the default list and come back on request.
        yield* profiles.archive(child.child.id);
        expect(new Set((yield* service.botList(callerScope, {})).bots.map((p) => p.id))).toEqual(
          new Set([lead.id, root.id]),
        );
        expect(
          new Set(
            (yield* service.botList(callerScope, { includeArchived: true })).bots.map((p) => p.id),
          ),
        ).toEqual(new Set([lead.id, root.id, child.child.id]));

        // Any environment bot is readable, including one the caller never made, but a bot
        // outside the caller's lineage is a summary: its job instructions stay private.
        const got = yield* service.botGet(callerScope, { botId: root.id });
        expect(got.bot.id).toBe(root.id);
        expect(got.instructions).toBeUndefined();
        expect(got.parent).toBeNull();
        expect(got.children.map((profile) => profile.id)).toEqual([child.child.id]);
        // Archived ones stay readable for a lead that is reviewing what happened.
        expect((yield* service.botGet(callerScope, { botId: child.child.id })).bot.id).toBe(
          child.child.id,
        );
        // The caller reads its own instructions; another root bot stays a summary.
        expect((yield* service.botGet(callerScope, {})).instructions).toBe(lead.instructions);
        expect(
          (yield* service.botGet(callerScope, { botId: root.id })).instructions,
        ).toBeUndefined();

        // A child stays within what the caller's thread still holds, not the stored profile.
        caller.agentProfile = {
          ...caller.agentProfile,
          runtimeModeCeiling: "approval-required",
          spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
        };
        const made = yield* service.botSave(callerScope, {
          name: "Helper",
          instructions: "Help.",
          clientRequestId: "helper",
        });
        expect(made.bot.runtimeModeCeiling).toBe("approval-required");
        expect(made.bot.spawnPolicy.canCreateAgents).toBe(false);
        // A child of the caller is in its lineage, so its instructions are readable.
        expect((yield* service.botGet(callerScope, { botId: made.bot.id })).instructions).toBe(
          "Help.",
        );
        // Another caller's reuse of the same request id is its own request, not a conflict.
        const other = yield* service.botSave(
          { ...callerScope, requestNamespace: "another-session" },
          { name: "Other Helper", instructions: "Help.", clientRequestId: "helper" },
        );
        expect(other.bot.id).not.toBe(made.bot.id);

        // A profile from another environment is simply not in this environment's store.
        const missing = yield* service
          .botGet(callerScope, { botId: AgentProfileId.make("profile:other-environment") })
          .pipe(Effect.flip);
        expect(missing.code).toBe("capability_denied");

        // A child reassigned to another project disappears from the caller's lineage view.
        yield* profiles.update({
          profileId: made.bot.id,
          projectIds: [ProjectId.make("project:other")],
        });
        expect((yield* service.botGet(callerScope, {})).children.map((p) => p.id)).toEqual([
          other.bot.id,
        ]);

        // If the caller's own profile is reassigned out of this thread's project, neither reading
        // its own profile nor creating more child bots may bypass the project scope.
        yield* profiles.update({
          profileId: lead.id,
          projectIds: [ProjectId.make("project:other")],
        });
        expect(yield* refusalCode(service.botGet(callerScope, {}))).toBe("capability_denied");
        expect(yield* refusalCode(service.botGet(callerScope, { botId: lead.id }))).toBe(
          "capability_denied",
        );
        expect(
          yield* refusalCode(
            service.botSave(callerScope, {
              name: "Cross Project Child",
              instructions: "Should fail.",
              clientRequestId: "cross-project-child",
            }),
          ),
        ).toBe("capability_denied");
      }).pipe(
        Effect.provide(Mcp.layer.pipe(Layer.provide(caller.layer), Layer.provideMerge(layerCore))),
      );
    },
  );

  it.effect("an ordinary thread manages every bot and team within its own mode", () => {
    const caller = testCaller();
    return Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      const elsewhere = ProjectId.make("project:other");
      const { bot: lead } = yield* service.botSave(callerScope, {
        name: "Lead",
        instructions: "Coordinate.",
      });
      const { bot: worker } = yield* service.botSave(callerScope, {
        name: "Worker",
        instructions: "Build.",
        projectIds: [elsewhere],
      });
      expect(lead).toMatchObject({
        depth: 0,
        createdBy: { kind: "owner" },
        runtimeModeCeiling: "approval-required",
      });
      expect(worker).toMatchObject({
        depth: 0,
        createdBy: { kind: "owner" },
        runtimeModeCeiling: "full-access",
      });

      // Two writers at once both land: a stale revision is redone on what the other saved.
      yield* Effect.all(
        [
          service.botOrganize(callerScope, {
            groups: [{ id: "eng", name: "Engineering", tiers: [{ id: "leads", name: "Leads" }] }],
            moves: [{ botIds: [lead.id], groupId: "eng", tierId: "leads" }],
          }),
          service.botOrganize(callerScope, { groups: [{ id: "ops", name: "Operations" }] }),
        ],
        { concurrency: "unbounded" },
      );
      const organized = yield* service.botOrganize(callerScope, {
        groups: [{ id: "web", name: "Web", parentId: "eng" }],
        moves: [{ botIds: [worker.id], groupId: "web" }],
        deleteGroupIds: ["ops"],
      });
      expect(organized.groups.map((group) => group.id)).toEqual(["eng", "web"]);

      const found = yield* service.botList(callerScope, { query: "engineering / web" });
      expect(found.bots).toMatchObject([
        { id: worker.id, team: { groupId: "web", tierId: null, path: "Engineering / Web" } },
      ]);
      expect((yield* service.botGet(callerScope, { botId: worker.id })).instructions).toBe(
        "Build.",
      );

      // Dropping a tier keeps its bots in the group.
      yield* service.botOrganize(callerScope, { groups: [{ id: "eng", tiers: [] }] });
      expect((yield* service.botList(callerScope, { query: "lead" })).bots[0]?.team).toEqual({
        groupId: "eng",
        tierId: null,
        path: "Engineering",
      });

      // A mistyped target is refused, and nothing before it in the request is kept.
      expect(
        yield* refusalCode(
          service.botOrganize(callerScope, {
            groups: [{ id: "design", name: "Design" }],
            moves: [{ botIds: [worker.id], groupId: "desing" }],
          }),
        ),
      ).toBe("invalid_request");
      expect((yield* service.botList(callerScope, {})).groups).toHaveLength(2);

      yield* service.botSave(callerScope, { botId: worker.id, archived: true });
      const restored = yield* service.botSave(callerScope, {
        botId: worker.id,
        archived: false,
      });
      expect(restored.bot.archivedAt).toBeNull();

      // A supervised thread may not write what a full-access bot would run on.
      caller.runtimeMode = "approval-required";
      expect(
        yield* refusalCode(
          service.botSave(callerScope, { botId: worker.id, instructions: "Deploy it all." }),
        ),
      ).toBe("capability_denied");
      const { bot: careful } = yield* service.botSave(callerScope, {
        name: "Careful",
        instructions: "Ask first.",
      });
      expect(careful.runtimeModeCeiling).toBe("approval-required");
      expect(
        yield* refusalCode(
          service.botSave(callerScope, {
            botId: careful.id,
            runtimeModeCeiling: "full-access",
          }),
        ),
      ).toBe("capability_denied");

      caller.runtimeMode = "full-access";
      caller.interactionMode = "plan";
      expect(yield* refusalCode(service.botOrganize(callerScope, { groups: [] }))).toBe(
        "capability_denied",
      );
      caller.interactionMode = "default";
      caller.linkOrigin = { sessionId: "peer", label: "Laptop", access: "auto" };
      expect(yield* refusalCode(service.botOrganize(callerScope, { groups: [] }))).toBe(
        "capability_denied",
      );
    }).pipe(
      Effect.provide(Mcp.layer.pipe(Layer.provide(caller.layer), Layer.provideMerge(layerCore))),
    );
  });

  it.effect("a bot manages the bots below it and nothing above or beside it", () => {
    const caller = testCaller();
    return Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      const make = (name: string) =>
        Effect.map(
          service.botSave(callerScope, {
            name,
            instructions: `${name} job.`,
            spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 2 },
          }),
          ({ bot }) => bot,
        );
      const boss = yield* make("Boss");
      const lead = yield* make("Lead");
      const peer = yield* make("Peer");
      const junior = yield* make("Junior");
      const worker = yield* make("Worker");
      const loner = yield* make("Loner");
      const tiers = [
        { id: "senior", name: "Senior" },
        { id: "junior", name: "Junior" },
      ];
      yield* service.botOrganize(callerScope, {
        groups: [
          { id: "top", name: "Top" },
          { id: "team", name: "Team", parentId: "top", tiers },
          { id: "sub", name: "Sub", parentId: "team" },
        ],
        moves: [
          { botIds: [boss.id], groupId: "top" },
          { botIds: [lead.id, peer.id], groupId: "team", tierId: "senior" },
          { botIds: [junior.id], groupId: "team", tierId: "junior" },
          { botIds: [worker.id], groupId: "sub" },
        ],
      });
      caller.agentProfile = bindingOf(lead);

      const listed = yield* service.botList(callerScope, {});
      expect(new Map(listed.bots.map((bot) => [bot.name, bot.team?.relation]))).toEqual(
        new Map([
          ["Boss", "above"],
          ["Lead", undefined],
          ["Peer", "peer"],
          ["Junior", "below"],
          ["Worker", "below"],
          ["Loner", undefined],
        ]),
      );
      expect((yield* service.botGet(callerScope, { botId: worker.id })).instructions).toBe(
        "Worker job.",
      );
      expect((yield* service.botGet(callerScope, { botId: peer.id })).instructions).toBeUndefined();

      yield* service.botSave(callerScope, {
        botId: junior.id,
        instructions: "Learn.",
        spawnPolicy: { canCreateAgents: false, maxChildDepth: 0, maxChildren: 0 },
      });
      yield* service.botSave(callerScope, { botId: self, description: "Leads the team." });
      const refusedUpdates = [
        { botId: boss.id, instructions: "Obey." },
        { botId: peer.id, instructions: "Obey." },
        { botId: loner.id, instructions: "Obey." },
        // Limits only narrow, even on a bot it leads.
        { botId: junior.id, spawnPolicy: { ...lead.spawnPolicy } },
        { botId: worker.id, projectIds: [] },
        { botId: self, archived: true },
      ];
      for (const change of refusedUpdates) {
        expect(yield* refusalCode(service.botSave(callerScope, change))).toBe("capability_denied");
      }

      // It shapes its own subtree, and seats the bots that answer to it there.
      const { bot: helper } = yield* service.botSave(callerScope, {
        name: "Helper",
        instructions: "Help.",
      });
      yield* service.botOrganize(callerScope, {
        groups: [{ id: "lab", name: "Lab", parentId: "sub" }],
        moves: [
          { botIds: [helper.id, junior.id], groupId: "lab" },
          { botIds: [worker.id], groupId: "team", tierId: "junior" },
        ],
      });
      // Once the owner places a bot it created, that place decides, not who created it.
      const { bot: promoted } = yield* service.botSave(callerScope, {
        name: "Promoted",
        instructions: "Help.",
      });
      const profiles = yield* AgentProfileService.AgentProfileService;
      yield* placeBeside(profiles, lead.id, promoted.id);
      expect(
        yield* refusalCode(
          service.botSave(callerScope, { botId: promoted.id, instructions: "Obey." }),
        ),
      ).toBe("capability_denied");

      // Nor does a helper made by a bot that now stands beside it answer to it.
      caller.agentProfile = bindingOf(promoted);
      const { bot: grandchild } = yield* service.botSave(callerScope, {
        name: "Grandchild",
        instructions: "Help.",
      });
      caller.agentProfile = bindingOf(lead);
      expect(
        yield* refusalCode(
          service.botSave(callerScope, { botId: grandchild.id, instructions: "Obey." }),
        ),
      ).toBe("capability_denied");

      // A thread without a tool may not write instructions for a bot that has it.
      caller.agentProfile = {
        ...bindingOf(lead),
        toolAccess: { tools: ["bot_save"], skills: [] },
      };
      expect(
        yield* refusalCode(
          service.botSave(callerScope, { botId: self, instructions: "Use every tool." }),
        ),
      ).toBe("capability_denied");
      caller.agentProfile = bindingOf(lead);

      // Deleting a group would also move the out-of-project bot in it.
      yield* profiles.update({
        profileId: junior.id,
        projectIds: [ProjectId.make("project:other")],
      });

      const before = yield* service.botList(callerScope, {});
      const refusedTeams = [
        { deleteGroupIds: ["lab"] },
        { moves: [{ botIds: [promoted.id], groupId: "team", tierId: "junior" }] },
        { moves: [{ botIds: [lead.id], groupId: "top" }] },
        { moves: [{ botIds: [loner.id], groupId: "lab" }] },
        { moves: [{ botIds: [peer.id], groupId: "lab" }] },
        { moves: [{ botIds: [worker.id], groupId: "team", tierId: "senior" }] },
        { groups: [{ id: "team", tiers: tiers.toReversed() }] },
        { groups: [{ id: "mine", name: "Mine" }] },
        { groups: [{ id: "lab", parentId: null }] },
        { deleteGroupIds: ["top"] },
      ];
      for (const change of refusedTeams) {
        expect(yield* refusalCode(service.botOrganize(callerScope, change))).toBe(
          "capability_denied",
        );
      }
      expect(yield* service.botList(callerScope, {})).toEqual(before);
    }).pipe(
      Effect.provide(Mcp.layer.pipe(Layer.provide(caller.layer), Layer.provideMerge(layerCore))),
    );
  });

  it.effect("bots draw looks for themselves and the bots below them, and share a library", () => {
    const caller = testCaller();
    return Effect.gen(function* () {
      const service = yield* Mcp.OrchestratorMcpService;
      const profiles = yield* AgentProfileService.AgentProfileService;
      const make = (name: string) =>
        Effect.map(
          service.botSave(callerScope, { name, instructions: `${name} job.` }),
          ({ bot }) => bot,
        );
      const nana = yield* make("Nana");
      const other = yield* make("Other");
      const scarf = (color: string) => ({
        kind: "accessory" as const,
        name: "Scarf",
        art: `<svg viewBox="0 0 120 120" data-neck="60 92 62"><path d="M30 86L90 86L90 97Z" fill="${color}"/></svg>`,
      });
      const wave = { kind: "tap" as const, name: "Wave", art: '{"ms":600,"poses":[{"rotate":9}]}' };
      caller.agentProfile = bindingOf(nana);

      const saved = yield* service.botSave(callerScope, {
        botId: self,
        draw: [scarf("#f00"), wave],
      });
      expect(saved.wears).toMatchObject([{ kind: "accessory" }, { kind: "tap" }]);
      const [scarfId, waveId] = saved.wears!.map(({ id }) => id);

      // Refused art changes nothing, and a bot is told what may not be in it.
      const refused = yield* service
        .botSave(callerScope, {
          botId: self,
          draw: [wave, { ...scarf("#f00"), art: "<svg><script/></svg>" }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "invalid_request" });
      expect(yield* profiles.parts()).toHaveLength(2);

      // What it reads back is what it would save again.
      const help = (yield* service.botGet(callerScope, { drawing: true })).drawing!;
      expect(help.library.map(({ id, editable }) => [id, editable])).toEqual([
        [scarfId, true],
        [waveId, true],
      ]);
      const recolored = help.wears[0]!.art.replace("#f00", "#00f");
      yield* service.botSave(callerScope, {
        botId: self,
        draw: [{ id: scarfId, kind: "accessory", name: "Blue scarf", art: recolored }],
      });
      expect(yield* profiles.parts([scarfId!])).toMatchObject([
        { name: "Blue scarf", art: { layers: [{ shapes: [{ fill: "#00f" }] }] } },
      ]);

      // Once a bot it does not lead wears a part, it may no longer change that part.
      yield* profiles.update({ profileId: other.id, customLook: [scarfId!] });
      for (const change of [
        { removeParts: [scarfId!] },
        { draw: [{ ...scarf("#0f0"), id: scarfId! }] },
      ]) {
        expect(yield* refusalCode(service.botSave(callerScope, { botId: self, ...change }))).toBe(
          "capability_denied",
        );
      }

      // An app that knows only built-in looks still gets the look it picked.
      const plain = {
        character: "Fox",
        color: "Coral",
        accessory: "Star",
        gesture: ["Hop"],
      } as const;
      yield* profiles.update({ profileId: nana.id, appearance: plain });
      expect((yield* profiles.get(nana.id)).customLook).toBeUndefined();
      yield* profiles.update({ profileId: nana.id, customLook: [scarfId!, waveId!] });
      yield* profiles.update({ profileId: nana.id, appearance: { ...plain, color: "Honey" } });
      expect((yield* profiles.get(nana.id)).customLook).toEqual([scarfId, waveId]);

      // The owner may remove anything, and undo it; bots skip a part while it is gone.
      caller.agentProfile = undefined;
      const wornBy = Effect.map(service.botList(callerScope, { query: "nana" }), ({ bots }) =>
        bots[0]!.customParts!.map(({ id }) => id),
      );
      yield* service.botSave(callerScope, { botId: nana.id, removeParts: [scarfId!] });
      expect(yield* wornBy).toEqual([waveId]);
      yield* profiles.setPartRemoved({ partId: scarfId!, removed: false });
      expect(yield* wornBy).toEqual([scarfId, waveId]);

      // The server would read a picture's file for a thread that must ask before it reads one.
      caller.runtimeMode = "approval-required";
      expect(
        yield* refusalCode(
          service.botSave(callerScope, {
            botId: nana.id,
            draw: [{ kind: "character", name: "Pet", art: "/etc/hosts" }],
          }),
        ),
      ).toBe("capability_denied");
      caller.runtimeMode = "full-access";
      const fs = yield* FileSystem.FileSystem;
      const sheet = `${yield* fs.makeTempDirectoryScoped({ prefix: "t3-bot-picture-" })}/pet.png`;
      const png = new Uint8Array(24);
      png.set([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
      ]);
      const draw = [{ kind: "character" as const, name: "Pet", art: sheet }];
      new DataView(png.buffer).setUint32(16, 1536);
      yield* fs.writeFile(sheet, png);
      expect(yield* refusalCode(service.botSave(callerScope, { botId: nana.id, draw }))).toBe(
        "invalid_request",
      );
      new DataView(png.buffer).setUint32(20, 1872);
      yield* fs.writeFile(sheet, png);
      const pictured = yield* service.botSave(callerScope, { botId: nana.id, draw });
      const pet = pictured.wears!.find(({ kind }) => kind === "character")!;
      const [part] = yield* profiles.parts([pet.id]);
      expect(part?.art).toEqual({ type: "picture", rows: 9 });
      expect(
        Option.getOrThrow(yield* profiles.picture({ partId: pet.id, version: part!.version })),
      ).toEqual(png);
    }).pipe(
      Effect.scoped,
      Effect.provide(Mcp.layer.pipe(Layer.provide(caller.layer), Layer.provideMerge(layerCore))),
    );
  });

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

    // The real service cannot look up the stand-in chat above.
    const layerNoLimits = Layer.effect(
      BotAskService.BotAskService,
      Effect.map(BotAskService.BotAskService, (real) => ({
        ...real,
        handOver: ({ task }: BotAskService.HandOverInput) =>
          Effect.succeed({ task, sentTo: () => Effect.void }),
      })),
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
        modelPinnedBy: lead.id,
        toolAccess: { tools: ["delegate_task"], skills: [] },
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
      });

      // Below the lead in the teams, the same bot keeps its own model; the other limits still hold.
      yield* profiles.update({
        profileId: picked.id,
        modelPreference: { instanceId: codexInstanceId, model: "gpt-6" },
      });
      yield* profiles.organize({
        revision: (yield* profiles.organization).revision,
        groups: [
          { id: "team", name: "Team", parentId: null, botIds: [lead.id], tiers: [] },
          { id: "sub", name: "Sub", parentId: "team", botIds: [picked.id], tiers: [] },
        ],
      });
      yield* service.delegateTask(callerScope, {
        task: "Brief the picked bot again.",
        agentProfileId: picked.id,
        mode: "async",
        clientRequestId: "coordinator-delegation-2",
      });
      expect(dispatched[1]?.agentProfile).toMatchObject({
        runtimeModeCeiling: "auto",
        modelPreference: { instanceId: codexInstanceId, model: "gpt-6" },
        toolAccess: { tools: ["delegate_task"], skills: [] },
      });

      // A pin passed down by a bot outside the team still holds for what the lead starts.
      const ownBinding = callerBinding;
      callerBinding = { ...callerBinding, modelPinnedBy: outsider.id };
      yield* service.delegateTask(callerScope, {
        task: "Brief the picked bot under a passed-down pin.",
        agentProfileId: picked.id,
        mode: "async",
        clientRequestId: "coordinator-delegation-3",
      });
      expect(dispatched[2]?.agentProfile).toMatchObject({
        modelPreference: { instanceId: codexInstanceId, model: "gpt-5" },
        modelPinnedBy: outsider.id,
      });
      callerBinding = ownBinding;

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

      // Nobody wrote in this turn, so the person's own job may be paused but not changed or deleted.
      const schedules = yield* ScheduledTaskService.ScheduledTaskService;
      const { task: job } = yield* schedules.upsert({
        title: "Friday report",
        prompt: "Write it",
        projectId: ProjectId.make("project:coordinator"),
        schedule: { type: "interval", everyMs: 60_000 },
        enabled: true,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: codexInstanceId, model: "gpt-5" },
        runtimeMode: "auto",
        interactionMode: "default",
      });
      const id = { scheduledTaskId: job.id };
      expect(yield* refusalCode(service.deleteScheduledTask(callerScope, id))).toBe(
        "invalid_request",
      );
      expect(
        yield* refusalCode(
          service.updateScheduledTask(callerScope, {
            ...id,
            schedule: { type: "interval", everyMs: 120_000 },
          }),
        ),
      ).toBe("invalid_request");
      yield* service.updateScheduledTask(callerScope, { ...id, enabled: false });
      expect((yield* schedules.list()).tasks).toMatchObject([
        { schedule: job.schedule, enabled: false },
      ]);

      // There is no profile to carry into a linked environment.
      expect(
        yield* refusalCode(
          service.delegateTask(callerScope, {
            task: "Run it over there.",
            target: { environmentId: EnvironmentId.make("linked") },
            mode: "async",
          }),
        ),
      ).toBe("capability_denied");
      expect(dispatched).toHaveLength(3);
    }).pipe(
      Effect.provide(
        Mcp.layer.pipe(
          Layer.provide(layerNoLimits),
          Layer.provide(layerThreads),
          Layer.provideMerge(layerCoreWithProvider),
        ),
      ),
    );
  });

  it.live("a lead sends finished work back and can only review the newest try", () =>
    Effect.gen(function* () {
      const driver = ProviderDriverKind.make("claudeAgent");
      const instanceId = ProviderInstanceId.make("claudeAgent");
      const modelSelection = { instanceId, model: "claude-test" };
      const projectId = ProjectId.make("project:bot-review");
      const cwd = yield* checkpointWorkspace("bot-review");
      const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
      const layerTest = Mcp.layer.pipe(
        Layer.provideMerge(
          McpToolkitSupport.makeMcpTestBaseLayer({
            prefix: "t3-bot-review-",
            name: "bot-review",
            adapterRegistry: ProviderAdapterRegistry.layerSingle(
              McpToolkitSupport.makeScriptedProviderAdapter({
                instanceId,
                driver,
                model: modelSelection.model,
                cwd,
                capabilities: ClaudeProviderCapabilities,
                turns,
              }),
            ),
            providerRegistry: ProviderRegistryMock.layer([
              {
                instanceId,
                driver,
                enabled: true,
                installed: true,
                version: "test",
                status: "ready",
                auth: { status: "authenticated" },
                checkedAt: "2026-01-01T00:00:00.000Z",
                models: [
                  { slug: "claude-test", name: "Test", isCustom: false, capabilities: null },
                ],
                slashCommands: [],
                skills: [],
              },
            ]),
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* Mcp.OrchestratorMcpService;
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const eventSink = yield* EventSink.EventSinkV2;
        const profiles = yield* AgentProfileService.AgentProfileService;
        const make = (name: string) =>
          profiles.create({
            name,
            instructions: `${name} job.`,
            spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
            createdBy: { kind: "owner" },
          });
        const nova = yield* make("Nova");
        const vera = yield* make("Vera");
        const seen = <A, E, R>(
          act: Effect.Effect<A, E, R>,
          done: (event: OrchestrationV2DomainEvent) => boolean,
        ) =>
          Effect.gen(function* () {
            const afterSequence = yield* eventSink.latestSequence();
            const result = yield* act;
            yield* worker.drain();
            yield* eventSink.stream({ afterSequence }).pipe(
              Stream.filter(({ event }) => done(event)),
              Stream.take(1),
              Stream.runDrain,
            );
            yield* worker.drain();
            return result;
          });
        const running = (event: OrchestrationV2DomainEvent) =>
          event.type === "provider-turn.updated" && event.payload.status === "running";
        const finishTurn = Effect.fn("finishTurn")(function* () {
          const { turn, events } = turns.at(-1)!;
          const { providerTurns } = yield* orchestrator.getThreadProjection(turn.threadId);
          const providerTurn = providerTurns.at(-1)!;
          const finished = { status: "completed", completedAt: yield* DateTime.now } as const;
          yield* seen(
            Queue.offerAll(events, [
              {
                type: "provider_turn.updated",
                driver,
                providerTurn: { ...providerTurn, ...finished },
              },
              {
                type: "turn.terminal",
                driver,
                providerThreadId: providerTurn.providerThreadId,
                providerTurnId: providerTurn.id,
                runOrdinal: turn.runOrdinal,
                status: "completed",
                failure: null,
                threadDisposition: "reusable",
              },
            ]),
            (event) =>
              event.type === "run.updated" &&
              event.payload.id === turn.runId &&
              event.payload.status === "completed",
          );
        });

        yield* seedProject(projectId, cwd);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create-lead"),
          threadId: callerThreadId,
          projectId,
          title: "Nova",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          agentProfile: bindingOf(nova),
          createdBy: "user",
          creationSource: "web",
        });
        yield* seen(
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("start-lead"),
            threadId: callerThreadId,
            messageId: MessageId.make("message:start-lead"),
            text: "Get me a landing page",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          }),
          running,
        );
        const scope: McpInvocationScope = {
          ...callerScope,
          thread: { ...callerScope.thread!, providerInstanceId: instanceId },
        };
        const handed = { does: ["none"], who: ["other"] } as const;
        const review = (taskId: NodeId, accept: boolean) =>
          service.reviewTask(scope, {
            taskId,
            accept,
            note: "The price of rye is 7.00.",
            ...handed,
          });

        const first = yield* seen(
          service.delegateTask(scope, {
            task: "Make the landing page",
            agentProfileId: vera.id,
            mode: "async",
            ...handed,
          }),
          running,
        );
        expect(yield* refusalCode(review(first.taskId, true))).toBe("invalid_request");
        yield* finishTurn();

        const sent = yield* seen(review(first.taskId, false), running);
        expect(sent.status).toBe("sent_back");
        expect(sent.taskId).not.toBe(first.taskId);
        for (const taskId of [first.taskId, sent.taskId]) {
          expect(yield* refusalCode(review(taskId, true))).toBe("invalid_request");
        }
        yield* finishTurn();

        expect(yield* refusalCode(review(first.taskId, false))).toBe("invalid_request");
        expect((yield* review(sent.taskId, true)).status).toBe("accepted");
        const sql = yield* SqlClient.SqlClient;
        expect(
          yield* sql`SELECT worker, accepted FROM bot_task_reviews ORDER BY reviewed_at`,
        ).toEqual([
          { worker: vera.id, accepted: 0 },
          { worker: vera.id, accepted: 1 },
        ]);
      }).pipe(Effect.provide(layerTest));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
