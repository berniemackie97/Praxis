import {
  type MemoryCaller,
  type MemoryCorrectInput,
  type MemoryForgetInput,
  type MemoryHistoryResult,
  type MemoryOperationError,
  MemoryOperationError as MemoryError,
  type MemoryProposal,
  type MemoryProposalId,
  type MemoryProposalSource,
  type MemoryProposalsInput,
  type MemoryProposalsResult,
  type MemoryProposeInput,
  type MemoryRememberInput,
  type MemoryRecord,
  type MemoryReviewInput,
  type MemoryReviewResult,
  type MemorySearchInput,
  type MemorySearchResult,
  type MemoryAuthor,
  type MemoryEvidence,
  type MemoryId,
  type MemoryMindTraits,
  type MemoryScope,
  type MemorySensitivity,
  isWorkMind,
  memoryScopeHeld,
  resolveMemoryScopes,
} from "@t3tools/contracts/logosMemory";
import type { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { extractMemoryCandidates, type MemoryExtractionInput } from "./MemoryExtraction.ts";
import {
  packMemoryRecall,
  rankMemoryCandidates,
  type MemoryRecallPack,
} from "./MemoryRetrieval.ts";
import * as MemoryStore from "./MemoryStore.ts";

/**
 * The one Logos memory authority. A write is a proposal until a review accepts it, except in a
 * bot's own mind, where the writer has already checked who said it. Every read is filtered by the
 * caller's resolved scopes on the server, never by a client-supplied filter alone. Recall is
 * best-effort: a memory failure never stops a turn.
 */

export interface MemoryWriteContext extends MemoryCaller {
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
}

export interface MemoryRecallInput {
  readonly query: string;
  readonly projectId?: MemoryCaller["projectId"];
  readonly profileId?: MemoryCaller["profileId"];
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
  readonly limit?: number | undefined;
  readonly withPerson?: MemoryCaller["withPerson"];
  /** Entries the bot already has in its prompt. */
  readonly known?: ReadonlyArray<string> | undefined;
}

export interface MindWrite {
  readonly text: string;
  readonly mind: MemoryMindTraits;
  readonly private: boolean;
  readonly evidence: ReadonlyArray<MemoryEvidence>;
  readonly author: MemoryAuthor;
  readonly actor: string;
}

const MIND_KINDS = {
  about: "semantic.profile",
  how: "procedural.rule",
  open: "semantic.fact",
  notes: "episodic.summary",
  moment: MemoryStore.MOMENT_KIND,
  skill: MemoryStore.SKILL_KIND,
} as const satisfies Record<MemoryMindTraits["part"], MemoryRecord["kind"]>;

const sensitivityOf = (write: Pick<MindWrite, "private">): MemorySensitivity =>
  write.private ? "private" : "internal";

/** For entries saved before `mind` existed. */
export const mindOf = (memory: MemoryRecord): MemoryMindTraits =>
  memory.mind ?? { part: memory.kind === MIND_KINDS.how ? "how" : "notes" };

const failed = (state: MemoryOperationError["state"]): MemoryError => new MemoryError({ state });

const fromStore = <A, R>(
  operation: string,
  effect: Effect.Effect<A, MemoryStore.MemoryStoreError, R>,
): Effect.Effect<A, MemoryError, R> =>
  Effect.catchTags(effect, {
    MemoryStoreError: (cause) =>
      Effect.logWarning("Logos memory store failure", { operation, cause }).pipe(
        Effect.andThen(Effect.fail(failed("store-error"))),
      ),
  });

const readableRecord = (
  record: {
    readonly scope: MemoryScope;
    readonly kind: MemoryRecord["kind"];
    readonly sensitivity?: MemorySensitivity | undefined;
    readonly mind?: MemoryMindTraits | undefined;
  },
  caller: MemoryCaller,
): boolean => {
  if (caller.owner) return true;
  if (!memoryScopeHeld(caller, record.scope)) return false;
  if (record.scope.kind !== "bot") return record.sensitivity !== "private";
  return caller.withPerson === true || isWorkMind(record, caller.projectId);
};

/** An agent may not rewrite the owner's words, a lead's rule, or a limit. */
const writableRecord = (record: MemoryRecord, caller: MemoryCaller): boolean =>
  caller.owner ||
  (record.sensitivity !== "private" &&
    record.author === "agent" &&
    !["how", "skill"].includes(mindOf(record).part) &&
    record.mind?.limit === undefined &&
    caller.profileId !== undefined &&
    record.scope.kind === "bot" &&
    record.scope.profileId === caller.profileId);

export class LogosMemoryService extends Context.Service<
  LogosMemoryService,
  {
    /** Stages a write. Never lands in recall; `source` records who asked. */
    readonly propose: (
      input: MemoryProposeInput,
      caller: MemoryWriteContext,
      source?: MemoryProposalSource,
    ) => Effect.Effect<MemoryProposal, MemoryError>;
    /** Owner-only review of one pending proposal. Accept commits the record atomically. */
    readonly review: (
      input: MemoryReviewInput,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryReviewResult, MemoryError>;
    /** The owner's own write: proposed and accepted in one call, with the same evidence rules. */
    readonly remember: (
      input: MemoryRememberInput,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryRecord, MemoryError>;
    readonly proposals: (
      input: MemoryProposalsInput,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryProposalsResult, MemoryError>;
    readonly search: (
      input: MemorySearchInput,
      caller: MemoryWriteContext,
    ) => Effect.Effect<MemorySearchResult, MemoryError>;
    readonly get: (
      memoryId: MemoryId,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryRecord, MemoryError>;
    /** Appends an immutable next revision; the prior text stays in history. */
    readonly correct: (
      input: MemoryCorrectInput,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryRecord, MemoryError>;
    /**
     * Deletes the record, its history and its quotes. Only the ids of the messages behind it are
     * kept.
     */
    readonly forget: (
      input: MemoryForgetInput,
      caller: MemoryCaller,
    ) => Effect.Effect<void, MemoryError>;
    readonly history: (
      memoryId: MemoryId,
      caller: MemoryCaller,
    ) => Effect.Effect<MemoryHistoryResult, MemoryError>;
    /** Bounded, scoped recall block for a turn. A failure yields no block, never a failed turn. */
    readonly recall: (input: MemoryRecallInput) => Effect.Effect<MemoryRecallPack>;
    /**
     * Oldest first. `moments` keeps only that many of the latest moments. `over` lists retired
     * entries instead. Skills are left out, or are all there is with `skills`.
     */
    readonly minds: (
      profileIds: ReadonlyArray<AgentProfileId>,
      options?: {
        readonly moments?: number | undefined;
        readonly offset?: number | undefined;
        readonly over?: boolean;
        readonly skills?: boolean;
      },
    ) => Effect.Effect<ReadonlyArray<MemoryRecord>, MemoryError>;
    /** Saves without a review. The caller has checked who said it. */
    readonly keep: (
      profileId: AgentProfileId,
      write: MindWrite,
    ) => Effect.Effect<MemoryRecord, MemoryError>;
    /** None when the entry changed or was deleted since it was read. */
    readonly rewrite: (
      entry: Pick<MemoryRecord, "id" | "revision">,
      write: MindWrite,
    ) => Effect.Effect<Option.Option<MemoryRecord>, MemoryError>;
    readonly retire: (
      entry: Pick<MemoryRecord, "id" | "revision" | "scope">,
    ) => Effect.Effect<boolean, MemoryError>;
    /** One entry, or everything the bot keeps. */
    readonly erase: (
      profileId: AgentProfileId,
      memoryId?: MemoryId,
    ) => Effect.Effect<void, MemoryError>;
    readonly eraseRetired: (before: DateTime.Utc) => Effect.Effect<void, MemoryError>;
    /** Which of these messages may not teach this bot again. */
    readonly forgotten: (
      profileId: AgentProfileId,
      messages: ReadonlyArray<MemoryStore.ForgettableMessage>,
    ) => Effect.Effect<ReadonlySet<string>, MemoryError>;
    readonly existing: (
      memoryIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlySet<string>, MemoryError>;
    readonly shownIn: (
      memoryIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<MemoryStore.ShownIn>>, MemoryError>;
    readonly markShown: (input: {
      readonly profileId: AgentProfileId;
      readonly memoryIds: ReadonlyArray<MemoryId>;
      readonly threadId: ThreadId;
      readonly turnId: string;
    }) => Effect.Effect<void, MemoryError>;
    readonly subscribeChanges: Effect.Effect<PubSub.Subscription<MemoryScope>, never, Scope.Scope>;
    /** Conservative extraction of one settled turn into pending proposals. */
    readonly proposeFromTurn: (
      input: MemoryExtractionInput,
    ) => Effect.Effect<ReadonlyArray<MemoryProposal>, MemoryError>;
  }
>()("t3/logos/LogosMemoryService") {}

const make = Effect.gen(function* () {
  const store = yield* MemoryStore.MemoryStore;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<MemoryScope>();
  const newId = Effect.fn("LogosMemory.newId")(function* (prefix: string) {
    return `${prefix}:${yield* random.uuidV4()}`;
  });

  const propose: LogosMemoryService["Service"]["propose"] = Effect.fn("LogosMemory.propose")(
    function* (input, caller, source = "agent") {
      const scope = input.scope ?? resolveMemoryScopes(caller)[0];
      if (!memoryScopeHeld(caller, scope)) return yield* failed("scope-denied");
      if (input.evidence.length === 0) return yield* failed("evidence-required");
      const now = yield* DateTime.now;
      const proposal: MemoryProposal = {
        id: (yield* newId("memory-proposal")) as MemoryProposalId,
        scope,
        kind: input.kind,
        text: input.text,
        evidence: input.evidence,
        confidence: input.confidence,
        importance: input.importance,
        status: "pending",
        source,
        ...(caller.threadId === undefined ? {} : { threadId: caller.threadId }),
        ...(caller.turnId === undefined ? {} : { turnId: caller.turnId }),
        createdAt: now,
      };
      return yield* fromStore(
        "insertProposal",
        store.insertProposal(proposal, {
          ...(caller.threadId === undefined ? {} : { threadId: caller.threadId }),
          ...(caller.turnId === undefined ? {} : { turnId: caller.turnId }),
        }),
      );
    },
  );

  const review: LogosMemoryService["Service"]["review"] = Effect.fn("LogosMemory.review")(
    function* (input, caller) {
      if (!caller.owner) return yield* failed("owner-required");
      const proposal = yield* fromStore("getProposal", store.getProposal(input.proposalId));
      if (proposal._tag === "None") return yield* failed("not-found");
      const pending = proposal.value;
      if (pending.status !== "pending") return yield* failed("invalid-request");
      const now = yield* DateTime.now;
      if (input.decision === "reject") {
        const rejected = yield* fromStore(
          "rejectProposal",
          store.rejectProposal({
            proposalId: input.proposalId,
            reviewedAt: now,
            reviewedBy: input.actor,
            reason: input.reason,
          }),
        );
        if (rejected._tag === "None") return yield* failed("invalid-request");
        return { proposal: rejected.value };
      }
      const memory: MemoryRecord = {
        id: (yield* newId("memory")) as MemoryId,
        scope: pending.scope,
        kind: pending.kind,
        text: pending.text,
        status: "active",
        sensitivity: "internal",
        confidence: pending.confidence,
        importance: pending.importance,
        revision: 1,
        author: pending.source === "agent" ? "agent" : "owner",
        extractor: `proposal:${pending.source}`,
        evidence: pending.evidence,
        createdAt: now,
        updatedAt: now,
      };
      const accepted = yield* fromStore(
        "acceptProposal",
        store.acceptProposal({
          proposalId: input.proposalId,
          memory,
          revision: {
            memoryId: memory.id,
            revision: 1,
            text: memory.text,
            actor: input.actor,
            ...(input.reason === undefined ? {} : { reason: input.reason }),
            evidence: memory.evidence,
            createdAt: now,
          },
          reviewedAt: now,
          reviewedBy: input.actor,
        }),
      );
      if (accepted._tag === "None") return yield* failed("invalid-request");
      yield* PubSub.publish(changes, memory.scope);
      const reviewed = yield* fromStore("getProposal", store.getProposal(input.proposalId));
      if (reviewed._tag === "None") return yield* failed("not-found");
      return { proposal: reviewed.value, memory: accepted.value };
    },
  );

  const remember: LogosMemoryService["Service"]["remember"] = Effect.fn("LogosMemory.remember")(
    function* (input, caller) {
      if (!caller.owner) return yield* failed("owner-required");
      const proposal = yield* propose(
        { ...input, confidence: 1, importance: 0.7 },
        caller,
        "owner",
      );
      const { memory } = yield* review(
        { proposalId: proposal.id, decision: "accept", actor: "owner" },
        caller,
      );
      return memory ?? (yield* failed("store-error"));
    },
  );

  const proposals: LogosMemoryService["Service"]["proposals"] = Effect.fn("LogosMemory.proposals")(
    function* (input, caller) {
      if (!caller.owner) return yield* failed("owner-required");
      const rows = yield* fromStore(
        "listProposals",
        store.listProposals({ status: input.status, limit: input.limit }),
      );
      return { proposals: rows };
    },
  );

  /** Forget looks here for the chats that were given an entry. */
  const noteGiven = Effect.fn("LogosMemory.noteGiven")(function* (
    { threadId, turnId }: Pick<MemoryWriteContext, "threadId" | "turnId">,
    memoryIds: ReadonlyArray<string>,
    at: DateTime.Utc,
  ) {
    if (threadId === undefined || turnId === undefined) return;
    yield* store
      .recordUsage({ memoryIds, threadId, turnId, at })
      .pipe(Effect.catchTags({ MemoryStoreError: () => Effect.void }));
  });

  const search: LogosMemoryService["Service"]["search"] = Effect.fn("LogosMemory.search")(
    function* (input, caller) {
      if (input.scope !== undefined && !memoryScopeHeld(caller, input.scope)) {
        return yield* failed("scope-denied");
      }
      const scopes = input.scope === undefined ? resolveMemoryScopes(caller) : [input.scope];
      const candidates = yield* fromStore(
        "searchCandidates",
        store.searchCandidates(scopes, input.query),
      );
      const now = yield* DateTime.now;
      const ranked = rankMemoryCandidates(
        input.query,
        candidates.filter((candidate) => readableRecord(candidate, caller)),
        DateTime.formatIso(now),
      );
      const limited = ranked.slice(0, input.limit);
      const records = yield* fromStore(
        "getRecord",
        store.getRecords(limited.map((hit) => hit.candidate.id)),
      );
      const hits = limited.flatMap((hit) => {
        const record = records.get(hit.candidate.id);
        if (record?.status !== "active" || !readableRecord(record, caller)) return [];
        return [{ record, score: hit.score, matchedTerms: [...hit.matchedTerms] }];
      });
      yield* noteGiven(
        caller,
        hits.map(({ record }) => record.id),
        now,
      );
      return { hits, truncated: ranked.length > input.limit };
    },
  );

  const get: LogosMemoryService["Service"]["get"] = Effect.fn("LogosMemory.get")(
    function* (memoryId, caller) {
      const record = yield* fromStore("getRecord", store.getRecord(memoryId));
      if (record._tag === "None") return yield* failed("not-found");
      if (!readableRecord(record.value, caller)) return yield* failed("scope-denied");
      return record.value;
    },
  );

  const correct: LogosMemoryService["Service"]["correct"] = Effect.fn("LogosMemory.correct")(
    function* (input, caller) {
      const current = yield* fromStore("getRecord", store.getRecord(input.memoryId));
      if (current._tag === "None") return yield* failed("not-found");
      const record = current.value;
      if (!writableRecord(record, caller)) return yield* failed("scope-denied");
      const now = yield* DateTime.now;
      const corrected = yield* fromStore(
        "correctRecord",
        store.correctRecord({
          memoryId: input.memoryId,
          text: input.text,
          author: caller.owner ? "owner" : "agent",
          actor: input.actor,
          reason: input.reason,
          evidence: input.evidence ?? record.evidence,
          at: now,
          expectedRevision: record.revision,
        }),
      );
      if (corrected._tag === "Some") {
        yield* PubSub.publish(changes, corrected.value.scope);
        return corrected.value;
      }
      const reread = yield* fromStore("getRecord", store.getRecord(input.memoryId));
      return yield* failed(reread._tag === "None" ? "not-found" : "invalid-request");
    },
  );

  const forget: LogosMemoryService["Service"]["forget"] = Effect.fn("LogosMemory.forget")(
    function* (input, caller) {
      const current = yield* fromStore("getRecord", store.getRecord(input.memoryId));
      // Forgetting twice is not an error.
      if (current._tag === "None") return;
      const record = current.value;
      if (!writableRecord(record, caller)) return yield* failed("scope-denied");
      const now = yield* DateTime.now;
      yield* fromStore("erase", store.eraseRecords({ memoryIds: [record.id], at: now }));
      yield* PubSub.publish(changes, record.scope);
    },
  );

  const minds: LogosMemoryService["Service"]["minds"] = (profileIds, options) =>
    fromStore(
      "minds",
      store.listMinds({
        profileIds,
        status: options?.over ? "superseded" : "active",
        moments: options?.moments,
        offset: options?.offset,
        skills: options?.skills === true,
      }),
    );

  const keep: LogosMemoryService["Service"]["keep"] = Effect.fn("LogosMemory.keep")(
    function* (profileId, write) {
      const now = yield* DateTime.now;
      const memory: MemoryRecord = {
        id: (yield* newId("memory")) as MemoryId,
        scope: { kind: "bot", profileId },
        kind: MIND_KINDS[write.mind.part],
        text: write.text,
        status: "active",
        sensitivity: sensitivityOf(write),
        confidence: 1,
        importance: write.mind.limit === undefined ? 0.7 : 1,
        revision: 1,
        author: write.author,
        extractor: write.actor,
        mind: write.mind,
        evidence: write.evidence,
        createdAt: now,
        updatedAt: now,
      };
      const revision = {
        memoryId: memory.id,
        revision: 1,
        text: memory.text,
        actor: write.actor,
        evidence: memory.evidence,
        createdAt: now,
      };
      yield* fromStore("insertRecord", store.insertRecord({ memory, revision }));
      yield* PubSub.publish(changes, memory.scope);
      return memory;
    },
  );

  const rewrite: LogosMemoryService["Service"]["rewrite"] = Effect.fn("LogosMemory.rewrite")(
    function* (entry, write) {
      const rewritten = yield* fromStore(
        "correctRecord",
        store.correctRecord({
          memoryId: entry.id,
          expectedRevision: entry.revision,
          text: write.text,
          mind: write.mind,
          sensitivity: sensitivityOf(write),
          author: write.author,
          actor: write.actor,
          reason: undefined,
          evidence: write.evidence,
          at: yield* DateTime.now,
        }),
      );
      if (rewritten._tag === "Some") yield* PubSub.publish(changes, rewritten.value.scope);
      return rewritten;
    },
  );

  const retire: LogosMemoryService["Service"]["retire"] = Effect.fn("LogosMemory.retire")(
    function* (entry) {
      const retired = yield* fromStore(
        "retireRecord",
        store.retireRecord({
          memoryId: entry.id,
          expectedRevision: entry.revision,
          at: yield* DateTime.now,
        }),
      );
      if (retired) yield* PubSub.publish(changes, entry.scope);
      return retired;
    },
  );

  const erase: LogosMemoryService["Service"]["erase"] = Effect.fn("LogosMemory.erase")(
    function* (profileId, memoryId) {
      const at = yield* DateTime.now;
      yield* fromStore(
        "erase",
        memoryId === undefined
          ? store.eraseMind({ profileId, at })
          : store.eraseRecords({ memoryIds: [memoryId], at }),
      );
      yield* PubSub.publish(changes, { kind: "bot", profileId } as const);
    },
  );

  const eraseRetired: LogosMemoryService["Service"]["eraseRetired"] = (before) =>
    fromStore("erase", store.eraseRetired(before));

  const markShown: LogosMemoryService["Service"]["markShown"] = Effect.fn("LogosMemory.markShown")(
    function* ({ profileId, ...usage }) {
      if (usage.memoryIds.length === 0) return;
      const at = yield* DateTime.now;
      yield* fromStore("usage", store.recordUsage({ ...usage, at, shown: true }));
      yield* PubSub.publish(changes, { kind: "bot", profileId } as const);
    },
  );

  const forgotten: LogosMemoryService["Service"]["forgotten"] = Effect.fn("LogosMemory.forgotten")(
    function* (profileId, messages) {
      const scope = { kind: "bot", profileId } as const;
      return yield* fromStore("forgotten", store.forgottenMessages({ scope, messages }));
    },
  );

  const existing: LogosMemoryService["Service"]["existing"] = Effect.fn("LogosMemory.existing")(
    function* (memoryIds) {
      return new Set((yield* fromStore("getRecords", store.getRecords(memoryIds))).keys());
    },
  );

  const shownIn: LogosMemoryService["Service"]["shownIn"] = Effect.fn("LogosMemory.shownIn")(
    function* (memoryIds) {
      return yield* fromStore("shownIn", store.shownIn(memoryIds));
    },
  );

  const history: LogosMemoryService["Service"]["history"] = Effect.fn("LogosMemory.history")(
    function* (memoryId, caller) {
      const record = yield* fromStore("getRecord", store.getRecord(memoryId));
      if (record._tag === "None") return yield* failed("not-found");
      if (!readableRecord(record.value, caller)) return yield* failed("scope-denied");
      const revisions = yield* fromStore("history", store.history(memoryId));
      return { memoryId, revisions };
    },
  );

  const recall: LogosMemoryService["Service"]["recall"] = Effect.fn("LogosMemory.recall")(
    function* (input) {
      const query = input.query.trim();
      if (query.length === 0) return { text: "", memoryIds: [], omitted: 0, bytes: 0 };
      const caller: MemoryCaller = {
        owner: false,
        projectId: input.projectId,
        profileId: input.profileId,
        withPerson: input.withPerson,
      };
      const known = new Set(input.known);
      const stored = yield* store
        .searchCandidates(resolveMemoryScopes(caller), query)
        .pipe(Effect.catchTags({ MemoryStoreError: () => Effect.succeed([]) }));
      // Skips entries that are already in the bot's prompt, and private ones.
      const candidates = stored.filter(
        (candidate) =>
          readableRecord(candidate, caller) &&
          candidate.sensitivity !== "private" &&
          !known.has(candidate.id) &&
          (candidate.scope.kind !== "bot" || candidate.kind !== MIND_KINDS.how),
      );
      if (candidates.length === 0) return { text: "", memoryIds: [], omitted: 0, bytes: 0 };
      const now = yield* DateTime.now;
      const ranked = rankMemoryCandidates(query, candidates, DateTime.formatIso(now));
      const pack = packMemoryRecall(ranked.slice(0, input.limit ?? 8));
      yield* noteGiven(input, pack.memoryIds, now);
      return pack;
    },
  );

  const proposeFromTurn: LogosMemoryService["Service"]["proposeFromTurn"] = Effect.fn(
    "LogosMemory.proposeFromTurn",
  )(function* (input) {
    const extracted = extractMemoryCandidates(input);
    const forgotten = yield* Effect.forEach(extracted, ({ scope, evidence }) =>
      fromStore("forgottenMessages", store.forgottenMessages({ scope, messages: evidence })),
    );
    return yield* Effect.forEach(
      extracted.filter((_, index) => forgotten[index]?.size === 0),
      (candidate) =>
        propose(
          {
            kind: candidate.kind,
            text: candidate.text,
            scope: candidate.scope,
            evidence: candidate.evidence,
            confidence: candidate.confidence,
            importance: candidate.importance,
          },
          {
            owner: false,
            projectId: input.projectId,
            threadId: input.threadId,
            turnId: input.turnId,
          },
          "extraction",
        ),
      { concurrency: 1 },
    );
  });

  return LogosMemoryService.of({
    propose,
    review,
    remember,
    proposals,
    search,
    get,
    correct,
    forget,
    history,
    recall,
    minds,
    keep,
    rewrite,
    retire,
    erase,
    eraseRetired,
    forgotten,
    existing,
    shownIn,
    markShown,
    subscribeChanges: PubSub.subscribe(changes),
    proposeFromTurn,
  });
});

export const layer = Layer.effect(LogosMemoryService, make);
