import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import {
  type AgentProfile,
  type AgentProfileBinding,
  type AgentProfileId,
  type BotGroup,
  OWNER_AGENT_SPAWN_POLICY,
} from "@t3tools/contracts/agentProfile";
import { MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as AgentProfileService from "../src/argos/agentProfiles/AgentProfileService.ts";
import * as AgentProfileStore from "../src/argos/agentProfiles/AgentProfileStore.ts";
import * as BotPrompt from "../src/argos/agentProfiles/BotPrompt.ts";
import * as BotMind from "../src/logos/BotMind.ts";
import * as BotMindStore from "../src/logos/BotMindStore.ts";
import * as LogosMemoryService from "../src/logos/LogosMemoryService.ts";
import * as MemoryStore from "../src/logos/MemoryStore.ts";
import * as BotTeamWork from "../src/orchestration-v2/BotTeamWork.ts";
import * as EventSink from "../src/orchestration-v2/EventSink.ts";
import {
  makeMessage,
  makeThread,
  messageUpdatedEvent,
  threadCreatedEvent,
} from "./PersistenceFixtures.ts";
import { makePersistenceLayers } from "./PersistenceLayers.ts";

export const plainThread = ThreadId.make("thread:plain");
const at = DateTime.makeUnsafe("1970-01-01T00:00:00.000Z");
const byAgent = { createdBy: "agent", creationSource: "mcp" } as const;
export const fromBot = (name: string) => ({ ...byAgent, senderThreadId: chatOf(name) });

export const bindingOf = (profileId: AgentProfileId, name: string): AgentProfileBinding => ({
  profileId,
  name,
  instructions: "Design things.",
  spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
  depth: 0,
  runtimeModeCeiling: "full-access",
});

export const layerBotTeam = BotPrompt.layer.pipe(
  Layer.provideMerge(BotTeamWork.layer),
  Layer.provideMerge(BotMind.layer),
  Layer.provideMerge(BotMindStore.layer),
  Layer.provideMerge(AgentProfileService.layer.pipe(Layer.provide(AgentProfileStore.layer))),
  Layer.provideMerge(LogosMemoryService.layer),
  Layer.provide(MemoryStore.layer),
  Layer.provideMerge(makePersistenceLayers().layerAll),
  Layer.provideMerge(NodeCrypto.layer),
);

const ownerBot = {
  description: "Designs things",
  instructions: "Design things.",
  spawnPolicy: OWNER_AGENT_SPAWN_POLICY,
  createdBy: { kind: "owner" },
} as const;

export const chatOf = (name: string) => ThreadId.make(`thread:${name}`);

interface BotTeam {
  readonly bots: Record<"Nova" | "Vera" | "Pixel" | "Ivy" | "Rex", AgentProfile>;
  readonly mind: BotMind.BotMind["Service"];
  readonly say: (
    to: string,
    run: string,
    text: string,
    overrides?: Partial<OrchestrationV2ConversationMessage>,
  ) => Effect.Effect<OrchestrationV2ConversationMessage>;
  readonly rules: (name: string) => Effect.Effect<ReadonlyArray<string>>;
}

/**
 * Nova leads Vera, who leads Pixel and Ivy in one group. Rex has no team. `say` adds a message from
 * the person or from another bot's chat.
 */
export const seedTeam = <A, E, R>(use: (team: BotTeam) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const service = yield* AgentProfileService.AgentProfileService;
    const mind = yield* BotMind.BotMind;
    const create = (name: string) => service.create({ ...ownerBot, name });
    const bots = {
      Nova: yield* create("Nova"),
      Vera: yield* create("Vera"),
      Pixel: yield* create("Pixel"),
      Ivy: yield* create("Ivy"),
      Rex: yield* create("Rex"),
    };
    const byName: Record<string, AgentProfile> = bots;
    yield* service.organize({ revision: 0, groups: teamOf(bots) });
    yield* eventSink.write({
      events: [
        ...Object.values(bots).map(({ id, name }) =>
          threadCreatedEvent(
            `seed:${name}`,
            makeThread(chatOf(name), at, { agentProfile: bindingOf(id, name) }),
          ),
        ),
        threadCreatedEvent("seed:plain", makeThread(plainThread, at)),
      ],
    });
    return yield* use({
      bots,
      mind,
      say: Effect.fn("say")(function* (to, run, text, overrides = {}) {
        const id = MessageId.make(`m:${to}:${run}:${text}`);
        const message = makeMessage(chatOf(to), id, yield* DateTime.now, {
          role: "user",
          runId: RunId.make(run),
          text,
          ...overrides,
        });
        yield* eventSink
          .write({ events: [messageUpdatedEvent(`seed:${id}`, message)] })
          .pipe(Effect.orDie);
        // Gives each entry its own time.
        yield* TestClock.adjust(1);
        return message;
      }),
      rules: (name) =>
        mind.carried({ profileId: byName[name]!.id, projectId: undefined, withPerson: true }).pipe(
          Effect.map(({ rules }) =>
            rules.map(({ from, text }) => (from === undefined ? text : `${from}: ${text}`)),
          ),
          Effect.orDie,
        ),
    });
  });

export const withTeam = <A, E>(
  use: (team: BotTeam) => Effect.Effect<A, E, Layer.Success<typeof layerBotTeam>>,
) => seedTeam(use).pipe(Effect.provide(layerBotTeam));

export const teamOf = (
  bots: Record<"Nova" | "Vera" | "Pixel" | "Ivy", AgentProfile>,
): ReadonlyArray<BotGroup> => [
  { id: "all", name: "All", parentId: null, botIds: [bots.Nova.id], tiers: [] },
  {
    id: "design",
    name: "Design",
    parentId: "all",
    botIds: [],
    tiers: [
      { id: "lead", name: "Lead", botIds: [bots.Vera.id] },
      { id: "crew", name: "Crew", botIds: [bots.Pixel.id, bots.Ivy.id] },
    ],
  },
];
