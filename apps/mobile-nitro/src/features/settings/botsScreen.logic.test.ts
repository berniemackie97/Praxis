import { describe, expect, it } from "@effect/vitest";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AgentProfileId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type AgentProfileSummary,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { m } from "../../i18n/messages.ts";
import {
  botRowPresentation,
  botRowPressAction,
  visibleEnvironmentBots,
} from "./botsScreen.logic.ts";

const envId = EnvironmentId.make("env:laptop");
const projectA = ProjectId.make("project:a");
const projectB = ProjectId.make("project:b");
const iris = AgentProfileId.make("profile:iris");
const moss = AgentProfileId.make("profile:moss");
const helper = AgentProfileId.make("profile:helper");
const archived = AgentProfileId.make("profile:archived");
const now = DateTime.makeUnsafe("2026-02-01T00:00:00.000Z");

const summary = (
  id: AgentProfileId,
  name: string,
  overrides: Partial<AgentProfileSummary> = {},
): AgentProfileSummary => ({
  id,
  name,
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  projectIds: [],
  orchestration: "capable",
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});

describe("Nitro BotsScreen logic", () => {
  it("groups active root bots by project with unassigned first, excluding archived and helper bots", () => {
    const { groups } = visibleEnvironmentBots(
      [
        summary(iris, "Iris", { projectIds: [projectB] }),
        summary(moss, "Moss", { projectIds: [projectA, projectB] }),
        summary(helper, "Helper", { depth: 1, parentProfileId: moss }),
        summary(archived, "Old", { archivedAt: now }),
      ],
      [
        { id: projectA, name: "Alpha" },
        { id: projectB, name: "Beta" },
      ],
    );

    expect(groups.map((group) => group.projectId)).toEqual([projectA, projectB]);
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([moss]);
    // A bot in two projects appears in each group: membership is not a single home.
    expect(groups[1]?.bots.map((bot) => bot.id)).toEqual([iris, moss]);
  });

  it("puts unassigned bots first and sorts preferred orchestrators first", () => {
    const { groups } = visibleEnvironmentBots(
      [
        summary(iris, "Iris", { projectIds: [projectA], orchestration: "never" }),
        summary(moss, "Moss"),
        summary(helper, "Helper", { orchestration: "preferred" }),
      ],
      [{ id: projectA, name: "Alpha" }],
    );

    expect(groups[0]?.projectId).toBeNull();
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([helper, moss]);
    expect(groups[1]?.bots.map((bot) => bot.id)).toEqual([iris]);
  });

  it("formats helper counts with singular/plural and invites starting a conversation when idle", () => {
    const bot = summary(iris, "Iris");
    const oneHelper = [bot, summary(helper, "Helper", { depth: 1, parentProfileId: iris })];
    expect(botRowPresentation({ bot, profiles: oneHelper, thread: null }, m)).toEqual({
      subtitle: "Start a conversation",
      detail: "1 helper",
    });

    const twoHelpers = [
      ...oneHelper,
      summary(AgentProfileId.make("profile:helper-2"), "Helper 2", {
        depth: 1,
        parentProfileId: iris,
      }),
    ];
    expect(
      botRowPresentation(
        { bot: { ...bot, orchestration: "preferred" }, profiles: twoHelpers, thread: null },
        m,
      ),
    ).toEqual({
      subtitle: "Start a conversation",
      detail: "Prefers orchestration · 2 helpers",
    });
  });

  it("opens an existing thread or starts a new bot conversation with its model preference", () => {
    const modelPreference = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
    const bot = summary(iris, "Iris", { modelPreference });
    const projects = [{ environmentId: envId, id: projectA, workspaceRoot: "/repo/a" }];

    expect(
      botRowPressAction({
        environmentId: envId,
        bot,
        thread: null,
        projects,
        threads: [],
      }),
    ).toEqual({
      kind: "start-new",
      environmentId: envId,
      projectId: projectA,
      agentProfileId: iris,
      modelPreference,
    });

    const threadId = ThreadId.make("thread:iris");
    const shell: OrchestrationV2ThreadShell = {
      id: threadId,
      projectId: projectA,
      title: "Iris thread",
      providerInstanceId: modelPreference.instanceId,
      modelSelection: modelPreference,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "mobile",
      latestRunId: null,
      activeRunId: null,
      status: "idle",
      pendingRuntimeRequest: null,
      latestVisibleMessage: null,
      latestUserMessageAt: null,
      hasActionableProposedPlan: false,
      itemCount: 0,
      visibleItemCount: 0,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
      agentProfile: {
        profileId: iris,
        name: "Iris",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
        depth: 0,
        runtimeModeCeiling: "full-access",
      },
    };
    const existing = presentThreadShell(envId, shell);
    expect(
      botRowPressAction({
        environmentId: envId,
        bot,
        thread: existing,
        projects,
        threads: [existing],
      }),
    ).toEqual({
      kind: "open-thread",
      thread: existing,
    });
  });
});
