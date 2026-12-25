import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { agentProfileDraftOf, agentProfileDraftSave } from "./agentProfileDraft";

const profileId = AgentProfileId.make("profile:reviewer");
const runtimeModeCeiling = "auto" as const;
const spawnPolicy = { canCreateAgents: true, maxChildDepth: 2, maxChildren: 3 };

describe("bot settings draft", () => {
  it("edits by id and clears the description with an explicit null", () => {
    const draft = agentProfileDraftOf({
      id: profileId,
      name: "Reviewer",
      description: "old",
      instructions: "x",
      spawnPolicy,
      runtimeModeCeiling,
      depth: 0,
      projectIds: [],
      orchestration: "capable",
      createdBy: { kind: "owner" },
      createdAt: DateTime.makeUnsafe("2026-12-19T10:00:00.000Z"),
      updatedAt: DateTime.makeUnsafe("2026-12-19T10:00:00.000Z"),
    });
    expect(agentProfileDraftSave({ ...draft, description: "  " })).toEqual({
      profileId,
      name: "Reviewer",
      description: null,
      brief: null,
      instructions: "x",
      spawnPolicy,
      runtimeModeCeiling,
      projectIds: [],
      orchestration: "capable",
    });
  });
});
