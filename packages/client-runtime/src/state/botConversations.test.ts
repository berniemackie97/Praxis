import { botAppearance } from "./botAppearance.ts";
import { AgentProfileId, type AgentProfile } from "@t3tools/contracts/agentProfile";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import {
  botActivity,
  moveBots,
  removeGroup,
  removeTier,
  reorderTier,
  parentChoices,
  teamTree,
  teamPicker,
  teamView,
  groupDraft,
  botDefaultProjectRef,
  botDraftRuntimeMode,
  botRoleInput,
  botRoleDraftOf,
  botColorIndex,
  botConversationThread,
  botLaunchProjectId,
  botOrchestrationLabel,
  botProjectChoices,
  botRowMeta,
  filterSidebarBotsForProjects,
  groupBotsByProject,
  groupedSidebarBots,
  nextBotOrchestrationHint,
  sidebarBots,
  toggleBotProjectId,
} from "./botConversations.ts";
import { botChatIndex, botChatThread, createBotChatAtoms, newBotChatThreadId } from "./botChats.ts";
import { botMeeting, type BotMeetingDraft, newBotMeeting } from "./botMeeting.ts";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "./environmentShells.ts";
import { presentThreadShell } from "./models.ts";
import type { OlderSettledPages } from "./olderSettledThreads.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const environmentId = EnvironmentId.make("environment");
const projectA = ProjectId.make("project:a");
const projectB = ProjectId.make("project:b");
const iris = AgentProfileId.make("profile:iris");
const moss = AgentProfileId.make("profile:moss");
const helper = AgentProfileId.make("profile:helper");
const at = (iso: string) => DateTime.makeUnsafe(iso);

const profile = (
  id: AgentProfileId,
  name: string,
  overrides: Partial<AgentProfile> = {},
): AgentProfile => ({
  id,
  name,
  instructions: "",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  projectIds: [],
  orchestration: "capable",
  createdBy: { kind: "owner" },
  createdAt: at("2026-01-01T00:00:00.000Z"),
  updatedAt: at("2026-01-01T00:00:00.000Z"),
  archivedAt: null,
  ...overrides,
});

const thread = (
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): ReturnType<typeof presentThreadShell> =>
  presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    projectId: projectA,
    lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
    ...overrides,
  });

const botThread = (
  id: string,
  profileId: AgentProfileId,
  updatedAt: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
) =>
  thread(id, {
    updatedAt: at(updatedAt),
    agentProfile: {
      profileId,
      name: "Iris",
      spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
      depth: 0,
      runtimeModeCeiling: "full-access",
    },
    ...overrides,
  });

describe("sidebarBots", () => {
  it("keeps tiers independent and promotes subgroups without losing their members", () => {
    const design = {
      id: "a",
      name: "Design",
      parentId: null,
      botIds: [iris],
      tiers: [
        { id: "lead", name: "Lead", botIds: [] },
        { id: "ic", name: "Individual", botIds: [] },
      ],
    };
    const tools = { ...design, id: "b", name: "Tools", parentId: "a", botIds: [], tiers: [] };
    const moved = moveBots([design, tools], [iris], "a", "lead");
    const bots = Array.from({ length: 55 }, (_, i) =>
      profile(AgentProfileId.make("reviewer" + i), "Bot " + i, {
        projectIds: [projectA, projectB],
      }),
    );
    const placed = moveBots(
      moved,
      bots.map((b) => b.id),
      "b",
    );
    const view = teamView(placed, bots, "a", "bot 54");
    expect(view.buckets.get(null)).toEqual([bots[54]]);
    expect(view.totals.get("a")).toBe(55);
    const picker = teamPicker(placed, [...bots, profile(moss, "Tools")], "a", "tools");
    expect(picker.matches).toHaveLength(55);
    expect(picker.ungrouped).toBe(1);
    expect(teamPicker([], bots, "b", "").activeFilter).toBeNull();
    expect(groupDraft(placed, { ...tools, name: " Design ", parentId: null }).conflict).toBe(true);
    const reordered = reorderTier(moved[0]!, "lead", 1);
    expect(reordered.tiers[1]?.botIds).toEqual([iris]);
    expect(removeTier(reordered, "lead").botIds).toEqual([iris]);
    expect(parentChoices(moved, "a")).toEqual([]);
    expect(teamTree(moved).map((row) => row.path)).toEqual(["Design", "Design / Tools"]);
    expect(removeGroup(moveBots(moved, [iris], "b"), "a")).toEqual([
      { ...tools, parentId: null, botIds: [iris] },
    ]);
  });

  it("never defaults a global bot to Personal or escapes an explicit project filter", () => {
    const personal = { environmentId, projectId: projectA };
    const projects = [
      {
        environmentId,
        id: projectA,
        workspaceRoot: "/personal",
        kind: "personal" as const,
        archivedAt: null,
      },
      { environmentId, id: projectB, workspaceRoot: "/repo", archivedAt: null },
    ];
    expect(botDefaultProjectRef(environmentId, personal, [personal], projects)).toBeNull();
    expect(
      botLaunchProjectId({ environmentId, projects, threads: [], preferredProjectId: projectA }),
    ).toBe(projectB);
  });

  it("lists only root bots that are not archived, by name", () => {
    const profiles = [
      profile(moss, "Moss"),
      profile(iris, "Iris"),
      profile(helper, "Helper", { depth: 1, parentProfileId: iris }),
      profile(AgentProfileId.make("profile:old"), "Old", {
        archivedAt: at("2026-02-01T00:00:00Z"),
      }),
    ];
    expect(sidebarBots(profiles).map((bot) => bot.name)).toEqual(["Iris", "Moss"]);
  });
});

describe("bot chats", () => {
  const identity = { environmentId, projectId: projectA, profileId: iris };
  const chatId = newBotChatThreadId("chat");
  const chat = botThread(chatId, iris, "2026-01-01T00:00:00Z");
  const old = at("2026-01-02T00:00:00Z");

  it("resumes only the live chat, never the bot's other or newer work", () => {
    const work = botThread("thread:work", iris, "2026-05-01T00:00:00Z");
    expect(botChatThread({ ...identity, threads: [work, chat] })).toBe(chat);
    expect(botChatIndex([work, chat], environmentId)(iris, projectA)).toBe(chat);
    for (const other of [
      work,
      botThread(chatId, moss, "2026-01-01T00:00:00Z"),
      botThread(chatId, iris, "2026-01-01T00:00:00Z", { projectId: projectB }),
      botThread(chatId, iris, "2026-01-01T00:00:00Z", { archivedAt: old }),
      botThread(chatId, iris, "2026-01-01T00:00:00Z", { deletedAt: old }),
      botThread(chatId, iris, "2026-01-01T00:00:00Z", { createdBy: "agent" }),
    ]) {
      expect(botChatThread({ ...identity, threads: [other] })).toBeNull();
    }
  });

  it("finds a settled chat the shell leaves out, and starts none while it cannot tell", () => {
    const registry = AtomRegistry.make();
    const page = (status: OlderSettledPages["status"], threads: ReadonlyArray<unknown> = []) =>
      ({
        reads: threads.length === 0 ? [] : [{ threads }],
        frontier: status === "ready" ? null : { settledAt: "2026-01-01T00:00:00.000Z" },
        status,
      }) as unknown as OlderSettledPages;
    const lookup = (
      pages: OlderSettledPages,
      generation = 1,
      status: EnvironmentShellState["status"] = "live",
    ) =>
      registry.get(
        createBotChatAtoms(
          () =>
            Atom.make(
              AsyncResult.success({
                ...EMPTY_SHELL_STATE,
                generation,
                status,
                snapshot: Option.some({ threads: [] } as unknown as OrchestrationV2ShellSnapshot),
              }),
            ),
          Atom.make([]),
          () => Atom.make(pages),
          () => {},
        ).lookupAtom(identity),
      );
    expect(lookup(page("ready", [chat.source]))).toEqual({ status: "found", threadId: chatId });
    expect(lookup(page("ready"))).toEqual({ status: "none" });
    expect(lookup(page("pending"))).toEqual({ status: "pending" });
    expect(lookup(page("failed"))).toEqual({ status: "unavailable", failedPage: 1 });
    expect(lookup(page("ready"), 0)).toEqual({ status: "pending" });
    expect(lookup(page("ready"), 1, "cached")).toEqual({ status: "pending" });
  });
});

it("saves model and effort independently of the role and clears the preference explicitly", () => {
  const modelPreference = {
    instanceId: ProviderInstanceId.make("codex_work"),
    model: "gpt-5.5",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const saved = botRoleDraftOf({ ...profile(iris, "Iris"), modelPreference });
  const draft = {
    ...saved,
    modelPreference: { ...modelPreference, options: [{ id: "reasoningEffort", value: "low" }] },
  };
  expect(botRoleInput(draft, saved)).toEqual({ modelPreference: draft.modelPreference });
  expect(botRoleInput({ ...draft, modelPreference: null }, draft)).toEqual({
    modelPreference: null,
  });
  expect(botRoleInput({ ...draft, name: "Fern" }, draft)).toEqual({ name: "Fern" });
  expect(botRoleInput({ ...draft, runtimeModeCeiling: "approval-required" }, draft)).toEqual({
    runtimeModeCeiling: "approval-required",
  });
  expect(botDraftRuntimeMode("full-access", "approval-required")).toBe("approval-required");
  expect(botDraftRuntimeMode("approval-required", "full-access")).toBe("approval-required");
  expect(botDraftRuntimeMode("full-access", undefined)).toBe("full-access");
});

it("asks for one sentence, and sends only what the person chose beyond it", () => {
  const meeting = (draft: Partial<BotMeetingDraft>, profiles = [profile(iris, "Iris")]) =>
    botMeeting({
      draft: { ...newBotMeeting(null, String), brief: " a happy friend ", ...draft },
      profiles,
      projects: [{ id: projectA }],
      resolve: String,
    });
  expect(meeting({})).toEqual({
    nameTaken: false,
    valid: true,
    chatProjectId: null,
    profile: { brief: "a happy friend", learnsFromChats: true },
  });
  expect(meeting({ brief: "  " }).valid).toBe(false);
  expect(meeting({ name: "iris" })).toMatchObject({ nameTaken: true, valid: false });
  expect(meeting({ projectId: projectA })).toMatchObject({
    chatProjectId: projectA,
    profile: { projectIds: [projectA] },
  });
  expect(meeting({ projectId: projectB }).valid).toBe(false);
});

describe("groupBotsByProject", () => {
  it("groups by membership, unassigned first, and repeats a bot in each of its projects", () => {
    const profiles = [
      profile(iris, "Iris", { projectIds: [projectB] }),
      profile(moss, "Moss", { projectIds: [projectA, projectB] }),
      profile(helper, "Helper"),
    ];
    const groups = groupBotsByProject({
      bots: profiles,
      projects: [
        { id: projectB, name: "Beta" },
        { id: projectA, name: "Alpha" },
      ],
    });
    expect(groups.map((group) => group.projectId)).toEqual([null, projectA, projectB]);
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([helper]);
    expect(groups[1]?.bots.map((bot) => bot.id)).toEqual([moss]);
    expect(groups[2]?.bots.map((bot) => bot.id)).toEqual([iris, moss]);
  });

  it("orders each group by the orchestration hint, then name", () => {
    const profiles = [
      profile(moss, "Moss", { orchestration: "never" }),
      profile(iris, "Iris", { orchestration: "preferred" }),
      profile(helper, "Helper"),
    ];
    const groups = groupedSidebarBots(profiles, []);
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([iris, helper, moss]);
  });

  it("keeps a membership whose project this client does not know", () => {
    const groups = groupBotsByProject({
      bots: [profile(iris, "Iris", { projectIds: [projectA] })],
      projects: [],
    });
    expect(groups.map((group) => group.projectId)).toEqual([projectA]);
  });

  it("filters sidebar groups when a project filter is active, keeping unassigned bots", () => {
    const profiles = [
      profile(iris, "Iris", { projectIds: [projectA] }),
      profile(moss, "Moss", { projectIds: [projectB] }),
      profile(helper, "Global"),
    ];
    const filter = new Set([projectA]);
    expect(filterSidebarBotsForProjects(profiles, filter).map((bot) => bot.id)).toEqual([
      iris,
      helper,
    ]);
    const groups = groupedSidebarBots(
      profiles,
      [
        { id: projectA, name: "Alpha" },
        { id: projectB, name: "Beta" },
      ],
      filter,
    );
    expect(groups.map((group) => group.projectId)).toEqual([null, projectA]);
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([helper]);
    expect(groups[1]?.bots.map((bot) => bot.id)).toEqual([iris]);
  });

  it("surfaces removed/unknown assigned projects so users can unassign them, and cycles hints", () => {
    const removed = ProjectId.make("project:deleted");
    const choices = botProjectChoices({
      assignedProjectIds: [projectA, removed],
      projects: [
        { id: projectA, name: "Alpha" },
        { id: projectB, name: "Beta" },
      ],
    });
    expect(choices).toEqual([
      { id: projectA, name: "Alpha", assigned: true, missing: false },
      { id: projectB, name: "Beta", assigned: false, missing: false },
      { id: removed, name: removed, assigned: true, missing: true },
    ]);
    expect(toggleBotProjectId([projectA, removed], removed)).toEqual([projectA]);
    expect(toggleBotProjectId([projectA], projectB, true)).toEqual([projectA, projectB]);
    expect(toggleBotProjectId([projectA], projectA, false)).toEqual([]);
    expect(nextBotOrchestrationHint("preferred")).toBe("capable");
    expect(nextBotOrchestrationHint("capable")).toBe("never");
    expect(nextBotOrchestrationHint("never")).toBe("preferred");
    expect(botOrchestrationLabel("preferred")).toBe("Preferred orchestrator");
    expect(botOrchestrationLabel("capable")).toBe("Can orchestrate");
    expect(botOrchestrationLabel("never")).toBe("Never orchestrates");
  });
});

describe("botConversationThread", () => {
  it("takes the newest listed conversation in scope", () => {
    const threads = [
      botThread("thread:old", iris, "2026-01-01T00:00:00.000Z"),
      botThread("thread:new", iris, "2026-03-01T00:00:00.000Z"),
      botThread("thread:moss", moss, "2026-04-01T00:00:00.000Z"),
    ];
    expect(botConversationThread({ profileId: iris, threads })?.id).toBe(
      ThreadId.make("thread:new"),
    );
    expect(
      botConversationThread({
        profileId: iris,
        threads,
        projectIds: new Set([projectB]),
      }),
    ).toBeNull();
    expect(
      botConversationThread({
        profileId: moss,
        threads,
        projectIds: new Set([projectA]),
      })?.id,
    ).toBe(ThreadId.make("thread:moss"));
  });

  it("never counts a subagent, side chat or workflow step as the conversation", () => {
    const threads = [
      botThread("thread:child", iris, "2026-05-01T00:00:00.000Z", {
        lineage: {
          rootThreadId: ThreadId.make("thread:child"),
          parentThreadId: ThreadId.make("thread:parent"),
          relationshipToParent: "subagent",
        },
      }),
      botThread("thread:side", iris, "2026-05-02T00:00:00.000Z", {
        lineage: {
          rootThreadId: ThreadId.make("thread:side"),
          parentThreadId: null,
          relationshipToParent: null,
          sideChat: true,
        },
      }),
      botThread("thread:workflow", iris, "2026-05-03T00:00:00.000Z", {
        lineage: {
          rootThreadId: ThreadId.make("thread:workflow"),
          parentThreadId: null,
          relationshipToParent: null,
          workflowStep: true,
        },
      }),
      botThread("thread:real", iris, "2026-01-01T00:00:00.000Z"),
    ];
    expect(botConversationThread({ profileId: iris, threads })?.id).toBe(
      ThreadId.make("thread:real"),
    );
  });

  it("is never a thread the bot started itself, which inherits its profile", () => {
    const threads = [
      botThread("thread:worker", iris, "2026-06-01T00:00:00.000Z", {
        createdBy: "agent",
        creationSource: "mcp",
      }),
      botThread("thread:talk", iris, "2026-01-01T00:00:00.000Z"),
    ];
    expect(botConversationThread({ profileId: iris, threads })?.id).toBe(
      ThreadId.make("thread:talk"),
    );
  });

  it("skips archived and deleted threads", () => {
    const threads = [
      botThread("thread:archived", iris, "2026-05-01T00:00:00.000Z", {
        archivedAt: at("2026-05-01T00:00:00.000Z"),
      }),
      botThread("thread:deleted", iris, "2026-05-02T00:00:00.000Z", {
        deletedAt: at("2026-05-02T00:00:00.000Z"),
      }),
    ];
    expect(botConversationThread({ profileId: iris, threads })).toBeNull();
  });
});

describe("botActivity", () => {
  it("maps a thread's list status to a ring: working, needs you, or nothing", () => {
    expect(botActivity(null)).toBe("idle");
    expect(botActivity(thread("thread:idle"))).toBe("idle");
    expect(
      botActivity(
        thread("thread:working", {
          status: "running",
          activityRunStatus: "running",
        }),
      ),
    ).toBe("working");
    expect(
      botActivity(
        thread("thread:question", {
          pendingRuntimeRequest: {
            id: "request" as never,
            kind: "user_input",
            createdAt: at("2026-01-01T00:00:00.000Z"),
            userOnly: false,
          },
        }),
      ),
    ).toBe("needs");
  });
});

describe("live summaries", () => {
  // The subscription carries AgentProfileSummary: identity and limits, never instructions.
  const summary = (id: AgentProfileId, name: string, overrides: Partial<AgentProfile> = {}) => {
    const {
      instructions: _instructions,
      createdBy: _createdBy,
      ...rest
    } = profile(id, name, overrides);
    return rest;
  };

  it("feeds the same bot rows and meta as full profiles", () => {
    const profiles = [
      summary(iris, "Iris"),
      summary(helper, "Helper", { depth: 1, parentProfileId: iris }),
    ];
    expect(sidebarBots(profiles).map((bot) => bot.id)).toEqual([iris]);
    const meta = botRowMeta({
      profile: profiles[0]!,
      profiles,
      thread: botThread("thread:iris", iris, "2026-02-01T00:00:00.000Z"),
    });
    expect(meta.helperCount).toBe(1);
  });
});

describe("bot identity", () => {
  it("gives one stable appearance per profile", () => {
    const fern = profile(iris, "Fern");
    const look = botAppearance(fern);
    expect(botAppearance(profile(iris, "Renamed"))).toEqual(look);
    expect(botColorIndex(iris, 18)).toBe(botColorIndex(iris, 18));
    expect(botColorIndex(iris, 18)).toBeGreaterThanOrEqual(0);
    expect(botColorIndex(iris, 18)).toBeLessThan(18);
  });

  it("counts live helpers and keeps the last message untranslated", () => {
    const irisProfile = profile(iris, "Iris");
    const profiles = [
      irisProfile,
      profile(helper, "Helper", { depth: 1, parentProfileId: iris }),
      profile(AgentProfileId.make("profile:gone"), "Gone", {
        depth: 1,
        parentProfileId: iris,
        archivedAt: at("2026-02-01T00:00:00Z"),
      }),
    ];
    const meta = botRowMeta({
      profile: irisProfile,
      profiles,
      thread: botThread("thread:iris", iris, "2026-02-01T00:00:00.000Z", {
        latestVisibleMessage: {
          id: "message" as never,
          role: "assistant",
          text: "Done.",
          updatedAt: at("2026-02-01T00:00:00.000Z"),
        },
      }),
    });
    expect(meta.helperCount).toBe(1);
    expect(meta.lastMessage).toEqual({ role: "assistant", text: "Done." });
    expect(meta.updatedAt).toBe("2026-02-01T00:00:00.000Z");
  });

  it("groups the sidebar by project and filters conversations by environment", () => {
    const otherEnv = EnvironmentId.make("other-env");
    const profiles = [profile(iris, "Iris", { projectIds: [projectA] }), profile(moss, "Moss")];
    const groups = groupedSidebarBots(profiles, [{ id: projectA, name: "Alpha" }]);
    expect(groups.map((group) => group.projectId)).toEqual([null, projectA]);
    expect(groups[0]?.bots.map((bot) => bot.id)).toEqual([moss]);
    expect(groups[1]?.bots.map((bot) => bot.id)).toEqual([iris]);

    const otherThread = presentThreadShell(otherEnv, {
      ...v2ThreadShell,
      id: ThreadId.make("thread:other"),
      projectId: projectA,
      updatedAt: at("2026-03-01T00:00:00.000Z"),
      agentProfile: {
        profileId: iris,
        name: "Iris",
        spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
        depth: 0,
        runtimeModeCeiling: "full-access",
      },
    });
    expect(
      botConversationThread({ profileId: iris, environmentId, threads: [otherThread] }),
    ).toBeNull();
    expect(
      botConversationThread({ profileId: iris, environmentId: otherEnv, threads: [otherThread] })
        ?.id,
    ).toBe(ThreadId.make("thread:other"));
  });

  it("picks the preferred, then latest regular, then scratch project for a bot launch", () => {
    const scratch = ProjectId.make("project:scratch");
    const projects = [
      { environmentId, id: scratch, workspaceRoot: "/tmp/scratch" },
      { environmentId, id: projectA, workspaceRoot: "/repo/a" },
      { environmentId, id: projectB, workspaceRoot: "/repo/b" },
    ];
    expect(
      botLaunchProjectId({
        environmentId,
        projects,
        threads: [],
        preferredProjectId: projectB,
        scratchWorkspaceRoot: "/tmp/scratch",
      }),
    ).toBe(projectB);
    expect(
      botLaunchProjectId({
        environmentId,
        projects,
        threads: [
          {
            environmentId,
            projectId: projectB,
            archivedAt: null,
            updatedAt: "2026-02-01T00:00:00.000Z",
          },
        ],
        scratchWorkspaceRoot: "/tmp/scratch",
      }),
    ).toBe(projectB);
    expect(
      botLaunchProjectId({
        environmentId,
        projects: [{ environmentId, id: scratch, workspaceRoot: "/tmp/scratch" }],
        threads: [],
        scratchWorkspaceRoot: "/tmp/scratch",
      }),
    ).toBe(scratch);
    // A bot assigned to a project never gets a launch in another one.
    expect(
      botLaunchProjectId({
        environmentId,
        projects,
        threads: [],
        preferredProjectId: projectB,
        eligibleProjectIds: [projectA],
        scratchWorkspaceRoot: "/tmp/scratch",
      }),
    ).toBe(projectA);
  });
});
