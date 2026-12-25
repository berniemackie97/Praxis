import { assert, describe, it } from "@effect/vitest";
import {
  AgentProfileId,
  type AgentProfile,
  type AgentProfileBinding,
} from "@t3tools/contracts/agentProfile";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const now = DateTime.makeUnsafe("2026-12-19T10:00:00.000Z");
// Story seeds its default project as `project:<story name>`.
const projectA = ProjectId.make("project:bot-organization");
const projectB = ProjectId.make("project:elsewhere");

const profile = (
  id: string,
  name: string,
  overrides: Partial<AgentProfile> = {},
): AgentProfile => ({
  id: AgentProfileId.make(id),
  name,
  instructions: `Work as ${name}.`,
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  projectIds: [],
  orchestration: "capable",
  createdBy: { kind: "owner" },
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});

const bindingOf = (profile: AgentProfile): AgentProfileBinding => ({
  profileId: profile.id,
  name: profile.name,
  instructions: profile.instructions,
  spawnPolicy: profile.spawnPolicy,
  depth: profile.depth,
  runtimeModeCeiling: profile.runtimeModeCeiling,
});

describe("Spec: Bot organization", () => {
  it.effect(
    "a two-project bot and a global bot work here; a bot from another project is not called in",
    () => {
      const coordinator = profile("profile:coordinator", "Coordinator", {
        projectIds: [projectA, projectB],
        orchestration: "preferred",
      });
      const global = profile("profile:global", "Global", { orchestration: "never" });
      const outsider = profile("profile:outsider", "Outsider", { projectIds: [projectB] });
      const story = Story.make({
        name: "bot-organization",
        agentProfiles: [coordinator, global, outsider],
      });
      const parent = Thread.ref("parent");

      return story(
        Story.when(Thread.create(parent, { agentProfile: bindingOf(coordinator) })),
        // A bot assigned only to another project is not called into this one; the thread gets
        // a notice instead of silently dropping the mention.
        Story.when(Thread.send(parent, "ask the outsider", { botCallIns: [outsider.id] })),
        ...Story.turnStarts(parent),
        Story.projection(parent, (projection) => {
          assert.lengthOf(projection.subagents, 0);
          assert.isTrue(
            projection.turnItems.some(
              (item) =>
                item.type === "system_notice" && /not assigned to project/.test(item.message),
            ),
          );
        }),
        Story.emit(Provider.turnCompleted(parent)),
        // The unassigned bot is eligible everywhere, and its "never orchestrates" hint is not
        // authority: the call-in runs.
        Story.when(Thread.send(parent, "ask the global helper", { botCallIns: [global.id] })),
        ...Story.turnStarts(parent),
        Story.call(Provider.startTurn, { text: /ask the global helper/ }),
        Story.succeed(Provider.startTurn),
        Story.projection(parent, (projection) => {
          assert.lengthOf(projection.subagents, 1);
          assert.equal(projection.subagents[0]?.title, "Global");
        }),
        Story.emit(Provider.turnCompleted(parent)),
      );
    },
  );
});
