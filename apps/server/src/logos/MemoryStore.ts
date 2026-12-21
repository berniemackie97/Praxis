import {
  AgentProfileId,
  MemoryEvidence,
  type MemoryKind,
  type MemoryProposal,
  type MemoryProposalStatus,
  type MemoryRecord,
  type MemoryRevision,
  type MemoryScope,
  type MemorySensitivity,
  type MemoryStatus,
  ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import type { MemoryRetrievalCandidate } from "./MemoryRetrieval.ts";

/**
 * SQLite persistence for Logos memory. Writes that must be all-or-nothing (a record with its
 * revision and evidence; a review with its record) are one transaction here, never two service
 * calls. Recall filters revoked and superseded rows in the scope query, so a tombstone is out of
 * the same read that would have shown it.
 */

const MemoryOperation = Schema.Literals([
  "propose",
  "list-proposals",
  "review",
  "insert-record",
  "get-record",
  "search",
  "correct",
  "revoke",
  "history",
  "usage",
]);
export type MemoryStoreOperation = typeof MemoryOperation.Type;

export class MemoryStoreError extends Schema.TaggedError<MemoryStoreError>()("MemoryStoreError", {
  operation: MemoryOperation,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Memory store failed during ${this.operation}.`;
  }
}

const at =
  (operation: MemoryStoreOperation) =>
  <A, R>(effect: Effect.Effect<A, SqlError.SqlError, R>): Effect.Effect<A, MemoryStoreError, R> =>
    Effect.mapError(effect, (cause) => new MemoryStoreError({ operation, cause }));

interface ProposalRow {
  readonly proposal_id: string;
  readonly thread_id: string | null;
  readonly turn_id: string | null;
  readonly scope_kind: string;
  readonly scope_ref: string;
  readonly kind: string;
  readonly text: string;
  readonly evidence_json: string;
  readonly confidence: number;
  readonly importance: number;
  readonly status: string;
  readonly source: string;
  readonly created_at: string;
  readonly reviewed_at: string | null;
  readonly reviewed_by: string | null;
  readonly review_reason: string | null;
  readonly memory_id: string | null;
}

interface RecordRow {
  readonly memory_id: string;
  readonly scope_kind: string;
  readonly scope_ref: string;
  readonly kind: string;
  readonly text: string;
  readonly status: string;
  readonly sensitivity: string;
  readonly confidence: number;
  readonly importance: number;
  readonly revision: number;
  readonly superseded_by: string | null;
  readonly revoked_at: string | null;
  readonly revoked_reason: string | null;
  readonly extractor: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface EvidenceRow {
  readonly revision: number;
  readonly kind: string;
  readonly ref: string;
  readonly quote: string | null;
}

interface RevisionRow {
  readonly revision: number;
  readonly text: string;
  readonly actor: string;
  readonly reason: string | null;
  readonly created_at: string;
}

const EvidenceJsonString = Schema.fromJsonString(Schema.Array(MemoryEvidence));
const encodeEvidenceJson = Schema.encodeSync(EvidenceJsonString);
const decodeEvidenceJson = Schema.decodeUnknownSync(EvidenceJsonString);

const iso = (value: DateTime.Utc): string => DateTime.formatIso(value);
const time = (value: string): DateTime.Utc => DateTime.makeUnsafe(value);

/** The two columns a scope is indexed by. Personal memory belongs to the one owner. */
const memoryScopeColumns = (
  scope: MemoryScope,
): { readonly kind: MemoryScope["kind"]; readonly ref: string } => {
  switch (scope.kind) {
    case "personal":
      return { kind: "personal", ref: "owner" };
    case "project":
      return { kind: "project", ref: scope.projectId };
    case "bot":
      return { kind: "bot", ref: scope.profileId };
  }
};

const scopeFromColumns = (kind: string, ref: string): MemoryScope =>
  kind === "project"
    ? { kind: "project", projectId: ProjectId.make(ref) }
    : kind === "bot"
      ? { kind: "bot", profileId: AgentProfileId.make(ref) }
      : { kind: "personal" };

const proposalOf = (row: ProposalRow): MemoryProposal => ({
  id: row.proposal_id as MemoryProposal["id"],
  scope: scopeFromColumns(row.scope_kind, row.scope_ref),
  kind: row.kind as MemoryKind,
  text: row.text as MemoryProposal["text"],
  evidence: decodeEvidenceJson(row.evidence_json),
  confidence: row.confidence,
  importance: row.importance,
  status: row.status as MemoryProposalStatus,
  source: row.source as MemoryProposal["source"],
  ...(row.thread_id === null
    ? {}
    : { threadId: row.thread_id as NonNullable<MemoryProposal["threadId"]> }),
  ...(row.turn_id === null ? {} : { turnId: row.turn_id }),
  createdAt: time(row.created_at),
  ...(row.reviewed_at === null ? {} : { reviewedAt: time(row.reviewed_at) }),
  ...(row.reviewed_by === null ? {} : { reviewedBy: row.reviewed_by }),
  ...(row.review_reason === null ? {} : { reviewReason: row.review_reason }),
  ...(row.memory_id === null
    ? {}
    : { memoryId: row.memory_id as NonNullable<MemoryProposal["memoryId"]> }),
});

const evidenceOf = (rows: ReadonlyArray<EvidenceRow>): ReadonlyArray<MemoryEvidence> =>
  rows.map((row) => ({
    kind: row.kind as MemoryEvidence["kind"],
    ref: row.ref,
    ...(row.quote === null ? {} : { quote: row.quote }),
  }));

const recordOf = (row: RecordRow, evidence: ReadonlyArray<EvidenceRow>): MemoryRecord => ({
  id: row.memory_id as MemoryRecord["id"],
  scope: scopeFromColumns(row.scope_kind, row.scope_ref),
  kind: row.kind as MemoryKind,
  text: row.text as MemoryRecord["text"],
  status: row.status as MemoryStatus,
  sensitivity: row.sensitivity as MemorySensitivity,
  confidence: row.confidence,
  importance: row.importance,
  revision: row.revision,
  ...(row.superseded_by === null
    ? {}
    : { supersededBy: row.superseded_by as NonNullable<MemoryRecord["supersededBy"]> }),
  ...(row.revoked_at === null ? {} : { revokedAt: time(row.revoked_at) }),
  ...(row.revoked_reason === null ? {} : { revokedReason: row.revoked_reason }),
  ...(row.extractor === null ? {} : { extractor: row.extractor }),
  evidence: evidenceOf(evidence),
  createdAt: time(row.created_at),
  updatedAt: time(row.updated_at),
});

const candidateOf = (row: RecordRow): MemoryRetrievalCandidate => ({
  id: row.memory_id,
  text: row.text,
  kind: row.kind,
  scope: scopeFromColumns(row.scope_kind, row.scope_ref),
  importance: row.importance,
  updatedAt: row.updated_at,
});

export class MemoryStore extends Context.Service<
  MemoryStore,
  {
    /** Idempotent: an existing proposal for the same turn and text comes back instead of a copy. */
    readonly insertProposal: (
      proposal: MemoryProposal,
      origin?: { readonly threadId?: string; readonly turnId?: string },
    ) => Effect.Effect<MemoryProposal, MemoryStoreError>;
    readonly getProposal: (
      proposalId: string,
    ) => Effect.Effect<Option.Option<MemoryProposal>, MemoryStoreError>;
    readonly listProposals: (input: {
      readonly status?: MemoryProposalStatus | undefined;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<MemoryProposal>, MemoryStoreError>;
    /** One transaction: mark the pending proposal accepted and insert its record, revision and evidence. */
    readonly acceptProposal: (input: {
      readonly proposalId: string;
      readonly memory: MemoryRecord;
      readonly revision: MemoryRevision;
      readonly reviewedAt: DateTime.Utc;
      readonly reviewedBy: string;
    }) => Effect.Effect<Option.Option<MemoryRecord>, MemoryStoreError>;
    readonly rejectProposal: (input: {
      readonly proposalId: string;
      readonly reviewedAt: DateTime.Utc;
      readonly reviewedBy: string;
      readonly reason: string | undefined;
    }) => Effect.Effect<Option.Option<MemoryProposal>, MemoryStoreError>;
    readonly insertRecord: (input: {
      readonly memory: MemoryRecord;
      readonly revision: MemoryRevision;
    }) => Effect.Effect<void, MemoryStoreError>;
    readonly getRecord: (
      memoryId: string,
    ) => Effect.Effect<Option.Option<MemoryRecord>, MemoryStoreError>;
    readonly getRecords: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, MemoryRecord>, MemoryStoreError>;
    /** Active records in the given scopes, newest first; scoring and packing happen above. */
    readonly searchCandidates: (
      scopes: ReadonlyArray<MemoryScope>,
      owner?: boolean,
    ) => Effect.Effect<ReadonlyArray<MemoryRetrievalCandidate>, MemoryStoreError>;
    /** Appends the next revision; None when the record is missing, revoked, or already moved on. */
    readonly correctRecord: (input: {
      readonly memoryId: string;
      readonly text: string;
      readonly actor: string;
      readonly reason: string | undefined;
      readonly evidence: ReadonlyArray<MemoryEvidence> | undefined;
      readonly at: DateTime.Utc;
      readonly expectedRevision: number;
    }) => Effect.Effect<Option.Option<MemoryRecord>, MemoryStoreError>;
    /** Tombstone: status revoked plus reason, never a delete. None when missing or already revoked. */
    readonly revokeRecord: (input: {
      readonly memoryId: string;
      readonly reason: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<Option.Option<MemoryRecord>, MemoryStoreError>;
    readonly history: (
      memoryId: string,
    ) => Effect.Effect<ReadonlyArray<MemoryRevision>, MemoryStoreError>;
    readonly recordUsage: (input: {
      readonly memoryIds: ReadonlyArray<string>;
      readonly threadId: string;
      readonly turnId: string;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void, MemoryStoreError>;
  }
>()("t3/logos/MemoryStore") {}

const readEvidence = (sql: SqlClient.SqlClient, memoryId: string, revision: number) =>
  sql<EvidenceRow>`
    SELECT revision, kind, ref, quote FROM logos_memory_evidence
    WHERE memory_id = ${memoryId} AND revision = ${revision}
    ORDER BY kind, ref
  `;

const readRecordRow = (sql: SqlClient.SqlClient, memoryId: string) =>
  sql<RecordRow>`
    SELECT * FROM logos_memory_records WHERE memory_id = ${memoryId}
  `;

const insertEvidenceRows = (
  sql: SqlClient.SqlClient,
  memoryId: string,
  revision: number,
  evidence: ReadonlyArray<MemoryEvidence>,
  createdAt: string,
) =>
  Effect.forEach(
    evidence,
    (entry) => sql`
      INSERT OR IGNORE INTO logos_memory_evidence (memory_id, revision, kind, ref, quote, created_at)
      VALUES (${memoryId}, ${revision}, ${entry.kind}, ${entry.ref}, ${entry.quote ?? null}, ${createdAt})
    `,
    { discard: true },
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readRecords = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
    const records = new Map<string, MemoryRecord>();
    if (!ids.length) return records;
    const rows = yield* sql<
      RecordRow & { evidence_kind: string; ref: string; quote: string | null }
    >`
      SELECT r.*, e.kind AS evidence_kind, e.ref, e.quote
      FROM logos_memory_records r JOIN logos_memory_evidence e
        ON e.memory_id = r.memory_id AND e.revision = r.revision
      WHERE r.memory_id IN ${sql.in(ids)}
      ORDER BY r.memory_id, e.kind, e.ref
    `;
    for (const [id, group] of Map.groupBy(rows, (row) => row.memory_id)) {
      records.set(
        id,
        recordOf(
          group[0]!,
          group.map(({ revision, evidence_kind, ref, quote }) => ({
            revision,
            kind: evidence_kind,
            ref,
            quote,
          })),
        ),
      );
    }
    return records;
  });

  const readRecord = (id: string) =>
    readRecords([id]).pipe(Effect.map((records) => Option.fromNullishOr(records.get(id))));

  const insertRecordRows = Effect.fn("MemoryStore.insertRecordRows")(function* (
    memory: MemoryRecord,
    revision: MemoryRevision,
  ) {
    const { kind: scopeKind, ref: scopeRef } = memoryScopeColumns(memory.scope);
    yield* sql`
        INSERT INTO logos_memory_records (
          memory_id, scope_kind, scope_ref, kind, text, status, sensitivity, confidence,
          importance, revision, superseded_by, revoked_at, revoked_reason, extractor,
          created_at, updated_at
        ) VALUES (
          ${memory.id}, ${scopeKind}, ${scopeRef}, ${memory.kind}, ${memory.text},
          ${memory.status}, ${memory.sensitivity}, ${memory.confidence}, ${memory.importance},
          ${memory.revision}, ${memory.supersededBy ?? null},
          ${memory.revokedAt === undefined ? null : iso(memory.revokedAt)},
          ${memory.revokedReason ?? null}, ${memory.extractor ?? null},
          ${iso(memory.createdAt)}, ${iso(memory.updatedAt)}
        )
      `;
    yield* sql`
        INSERT INTO logos_memory_revisions (memory_id, revision, text, actor, reason, created_at)
        VALUES (${memory.id}, ${revision.revision}, ${revision.text}, ${revision.actor},
                ${revision.reason ?? null}, ${iso(revision.createdAt)})
      `;
    yield* insertEvidenceRows(
      sql,
      memory.id,
      revision.revision,
      memory.evidence,
      iso(memory.createdAt),
    );
  });

  return MemoryStore.of({
    insertProposal: Effect.fn("MemoryStore.insertProposal")(function* (proposal, origin) {
      const { kind: scopeKind, ref: scopeRef } = memoryScopeColumns(proposal.scope);
      yield* sql`
        INSERT INTO logos_memory_proposals (
          proposal_id, thread_id, turn_id, scope_kind, scope_ref, kind, text, evidence_json,
          confidence, importance, status, source, created_at, reviewed_at, reviewed_by,
          review_reason, memory_id
        ) VALUES (
          ${proposal.id}, ${origin?.threadId ?? null}, ${origin?.turnId ?? null},
          ${scopeKind}, ${scopeRef}, ${proposal.kind}, ${proposal.text},
          ${encodeEvidenceJson(proposal.evidence)},
          ${proposal.confidence}, ${proposal.importance}, ${proposal.status}, ${proposal.source},
          ${iso(proposal.createdAt)}, ${proposal.reviewedAt === undefined ? null : iso(proposal.reviewedAt)},
          ${proposal.reviewedBy ?? null}, ${proposal.reviewReason ?? null}, ${proposal.memoryId ?? null}
        )
        ON CONFLICT DO NOTHING
      `.pipe(at("propose"));
      const byId = yield* sql<ProposalRow>`
        SELECT * FROM logos_memory_proposals WHERE proposal_id = ${proposal.id}
      `.pipe(at("propose"));
      if (byId[0] !== undefined) return proposalOf(byId[0]);
      if (origin?.threadId === undefined || origin.turnId === undefined) return proposal;
      // The turn key's unique index dropped the duplicate; return the row that holds it.
      const [existing] = yield* sql<ProposalRow>`
        SELECT * FROM logos_memory_proposals
        WHERE thread_id = ${origin.threadId} AND turn_id = ${origin.turnId}
          AND text = ${proposal.text}
      `.pipe(at("propose"));
      return existing === undefined ? proposal : proposalOf(existing);
    }),

    getProposal: Effect.fn("MemoryStore.getProposal")(function* (proposalId) {
      const rows = yield* sql<ProposalRow>`
        SELECT * FROM logos_memory_proposals WHERE proposal_id = ${proposalId}
      `.pipe(at("list-proposals"));
      return Option.map(Option.fromIterable(rows), proposalOf);
    }),

    listProposals: Effect.fn("MemoryStore.listProposals")(function* ({ status, limit }) {
      const rows = yield* (
        status === undefined
          ? sql<ProposalRow>`
              SELECT * FROM logos_memory_proposals ORDER BY created_at DESC, proposal_id LIMIT ${limit}
            `
          : sql<ProposalRow>`
              SELECT * FROM logos_memory_proposals WHERE status = ${status}
              ORDER BY created_at DESC, proposal_id LIMIT ${limit}
            `
      ).pipe(at("list-proposals"));
      return rows.map(proposalOf);
    }),

    acceptProposal: Effect.fn("MemoryStore.acceptProposal")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const claimed = yield* sql<{ readonly proposal_id: string }>`
              UPDATE logos_memory_proposals
              SET status = 'accepted', reviewed_at = ${iso(input.reviewedAt)},
                  reviewed_by = ${input.reviewedBy}, memory_id = ${input.memory.id}
              WHERE proposal_id = ${input.proposalId} AND status = 'pending'
              RETURNING proposal_id
            `;
            if (claimed.length === 0) return Option.none<MemoryRecord>();
            yield* insertRecordRows(input.memory, input.revision);
            return Option.some(input.memory);
          }),
        )
        .pipe(at("review"));
    }),

    rejectProposal: Effect.fn("MemoryStore.rejectProposal")(function* (input) {
      const rows = yield* sql<ProposalRow>`
        UPDATE logos_memory_proposals
        SET status = 'rejected', reviewed_at = ${iso(input.reviewedAt)},
            reviewed_by = ${input.reviewedBy}, review_reason = ${input.reason ?? null}
        WHERE proposal_id = ${input.proposalId} AND status = 'pending'
        RETURNING *
      `.pipe(at("review"));
      return Option.map(Option.fromIterable(rows), proposalOf);
    }),

    insertRecord: Effect.fn("MemoryStore.insertRecord")(function* (input) {
      yield* sql
        .withTransaction(insertRecordRows(input.memory, input.revision))
        .pipe(at("insert-record"));
    }),

    getRecord: Effect.fn("MemoryStore.getRecord")(function* (memoryId) {
      return yield* readRecord(memoryId).pipe(at("get-record"));
    }),

    getRecords: Effect.fn("MemoryStore.getRecords")(function* (ids) {
      return yield* readRecords(ids).pipe(at("get-record"));
    }),

    searchCandidates: Effect.fn("MemoryStore.searchCandidates")(function* (scopes, owner = false) {
      if (scopes.length === 0) return [];
      const scopeClause = sql.or(
        scopes.map((scope) => {
          const { kind, ref } = memoryScopeColumns(scope);
          return sql`(scope_kind = ${kind} AND scope_ref = ${ref})`;
        }),
      );
      const rows = yield* sql<RecordRow>`
        SELECT * FROM logos_memory_records
        WHERE status = 'active' AND (${owner ? 1 : 0} OR sensitivity <> 'private') AND ${scopeClause}
        ORDER BY updated_at DESC, memory_id
        LIMIT 500
      `.pipe(at("search"));
      return rows.map(candidateOf);
    }),

    correctRecord: Effect.fn("MemoryStore.correctRecord")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const rows = yield* readRecordRow(sql, input.memoryId);
            const row = rows[0];
            if (row === undefined || row.status === "revoked") return Option.none<MemoryRecord>();
            if (row.revision !== input.expectedRevision) return Option.none<MemoryRecord>();
            const next = row.revision + 1;
            yield* sql`
              UPDATE logos_memory_records
              SET text = ${input.text}, revision = ${next}, updated_at = ${iso(input.at)}
              WHERE memory_id = ${input.memoryId} AND status = 'active' AND revision = ${row.revision}
            `;
            yield* sql`
              INSERT INTO logos_memory_revisions (memory_id, revision, text, actor, reason, created_at)
              VALUES (${input.memoryId}, ${next}, ${input.text}, ${input.actor},
                      ${input.reason ?? null}, ${iso(input.at)})
            `;
            if (input.evidence !== undefined) {
              yield* insertEvidenceRows(sql, input.memoryId, next, input.evidence, iso(input.at));
            }
            const updated = yield* readRecord(input.memoryId);
            return updated;
          }),
        )
        .pipe(at("correct"));
    }),

    revokeRecord: Effect.fn("MemoryStore.revokeRecord")(function* (input) {
      const rows = yield* sql<RecordRow>`
        UPDATE logos_memory_records
        SET status = 'revoked', revoked_at = ${iso(input.at)}, revoked_reason = ${input.reason},
            updated_at = ${iso(input.at)}
        WHERE memory_id = ${input.memoryId} AND status = 'active'
        RETURNING *
      `.pipe(at("revoke"));
      const row = rows[0];
      if (row === undefined) return Option.none<MemoryRecord>();
      const evidence = yield* readEvidence(sql, input.memoryId, row.revision).pipe(at("revoke"));
      return Option.some(recordOf(row, evidence));
    }),

    history: Effect.fn("MemoryStore.history")(function* (memoryId) {
      const revisions = yield* sql<RevisionRow>`
        SELECT revision, text, actor, reason, created_at FROM logos_memory_revisions
        WHERE memory_id = ${memoryId} ORDER BY revision
      `.pipe(at("history"));
      const evidence = yield* sql<EvidenceRow>`
        SELECT revision, kind, ref, quote FROM logos_memory_evidence
        WHERE memory_id = ${memoryId} ORDER BY revision, kind, ref
      `.pipe(at("history"));
      const byRevision = new Map<number, Array<EvidenceRow>>();
      for (const row of evidence) {
        const list = byRevision.get(row.revision) ?? [];
        list.push(row);
        byRevision.set(row.revision, list);
      }
      return revisions.map((row): MemoryRevision => ({
        memoryId: memoryId as MemoryRevision["memoryId"],
        revision: row.revision,
        text: row.text as MemoryRevision["text"],
        actor: row.actor,
        ...(row.reason === null ? {} : { reason: row.reason }),
        evidence: evidenceOf(byRevision.get(row.revision) ?? []),
        createdAt: time(row.created_at),
      }));
    }),

    recordUsage: Effect.fn("MemoryStore.recordUsage")(function* (input) {
      yield* Effect.forEach(
        input.memoryIds,
        (memoryId, rank) => sql`
          INSERT OR IGNORE INTO logos_memory_usage (memory_id, thread_id, turn_id, rank, used_at)
          VALUES (${memoryId}, ${input.threadId}, ${input.turnId}, ${rank}, ${iso(input.at)})
        `,
        { discard: true },
      ).pipe(at("usage"));
    }),
  });
});

export const layer = Layer.effect(MemoryStore, make);
