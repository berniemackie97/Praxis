import { AgentProfileId, botMentionSource, type AgentProfile } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  botCallInProfileIds,
  matchComposerBotItems,
  parentTextForBotCallIns,
} from "./composerBotMentions";

const profile = (id: string, name: string, instructions = "Help out."): AgentProfile => ({
  id: AgentProfileId.make(id),
  name,
  instructions,
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  createdBy: { kind: "owner" },
  createdAt: DateTime.makeUnsafe("2026-12-19T00:00:00.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-12-19T00:00:00.000Z"),
  archivedAt: null,
});

const profiles = [
  profile("profile:iris", "Iris", "Reviews merges and risky changes"),
  profile("profile:moss", "Moss", "Keeps dependencies current"),
  profile("profile:quill", "Quill", "Writes docs and release notes"),
];

describe("matchComposerBotItems", () => {
  it("lists every bot for a bare @", () => {
    expect(matchComposerBotItems({ profiles, query: "" }).map((item) => item.label)).toEqual([
      "Iris",
      "Moss",
      "Quill",
    ]);
  });

  it("ranks an exact name, then a prefix, then a name or job match", () => {
    expect(matchComposerBotItems({ profiles, query: "moss" })[0]?.label).toBe("Moss");
    expect(matchComposerBotItems({ profiles, query: "qu" }).map((item) => item.label)).toEqual([
      "Quill",
    ]);
    expect(matchComposerBotItems({ profiles, query: "docs" }).map((item) => item.label)).toEqual([
      "Quill",
    ]);
  });

  it("carries the profile id, never the name, as the mention identity", () => {
    expect(matchComposerBotItems({ profiles, query: "iris" })[0]).toMatchObject({
      type: "bot",
      profileId: "profile:iris",
      label: "Iris",
    });
  });

  it("keeps the menu short", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      profile(`profile:bot-${index}`, `Bot ${index}`),
    );
    expect(matchComposerBotItems({ profiles: many, query: "" })).toHaveLength(6);
  });
});

describe("parent text after bot mentions", () => {
  const iris = AgentProfileId.make("profile:iris");
  const moss = AgentProfileId.make("profile:moss");

  it("leaves a message with no bot mention exactly alone", () => {
    const text = "Fix the flaky test @src/a.ts and $review";
    expect(parentTextForBotCallIns(text, () => "Iris")).toBe(text);
  });

  it("does not call in a bot mentioned inside code", () => {
    const text = "```\n@bot:profile:iris\n```\nand `@bot:profile:moss`";
    expect(botCallInProfileIds(text)).toEqual([]);
    expect(parentTextForBotCallIns(text, () => "Iris")).toBe(text);
  });

  it("gives the thread's agent the bot name, or drops a mention it cannot resolve", () => {
    expect(
      parentTextForBotCallIns(`Ask ${botMentionSource(iris)} and ${botMentionSource(moss)}`, (id) =>
        id === iris ? "Iris" : undefined,
      ),
    ).toBe("Ask @Iris and");
  });
});
