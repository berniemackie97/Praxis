import { AgentProfileId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  agentProfileDraftOf,
  agentProfileDraftSave,
  emptyAgentProfileDraft,
} from "./agentProfileDraft";

const profileId = AgentProfileId.make("profile:reviewer");
const runtimeModeCeiling = "auto" as const;
const spawnPolicy = { canCreateAgents: true, maxChildDepth: 2, maxChildren: 3 };

describe("agent profile settings draft", () => {
  it("creates without a description when it is empty or blank", () => {
    const save = agentProfileDraftSave({
      ...emptyAgentProfileDraft(),
      name: "  Reviewer ",
      instructions: "Review carefully.",
      description: "   ",
      spawnPolicy,
      runtimeModeCeiling,
    });
    expect(save).toEqual({
      kind: "create",
      input: {
        name: "Reviewer",
        instructions: "Review carefully.",
        spawnPolicy,
        runtimeModeCeiling,
        projectIds: [],
        orchestration: "capable",
      },
    });
  });

  it("creates with a trimmed description", () => {
    const save = agentProfileDraftSave({
      ...emptyAgentProfileDraft(),
      name: "Reviewer",
      instructions: "x",
      description: " Reviews changes ",
      spawnPolicy,
      runtimeModeCeiling,
    });
    expect(save).toMatchObject({
      kind: "create",
      input: { description: "Reviews changes" },
    });
  });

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
      kind: "update",
      input: {
        profileId,
        name: "Reviewer",
        description: null,
        instructions: "x",
        spawnPolicy,
        runtimeModeCeiling,
        projectIds: [],
        orchestration: "capable",
      },
    });
  });

  it("refuses a blank name before any RPC", () => {
    expect(agentProfileDraftSave({ ...emptyAgentProfileDraft(), name: "  " })).toEqual({
      kind: "invalid",
      reason: "name-required",
    });
  });
});
