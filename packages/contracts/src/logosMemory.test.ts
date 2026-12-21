import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { AgentProfileId } from "./agentProfile.ts";
import { ProjectId } from "./baseSchemas.ts";
import {
  MEMORY_TEXT_MAX_LENGTH,
  MemoryCorrectInput,
  MemoryEvidence,
  MemoryForgetInput,
  MemoryHistoryResult,
  MemoryId,
  MemoryProposal,
  MemoryProposalId,
  MemoryProposeInput,
  MemoryRecord,
  MemoryReviewInput,
  MemoryScope,
  MemorySearchInput,
  MemorySearchResult,
  narrowMemoryScopesForChild,
  memoryScopeKey,
  memoryScopeVisible,
  memoryScopeWritable,
  resolveMemoryReadScopes,
  resolveMemoryWriteScopes,
} from "./logosMemory.ts";

const now = DateTime.makeUnsafe("2026-12-20T10:00:00.000Z");
const projectId = ProjectId.make("project:alpha");
const profileId = AgentProfileId.make("profile:iris");
const parentId = AgentProfileId.make("profile:root");

const decodeRecord = Schema.decodeOption(MemoryRecord);
const decodeRecordUnknown = Schema.decodeUnknownOption(MemoryRecord);
const decodePropose = Schema.decodeOption(MemoryProposeInput);
const decodeProposeUnknown = Schema.decodeUnknownOption(MemoryProposeInput);
const decodeEvidenceUnknown = Schema.decodeUnknownOption(MemoryEvidence);
const decodeSearch = Schema.decodeOption(MemorySearchInput);
const decodeSearchUnknown = Schema.decodeUnknownOption(MemorySearchInput);
const decodeSearchResult = Schema.decodeOption(MemorySearchResult);
const decodeHistoryResult = Schema.decodeOption(MemoryHistoryResult);
const decodeReview = Schema.decodeOption(MemoryReviewInput);
const decodeCorrect = Schema.decodeOption(MemoryCorrectInput);
const decodeForget = Schema.decodeOption(MemoryForgetInput);
const decodeProposalJson = Schema.decodeUnknownSync(Schema.toCodecJson(MemoryProposal));
const encodeProposalJson = Schema.encodeSync(Schema.toCodecJson(MemoryProposal));
const decodeSearchStrict = Schema.decodeUnknownSync(MemorySearchInput, {
  onExcessProperty: "error",
});

const evidence = [{ kind: "message" as const, ref: "thread:1/message:1", quote: "I prefer tabs." }];

const record = (overrides: Partial<MemoryRecord> = {}): MemoryRecord => ({
  id: MemoryId.make("memory:1"),
  scope: { kind: "personal" },
  kind: "semantic.fact",
  text: "The user prefers tabs.",
  status: "active",
  sensitivity: "internal",
  confidence: 0.7,
  importance: 0.5,
  revision: 1,
  evidence,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});

describe("Logos memory contract", () => {
  it("decodes a full record and rejects records without evidence", () => {
    expect(decodeRecord(record())._tag).toBe("Some");
    expect(decodeRecord({ ...record(), scope: { kind: "project", projectId } })._tag).toBe("Some");
    const noEvidence: unknown = { ...record(), evidence: [] };
    expect(decodeRecordUnknown(noEvidence)._tag).toBe("None");
    const zeroRevision: unknown = { ...record(), revision: 0 };
    expect(decodeRecordUnknown(zeroRevision)._tag).toBe("None");
    const unknownKind: unknown = { ...record(), kind: "made.up" };
    expect(decodeRecordUnknown(unknownKind)._tag).toBe("None");
  });

  it("bounds memory text and evidence", () => {
    expect(
      decodePropose({
        kind: "semantic.fact",
        text: "x".repeat(MEMORY_TEXT_MAX_LENGTH),
        evidence,
      })._tag,
    ).toBe("Some");
    expect(
      decodeProposeUnknown({
        kind: "semantic.fact",
        text: "x".repeat(MEMORY_TEXT_MAX_LENGTH + 1),
        evidence,
      })._tag,
    ).toBe("None");
    expect(decodeProposeUnknown({ kind: "semantic.fact", text: "ok", evidence: [] })._tag).toBe(
      "None",
    );
    expect(decodeEvidenceUnknown({ kind: "message", ref: "  " })._tag).toBe("None");
  });

  it("fills search defaults and rejects an out-of-range limit", () => {
    expect(Option.getOrThrow(decodeSearch({ query: "tabs" })).limit).toBe(8);
    expect(decodeSearchUnknown({ query: "tabs", limit: 21 })._tag).toBe("None");
    expect(decodeSearchUnknown({ query: "tabs", limit: 20 })._tag).toBe("Some");
  });

  it("round-trips the wire structs", () => {
    const proposal: MemoryProposal = {
      id: MemoryProposalId.make("proposal:1"),
      scope: { kind: "bot", profileId },
      kind: "procedural.rule",
      text: "Run the focused tests before the full suite.",
      evidence,
      confidence: 0.6,
      importance: 0.5,
      status: "pending",
      source: "extraction",
      createdAt: now,
    };
    expect(decodeProposalJson(encodeProposalJson(proposal))).toEqual(proposal);

    expect(
      decodeSearchResult({
        hits: [{ record: record(), score: 4.5, matchedTerms: ["tabs"] }],
        truncated: false,
      })._tag,
    ).toBe("Some");
    expect(
      decodeHistoryResult({
        memoryId: MemoryId.make("memory:1"),
        revisions: [
          {
            memoryId: MemoryId.make("memory:1"),
            revision: 1,
            text: "The user prefers tabs.",
            actor: "owner",
            evidence,
            createdAt: now,
          },
        ],
      })._tag,
    ).toBe("Some");
    expect(
      decodeReview({
        proposalId: MemoryProposalId.make("proposal:1"),
        decision: "accept",
        actor: "owner",
      })._tag,
    ).toBe("Some");
    expect(
      decodeCorrect({
        memoryId: MemoryId.make("memory:1"),
        text: "The user prefers spaces.",
        actor: "owner",
      })._tag,
    ).toBe("Some");
    expect(
      decodeForget({
        memoryId: MemoryId.make("memory:1"),
        actor: "owner",
        reason: "Wrong.",
      })._tag,
    ).toBe("Some");
  });

  it("is closed when decoded with strict options", () => {
    const excess: unknown = { query: "x", extra: true };
    expect(() => decodeSearchStrict(excess)).toThrow();
    expect(Option.getOrThrow(decodeSearch({ query: "x" })).query).toBe("x");
  });

  it("resolves read scopes fail-closed and never widens to a sibling", () => {
    expect(resolveMemoryReadScopes({ owner: false }).map(memoryScopeKey)).toEqual([
      "personal:owner",
    ]);
    expect(
      resolveMemoryReadScopes({
        owner: false,
        projectId,
        profileId,
        grantedProfileIds: [parentId],
      }).map(memoryScopeKey),
    ).toEqual(["personal:owner", `project:${projectId}`, `bot:${profileId}`, `bot:${parentId}`]);

    const sibling: MemoryScope = { kind: "bot", profileId: parentId };
    const childScopes = resolveMemoryReadScopes({
      owner: false,
      profileId,
      grantedProfileIds: [],
    });
    expect(childScopes.some((scope) => memoryScopeKey(scope) === memoryScopeKey(sibling))).toBe(
      false,
    );
    // The owner sees every scope, including one no thread context names.
    expect(memoryScopeVisible({ owner: true }, sibling)).toBe(true);
    expect(memoryScopeVisible({ owner: false, profileId }, sibling)).toBe(false);
    expect(memoryScopeVisible({ owner: false, profileId }, { kind: "bot", profileId })).toBe(true);
  });

  it("narrows writes for a bot: no granted parent, no other bot", () => {
    const caller = { owner: false, projectId, profileId, grantedProfileIds: [parentId] };
    expect(resolveMemoryWriteScopes(caller).map(memoryScopeKey)).toEqual([
      "personal:owner",
      `project:${projectId}`,
      `bot:${profileId}`,
    ]);
    expect(
      memoryScopeWritable(caller, {
        kind: "bot",
        profileId: parentId,
      }),
    ).toBe(false);
    expect(memoryScopeWritable({ owner: true }, { kind: "bot", profileId: parentId })).toBe(true);
  });

  it("narrows a child's inherited scopes under its parent", () => {
    const parent: ReadonlyArray<MemoryScope> = [
      { kind: "personal" },
      { kind: "project", projectId },
      { kind: "bot", profileId: parentId },
      { kind: "bot", profileId: AgentProfileId.make("profile:sibling") },
    ];
    expect(
      narrowMemoryScopesForChild({ parent, childProfileId: profileId }).map(memoryScopeKey),
    ).toEqual(["personal:owner", `project:${projectId}`, `bot:${profileId}`]);
  });
});
