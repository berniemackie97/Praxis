import {
  AgentProfileId,
  BOT_CHARACTERS,
  type BotAppearance,
} from "@t3tools/contracts/agentProfile";
import { EnvironmentId, NodeId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  botFigure,
  botLookIdeas,
  botPortrait,
  parseBotLook,
  sameBotLook,
} from "./botAppearance.ts";
import { botAttention, clearBotAttention, nextBotAttention } from "./botAttention.ts";
import { botFixPhase, finishBotFix, shelveBotFix, stageBotFix } from "./botFixDraft.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { botSkillDraft, botSkillFile, withSkillText } from "./botSkills.ts";

const fox: BotAppearance = {
  character: "Fox",
  color: "Honey",
  accessory: "Scarf",
  gesture: ["Bow", "Wiggle"],
};

describe("bot looks", () => {
  it("reads a model's look out of its reply and refuses names or fields it does not know", () => {
    const reply = `Here you go:\n\`\`\`json\n${JSON.stringify(fox)}\n\`\`\``;
    expect(parseBotLook(reply)).toEqual(fox);
    expect(parseBotLook(JSON.stringify({ ...fox, color: "Mauve" }))).toBeNull();
    expect(parseBotLook(JSON.stringify({ ...fox, script: "x" }))).toBeNull();
    expect(parseBotLook(JSON.stringify({ ...fox, gesture: [] }))).toBeNull();
    expect(parseBotLook("no look here")).toBeNull();
  });

  it("never suggests the look a bot already has", () => {
    for (let round = 0; round < 24; round += 1) {
      const ideas = botLookIdeas(fox, round);
      expect(ideas).toHaveLength(3);
      expect(ideas.some((idea) => sameBotLook(idea.look, fox))).toBe(false);
    }
  });

  it("takes every character apart into layers that add up to its portrait", () => {
    const inner = (svg: string) =>
      svg.slice(svg.indexOf("</defs>") + 7, -"</svg>".length).replace(/<\/?g>/gu, "");
    for (const character of BOT_CHARACTERS) {
      const look: BotAppearance = { ...fox, character, accessory: "Star" };
      const { layers, eyes } = botFigure(look);
      expect([...layers.map((layer) => layer.svg), eyes].map(inner).join("")).toBe(
        inner(botPortrait(look)),
      );
      expect(layers.filter((layer) => layer.limb !== null).length).toBeGreaterThan(1);
    }
  });
});

describe("fix drafts", () => {
  const finding = { taskId: NodeId.make("task"), profileId: AgentProfileId.make("pico") };
  const stage = (
    composer: string,
    current?: Parameters<typeof stageBotFix>[0]["current"],
    review = finding,
  ) => stageBotFix({ review, current, composer, text: "Fix it.", now: 10 });

  it("keeps the message it replaced and brings either one back", () => {
    const staged = stage("half a thought");
    expect(staged.text).toBe("Fix it.");
    const shelved = shelveBotFix(staged.draft!, "Fix it, carefully.");
    expect(shelved.text).toBe("half a thought");
    const resumed = stage("half a thought, longer", shelved.draft!);
    expect(resumed.text).toBe("Fix it, carefully.");
    expect(resumed.draft!.previous).toBe("half a thought, longer");
  });

  it("does not mistake one fix for the message under it when another finding is drafted", () => {
    const first = stage("mine");
    const second = stage(first.text, first.draft!, {
      ...finding,
      taskId: NodeId.make("other"),
    });
    expect(second.draft).toMatchObject({ taskId: "other", previous: "mine" });
  });

  it("returns the earlier message after the fix is sent, behind anything typed since", () => {
    const { draft } = stage("mine");
    expect(botFixPhase(draft!, 5)).toBe("drafting");
    expect(botFixPhase(draft!, 11)).toBe("sent");
    expect(finishBotFix(draft!, "").text).toBe("mine");
    expect(finishBotFix(draft!, "new").text).toBe("new mine");
    expect(
      stageBotFix({
        review: finding,
        current: draft!,
        sent: true,
        composer: "new",
        text: "another fix",
        now: 12,
      }).draft?.previous,
    ).toBe("new mine");
  });
});

describe("botAttention", () => {
  const environmentId = EnvironmentId.make("local");
  const thread = (id: string, patch: Record<string, unknown> = {}) => {
    const { source, ...rest } = patch;
    return {
      environmentId,
      id: ThreadId.make(id),
      title: id,
      archivedAt: null,
      deletedAt: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastVisitedAt: "2026-01-01T00:00:00.000Z",
      lineage: { parentThreadId: null, relationshipToParent: null },
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingBackgroundTasks: [],
      runtime: null,
      latestRun: null,
      ...rest,
      source: {
        createdBy: "user",
        agentProfile: { profileId: AgentProfileId.make("pico"), name: "Pico" },
        ...(source as object | undefined),
      },
    } as unknown as EnvironmentThreadShell;
  };
  const ran = (status: "completed" | "failed", completedAt: string) => ({
    runtime: { status: status === "failed" ? "failed" : "completed" },
    latestRun: { runId: RunId.make(`run-${completedAt}`), status, completedAt },
  });
  const later = "2026-01-02T00:00:00.000Z";
  const list = (threads: EnvironmentThreadShell[], cleared: string[] = []) =>
    botAttention({ threads, cleared }).map((item) => [item.kind, item.thread.id, item.calledIn]);

  it("puts waiting work first and leaves threads without a bot out", () => {
    expect(
      list([
        thread("done", ran("completed", later)),
        thread("broke", ran("failed", later)),
        thread("asks", { hasPendingApprovals: true }),
        thread("plain", { hasPendingApprovals: true, source: { agentProfile: undefined } }),
        thread("helper", { hasPendingApprovals: true, source: { createdBy: "agent" } }),
        thread("read", ran("completed", "2025-12-01T00:00:00.000Z")),
      ]),
    ).toEqual([
      ["needs", "asks", false],
      ["failed", "broke", false],
      ["done", "done", false],
    ]);
  });

  it("opens the thread a bot was asked into, and counts seeing that thread as seeing the bot", () => {
    const parent = (lastVisitedAt: string) =>
      thread("parent", { lastVisitedAt, source: { agentProfile: undefined } });
    const child = thread("child", {
      ...ran("failed", later),
      lastVisitedAt: null,
      lineage: { parentThreadId: ThreadId.make("parent"), relationshipToParent: "subagent" },
    });
    expect(list([parent("2026-01-01T00:00:00.000Z"), child])).toEqual([["failed", "parent", true]]);
    expect(list([parent("2026-01-03T00:00:00.000Z"), child])).toEqual([]);
    expect(list([child])).toEqual([]);
  });

  it("shows the bot that asks once, for the bot that gave it the work", () => {
    const under = (parent: string, name: string, patch: Record<string, unknown>) =>
      thread(name, {
        lineage: { parentThreadId: ThreadId.make(parent), relationshipToParent: "subagent" },
        ...patch,
        source: {
          createdBy: "agent",
          agentProfile: { profileId: AgentProfileId.make(name), name },
        },
      });
    const waiting = { pendingSubagentRequest: "user_input" };
    const items = botAttention({
      threads: [
        thread("chat", waiting),
        under("chat", "Nova", waiting),
        under("Nova", "Vera", { hasPendingUserInput: true }),
        under("Nova", "Ivy", ran("failed", later)),
      ],
      cleared: [],
    });
    expect(items.map((item) => [item.botName, item.leadName, item.thread.id])).toEqual([
      ["Vera", "Nova", "Vera"],
    ]);
    expect(list([thread("chat", waiting)])).toEqual([["needs", "chat", false]]);
  });

  it("clears one moment of the work and shows the next", () => {
    const failed = thread("a", ran("failed", later));
    const [item] = botAttention({ threads: [failed], cleared: [] });
    const cleared = [...clearBotAttention([], [item!.key])];
    expect(list([failed], cleared)).toEqual([]);
    expect(list([thread("a", ran("failed", "2026-01-04T00:00:00.000Z"))], cleared)).toHaveLength(1);
  });

  it("walks the list round", () => {
    const items = botAttention({
      threads: [
        thread("a", { hasPendingApprovals: true }),
        thread("b", { hasPendingApprovals: true }),
      ],
      cleared: [],
    });
    const next = nextBotAttention(items, items[0]!.key)!;
    expect(next).toBe(items[1]);
    expect(nextBotAttention(items, next.key)).toBe(items[0]);
    expect(nextBotAttention([], null)).toBeNull();
  });
});

describe("botSkills", () => {
  it("reads a pasted SKILL.md, and its own copy of one, and leaves other steps as typed", () => {
    const empty = botSkillDraft(null);
    const file =
      "---\nname: payments-review\ndescription: >\n  When I ask to go\n  through the payments\nlicense: MIT\n---\n\n1. Late ones first.\n";
    const read = withSkillText(empty, file);
    expect(read).toEqual({
      name: "payments review",
      description: "When I ask to go through the payments",
      text: "1. Late ones first.",
      locked: true,
    });
    expect(withSkillText(empty, botSkillFile(read))).toEqual(read);
    expect(withSkillText(read, "---\nnot a file")).toEqual({ ...read, text: "---\nnot a file" });
  });
});
