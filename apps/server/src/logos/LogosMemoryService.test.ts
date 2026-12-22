import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  AgentProfileId,
  type MemoryCaller,
  type MemoryProposeInput,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import LogosMemoryMigration from "../persistence/PraxisMigrations/008_LogosMemory.ts";
import * as LogosMemoryService from "./LogosMemoryService.ts";
import * as MemoryStore from "./MemoryStore.ts";

const database = NodeSqliteClient.layer({ filename: ":memory:" });
const storeLayer = MemoryStore.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(database, NodeServices.layer, NodeCrypto.layer)),
);
const serviceLayer = LogosMemoryService.layer.pipe(Layer.provideMerge(storeLayer));

const owner: MemoryCaller = { owner: true };
const projectA = ProjectId.make("project:alpha");
const projectB = ProjectId.make("project:beta");
const iris = AgentProfileId.make("profile:iris");
const moss = AgentProfileId.make("profile:moss");
const threadId = ThreadId.make("thread:1");

const callerIn = (projectId: ProjectId, profileId?: AgentProfileId): MemoryCaller => ({
  owner: false,
  projectId,
  ...(profileId === undefined ? {} : { profileId }),
});

const proposalInput = (overrides: Partial<MemoryProposeInput> = {}): MemoryProposeInput => ({
  kind: "semantic.fact",
  text: "The staging database resets at midnight.",
  evidence: [{ kind: "message", ref: "thread:1/message:1" }],
  confidence: 0.7,
  importance: 0.5,
  ...overrides,
});

const withMigration = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* LogosMemoryMigration;
    yield* LogosMemoryMigration;
    return yield* effect;
  }).pipe(Effect.provide(serviceLayer));

const proposeAndAccept = (
  service: LogosMemoryService.LogosMemoryService["Service"],
  input: MemoryProposeInput = proposalInput(),
  caller: MemoryCaller = owner,
) =>
  Effect.gen(function* () {
    const proposal = yield* service.propose(input, caller);
    const reviewed = yield* service.review(
      { proposalId: proposal.id, decision: "accept", actor: "owner" },
      owner,
    );
    return reviewed.memory!;
  });

describe("Logos memory store and service", () => {
  it.effect("private bot records stay owner-only during recall, search and correction", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const sql = yield* SqlClient.SqlClient;
        const record = yield* proposeAndAccept(
          service,
          proposalInput({ scope: { kind: "bot", profileId: iris } }),
        );
        yield* sql`UPDATE logos_memory_records SET sensitivity = 'private' WHERE memory_id = ${record.id}`;
        const bot = callerIn(projectA, iris);
        const search = { query: "staging", limit: 8, scope: record.scope };
        expect((yield* service.search(search, owner)).hits).toHaveLength(1);
        expect((yield* service.search(search, bot)).hits).toEqual([]);
        expect((yield* service.recall({ query: "staging", profileId: iris })).text).toBe("");
        expect(
          yield* service
            .correct({ memoryId: record.id, text: "replacement", actor: "bot" }, bot)
            .pipe(Effect.flip),
        ).toMatchObject({ state: "scope-denied" });
      }),
    ),
  );

  it.effect("proposals stay out of recall until accepted, then search and history find them", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const proposal = yield* service.propose(proposalInput(), owner);
        expect(proposal.status).toBe("pending");
        expect(proposal.source).toBe("agent");

        // Pending is not memory: no search result, no recall line.
        expect(
          (yield* service.search({ query: "staging database", limit: 8 }, owner)).hits,
        ).toEqual([]);
        expect((yield* service.recall({ query: "staging database" })).text).toBe("");

        const reviewed = yield* service.review(
          { proposalId: proposal.id, decision: "accept", actor: "owner" },
          owner,
        );
        expect(reviewed.proposal.status).toBe("accepted");
        expect(reviewed.proposal.memoryId).toBe(reviewed.memory!.id);
        expect(reviewed.memory!.revision).toBe(1);
        expect(reviewed.memory!.evidence).toEqual(proposalInput().evidence);

        const found = yield* service.search({ query: "staging database", limit: 8 }, owner);
        expect(found.hits.map((hit) => hit.record.id)).toEqual([reviewed.memory!.id]);
        const history = yield* service.history(reviewed.memory!.id, owner);
        expect(history.revisions.map((revision) => revision.revision)).toEqual([1]);
        expect(history.revisions[0]!.text).toBe(proposalInput().text);

        // A second accept of the same proposal changes nothing.
        const again = yield* service
          .review({ proposalId: proposal.id, decision: "accept", actor: "owner" }, owner)
          .pipe(Effect.flip);
        expect(again.state).toBe("invalid-request");
      }),
    ),
  );

  it.effect("remembers an owner's rule at once, and refuses the same write from an agent", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const rule = {
          kind: "procedural.rule",
          text: "Parser changes need a regression test.",
          scope: { kind: "project", projectId: projectA },
          evidence: [{ kind: "thread", ref: threadId }],
        } as const;
        const refused = yield* service.remember(rule, callerIn(projectA)).pipe(Effect.flip);
        expect(refused.state).toBe("owner-required");
        const memory = yield* service.remember(rule, owner);
        expect(memory).toMatchObject({ kind: "procedural.rule", status: "active", revision: 1 });
        expect(
          (yield* service.recall({ query: "parser regression", projectId: projectA })).text,
        ).toContain(rule.text);
        expect(
          (yield* service.recall({ query: "parser regression", projectId: projectB })).text,
        ).toBe("");
      }),
    ),
  );

  it.effect("isolates project and bot scopes: no sibling or cross-project bleed", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const personal = yield* proposeAndAccept(service);
        const inA = yield* proposeAndAccept(
          service,
          proposalInput({
            text: "Project alpha deploys on Fridays.",
            scope: { kind: "project", projectId: projectA },
          }),
        );
        const irisMemory = yield* proposeAndAccept(
          service,
          proposalInput({
            text: "Iris answers in German.",
            scope: { kind: "bot", profileId: iris },
          }),
          callerIn(projectA, iris),
        );

        const idsFor = (caller: MemoryCaller, query: string) =>
          service
            .search({ query, limit: 8 }, caller)
            .pipe(Effect.map((r) => r.hits.map((h) => h.record.id)));

        // Personal is always readable; alpha's project memory only in alpha.
        expect(yield* idsFor(callerIn(projectA, iris), "staging")).toEqual([personal.id]);
        expect(yield* idsFor(callerIn(projectA, iris), "deploys")).toEqual([inA.id]);
        expect(yield* idsFor(callerIn(projectB, moss), "deploys")).toEqual([]);
        // Iris's bot memory is hers; Moss and a sibling bot see nothing.
        expect(yield* idsFor(callerIn(projectA, iris), "German")).toEqual([irisMemory.id]);
        expect(yield* idsFor(callerIn(projectA, moss), "German")).toEqual([]);
        // A granted parent scope is readable, but not writable.
        const granted: MemoryCaller = {
          owner: false,
          projectId: projectA,
          profileId: moss,
          grantedProfileIds: [iris],
        };
        expect(yield* idsFor(granted, "German")).toEqual([irisMemory.id]);
        const refused = yield* service
          .propose(proposalInput({ scope: { kind: "bot", profileId: iris } }), granted)
          .pipe(Effect.flip);
        expect(refused.state).toBe("scope-denied");
        // Reading one record by id is scoped too.
        const denied = yield* service
          .get(irisMemory.id, callerIn(projectA, moss))
          .pipe(Effect.flip);
        expect(denied.state).toBe("scope-denied");
      }),
    ),
  );

  it.effect("corrections append revisions; the prior text stays in history", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const memory = yield* proposeAndAccept(service);
        const corrected = yield* service.correct(
          {
            memoryId: memory.id,
            text: "The staging database resets at noon.",
            actor: "owner",
            reason: "Wrong time.",
            evidence: [{ kind: "manual", ref: "owner correction" }],
          },
          owner,
        );
        expect(corrected.revision).toBe(2);
        expect(corrected.text).toBe("The staging database resets at noon.");

        const history = yield* service.history(memory.id, owner);
        expect(history.revisions.map((revision) => revision.text)).toEqual([
          memory.text,
          "The staging database resets at noon.",
        ]);
        expect(history.revisions[1]!.reason).toBe("Wrong time.");
        // The old text no longer matches; the new one does.
        expect((yield* service.search({ query: "midnight", limit: 8 }, owner)).hits).toEqual([]);
        expect(
          (yield* service.search({ query: "noon", limit: 8 }, owner)).hits.map(
            (hit) => hit.record.id,
          ),
        ).toEqual([memory.id]);
      }),
    ),
  );

  it.effect("forget revokes: recall drops it at once, history and the tombstone stay", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const memory = yield* proposeAndAccept(service);
        yield* service.forget({ memoryId: memory.id, actor: "owner", reason: "Wrong." }, owner);
        expect((yield* service.search({ query: "staging", limit: 8 }, owner)).hits).toEqual([]);
        expect((yield* service.recall({ query: "staging" })).memoryIds).toEqual([]);
        const stored = yield* service.get(memory.id, owner);
        expect(stored.status).toBe("revoked");
        expect(stored.revokedReason).toBe("Wrong.");
        expect((yield* service.history(memory.id, owner)).revisions).toHaveLength(1);
        const corrected = yield* service
          .correct({ memoryId: memory.id, text: "New text.", actor: "owner" }, owner)
          .pipe(Effect.flip);
        expect(corrected.state).toBe("revoked");
        // Forgetting twice is the same state, not an error.
        yield* service.forget(
          { memoryId: memory.id, actor: "owner", reason: "Wrong again." },
          owner,
        );
      }),
    ),
  );

  it.effect("review is owner-only and a rejection tombstones the proposal with its reason", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const proposal = yield* service.propose(proposalInput(), owner);
        const refused = yield* service
          .review(
            { proposalId: proposal.id, decision: "accept", actor: "iris" },
            callerIn(projectA, iris),
          )
          .pipe(Effect.flip);
        expect(refused.state).toBe("owner-required");

        const rejected = yield* service.review(
          { proposalId: proposal.id, decision: "reject", actor: "owner", reason: "Too vague." },
          owner,
        );
        expect(rejected.proposal.status).toBe("rejected");
        expect(rejected.proposal.reviewReason).toBe("Too vague.");
        expect(yield* service.proposals({ status: "rejected", limit: 10 }, owner)).toMatchObject({
          proposals: [{ id: proposal.id }],
        });
        // A rejected proposal never becomes memory.
        expect((yield* service.search({ query: "staging", limit: 8 }, owner)).hits).toEqual([]);
      }),
    ),
  );

  it.effect("retrieval is deterministic across calls and recall is bounded", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        for (let index = 0; index < 12; index++) {
          yield* proposeAndAccept(
            service,
            proposalInput({
              text: `Release note ${index}: ${"detail ".repeat(index * 20)}`,
              importance: index / 12,
            }),
          );
        }
        const first = yield* service.search({ query: "release note", limit: 5 }, owner);
        const second = yield* service.search({ query: "release note", limit: 5 }, owner);
        expect(first.hits.map((hit) => hit.record.id)).toEqual(
          second.hits.map((hit) => hit.record.id),
        );
        expect(first.hits).toHaveLength(5);
        expect(first.truncated).toBe(true);

        const pack = yield* service.recall({
          query: "release note",
          threadId,
          turnId: "run:1",
        });
        expect(pack.memoryIds.length).toBeLessThanOrEqual(8);
        expect(pack.bytes).toBeLessThanOrEqual(1_800);
        expect(pack.text).toContain("<memory_recall>");
        const sql = yield* SqlClient.SqlClient;
        const usage = yield* sql<{ readonly memory_id: string }>`
          SELECT memory_id FROM logos_memory_usage WHERE thread_id = ${threadId} AND turn_id = 'run:1'
        `;
        expect(usage.map((row) => row.memory_id)).toEqual([...pack.memoryIds]);
      }),
    ),
  );

  it.effect("extraction proposes from a settled turn, idempotently, and never auto-accepts", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const turn = {
          threadId,
          turnId: "run:7",
          projectId: projectA,
          profileId: iris,
          messages: [
            {
              id: "message:1",
              role: "user" as const,
              text: "remember that staging resets at midnight",
            },
            {
              id: "message:2",
              role: "assistant" as const,
              text: "remember that I am an assistant",
            },
            { id: "message:3", role: "user" as const, text: "for this project: tests run with vp" },
          ],
        };
        const proposed = yield* service.proposeFromTurn(turn);
        expect(proposed).toHaveLength(2);
        expect(proposed.map((proposal) => proposal.source)).toEqual(["extraction", "extraction"]);
        expect(proposed.map((proposal) => proposal.scope)).toEqual([
          { kind: "personal" },
          { kind: "project", projectId: projectA },
        ]);
        expect(proposed.map((proposal) => proposal.threadId)).toEqual([threadId, threadId]);
        expect(proposed.map((proposal) => proposal.turnId)).toEqual(["run:7", "run:7"]);
        // Nothing enters recall before a review.
        expect((yield* service.search({ query: "staging", limit: 8 }, owner)).hits).toEqual([]);
        // Replaying the settled turn returns the same pending rows, not copies.
        const replay = yield* service.proposeFromTurn(turn);
        expect(replay.map((proposal) => proposal.id)).toEqual(
          proposed.map((proposal) => proposal.id),
        );
        expect(
          (yield* service.proposals({ status: "pending", limit: 10 }, owner)).proposals,
        ).toHaveLength(2);
      }),
    ),
  );

  it.effect("the whole lifecycle: learn, review, recall, correct, recall again, forget", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const bot = { owner: false, projectId: projectA, profileId: iris } as const;

        // A settled bot turn proposes; the proposal is invisible to recall.
        const [proposed] = yield* service.proposeFromTurn({
          threadId,
          turnId: "run:lifecycle",
          projectId: projectA,
          profileId: iris,
          messages: [
            {
              id: "message:life",
              role: "user",
              text: "for this project: the release branch is cut on Fridays",
            },
          ],
        });
        expect(proposed?.status).toBe("pending");
        expect((yield* service.recall({ query: "release branch", projectId: projectA })).text).toBe(
          "",
        );

        // The owner accepts it; the same scope now recalls it with its id.
        yield* service.review(
          { proposalId: proposed!.id, decision: "accept", actor: "owner" },
          owner,
        );
        const first = yield* service.recall({ query: "release branch", projectId: projectA });
        expect(first.memoryIds).toHaveLength(1);
        expect(first.text).toContain("release branch is cut on Fridays");

        // A correction appends a revision; recall shows only the new text.
        const reviewed = yield* service.search(
          { query: "release branch", limit: 5, scope: { kind: "project", projectId: projectA } },
          owner,
        );
        const record = reviewed.hits[0]!.record;
        yield* service.correct(
          {
            memoryId: record.id,
            text: "The release branch is cut on Thursdays.",
            actor: "owner",
            reason: "Schedule changed.",
          },
          owner,
        );
        const second = yield* service.recall({ query: "release branch", projectId: projectA });
        expect(second.memoryIds).toEqual(first.memoryIds);
        expect(second.text).toContain("Thursdays");
        expect(second.text).not.toContain("Fridays");

        // Forgetting is the tombstone: recall is empty, history is not.
        yield* service.forget(
          { memoryId: record.id, actor: "owner", reason: "No longer true." },
          owner,
        );
        expect((yield* service.recall({ query: "release branch", projectId: projectA })).text).toBe(
          "",
        );
        expect((yield* service.history(record.id, owner)).revisions).toHaveLength(2);
        expect(bot.profileId).toBe(iris);
      }),
    ),
  );

  it.effect("requires evidence and an allowed scope for every write", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        // The schema refuses empty evidence at the wire; the service refuses it again.
        const noEvidence = yield* service
          .propose({ ...proposalInput(), evidence: [] }, owner)
          .pipe(Effect.flip);
        expect(noEvidence.state).toBe("evidence-required");
        const notVisible = yield* service
          .propose(
            proposalInput({ scope: { kind: "project", projectId: projectB } }),
            callerIn(projectA),
          )
          .pipe(Effect.flip);
        expect(notVisible.state).toBe("scope-denied");
        // Proposal list is the owner's review queue.
        const refused = yield* service
          .proposals({ limit: 10 }, callerIn(projectA))
          .pipe(Effect.flip);
        expect(refused.state).toBe("owner-required");
      }),
    ),
  );
});
