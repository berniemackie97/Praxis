import { describe, expect, it } from "vite-plus/test";

import { AgentProfileId } from "./agentProfile.ts";
import {
  botMentionProfileIds,
  botMentionSource,
  collectBotMentions,
  replaceBotMentions,
  stripBotMentions,
} from "./botMention.ts";

const iris = AgentProfileId.make("profile:iris");
const moss = AgentProfileId.make("profile:moss");

describe("bot mentions", () => {
  it("reads a mention by profile id, whatever the bot is named now", () => {
    const text = `Have ${botMentionSource(iris)} check this`;
    expect(collectBotMentions(text)).toEqual([
      {
        profileId: iris,
        source: "@bot:profile:iris",
        start: 5,
        end: 22,
      },
    ]);
  });

  it("finds nothing in an ordinary message", () => {
    expect(collectBotMentions("Fix the flaky test in src/a.ts, then run it")).toEqual([]);
    expect(botMentionProfileIds("")).toEqual([]);
  });

  it("is not a file mention or a skill", () => {
    const text = `@bot:profile:iris @src/main.ts $review [a.md](a.md)`;
    expect(collectBotMentions(text).map((mention) => mention.profileId)).toEqual([iris]);
  });

  it("only starts a mention at a word boundary", () => {
    expect(collectBotMentions("mail me at a@bot:profile:iris")).toEqual([]);
    expect(collectBotMentions("@bot:profile:iris")).toHaveLength(1);
    expect(collectBotMentions("line\n@bot:profile:iris")).toHaveLength(1);
  });

  it("leaves punctuation after a mention out of the profile id", () => {
    for (const after of [",", ".", "?", "!", ")", ":", "'s review"]) {
      expect(botMentionProfileIds(`Ask ${botMentionSource(iris)}${after}`)).toEqual([iris]);
    }
  });

  it("keeps one call per bot when a message mentions it twice", () => {
    const text = `${botMentionSource(iris)} and ${botMentionSource(moss)} and ${botMentionSource(iris)}`;
    expect(botMentionProfileIds(text)).toEqual([iris, moss]);
  });

  it("rewrites and strips mentions without touching the rest of the text", () => {
    const text = `Ask ${botMentionSource(iris)} about @src/a.ts`;
    expect(replaceBotMentions(text, () => "@Iris")).toBe("Ask @Iris about @src/a.ts");
    expect(stripBotMentions(text)).toBe("Ask about @src/a.ts");
  });
});
