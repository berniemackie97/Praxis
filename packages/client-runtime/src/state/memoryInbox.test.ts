import { describe, expect, it } from "vite-plus/test";
import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import { type MemoryProposal, MemoryProposalId } from "@t3tools/contracts/logosMemory";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import {
  memoryEvidenceSummary,
  memoryRecordSummary,
  memoryScopeFor,
  pendingMemoryProposals,
} from "./memoryInbox.ts";

const proposal = (overrides: Partial<MemoryProposal> = {}): MemoryProposal => ({
  id: MemoryProposalId.make("proposal:1"),
  scope: { kind: "personal" },
  kind: "semantic.fact",
  text: "The staging database resets at midnight.",
  evidence: [{ kind: "message", ref: "thread:1/message:1" }],
  confidence: 0.6,
  importance: 0.5,
  status: "pending",
  source: "extraction",
  createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
  ...overrides,
});

describe("mobile memory inbox logic", () => {
  it("resolves a scope only when its id is present", () => {
    expect(memoryScopeFor("personal", "ignored")).toEqual({ kind: "personal" });
    expect(memoryScopeFor("project", "  ")).toBeNull();
    expect(memoryScopeFor("bot", "")).toBeNull();
    expect(memoryScopeFor("project", " project:alpha ")).toEqual({
      kind: "project",
      projectId: ProjectId.make("project:alpha"),
    });
    expect(memoryScopeFor("bot", "profile:iris")).toEqual({
      kind: "bot",
      profileId: AgentProfileId.make("profile:iris"),
    });
  });

  it("keeps only pending proposals, in server order", () => {
    const pending = proposal();
    const accepted = proposal({ id: MemoryProposalId.make("proposal:2"), status: "accepted" });
    expect(pendingMemoryProposals([pending, accepted]).map((entry) => entry.id)).toEqual([
      pending.id,
    ]);
  });

  it("summarizes evidence with a cap and a remainder count", () => {
    expect(memoryEvidenceSummary(proposal())).toBe("thread:1/message:1");
    const many = proposal({
      evidence: [
        { kind: "message", ref: "a" },
        { kind: "message", ref: "a" },
        { kind: "thread", ref: "b" },
        { kind: "url", ref: "c" },
      ],
    });
    expect(memoryEvidenceSummary(many, 2)).toBe("a, b +1");
  });

  it("labels a record line with its status and revision", () => {
    expect(memoryRecordSummary({ text: "Tabs.", status: "active", revision: 3 })).toBe(
      "[active · r3] Tabs.",
    );
  });
});
