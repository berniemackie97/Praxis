import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { AgentProfileId } from "@t3tools/contracts/agentProfile";
import type { MemoryCaller, MemoryProposeInput } from "@t3tools/contracts/logosMemory";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import LogosMemoryMigration from "../persistence/PraxisMigrations/008_LogosMemory.ts";
import LogosMemoryAuthorMigration from "../persistence/PraxisMigrations/013_LogosMemoryAuthor.ts";
import BotMindMigration from "../persistence/PraxisMigrations/014_BotMind.ts";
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
    yield* LogosMemoryAuthorMigration;
    yield* LogosMemoryAuthorMigration;
    yield* BotMindMigration;
    yield* BotMindMigration;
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
  it.effect("a private memory of a bot is there with the person, never at work or pushed", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const record = yield* service.keep(iris, {
          text: "The staging of the play was for Frank.",
          mind: { part: "about" },
          private: true,
          evidence: proposalInput().evidence,
          author: "agent",
          actor: "test",
        });
        const bot = callerIn(projectA, iris);
        const search = { query: "staging", limit: 8, scope: record.scope };
        expect((yield* service.search(search, owner)).hits).toHaveLength(1);
        expect((yield* service.search(search, { ...bot, withPerson: true })).hits).toHaveLength(1);
        expect((yield* service.search(search, bot)).hits).toEqual([]);
        const recall = { query: "staging", profileId: iris, withPerson: true };
        expect((yield* service.recall(recall)).text).toBe("");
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

        expect(yield* idsFor(callerIn(projectA), "staging")).toEqual([personal.id]);
        expect(yield* idsFor(callerIn(projectA, iris), "staging")).toEqual([]);
        expect(yield* idsFor(callerIn(projectA, iris), "deploys")).toEqual([inA.id]);
        expect(yield* idsFor(callerIn(projectB, moss), "deploys")).toEqual([]);
        expect(
          (yield* service.recall({ query: "staging", projectId: projectA, profileId: iris })).text,
        ).toBe("");
        const withPerson = (profileId: AgentProfileId) => ({
          ...callerIn(projectA, profileId),
          withPerson: true,
        });
        expect(yield* idsFor(withPerson(iris), "German")).toEqual([irisMemory.id]);
        expect(yield* idsFor(withPerson(moss), "German")).toEqual([]);
        // It has no part, so it may be about the person and stays out of work for other bots.
        expect(yield* idsFor(callerIn(projectA, iris), "German")).toEqual([]);
        for (const scope of [{ kind: "bot", profileId: iris }, { kind: "personal" }] as const) {
          const refused = yield* service
            .propose(proposalInput({ scope }), callerIn(projectA, moss))
            .pipe(Effect.flip);
          expect(refused.state).toBe("scope-denied");
        }
        expect((yield* service.propose(proposalInput(), callerIn(projectA, moss))).scope).toEqual({
          kind: "bot",
          profileId: moss,
        });
        // Reading one record by id is scoped too.
        const denied = yield* service
          .get(irisMemory.id, callerIn(projectA, moss))
          .pipe(Effect.flip);
        expect(denied.state).toBe("scope-denied");
      }),
    ),
  );

  it.effect("a bot corrects what an agent wrote, never what the owner wrote or corrected", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const bot = callerIn(projectA, iris);
        const scope = { kind: "bot", profileId: iris } as const;
        const byBot = { text: "Bot text.", actor: "bot:profile:iris" };
        const rule = yield* service.remember(
          {
            kind: "procedural.rule",
            text: "Never use emojis.",
            scope,
            evidence: proposalInput().evidence,
          },
          owner,
        );
        const refused = yield* service
          .correct({ memoryId: rule.id, ...byBot }, bot)
          .pipe(Effect.flip);
        expect(refused.state).toBe("scope-denied");

        const ownRule = yield* proposeAndAccept(
          service,
          proposalInput({ kind: "procedural.rule", scope }),
          bot,
        );
        const ruleRefused = yield* service
          .correct({ memoryId: ownRule.id, ...byBot }, bot)
          .pipe(Effect.flip);
        expect(ruleRefused.state).toBe("scope-denied");

        const learned = yield* proposeAndAccept(service, proposalInput({ scope }), bot);
        expect((yield* service.correct({ memoryId: learned.id, ...byBot }, bot)).text).toBe(
          "Bot text.",
        );
        yield* service.correct(
          { memoryId: learned.id, text: "Owner text.", actor: "owner" },
          owner,
        );
        const afterOwner = yield* service
          .correct({ memoryId: learned.id, ...byBot }, bot)
          .pipe(Effect.flip);
        expect(afterOwner.state).toBe("scope-denied");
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

  it.effect("forget deletes the words everywhere, and the message never teaches again", () =>
    withMigration(
      Effect.gen(function* () {
        const service = yield* LogosMemoryService.LogosMemoryService;
        const sql = yield* SqlClient.SqlClient;
        const turn = {
          threadId,
          turnId: "run:forget",
          messages: [
            {
              id: "message:life",
              author: "owner" as const,
              text: "remember that staging resets at midnight",
            },
          ],
        };
        const [proposal] = yield* service.proposeFromTurn(turn);
        const { memory } = yield* service.review(
          { proposalId: proposal!.id, decision: "accept", actor: "owner" },
          owner,
        );
        yield* service.correct(
          { memoryId: memory!.id, text: "Staging resets at noon.", actor: "owner" },
          owner,
        );
        yield* sql`PRAGMA secure_delete = FAST`;
        yield* service.forget({ memoryId: memory!.id, actor: "owner" }, owner);
        expect(yield* sql`PRAGMA secure_delete`).toEqual([{ secure_delete: 2 }]);

        expect((yield* service.search({ query: "staging", limit: 8 }, owner)).hits).toEqual([]);
        expect((yield* Effect.flip(service.get(memory!.id, owner))).state).toBe("not-found");
        const tables = yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table'
        `;
        for (const { name } of tables) {
          const rows = yield* sql`SELECT * FROM ${sql(name)}`;
          expect(JSON.stringify(rows), name).not.toMatch(/staging|midnight|noon/i);
        }
        yield* service.forget({ memoryId: memory!.id, actor: "owner" }, owner);
        expect(yield* service.proposeFromTurn(turn)).toEqual([]);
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
          messages: [
            {
              id: "message:1",
              author: "owner" as const,
              text: "remember that staging resets at midnight",
            },
            {
              id: "message:2",
              author: "self" as const,
              text: "remember that I am an assistant",
            },
            {
              id: "message:3",
              author: "owner" as const,
              text: "for this project: tests run with vp",
            },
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
          messages: [
            {
              id: "message:life",
              author: "owner",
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

        yield* service.forget({ memoryId: record.id, actor: "owner" }, owner);
        expect((yield* service.recall({ query: "release branch", projectId: projectA })).text).toBe(
          "",
        );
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
