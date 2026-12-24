import * as Schema from "effect/Schema";

import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "./auth.ts";
import { ProjectId, ThreadId } from "./baseSchemas.ts";
import type { RuntimeMode } from "./providerPolicy.ts";

export const ProjectKind = Schema.Literals(["repository", "personal", "knowledge", "workforce"]);
export type ProjectKind = typeof ProjectKind.Type;

export const DEFAULT_PROJECT_KIND: ProjectKind = "repository";

export function resolveProjectKind(kind: ProjectKind | undefined | null): ProjectKind {
  return kind ?? DEFAULT_PROJECT_KIND;
}

const THREAD_CAPABILITY_NAMES = [
  "filesystem",
  "filesystemWrite",
  "terminal",
  "git",
  "worktrees",
  "checkpoints",
  "diffs",
  "pullRequests",
  "computerUse",
  "knowledge",
  "memory",
  "workforce",
  "automations",
] as const;

export const ThreadCapabilityName = Schema.Literals(THREAD_CAPABILITY_NAMES);
export type ThreadCapabilityName = typeof ThreadCapabilityName.Type;

const THREAD_CAPABILITY_NAME_SET: ReadonlySet<string> = new Set(THREAD_CAPABILITY_NAMES);

export const ThreadCapabilities = Schema.Struct({
  filesystem: Schema.Boolean,
  filesystemWrite: Schema.Boolean,
  terminal: Schema.Boolean,
  git: Schema.Boolean,
  worktrees: Schema.Boolean,
  checkpoints: Schema.Boolean,
  diffs: Schema.Boolean,
  pullRequests: Schema.Boolean,
  computerUse: Schema.Boolean,
  knowledge: Schema.Boolean,
  memory: Schema.Boolean,
  workforce: Schema.Boolean,
  automations: Schema.Boolean,
});
export type ThreadCapabilities = typeof ThreadCapabilities.Type;

export const EMPTY_THREAD_CAPABILITIES: ThreadCapabilities = {
  filesystem: false,
  filesystemWrite: false,
  terminal: false,
  git: false,
  worktrees: false,
  checkpoints: false,
  diffs: false,
  pullRequests: false,
  computerUse: false,
  knowledge: false,
  memory: false,
  workforce: false,
  automations: false,
};

/** A bot's memory belongs to the bot, not the project, so every project kind grants it. */
export function deriveThreadCapabilities(
  kind: ProjectKind | undefined | null,
  thread?: { readonly agentProfile?: unknown },
): ThreadCapabilities {
  const capabilities = projectCapabilities(kind);
  return thread?.agentProfile == null ? capabilities : { ...capabilities, memory: true };
}

function projectCapabilities(kind: ProjectKind | undefined | null): ThreadCapabilities {
  switch (resolveProjectKind(kind)) {
    case "repository":
      return {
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
      };
    case "personal":
      return {
        ...EMPTY_THREAD_CAPABILITIES,
        automations: true,
      };
    case "knowledge":
      return {
        ...EMPTY_THREAD_CAPABILITIES,
        knowledge: true,
        memory: true,
      };
    case "workforce":
      return {
        ...EMPTY_THREAD_CAPABILITIES,
        workforce: true,
        automations: true,
      };
  }
}

export function narrowThreadCapabilities(
  base: ThreadCapabilities,
  input: {
    readonly scopes?: ReadonlySet<string> | ReadonlyArray<string> | undefined;
    readonly runtimeMode?: RuntimeMode | undefined;
    readonly readOnly?: boolean | undefined;
  } = {},
): ThreadCapabilities {
  const scopeSet =
    input.scopes === undefined
      ? undefined
      : input.scopes instanceof Set
        ? input.scopes
        : new Set(input.scopes);
  const hasScope = (scope: string) => scopeSet === undefined || scopeSet.has(scope);

  const canOperate = hasScope(AuthOrchestrationOperateScope);
  const canReadFs = hasScope(AuthFilesystemReadScope);
  const canWriteFs = hasScope(AuthFilesystemWriteScope);
  const canOperateTerminal = hasScope(AuthTerminalOperateScope);
  const canOperatePreview = hasScope(AuthPreviewOperateScope);
  const canWriteSourceControl = hasScope(AuthSourceControlWriteScope);

  const isReadOnly = input.readOnly === true;

  return {
    filesystem: base.filesystem && canReadFs,
    filesystemWrite: base.filesystemWrite && canWriteFs && !isReadOnly,
    terminal: base.terminal && canOperateTerminal && !isReadOnly,
    git: base.git && canReadFs,
    worktrees: base.worktrees && canOperate && !isReadOnly,
    checkpoints: base.checkpoints && canOperate && !isReadOnly,
    diffs: base.diffs && canReadFs,
    pullRequests: base.pullRequests && canWriteSourceControl && !isReadOnly,
    computerUse: base.computerUse && canOperatePreview && !isReadOnly,
    // Knowledge/memory flags are workspace-context affinity only, never Logos authorization:
    // the Logos backend enforces its own pairing and grants independently (Techne #7).
    knowledge: base.knowledge && canOperate,
    memory: base.memory && canOperate && !isReadOnly,
    workforce: base.workforce && canOperate && !isReadOnly,
    automations: base.automations && canOperate && !isReadOnly,
  };
}

/** Fail closed: missing descriptors and unknown capability names are always denied. */
export function hasThreadCapability(
  capabilities: ThreadCapabilities | undefined | null,
  capability: string,
): boolean {
  if (!capabilities || !THREAD_CAPABILITY_NAME_SET.has(capability)) {
    return false;
  }
  return capabilities[capability as ThreadCapabilityName] === true;
}

export class ThreadCapabilityDeniedError extends Schema.TaggedError<ThreadCapabilityDeniedError>()(
  "ThreadCapabilityDeniedError",
  {
    capability: Schema.String,
    projectKind: Schema.optional(ProjectKind),
    threadId: Schema.optional(ThreadId),
    projectId: Schema.optional(ProjectId),
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    if (this.detail) return this.detail;
    const contextLabel = this.projectKind ? ` (${this.projectKind} workspace)` : "";
    return `Capability '${this.capability}' is not permitted for this thread${contextLabel}.`;
  }
}

export const ProjectEnsurePersonalResult = Schema.Struct({
  projectId: ProjectId,
});
export type ProjectEnsurePersonalResult = typeof ProjectEnsurePersonalResult.Type;
