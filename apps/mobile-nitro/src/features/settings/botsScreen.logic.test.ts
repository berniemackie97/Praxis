import { describe, expect, it } from "@effect/vitest";
import { botChatThread, newBotChatThreadId } from "@t3tools/client-runtime/state/bot-chats";
import { teamRoster, groupAncestors } from "@t3tools/client-runtime/state/bot-conversations";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AgentProfileId,
  type AgentProfileSummary,
  type BotGroup,
} from "@t3tools/contracts/agentProfile";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { m } from "../../i18n/messages.ts";
import { botRowPresentation, groupSummarySubtitle } from "./botsScreen.logic.ts";

const envId = EnvironmentId.make("env:laptop");
const projectA = ProjectId.make("project:a");
const iris = AgentProfileId.make("profile:iris");
const nova = AgentProfileId.make("profile:nova");
const helper = AgentProfileId.make("profile:helper");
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

  it("shows the direct chat and excludes unrelated work by the same bot", () => {
    const modelPreference = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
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
    const identity = { environmentId: envId, projectId: projectA, profileId: iris };
    expect(botChatThread({ ...identity, threads: [existing] })).toBeNull();
    const chat = presentThreadShell(envId, { ...shell, id: newBotChatThreadId("iris") });
    expect(botChatThread({ ...identity, threads: [existing, chat] })).toBe(chat);
  });

  it("rolls up subtree bot counts, builds ancestor chains, and formats team summaries", () => {
    const groups: BotGroup[] = [
      { id: "eng", name: "Engineering", parentId: null, botIds: [], tiers: [] },
      {
        id: "mobile",
        name: "Mobile",
        parentId: "eng",
        botIds: [iris],
        tiers: [{ id: "leads", name: "Leads", botIds: [nova] }],
      },
    ];
    const bots = [summary(iris, "Iris"), summary(nova, "Nova")];
    const roster = teamRoster(groups, bots);
    const totals = roster.totals;
    expect(totals.get("eng")).toBe(2);
    expect(totals.get("mobile")).toBe(2);
    expect(groupAncestors(groups, "mobile").map((group) => group.id)).toEqual(["eng", "mobile"]);
    expect(groupSummarySubtitle(1, 2, m)).toBe("1 subgroup · 2 tiers");
    expect(groupSummarySubtitle(0, 0, m)).toBeUndefined();
  });
});
