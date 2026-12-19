import { assert, describe, it } from "@effect/vitest";
import {
  AgentProfileId,
  type AgentProfileBinding,
  resolveChildAgentProfile,
} from "@t3tools/contracts";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const profileId = AgentProfileId.make("profile:reviewer");

const binding = (overrides: Partial<AgentProfileBinding> = {}): AgentProfileBinding => ({
  profileId,
  name: "Reviewer",
  instructions: "Review changes carefully.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 3, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  ...overrides,
});

describe("Spec: Agent Profiles", () => {
  it.effect(
    "a profiled thread's configuration block precedes the user's words on every turn",
    () => {
      const story = Story.make({ name: "agent-profile-launch" });
      const thread = Thread.ref("profiled");
      return story(
        Story.when(Thread.create(thread, { agentProfile: binding() })),
        Story.when(Thread.send(thread, "first request")),
        Story.call(Provider.startTurn, {
          threadId: thread,
          // Delimited configuration first, the user's own request after it.
          text: /^<agent_profile_configuration>[\s\S]*Review changes carefully\.[\s\S]*<\/agent_profile_configuration>\n\nUser message:\nfirst request$/,
        }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(thread)),
        Story.emit(Provider.turnCompleted(thread)),
        Story.projection(thread, (p) => {
          assert.equal(p.thread.agentProfile?.profileId, profileId);
          assert.equal(p.thread.agentProfile?.spawnPolicy.maxChildDepth, 3);
        }),

        // The block is thread configuration, so it is re-sent, not only on the first turn.
        Story.when(Thread.send(thread, "second request")),
        Story.call(Provider.startTurn, {
          threadId: thread,
          text: /^<agent_profile_configuration>[\s\S]*<\/agent_profile_configuration>\n\nUser message:\nsecond request$/,
        }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(thread)),
        Story.emit(Provider.turnCompleted(thread)),
      );
    },
  );

  it.effect("an unprofiled thread sends no configuration block", () => {
    const story = Story.make({ name: "agent-profile-absent" });
    const thread = Thread.ref("plain");
    return story(
      Story.when(Thread.create(thread)),
      Story.when(Thread.send(thread, "plain request")),
      Story.call(Provider.startTurn, { threadId: thread, text: /^plain request$/ }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(thread)),
      Story.emit(Provider.turnCompleted(thread)),
      Story.projection(thread, (p) => assert.isUndefined(p.thread.agentProfile)),
    );
  });

  it.effect("a delegated child persists a binding no broader than its parent's", () => {
    const story = Story.make({ name: "agent-profile-delegation" });
    const parent = Thread.ref("profile-parent");
    const child = Thread.ref("profile-child");
    const parentBinding = binding();
    // The same narrowing every spawn surface applies, from the parent's own budget.
    const resolved = resolveChildAgentProfile({
      parent: {
        runtimeMode: "full-access",
        spawnPolicy: parentBinding.spawnPolicy,
      },
      parentBinding,
    });
    assert.isTrue(resolved.ok);
    const childBinding = resolved.ok ? resolved.binding : null;
    assert.isNotNull(childBinding);

    return story(
      Story.when(Thread.create(parent, { agentProfile: parentBinding })),
      Story.when(Thread.send(parent, "delegate a review")),
      ...Story.turnStarts(parent),
      Story.when(
        Thread.delegate(parent, "review diff", { as: child, agentProfile: childBinding! }),
      ),
      Story.turnStarts(child, /review diff/),
      Story.projection(child, (p) => {
        assert.equal(p.thread.agentProfile?.profileId, profileId);
        assert.isAtMost(
          p.thread.agentProfile?.spawnPolicy.maxChildDepth ?? 99,
          parentBinding.spawnPolicy.maxChildDepth - 1,
        );
        assert.isAtMost(
          p.thread.agentProfile?.spawnPolicy.maxChildren ?? 99,
          parentBinding.spawnPolicy.maxChildren,
        );
      }),
      Story.emit(Provider.turnCompleted(parent)),
    );
  });
});
