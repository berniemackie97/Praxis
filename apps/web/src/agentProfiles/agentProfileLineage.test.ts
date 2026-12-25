import { AgentProfileId, type AgentProfile } from "@t3tools/contracts/agentProfile";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { agentProfileLineage } from "./agentProfileLineage";

const now = DateTime.makeUnsafe("2026-12-19T10:00:00.000Z");

const profile = (overrides: Partial<AgentProfile> = {}): AgentProfile => ({
  id: AgentProfileId.make("profile:root"),
  name: "Root",
  instructions: "Coordinate.",
  spawnPolicy: { canCreateAgents: true, maxChildDepth: 2, maxChildren: 4 },
  depth: 0,
  runtimeModeCeiling: "full-access",
  projectIds: [],
  orchestration: "capable",
  createdBy: { kind: "owner" },
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});

describe("agentProfileLineage", () => {
  it("names the parent and lists live children before archived ones", () => {
    const root = profile();
    const live = profile({
      id: AgentProfileId.make("profile:live"),
      name: "Live child",
      parentProfileId: root.id,
      depth: 1,
    });
    const archived = profile({
      id: AgentProfileId.make("profile:archived"),
      name: "Archived child",
      parentProfileId: root.id,
      depth: 1,
      archivedAt: now,
    });
    const grandchild = profile({
      id: AgentProfileId.make("profile:grandchild"),
      name: "Grandchild",
      parentProfileId: live.id,
      depth: 2,
    });
    const lineage = agentProfileLineage(root, [root, live, archived, grandchild]);
    expect(lineage.parentName).toBeUndefined();
    expect(lineage.depth).toBe(0);
    expect(lineage.children.map((child) => [child.name, child.archived])).toEqual([
      ["Live child", false],
      ["Archived child", true],
    ]);
    // Only direct children, not the grandchild.
    expect(lineage.children).toHaveLength(2);
  });

  it("keeps the depth and drops the parent name when the parent is not listed", () => {
    const orphan = profile({
      id: AgentProfileId.make("profile:orphan"),
      parentProfileId: AgentProfileId.make("profile:elsewhere"),
      depth: 3,
    });
    expect(agentProfileLineage(orphan, [orphan])).toEqual({
      parentName: undefined,
      depth: 3,
      children: [],
    });
  });

  it("resolves a listed parent by id", () => {
    const parent = profile({ id: AgentProfileId.make("profile:parent"), name: "Parent" });
    const child = profile({
      id: AgentProfileId.make("profile:child"),
      parentProfileId: parent.id,
      depth: 1,
    });
    expect(agentProfileLineage(child, [parent, child]).parentName).toBe("Parent");
  });
});
