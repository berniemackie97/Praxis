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
export const MEMORY_EVIDENCE_MAX = 8;
export const MEMORY_SEARCH_LIMIT_MAX = 20;
export const MEMORY_SEARCH_LIMIT_DEFAULT = 8;
export const MEMORY_RECALL_MAX_ITEMS = 8;
export const MEMORY_RECALL_MAX_BYTES = 1_800;

export const MemoryText = TrimmedNonEmptyString.check(Schema.isMaxLength(MEMORY_TEXT_MAX_LENGTH));
export type MemoryText = typeof MemoryText.Type;

/** The plan's six kinds. A bot's own skills are kept as `procedural.skill_ref`. */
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

/** An agent may correct what an agent wrote. Only the owner changes the owner's words. */
export const MemoryAuthor = Schema.Literals(["owner", "agent"]);
export type MemoryAuthor = typeof MemoryAuthor.Type;

/**
 * `superseded` is out of use and deleted later. Only old records are `revoked`, because forgetting
 * now deletes.
 */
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

/** A `moment` is one line about a past chat, found only by search. */
export const BotMindPart = Schema.Literals(["about", "how", "open", "notes", "moment", "skill"]);
export type BotMindPart = typeof BotMindPart.Type;

export const BotLimitKind = Schema.Literals([
  "food",
  "medicine",
  "body",
  "data",
  "money",
  "public",
]);
export type BotLimitKind = typeof BotLimitKind.Type;

export const MindDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));

export const MemoryLimit = Schema.Struct({
  /** Empty when unknown: the limit then applies to every task. */
  kinds: Schema.Array(BotLimitKind),
  /** `home`, `any`, a person's name, or empty when unknown. */
  who: Schema.String.check(Schema.isMaxLength(120)),
  /** What to do or avoid, without the name or the reason. The only part other bots are told. */
  line: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(400))),
  approved: Schema.optionalKey(Schema.Boolean),
});
export type MemoryLimit = typeof MemoryLimit.Type;

export const BOT_SKILL_NAME_MAX_LENGTH = 60;
export const BOT_SKILL_USE_MAX_LENGTH = 200;

const BotSkillWords = {
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_SKILL_NAME_MAX_LENGTH)),
  /** When to use it, in one line. */
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(BOT_SKILL_USE_MAX_LENGTH)),
};

/** `proposed` waits for the person. `away` is out of use and can come back. */
export const BotSkillState = Schema.Literals(["proposed", "on", "away"]);

/** The steps are the memory's text. */
export const BotSkillTraits = Schema.Struct({
  ...BotSkillWords,
  state: BotSkillState,
  /** Only the person changes it. */
  locked: Schema.optional(Schema.Boolean),
  /** What the last change replaced. */
  before: Schema.optional(
    Schema.Struct({ description: BotSkillWords.description, text: TrimmedNonEmptyString }),
  ),
});
export type BotSkillTraits = typeof BotSkillTraits.Type;

export const MemoryMindTraits = Schema.Struct({
  part: BotMindPart,
  audience: Schema.optionalKey(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("team") }),
      Schema.Struct({ kind: Schema.Literal("group"), groupId: TrimmedNonEmptyString }),
    ]),
  ),
  taughtBy: Schema.optionalKey(AgentProfileId),
  /** The bot the person told, when the rule is for another bot. */
  passedOnBy: Schema.optionalKey(AgentProfileId),
  /**
   * The text is something the bot may do without asking first. Only the person's button sets it.
   */
  allows: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(MemoryLimit),
  until: Schema.optionalKey(MindDate),
  /** Absent for a chat outside every project. */
  projectId: Schema.optionalKey(ProjectId),
  /** The person wrote this wording, so learning does not reword it. */
  fixed: Schema.optionalKey(Schema.Boolean),
  /** How often replies broke this rule since the person last changed it. */
  broken: Schema.optionalKey(Schema.Int),
  skill: Schema.optionalKey(BotSkillTraits),
});
export type MemoryMindTraits = typeof MemoryMindTraits.Type;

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
  /** Absent from older servers. */
  author: Schema.optionalKey(MemoryAuthor),
  /** Who or what produced the record, such as `extraction:heuristic-v1` or an actor id. */
  extractor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  mind: Schema.optionalKey(MemoryMindTraits),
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

export const MemoryPastMessage = Schema.Struct({
  threadId: ThreadId,
  by: Schema.Literals(["person", "you"]),
  at: Schema.DateTimeUtc,
  text: Schema.String,
});
export type MemoryPastMessage = typeof MemoryPastMessage.Type;

export const MemorySearchResult = Schema.Struct({
  hits: Schema.Array(MemoryHit),
  /** More active records matched the scopes than the limit showed. */
  truncated: Schema.Boolean,
  pastMessages: Schema.optionalKey(Schema.Array(MemoryPastMessage)),
});
export type MemorySearchResult = typeof MemorySearchResult.Type;

export const MemoryProposeInput = Schema.Struct({
  kind: MemoryKind,
  text: MemoryText,
  /** Defaults to the caller's own scope: the bot's for a bot, personal for a plain thread. */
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
  /** Unused. Older apps still send it. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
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
 * The owner sees every scope. A plain thread has personal memory and its project's. A bot has its
 * own memory and its project's, never personal memory or another bot's.
 */
export interface MemoryCaller {
  readonly owner: boolean;
  readonly projectId?: ProjectId | undefined;
  readonly profileId?: AgentProfileId | undefined;
  /**
   * The bot is answering the person. Without it, the bot works for another bot and gets only its
   * work entries.
   */
  readonly withPerson?: boolean | undefined;
}

/** What a bot may use when it works for another bot: rules, and work in that project. */
export const isWorkMind = (
  memory: {
    readonly kind: MemoryKind;
    readonly mind?: MemoryMindTraits | undefined;
    readonly sensitivity?: MemorySensitivity | undefined;
  },
  projectId: ProjectId | undefined,
): boolean => {
  if (memory.sensitivity === "private") return false;
  const { mind } = memory;
  // Saved before `mind` existed. Anything but a rule may be about the person.
  if (mind === undefined) return memory.kind === "procedural.rule";
  if (mind.part === "how") return true;
  return (
    (mind.part === "notes" || mind.part === "open") &&
    mind.projectId !== undefined &&
    mind.projectId === projectId
  );
};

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

export function resolveMemoryScopes(
  caller: MemoryCaller,
): readonly [MemoryScope, ...ReadonlyArray<MemoryScope>] {
  const own: MemoryScope =
    caller.owner || caller.profileId === undefined
      ? { kind: "personal" }
      : { kind: "bot", profileId: caller.profileId };
  return caller.projectId === undefined
    ? [own]
    : [own, { kind: "project", projectId: caller.projectId }];
}

export function memoryScopeHeld(caller: MemoryCaller, target: MemoryScope): boolean {
  return (
    caller.owner || resolveMemoryScopes(caller).some((scope) => sameMemoryScope(scope, target))
  );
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
