import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import {
  MemoryEvidence,
  type MemoryAuthor,
  type MemoryKind,
  MemoryMindTraits,
  type MemoryProposal,
  type MemoryProposalStatus,
  type MemoryRecord,
  type MemoryRevision,
  type MemoryScope,
  type MemorySensitivity,
  type MemoryStatus,
} from "@t3tools/contracts/logosMemory";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import type { MemoryRetrievalCandidate } from "./MemoryRetrieval.ts";
import { memoryTerms } from "./memoryTerms.ts";

/**
 * SQLite persistence for Logos memory. Writes that must be all-or-nothing (a record with its
 * revision and evidence; a review with its record) are one transaction here, never two service
 * calls. Every write of a record's text also writes its words to the search index.
 */

const MemoryOperation = Schema.Literals([
  "propose",
  "list-proposals",
  "review",
  "insert-record",
  "get-record",
  "search",
  "correct",
  "retire",
  "erase",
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
  readonly author: string;
  readonly extractor: string | null;
  readonly mind_json: string | null;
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
const MindJsonString = Schema.fromJsonString(MemoryMindTraits);
const encodeMindJson = Schema.encodeSync(MindJsonString);
const decodeMindJson = Schema.decodeUnknownSync(MindJsonString);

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
  author: row.author as MemoryAuthor,
  ...(row.extractor === null ? {} : { extractor: row.extractor }),
  ...(row.mind_json === null ? {} : { mind: decodeMindJson(row.mind_json) }),
  evidence: evidenceOf(evidence),
  createdAt: time(row.created_at),
  updatedAt: time(row.updated_at),
});

const candidateOf = (row: RecordRow): MemoryRetrievalCandidate => ({
  id: row.memory_id,
  text: row.text,
  kind: row.kind as MemoryKind,
  scope: scopeFromColumns(row.scope_kind, row.scope_ref),
  importance: row.importance,
  updatedAt: row.updated_at,
  sensitivity: row.sensitivity as MemorySensitivity,
  ...(row.mind_json === null ? {} : { mind: decodeMindJson(row.mind_json) }),
});

export const MOMENT_KIND = "episodic.example" satisfies MemoryKind;
export const SKILL_KIND = "procedural.skill_ref" satisfies MemoryKind;
/** A pasted page would otherwise search for every word in it. */
const SEARCH_TERMS_MAX = 64;
/** The best matches come first, so the rest cannot win. */
const SEARCH_CANDIDATES_MAX = 400;
const SHOWN_IN_MAX = 20;

/** Stands for every message up to its time, after "Forget everything". */
const EVERY_MESSAGE = "*";

export interface ForgettableMessage {
  /** `threadId/messageId`. */
  readonly ref: string;
  readonly createdAt?: DateTime.Utc | undefined;
}

export interface ShownIn {
  readonly threadId: string;
  readonly turnId: string;
  readonly at: DateTime.Utc;
}

export interface MemoryRecordChange {
  readonly text: string;
  readonly author: MemoryAuthor;
  readonly actor: string;
  readonly reason: string | undefined;
  readonly evidence: ReadonlyArray<MemoryEvidence> | undefined;
  /** Unchanged when absent. */
  readonly mind?: MemoryMindTraits | undefined;
  readonly sensitivity?: MemorySensitivity | undefined;
}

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
    /** Best overlap first. */
    readonly searchCandidates: (
      scopes: ReadonlyArray<MemoryScope>,
      query: string,
    ) => Effect.Effect<ReadonlyArray<MemoryRetrievalCandidate>, MemoryStoreError>;
    /**
     * Oldest first, with evidence. `moments` limits moments to that many of the latest, plus those
     * a recent reply used.
     */
    readonly listMinds: (input: {
      readonly profileIds: ReadonlyArray<AgentProfileId>;
      readonly moments?: number | undefined;
      readonly offset?: number | undefined;
      /** Only the bot's skills. Otherwise they are left out. */
      readonly skills: boolean;
      readonly status: Exclude<MemoryStatus, "revoked">;
    }) => Effect.Effect<ReadonlyArray<MemoryRecord>, MemoryStoreError>;
    /** Appends the next revision; None when the record is gone, retired, or already moved on. */
    readonly correctRecord: (
      input: MemoryRecordChange & {
        readonly memoryId: string;
        readonly at: DateTime.Utc;
        readonly expectedRevision: number;
      },
    ) => Effect.Effect<Option.Option<MemoryRecord>, MemoryStoreError>;
    /** False when the record changed first. */
    readonly retireRecord: (input: {
      readonly memoryId: string;
      readonly at: DateTime.Utc;
      readonly expectedRevision: number;
    }) => Effect.Effect<boolean, MemoryStoreError>;
    readonly eraseRetired: (before: DateTime.Utc) => Effect.Effect<void, MemoryStoreError>;
    /**
     * Also deletes history, quotes, search words, usage and proposals, and records the message ids
     * so nothing learns from them again.
     */
    readonly eraseRecords: (input: {
      readonly memoryIds: ReadonlyArray<string>;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void, MemoryStoreError>;
    /** Messages up to `at` never teach it again. */
    readonly eraseMind: (input: {
      readonly profileId: AgentProfileId;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void, MemoryStoreError>;
    readonly forgottenMessages: (input: {
      readonly scope: MemoryScope;
      readonly messages: ReadonlyArray<ForgettableMessage>;
    }) => Effect.Effect<ReadonlySet<string>, MemoryStoreError>;
    readonly history: (
      memoryId: string,
    ) => Effect.Effect<ReadonlyArray<MemoryRevision>, MemoryStoreError>;
    readonly recordUsage: (input: {
      readonly memoryIds: ReadonlyArray<string>;
      readonly threadId: string;
      readonly turnId: string;
      readonly at: DateTime.Utc;
      /** The reply used these, instead of only being offered them. */
      readonly shown?: boolean;
    }) => Effect.Effect<void, MemoryStoreError>;
    readonly shownIn: (
      memoryIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<ShownIn>>, MemoryStoreError>;
  }
>()("t3/logos/MemoryStore") {}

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

const inScopes = (sql: SqlClient.SqlClient, scopes: ReadonlyArray<MemoryScope>) =>
  sql.or(
    scopes.map((scope) => {
      const { kind, ref } = memoryScopeColumns(scope);
      return sql`(scope_kind = ${kind} AND scope_ref = ${ref})`;
    }),
  );

const indexTerms = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  memoryId: string,
  text: string,
) {
  yield* sql`DELETE FROM logos_memory_terms WHERE memory_id = ${memoryId}`;
  const rows = memoryTerms(text).map(
    (term) => ({ term, memory_id: memoryId }) as Record<string, unknown>,
  );
  if (!Arr.isReadonlyArrayNonEmpty(rows)) return;
  yield* sql`INSERT INTO logos_memory_terms ${sql.insert(rows)}`;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Agents may propose the same kind for a project, without the text of a bot's skill.
  const isSkill = sql`(kind = ${SKILL_KIND} AND json_type(mind_json, '$.skill') IS NOT NULL)`;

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
          importance, revision, superseded_by, revoked_at, revoked_reason, author,
          extractor, mind_json, created_at, updated_at
        ) VALUES (
          ${memory.id}, ${scopeKind}, ${scopeRef}, ${memory.kind}, ${memory.text},
          ${memory.status}, ${memory.sensitivity}, ${memory.confidence}, ${memory.importance},
          ${memory.revision}, ${memory.supersededBy ?? null},
          ${memory.revokedAt === undefined ? null : iso(memory.revokedAt)},
          ${memory.revokedReason ?? null}, ${memory.author ?? "owner"}, ${memory.extractor ?? null},
          ${memory.mind === undefined ? null : encodeMindJson(memory.mind)},
          ${iso(memory.createdAt)}, ${iso(memory.updatedAt)}
        )
      `;
    yield* indexTerms(sql, memory.id, memory.text);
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

  /** With `forgottenAt`, the messages behind the records never teach again. */
  const erase = (ids: ReadonlyArray<string>, forgottenAt?: DateTime.Utc) =>
    ids.length === 0
      ? Effect.void
      : Effect.gen(function* () {
          if (forgottenAt !== undefined) {
            yield* sql`
              INSERT OR IGNORE INTO logos_memory_forgotten
                (scope_kind, scope_ref, message_ref, forgotten_at)
              SELECT r.scope_kind, r.scope_ref, e.ref, ${iso(forgottenAt)}
              FROM logos_memory_records AS r
              JOIN logos_memory_evidence AS e ON e.memory_id = r.memory_id
              WHERE r.memory_id IN ${sql.in(ids)} AND e.kind = 'message'
            `;
          }
          for (const table of [
            "logos_memory_terms",
            "logos_memory_usage",
            "logos_memory_evidence",
            "logos_memory_revisions",
            "logos_memory_proposals",
            "logos_memory_records",
          ]) {
            yield* sql`DELETE FROM ${sql(table)} WHERE memory_id IN ${sql.in(ids)}`;
          }
        });

  // secure_delete is connection-wide. Hold the writer until its previous mode is restored.
  const deleting = (work: Effect.Effect<void, SqlError.SqlError>) =>
    sql
      .withTransaction(
        Effect.acquireUseRelease(
          sql<{ secure_delete: number }>`PRAGMA secure_delete`,
          () => sql`PRAGMA secure_delete = ON`.pipe(Effect.andThen(work)),
          ([mode]) =>
            sql`PRAGMA secure_delete = ${sql.literal(mode?.secure_delete === 2 ? "FAST" : String(mode?.secure_delete ?? 1))}`.pipe(
              Effect.ignore,
            ),
        ),
      )
      .pipe(at("erase"));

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

    searchCandidates: Effect.fn("MemoryStore.searchCandidates")(function* (scopes, query) {
      const terms = memoryTerms(query).slice(0, SEARCH_TERMS_MAX);
      if (scopes.length === 0 || terms.length === 0) return [];
      const wanted = sql.or(
        terms.map((term) =>
          term.length < 3
            ? sql`term = ${term}`
            : sql`(term >= ${term} AND term < ${`${term}\u{10ffff}`})`,
        ),
      );
      const rows = yield* sql<RecordRow>`
        SELECT r.* FROM (
          SELECT memory_id, COUNT(*) AS overlap FROM logos_memory_terms
          WHERE ${wanted} GROUP BY memory_id
        ) AS hits
        CROSS JOIN logos_memory_records AS r ON r.memory_id = hits.memory_id
        WHERE r.status = 'active' AND ${inScopes(sql, scopes)} AND NOT ${isSkill}
        ORDER BY hits.overlap DESC, r.updated_at DESC, r.memory_id
        LIMIT ${SEARCH_CANDIDATES_MAX}
      `.pipe(at("search"));
      return rows.map(candidateOf);
    }),

    listMinds: Effect.fn("MemoryStore.listMinds")(function* (input) {
      const { profileIds, status, moments } = input;
      if (profileIds.length === 0) return [];
      const ofThese = sql`scope_kind = 'bot' AND scope_ref IN ${sql.in(profileIds)} AND status = ${status}`;
      const wanted =
        moments === undefined
          ? sql`1 = 1`
          : sql`(kind <> ${MOMENT_KIND} OR memory_id IN (
              SELECT memory_id FROM (
                SELECT memory_id FROM logos_memory_records
                WHERE ${ofThese} AND scope_ref = ${profileIds[0]!} AND kind = ${MOMENT_KIND}
                ORDER BY created_at DESC, memory_id DESC LIMIT ${moments} OFFSET ${input.offset ?? 0}
              )
              UNION SELECT memory_id FROM (
                SELECT memory_id FROM logos_memory_usage
                WHERE shown = 1 AND ${input.offset === undefined ? 1 : 0} = 1
                  AND memory_id IN (SELECT memory_id FROM logos_memory_records WHERE ${ofThese})
                ORDER BY used_at DESC LIMIT ${moments}
              )
            ))`;
      const rows = yield* sql<{ readonly memory_id: string }>`
        SELECT memory_id FROM logos_memory_records
        WHERE ${ofThese} AND ${wanted} AND ${isSkill} = ${input.skills ? 1 : 0}
        ORDER BY created_at, memory_id
      `.pipe(at("search"));
      const records = yield* readRecords(rows.map((row) => row.memory_id)).pipe(at("search"));
      return rows.flatMap((row) => records.get(row.memory_id) ?? []);
    }),

    correctRecord: Effect.fn("MemoryStore.correctRecord")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const [row] = yield* readRecordRow(sql, input.memoryId);
            if (row?.status !== "active" || row.revision !== input.expectedRevision) {
              return Option.none<MemoryRecord>();
            }
            const next = row.revision + 1;
            yield* sql`
              UPDATE logos_memory_records
              SET text = ${input.text}, author = ${input.author}, revision = ${next},
                  sensitivity = ${input.sensitivity ?? row.sensitivity},
                  mind_json = ${input.mind === undefined ? row.mind_json : encodeMindJson(input.mind)},
                  updated_at = ${iso(input.at)}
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
            yield* indexTerms(sql, input.memoryId, input.text);
            return yield* readRecord(input.memoryId);
          }),
        )
        .pipe(at("correct"));
    }),

    retireRecord: Effect.fn("MemoryStore.retireRecord")(function* (input) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const retired = yield* sql`
              UPDATE logos_memory_records SET status = 'superseded', updated_at = ${iso(input.at)}
              WHERE memory_id = ${input.memoryId} AND status = 'active'
                AND revision = ${input.expectedRevision}
              RETURNING memory_id
            `;
            if (retired.length === 0) return false;
            yield* sql`DELETE FROM logos_memory_terms WHERE memory_id = ${input.memoryId}`;
            return true;
          }),
        )
        .pipe(at("retire"));
    }),

    eraseRetired: Effect.fn("MemoryStore.eraseRetired")(function* (before: DateTime.Utc) {
      const rows = yield* sql<{ readonly memory_id: string }>`
        SELECT memory_id FROM logos_memory_records
        WHERE status = 'superseded' AND updated_at < ${iso(before)} LIMIT 500
      `;
      yield* erase(rows.map((row) => row.memory_id));
    }, deleting),

    eraseRecords: Effect.fn("MemoryStore.eraseRecords")(function* (
      input: Parameters<MemoryStore["Service"]["eraseRecords"]>[0],
    ) {
      yield* erase(input.memoryIds, input.at);
    }, deleting),

    eraseMind: Effect.fn("MemoryStore.eraseMind")(function* ({
      profileId,
      at: forgottenAt,
    }: Parameters<MemoryStore["Service"]["eraseMind"]>[0]) {
      yield* sql`
        INSERT INTO logos_memory_forgotten (scope_kind, scope_ref, message_ref, forgotten_at)
        VALUES ('bot', ${profileId}, ${EVERY_MESSAGE}, ${iso(forgottenAt)})
        ON CONFLICT DO UPDATE SET forgotten_at = excluded.forgotten_at
      `;
      yield* sql`
        DELETE FROM logos_memory_proposals WHERE scope_kind = 'bot' AND scope_ref = ${profileId}
      `;
      const rows = yield* sql<{ readonly memory_id: string }>`
        SELECT memory_id FROM logos_memory_records
        WHERE scope_kind = 'bot' AND scope_ref = ${profileId}
      `;
      yield* erase(
        rows.map((row) => row.memory_id),
        forgottenAt,
      );
    }, deleting),

    forgottenMessages: Effect.fn("MemoryStore.forgottenMessages")(function* ({ scope, messages }) {
      if (messages.length === 0) return new Set<string>();
      const { kind, ref } = memoryScopeColumns(scope);
      const rows = yield* sql<{ readonly message_ref: string; readonly forgotten_at: string }>`
        SELECT message_ref, forgotten_at FROM logos_memory_forgotten
        WHERE scope_kind = ${kind} AND scope_ref = ${ref}
          AND message_ref IN ${sql.in([EVERY_MESSAGE, ...messages.map((message) => message.ref)])}
      `.pipe(at("search"));
      const marked = new Map(rows.map((row) => [row.message_ref, row.forgotten_at]));
      const everythingUpTo = marked.get(EVERY_MESSAGE);
      return new Set(
        messages
          .filter(
            ({ ref: messageRef, createdAt }) =>
              marked.has(messageRef) ||
              (everythingUpTo !== undefined &&
                createdAt !== undefined &&
                iso(createdAt) <= everythingUpTo),
          )
          .map((message) => message.ref),
      );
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
          INSERT INTO logos_memory_usage (memory_id, thread_id, turn_id, rank, used_at, shown)
          VALUES (${memoryId}, ${input.threadId}, ${input.turnId}, ${rank}, ${iso(input.at)},
                  ${input.shown === true ? 1 : 0})
          ON CONFLICT DO UPDATE SET shown = MAX(shown, excluded.shown)
        `,
        { discard: true },
      ).pipe(at("usage"));
    }),

    shownIn: Effect.fn("MemoryStore.shownIn")(function* (memoryIds) {
      const shown = new Map<string, Array<ShownIn>>();
      if (memoryIds.length === 0) return shown;
      const rows = yield* sql<{
        readonly memory_id: string;
        readonly thread_id: string;
        readonly turn_id: string;
        readonly used_at: string;
      }>`
        SELECT memory_id, thread_id, turn_id, used_at FROM (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY memory_id ORDER BY used_at DESC) AS place
          FROM logos_memory_usage WHERE shown = 1 AND memory_id IN ${sql.in(memoryIds)}
        ) WHERE place <= ${SHOWN_IN_MAX}
      `.pipe(at("usage"));
      for (const row of rows) {
        const use = { threadId: row.thread_id, turnId: row.turn_id, at: time(row.used_at) };
        const uses = shown.get(row.memory_id);
        if (uses === undefined) shown.set(row.memory_id, [use]);
        else uses.push(use);
      }
      return shown;
    }),
  });
});

export const layer = Layer.effect(MemoryStore, make);
