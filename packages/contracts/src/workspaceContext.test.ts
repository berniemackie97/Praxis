import { describe, expect, it } from "@effect/vitest";

import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "./auth.ts";
import {
  DEFAULT_PROJECT_KIND,
  deriveThreadCapabilities,
  hasThreadCapability,
  narrowThreadCapabilities,
  resolveProjectKind,
} from "./workspaceContext.ts";

describe("workspaceContext capabilities", () => {
  it("defaults omitted project kinds to repository with full engineering capabilities", () => {
    expect(resolveProjectKind(undefined)).toBe(DEFAULT_PROJECT_KIND);
    expect(resolveProjectKind(null)).toBe("repository");

    const repo = deriveThreadCapabilities("repository");
    expect(repo).toEqual({
      filesystem: true,
      filesystemWrite: true,
      terminal: true,
      git: true,
      worktrees: true,
      checkpoints: true,
      diffs: true,
      pullRequests: true,
      computerUse: true,
      knowledge: false,
      memory: false,
      workforce: false,
      automations: true,
    });
  });

  it("denies filesystem, terminal, git, worktree, checkpoint, diff, PR, and computer-use capabilities for personal workspaces", () => {
    const personal = deriveThreadCapabilities("personal");
    expect(personal.filesystem).toBe(false);
    expect(personal.filesystemWrite).toBe(false);
    expect(personal.terminal).toBe(false);
    expect(personal.git).toBe(false);
    expect(personal.worktrees).toBe(false);
    expect(personal.checkpoints).toBe(false);
    expect(personal.diffs).toBe(false);
    expect(personal.pullRequests).toBe(false);
    expect(personal.computerUse).toBe(false);
    expect(personal.automations).toBe(true);
  });

  it("gives a thread that runs as a bot its memory in every kind of project, and nothing else", () => {
    const bot = { agentProfile: { profileId: "profile:iris" } };
    for (const kind of ["repository", "personal", "workforce"] as const) {
      expect(deriveThreadCapabilities(kind, bot)).toEqual({
        ...deriveThreadCapabilities(kind),
        memory: true,
      });
      expect(deriveThreadCapabilities(kind, {}).memory).toBe(false);
    }
  });

  it("intersects thread capabilities with caller scopes and runtime mode", () => {
    const repo = deriveThreadCapabilities("repository");
    const readOnlyCaller = narrowThreadCapabilities(repo, {
      scopes: [AuthOrchestrationReadScope, AuthFilesystemReadScope],
    });
    expect(readOnlyCaller.filesystem).toBe(true);
    expect(readOnlyCaller.diffs).toBe(true);
    expect(readOnlyCaller.filesystemWrite).toBe(false);
    expect(readOnlyCaller.terminal).toBe(false);
    expect(readOnlyCaller.worktrees).toBe(false);
    expect(readOnlyCaller.checkpoints).toBe(false);
    expect(readOnlyCaller.pullRequests).toBe(false);
    expect(readOnlyCaller.computerUse).toBe(false);
    expect(readOnlyCaller.automations).toBe(false);

    const readOnlyRuntime = narrowThreadCapabilities(repo, {
      scopes: [
        AuthOrchestrationOperateScope,
        AuthFilesystemReadScope,
        AuthFilesystemWriteScope,
        AuthTerminalOperateScope,
        AuthPreviewOperateScope,
        AuthSourceControlWriteScope,
      ],
      readOnly: true,
    });
    expect(readOnlyRuntime.filesystem).toBe(true);
    expect(readOnlyRuntime.filesystemWrite).toBe(false);
    expect(readOnlyRuntime.terminal).toBe(false);
    expect(readOnlyRuntime.worktrees).toBe(false);
    expect(readOnlyRuntime.checkpoints).toBe(false);
    expect(readOnlyRuntime.computerUse).toBe(false);
    expect(readOnlyRuntime.automations).toBe(false);
  });

  it("fails closed for unknown or missing capabilities", () => {
    const repo = deriveThreadCapabilities("repository");
    expect(hasThreadCapability(repo, "terminal")).toBe(true);
    expect(hasThreadCapability(repo, "unknownCapability")).toBe(false);
    expect(hasThreadCapability(undefined, "terminal")).toBe(false);
    expect(hasThreadCapability(null, "filesystem")).toBe(false);
  });
});
