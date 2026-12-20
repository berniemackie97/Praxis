import { AgentProfileId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botLaunchAfterCreate, planBotSend } from "./botDraftSend";

const iris = AgentProfileId.make("profile:iris");

describe("planBotSend", () => {
  it("does nothing for a plain draft", () => {
    expect(planBotSend({ draft: null, message: "Hi" })).toEqual({ kind: "none" });
    expect(planBotSend({ draft: {}, message: "Hi" })).toEqual({
      kind: "none",
    });
  });

  it("launches the bot a draft is already bound to", () => {
    expect(planBotSend({ draft: { agentProfileId: iris }, message: "Hi" })).toEqual({
      kind: "launch",
      profileId: iris,
    });
  });

  it("creates a new bot with the first message as its job", () => {
    expect(planBotSend({ draft: { newBotName: "  Iris  " }, message: "Watch the build" })).toEqual({
      kind: "create",
      name: "Iris",
      instructions: "Watch the build",
    });
  });

  it("retries with the created bot instead of making a second one", () => {
    expect(
      planBotSend({ draft: { newBotName: "Iris", agentProfileId: iris }, message: "Again" }),
    ).toEqual({ kind: "launch", profileId: iris });
  });

  it("refuses to send a bot with no name", () => {
    expect(planBotSend({ draft: { newBotName: "   " }, message: "Hi" })).toEqual({
      kind: "invalid",
      reason: "name-required",
    });
  });
});

describe("botLaunchAfterCreate", () => {
  it("launches the created profile and keeps the name field for a retry", () => {
    expect(botLaunchAfterCreate({ name: "Iris", outcome: { ok: true, profileId: iris } })).toEqual({
      launchProfileId: iris,
      draft: { agentProfileId: iris, newBotName: "Iris" },
    });
  });

  it("launches nothing when the name is taken and keeps the draft's name", () => {
    expect(
      botLaunchAfterCreate({
        name: "Iris",
        outcome: { ok: false, error: 'An agent profile named "Iris" already exists.' },
      }),
    ).toEqual({
      launchProfileId: null,
      draft: {
        newBotName: "Iris",
        botError: 'An agent profile named "Iris" already exists.',
      },
    });
  });
});
