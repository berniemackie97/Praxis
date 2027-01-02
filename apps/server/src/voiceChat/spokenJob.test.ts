import { describe, expect, it } from "vite-plus/test";

import { clickNeeded } from "./spokenJob.ts";

describe("clickNeeded", () => {
  it.each([
    "Delete the old branch",
    "can you push that up",
    "go ahead and deploy it",
    "Send Sam an email about it",
    "email the report to my boss",
    "buy two tickets",
    "remove all the logs",
    "what's in the env file",
    "give it full access",
  ])("asks before: %s", (said) => {
    expect(clickNeeded({ said, unlocked: true })).toBe("risky");
  });

  it.each([
    "Fix the failing test",
    "remove the unused import",
    "what's the weather tomorrow",
    "sort the list in order of size",
    "open the settings page and make the title bigger",
  ])("goes on with: %s", (said) => {
    expect(clickNeeded({ said, unlocked: true })).toBeNull();
    expect(clickNeeded({ said, unlocked: false })).toBe("first");
  });
});
