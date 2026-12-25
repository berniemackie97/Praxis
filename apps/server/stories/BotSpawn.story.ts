import { assert, expect, it, describe } from "@effect/vitest";
import {
  AgentProfileId,
  type AgentProfile,
  type AgentProfileBinding,
  resolveAgentProfile,
  resolveChildAgentProfile,
} from "@t3tools/contracts/agentProfile";
import * as DateTime from "effect/DateTime";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const parentProfileId = AgentProfileId.make("profile:parent-bot");
const childProfileId = AgentProfileId.make("profile:child-bot");
const now = DateTime.makeUnsafe("2026-12-19T10:00:00.000Z");

const parentBinding: AgentProfileBinding = {
  profileId: parentProfileId,
  name: "Parent Bot",
  instructions: "Coordinate the review.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 1, maxChildren: 2 },
  depth: 1,
  runtimeModeCeiling: "auto",
  toolAccess: { tools: ["delegate_task", "t3_thread_read"], skills: ["research"] },
};

const parentAuthority = {
  runtimeMode: "auto" as const,
  spawnPolicy: parentBinding.spawnPolicy,
  toolAccess: parentBinding.toolAccess,
};

/** What a bot asks for: more tools, another skill, a higher ceiling and a bigger budget. */
const childProfile = (parentThreadId: AgentProfile["createdByThreadId"]): AgentProfile => ({
  id: childProfileId,
  name: "Child Bot",
  instructions: "Review one file.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 8, maxChildren: 32 },
  parentProfileId,
  depth: 2,
  ...(parentThreadId === undefined ? {} : { createdByThreadId: parentThreadId }),
  runtimeModeCeiling: "full-access",
  toolAccess: {
    tools: ["delegate_task", "t3_thread_read", "bot_save"],
    skills: ["research", "deploy"],
  },
  projectIds: [],
  orchestration: "capable",
  createdBy: { kind: "agent", profileId: parentProfileId, threadId: "thread:parent-bot" as never },
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
});

describe("Spec: Bot spawn lineage", () => {
  it.effect(
    "a bot creates a bot; the child cannot widen tools or modes and its own child is refused",
    () => {
      const story = Story.make({ name: "bot-spawn" });
      const parent = Thread.ref("parent-bot");
      const child = Thread.ref("child-bot");

      // The spawn table narrows, never widens: no added tool, skill, mode or budget.
      const resolved = resolveChildAgentProfile({
        parent: parentAuthority,
        parentBinding,
        requested: childProfile(parent),
      });
      assert.isTrue(resolved.ok);
      const childBinding = resolved.ok ? resolved.binding : null;
      assert.isNotNull(childBinding);
      assert.deepEqual(childBinding?.toolAccess, parentBinding.toolAccess);
      assert.equal(childBinding?.runtimeModeCeiling, "auto");
      assert.equal(childBinding?.spawnPolicy.maxChildDepth, 0);
      assert.isFalse(childBinding?.spawnPolicy.canCreateAgents);

      // At the depth limit the next generation is refused before anything is read.
      expect(
        resolveChildAgentProfile({
          parent: {
            runtimeMode: "auto",
            spawnPolicy: childBinding!.spawnPolicy,
            ...(childBinding!.toolAccess === undefined
              ? {}
              : { toolAccess: childBinding!.toolAccess }),
          },
          parentBinding: childBinding!,
        }),
      ).toEqual({ ok: false, reason: "spawn-denied" });

      // The same table applied directly to the child profile request.
      const widened = resolveAgentProfile({
        parent: parentAuthority,
        requested: childProfile(parent),
      });
      assert.isTrue(widened.ok);
      assert.deepEqual(widened.ok ? widened.binding?.toolAccess : null, parentBinding.toolAccess);
      assert.equal(widened.ok ? widened.runtimeMode : null, "auto");

      return story(
        Story.when(Thread.create(parent, { agentProfile: parentBinding })),
        Story.when(Thread.send(parent, "spawn a helper")),
        ...Story.turnStarts(parent),
        Story.when(
          Thread.delegate(parent, "review one file", { as: child, agentProfile: childBinding! }),
        ),
        Story.turnStarts(child, /review one file/),
        Story.projection(child, (projection) => {
          const binding = projection.thread.agentProfile;
          assert.equal(binding?.parentProfileId, parentProfileId);
          assert.equal(binding?.depth, 2);
          assert.equal(binding?.spawnPolicy.maxChildDepth, 0);
          assert.equal(binding?.runtimeModeCeiling, "auto");
          assert.equal(projection.thread.runtimeMode, "auto");
        }),
        // The lineage is recorded in the domain event, not only in the projection.
        Story.events(child, (events) => {
          const created = events.find((event) => event.type === "thread.created");
          assert.isDefined(created);
          assert.equal(
            created?.type === "thread.created" ? created.payload.agentProfile?.profileId : null,
            childProfileId,
          );
          assert.equal(
            created?.type === "thread.created"
              ? created.payload.agentProfile?.parentProfileId
              : null,
            parentProfileId,
          );
        }),
        Story.emit(Provider.turnCompleted(parent)),
      );
    },
  );
});
