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
  type MemoryId,
  memoryScopeAllowed,
  memoryScopeVisible,
  memoryScopeWritable,
  resolveMemoryReadScopes,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { extractMemoryCandidates, type MemoryExtractionInput } from "./MemoryExtraction.ts";
import {
  packMemoryRecall,
  rankMemoryCandidates,
  type MemoryRecallPack,
} from "./MemoryRetrieval.ts";
import * as MemoryStore from "./MemoryStore.ts";

/**
 * The one Logos memory authority. Every write is a proposal until a review accepts it; every
 * read is filtered by the caller's resolved scopes on the server, never by a client-supplied
 * filter alone. Recall is best-effort by design: a memory failure must never stop a turn.
 */

export interface MemoryWriteContext extends MemoryCaller {
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
}

export interface MemoryRecallInput {
  readonly query: string;
  readonly projectId?: MemoryCaller["projectId"];
  readonly profileId?: MemoryCaller["profileId"];
  readonly grantedProfileIds?: MemoryCaller["grantedProfileIds"];
  readonly threadId?: ThreadId | undefined;
  readonly turnId?: string | undefined;
  readonly limit?: number | undefined;
}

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

/** Read authorization for one record: scope containment plus the private-sensitivity ceiling. */
const readableRecord = (record: MemoryRecord, caller: MemoryCaller): boolean =>
  memoryScopeVisible(caller, record.scope) && (caller.owner || record.sensitivity !== "private");

const writableRecord = (record: MemoryRecord, caller: MemoryCaller): boolean =>
  caller.owner ||
  (record.sensitivity !== "private" &&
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
      caller: MemoryCaller,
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
    /** Tombstones the record; recall stops returning it immediately and history stays. */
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
    /** Conservative extraction of one settled turn into pending proposals. */
    readonly proposeFromTurn: (
      input: MemoryExtractionInput,
    ) => Effect.Effect<ReadonlyArray<MemoryProposal>, MemoryError>;
  }
>()("t3/logos/LogosMemoryService") {}

const make = Effect.gen(function* () {
  const store = yield* MemoryStore.MemoryStore;
  const random = yield* SecureRandom.SecureRandom;
  const newId = Effect.fn("LogosMemory.newId")(function* (prefix: string) {
    return `${prefix}:${yield* random.uuidV4()}`;
  });

  const propose: LogosMemoryService["Service"]["propose"] = Effect.fn("LogosMemory.propose")(
    function* (input, caller, source = "agent") {
      const scope = input.scope ?? { kind: "personal" };
      if (!memoryScopeWritable(caller, scope)) return yield* failed("scope-denied");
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

  const search: LogosMemoryService["Service"]["search"] = Effect.fn("LogosMemory.search")(
    function* (input, caller) {
      const resolved = resolveMemoryReadScopes(caller);
      let scopes = resolved;
      if (input.scope !== undefined) {
        if (!memoryScopeAllowed(resolved, input.scope) && !caller.owner) {
          return yield* failed("scope-denied");
        }
        scopes = [input.scope];
      }
      const candidates = yield* fromStore(
        "searchCandidates",
        store.searchCandidates(scopes, caller.owner),
      );
      const now = yield* DateTime.now;
      const ranked = rankMemoryCandidates(input.query, candidates, DateTime.formatIso(now));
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
      if (record.status === "revoked") return yield* failed("revoked");
      const now = yield* DateTime.now;
      const corrected = yield* fromStore(
        "correctRecord",
        store.correctRecord({
          memoryId: input.memoryId,
          text: input.text,
          actor: input.actor,
          reason: input.reason,
          evidence: input.evidence ?? record.evidence,
          at: now,
          expectedRevision: record.revision,
        }),
      );
      if (corrected._tag === "Some") return corrected.value;
      const reread = yield* fromStore("getRecord", store.getRecord(input.memoryId));
      if (reread._tag === "Some" && reread.value.status === "revoked") {
        return yield* failed("revoked");
      }
      return yield* failed("invalid-request");
    },
  );

  const forget: LogosMemoryService["Service"]["forget"] = Effect.fn("LogosMemory.forget")(
    function* (input, caller) {
      const current = yield* fromStore("getRecord", store.getRecord(input.memoryId));
      if (current._tag === "None") return yield* failed("not-found");
      const record = current.value;
      if (!writableRecord(record, caller)) return yield* failed("scope-denied");
      if (record.status === "revoked") return;
      const now = yield* DateTime.now;
      const revoked = yield* fromStore(
        "revokeRecord",
        store.revokeRecord({ memoryId: input.memoryId, reason: input.reason, at: now }),
      );
      if (revoked._tag === "None") {
        // A concurrent forget won; forgetting twice is the same state.
        const reread = yield* fromStore("getRecord", store.getRecord(input.memoryId));
        if (reread._tag === "Some" && reread.value.status === "revoked") return;
        return yield* failed("invalid-request");
      }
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
      const scopes = resolveMemoryReadScopes({
        owner: false,
        projectId: input.projectId,
        profileId: input.profileId,
        grantedProfileIds: input.grantedProfileIds,
      });
      const candidates = yield* store
        .searchCandidates(scopes)
        .pipe(Effect.catchTags({ MemoryStoreError: () => Effect.succeed([]) }));
      if (candidates.length === 0) return { text: "", memoryIds: [], omitted: 0, bytes: 0 };
      const now = yield* DateTime.now;
      const ranked = rankMemoryCandidates(query, candidates, DateTime.formatIso(now));
      const pack = packMemoryRecall(ranked.slice(0, input.limit ?? 8));
      if (pack.memoryIds.length > 0 && input.threadId !== undefined && input.turnId !== undefined) {
        yield* store
          .recordUsage({
            memoryIds: pack.memoryIds,
            threadId: input.threadId,
            turnId: input.turnId,
            at: now,
          })
          .pipe(Effect.catchTags({ MemoryStoreError: () => Effect.void }));
      }
      return pack;
    },
  );

  const proposeFromTurn: LogosMemoryService["Service"]["proposeFromTurn"] = Effect.fn(
    "LogosMemory.proposeFromTurn",
  )(function* (input) {
    const extracted = extractMemoryCandidates(input);
    return yield* Effect.forEach(
      extracted,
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
            profileId: input.profileId,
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
    proposeFromTurn,
  });
});

export const layer = Layer.effect(LogosMemoryService, make);
