import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";
import { ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Logos memory wire contract. Memory is derived, reviewable knowledge: a record always carries
 * evidence, its scope, and its revision. Proposals are writes waiting for review and never enter
 * recall. Scopes are resolved server-side; a caller can only narrow them.
 */

export const MemoryId = TrimmedNonEmptyString.pipe(Schema.brand("MemoryId"));
export type MemoryId = typeof MemoryId.Type;

export const MemoryProposalId = TrimmedNonEmptyString.pipe(Schema.brand("MemoryProposalId"));
export type MemoryProposalId = typeof MemoryProposalId.Type;

export const MEMORY_TEXT_MAX_LENGTH = 8000;
const MEMORY_EVIDENCE_MAX = 8;
export const MEMORY_SEARCH_LIMIT_MAX = 20;
export const MEMORY_SEARCH_LIMIT_DEFAULT = 8;
export const MEMORY_RECALL_MAX_ITEMS = 8;
export const MEMORY_RECALL_MAX_BYTES = 1_800;

export const MemoryText = TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_TEXT_MAX_LENGTH));
export type MemoryText = typeof MemoryText.Type;

/** The plan's six kinds. A skill reference points at the skill store, never a skill body. */
export const MemoryKind = Schema.Literals([
  "semantic.fact",
  "semantic.profile",
  "episodic.summary",
  "episodic.example",
  "procedural.rule",
  "procedural.skill_ref",
]);
export type MemoryKind = typeof MemoryKind.Type;

export const MemorySensitivity = Schema.Literals(["public", "internal", "private"]);
export type MemorySensitivity = typeof MemorySensitivity.Type;

/** `superseded` keeps history for a merged or replaced record; `revoked` is the tombstone. */
export const MemoryStatus = Schema.Literals(["active", "superseded", "revoked"]);
export type MemoryStatus = typeof MemoryStatus.Type;

export const MemoryEvidenceKind = Schema.Literals([
  "message",
  "thread",
  "knowledge",
  "tool",
  "url",
  "manual",
]);
export type MemoryEvidenceKind = typeof MemoryEvidenceKind.Type;

export const MemoryEvidence = Schema.Struct({
  kind: MemoryEvidenceKind,
  /** A message/thread/knowledge id, tool call, URL, or a short manual note. */
  ref: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
  quote: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(2000))),
});
export type MemoryEvidence = typeof MemoryEvidence.Type;

/**
 * Where a memory lives. `personal` is the owner's own memory, `project` is shared by every thread
 * of one project, and `bot` belongs to one agent profile. The absence of a scope is never read as
 * "everything": callers resolve to at least `personal`.
 */
export const MemoryScope = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("personal") }),
  Schema.Struct({ kind: Schema.Literal("project"), projectId: ProjectId }),
  Schema.Struct({ kind: Schema.Literal("bot"), profileId: AgentProfileId }),
]);
export type MemoryScope = typeof MemoryScope.Type;

export const MemoryRecord = Schema.Struct({
  id: MemoryId,
  scope: MemoryScope,
  kind: MemoryKind,
  text: MemoryText,
  status: MemoryStatus,
  sensitivity: MemorySensitivity,
  confidence: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  importance: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  supersededBy: Schema.optionalKey(MemoryId),
  revokedAt: Schema.optionalKey(Schema.DateTimeUtc),
  revokedReason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  /** Who or what produced the record, such as `extraction:heuristic-v1` or an actor id. */
  extractor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  evidence: Schema.Array(MemoryEvidence).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MEMORY_EVIDENCE_MAX),
  ),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type MemoryRecord = typeof MemoryRecord.Type;

export const MemoryRevision = Schema.Struct({
  memoryId: MemoryId,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  text: MemoryText,
  actor: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  evidence: Schema.Array(MemoryEvidence).check(Schema.isMaxLength(MEMORY_EVIDENCE_MAX)),
  createdAt: Schema.DateTimeUtc,
});
export type MemoryRevision = typeof MemoryRevision.Type;

export const MemoryHistoryResult = Schema.Struct({
  memoryId: MemoryId,
  revisions: Schema.Array(MemoryRevision),
});
export type MemoryHistoryResult = typeof MemoryHistoryResult.Type;

export const MemorySearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(512)).pipe(
    Schema.decodeTo(Schema.toType(TrimmedNonEmptyString)),
  ),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MEMORY_SEARCH_LIMIT_MAX })).pipe(
    Schema.withDecodingDefault(Effect.succeed(MEMORY_SEARCH_LIMIT_DEFAULT)),
  ),
  /** Narrows the caller's resolved scopes; it can never widen them. */
  scope: Schema.optionalKey(MemoryScope),
});
export type MemorySearchInput = typeof MemorySearchInput.Type;

export const MemoryHit = Schema.Struct({
  record: MemoryRecord,
  score: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  matchedTerms: Schema.Array(Schema.String),
});
export type MemoryHit = typeof MemoryHit.Type;

export const MemorySearchResult = Schema.Struct({
  hits: Schema.Array(MemoryHit),
  /** More active records matched the scopes than the limit showed. */
  truncated: Schema.Boolean,
});
export type MemorySearchResult = typeof MemorySearchResult.Type;

export const MemoryProposeInput = Schema.Struct({
  kind: MemoryKind,
  text: MemoryText,
  /** Defaults to the caller's own scope; a bot may only propose into scopes it writes. */
  scope: Schema.optionalKey(MemoryScope),
  evidence: Schema.Array(MemoryEvidence).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MEMORY_EVIDENCE_MAX),
  ),
  confidence: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(0.6)),
  ),
  importance: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(0.5)),
  ),
});
export type MemoryProposeInput = typeof MemoryProposeInput.Type;

export const MemoryProposalStatus = Schema.Literals(["pending", "accepted", "rejected"]);
export type MemoryProposalStatus = typeof MemoryProposalStatus.Type;

export const MemoryProposalSource = Schema.Literals(["owner", "agent", "extraction"]);
export type MemoryProposalSource = typeof MemoryProposalSource.Type;

export const MemoryProposal = Schema.Struct({
  id: MemoryProposalId,
  scope: MemoryScope,
  kind: MemoryKind,
  text: MemoryText,
  evidence: Schema.Array(MemoryEvidence).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MEMORY_EVIDENCE_MAX),
  ),
  confidence: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  importance: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  status: MemoryProposalStatus,
  source: MemoryProposalSource,
  threadId: Schema.optionalKey(ThreadId),
  turnId: Schema.optionalKey(TrimmedNonEmptyString),
  createdAt: Schema.DateTimeUtc,
  reviewedAt: Schema.optionalKey(Schema.DateTimeUtc),
  reviewedBy: Schema.optionalKey(TrimmedNonEmptyString),
  reviewReason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  memoryId: Schema.optionalKey(MemoryId),
});
export type MemoryProposal = typeof MemoryProposal.Type;

export const MemoryProposalsInput = Schema.Struct({
  status: Schema.optionalKey(MemoryProposalStatus),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(50)),
  ),
});
export type MemoryProposalsInput = typeof MemoryProposalsInput.Type;

export const MemoryProposalsResult = Schema.Struct({
  proposals: Schema.Array(MemoryProposal),
});
export type MemoryProposalsResult = typeof MemoryProposalsResult.Type;

export const MemoryReviewInput = Schema.Struct({
  proposalId: MemoryProposalId,
  decision: Schema.Literals(["accept", "reject"]),
  actor: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
});
export type MemoryReviewInput = typeof MemoryReviewInput.Type;

export const MemoryReviewResult = Schema.Struct({
  proposal: MemoryProposal,
  memory: Schema.optionalKey(MemoryRecord),
});
export type MemoryReviewResult = typeof MemoryReviewResult.Type;

/** The owner writes a memory directly; no agent can reach this without a review. */
export const MemoryRememberInput = Schema.Struct({
  kind: MemoryKind,
  text: MemoryText,
  scope: MemoryScope,
  evidence: Schema.Array(MemoryEvidence).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MEMORY_EVIDENCE_MAX),
  ),
});
export type MemoryRememberInput = typeof MemoryRememberInput.Type;

export const MemoryCorrectInput = Schema.Struct({
  memoryId: MemoryId,
  text: MemoryText,
  evidence: Schema.optionalKey(
    Schema.Array(MemoryEvidence).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MEMORY_EVIDENCE_MAX),
    ),
  ),
  actor: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
});
export type MemoryCorrectInput = typeof MemoryCorrectInput.Type;

export const MemoryForgetInput = Schema.Struct({
  memoryId: MemoryId,
  actor: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  reason: Schema.String.check(Schema.isMaxLength(1000)),
});
export type MemoryForgetInput = typeof MemoryForgetInput.Type;

export const MemoryGetInput = Schema.Struct({ memoryId: MemoryId });
export type MemoryGetInput = typeof MemoryGetInput.Type;

/**
 * Typed failure surface for memory operations. Transports map it; clients never parse text.
 * `owner-required` is a scope refusal for a write only the owner may make, and `revoked` names a
 * tombstoned record so a stale client learns why its write changed nothing.
 */
export class MemoryOperationError extends Schema.TaggedError<MemoryOperationError>()(
  "MemoryOperationError",
  {
    state: Schema.Literals([
      "invalid-request",
      "not-found",
      "revoked",
      "scope-denied",
      "owner-required",
      "evidence-required",
      "store-error",
    ]),
  },
) {
  override get message(): string {
    return `Memory operation failed: ${this.state}.`;
  }
}

/**
 * What a caller may read or write. The owner sees every scope; a thread sees its personal memory,
 * its project, and its bot plus explicitly granted parent bots. No field means no widening: an
 * empty caller resolves to personal only.
 */
export interface MemoryCaller {
  readonly owner: boolean;
  readonly projectId?: ProjectId | undefined;
  readonly profileId?: AgentProfileId | undefined;
  /** Parent bot scopes granted to this bot; a sibling is never in this list. */
  readonly grantedProfileIds?: ReadonlyArray<AgentProfileId> | undefined;
}

export function memoryScopeKey(scope: MemoryScope): string {
  switch (scope.kind) {
    case "personal":
      return "personal:owner";
    case "project":
      return `project:${scope.projectId}`;
    case "bot":
      return `bot:${scope.profileId}`;
  }
}

function sameMemoryScope(left: MemoryScope, right: MemoryScope): boolean {
  return memoryScopeKey(left) === memoryScopeKey(right);
}

/** The scopes a caller reads: always its own, then only the contextual ones it holds. */
export function resolveMemoryReadScopes(caller: MemoryCaller): ReadonlyArray<MemoryScope> {
  const scopes: Array<MemoryScope> = [{ kind: "personal" }];
  if (caller.projectId !== undefined) {
    scopes.push({ kind: "project", projectId: caller.projectId });
  }
  if (caller.profileId !== undefined) {
    scopes.push({ kind: "bot", profileId: caller.profileId });
  }
  for (const granted of caller.grantedProfileIds ?? []) {
    if (granted !== caller.profileId) scopes.push({ kind: "bot", profileId: granted });
  }
  const seen = new Set<string>();
  return scopes.filter((scope) => {
    const key = memoryScopeKey(scope);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The scopes a caller writes. The owner writes where it reads; an agent may add to personal, its
 * project, and its own bot memory, but never a granted parent's and never another bot's.
 */
export function resolveMemoryWriteScopes(caller: MemoryCaller): ReadonlyArray<MemoryScope> {
  if (caller.owner) return resolveMemoryReadScopes(caller);
  const scopes: Array<MemoryScope> = [{ kind: "personal" }];
  if (caller.projectId !== undefined) {
    scopes.push({ kind: "project", projectId: caller.projectId });
  }
  if (caller.profileId !== undefined) {
    scopes.push({ kind: "bot", profileId: caller.profileId });
  }
  return scopes;
}

export function memoryScopeAllowed(
  allowed: ReadonlyArray<MemoryScope>,
  target: MemoryScope,
): boolean {
  return allowed.some((scope) => sameMemoryScope(scope, target));
}

/** The owner sees every scope; a thread only the scopes its context resolved. */
export function memoryScopeVisible(caller: MemoryCaller, target: MemoryScope): boolean {
  return caller.owner || memoryScopeAllowed(resolveMemoryReadScopes(caller), target);
}

export function memoryScopeWritable(caller: MemoryCaller, target: MemoryScope): boolean {
  return caller.owner || memoryScopeAllowed(resolveMemoryWriteScopes(caller), target);
}

/**
 * The read scopes a child bot gets under a parent: the parent's own scope set, with every other
 * bot's scope dropped except the child's own. The child inherits the parent's project and the
 * parent's personally granted scopes, never a sibling's.
 */
export function narrowMemoryScopesForChild(input: {
  readonly parent: ReadonlyArray<MemoryScope>;
  readonly childProfileId: AgentProfileId;
}): ReadonlyArray<MemoryScope> {
  const scopes = input.parent.filter(
    (scope) => scope.kind !== "bot" || scope.profileId === input.childProfileId,
  );
  scopes.push({ kind: "bot", profileId: input.childProfileId });
  const seen = new Set<string>();
  return scopes.filter((scope) => {
    const key = memoryScopeKey(scope);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Recall's line labels; a bot never sees a scope it does not hold. */
export function memoryScopeTag(scope: MemoryScope): string {
  switch (scope.kind) {
    case "personal":
      return "personal";
    case "project":
      return `project ${scope.projectId}`;
    case "bot":
      return `bot ${scope.profileId}`;
  }
}
