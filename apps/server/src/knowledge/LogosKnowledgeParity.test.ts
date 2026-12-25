// Durable knowledge/1 fixture parity. Opt-in via PRAXIS_KNOWLEDGE_FIXTURES so the
// suite stays hermetic without a sibling checkout. Last full run: 24 valid accepted,
// 111 invalid rejected (Praxis main at PR #12 review).
// oxlint-disable effecttsgo/node-builtin-import -- Sync fixture reads in a plain vitest case.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  hasOnlyKeys,
  KnowledgeAuthorizationResponse,
  KnowledgeCitation,
  KnowledgeDiscoveryRecord,
  KnowledgeOpenRequest,
  KnowledgeOpenResponse,
  KnowledgePairingBundle,
  KnowledgePairRequest,
  KnowledgePairResponse,
  KnowledgeProblem,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  KnowledgeTokenRequest,
  KnowledgeTokenResponse,
} from "@t3tools/contracts/knowledge";

const fixturesDir = process.env.PRAXIS_KNOWLEDGE_FIXTURES;
const enabled = fixturesDir !== undefined && fixturesDir.length > 0;

interface Fixture {
  readonly schema: string;
  readonly name: string;
  readonly data: unknown;
}

const decoders = {
  "pairing-bundle": Schema.decodeUnknownOption(KnowledgePairingBundle),
  "pair-request": Schema.decodeUnknownOption(KnowledgePairRequest),
  "pair-response": Schema.decodeUnknownOption(KnowledgePairResponse),
  "token-request": Schema.decodeUnknownOption(KnowledgeTokenRequest),
  "token-response": Schema.decodeUnknownOption(KnowledgeTokenResponse),
  "authorization-response": Schema.decodeUnknownOption(KnowledgeAuthorizationResponse),
  "search-request": Schema.decodeUnknownOption(KnowledgeSearchRequest),
  "search-response": Schema.decodeUnknownOption(KnowledgeSearchResponse),
  citation: Schema.decodeUnknownOption(KnowledgeCitation),
  "open-request": Schema.decodeUnknownOption(KnowledgeOpenRequest),
  "open-response": Schema.decodeUnknownOption(KnowledgeOpenResponse),
  problem: Schema.decodeUnknownOption(KnowledgeProblem),
  discovery: Schema.decodeUnknownOption(KnowledgeDiscoveryRecord),
} as const;

const CITATION_KEYS = new Set([
  "sourceId",
  "itemId",
  "revisionId",
  "sourceDigest",
  "processorKey",
  "textDigest",
  "locator",
]);
const LOCATOR_KEYS = new Set(["byteOffset", "byteLength"]);
const HIT_KEYS = new Set(["citation", "title", "excerpt"]);
const closedCitation = (value: unknown): boolean =>
  hasOnlyKeys(value, CITATION_KEYS) &&
  hasOnlyKeys((value as { locator?: unknown }).locator, LOCATOR_KEYS);

const topKeys: Record<string, ReadonlySet<string>> = {
  "pairing-bundle": new Set(["contract", "certificate", "code"]),
  "pair-request": new Set(["code"]),
  "pair-response": new Set(["grantId", "renewalSecret"]),
  "token-request": new Set(["grantId", "renewalSecret"]),
  "token-response": new Set(["accessToken", "expiresAt", "renewalSecret"]),
  "authorization-response": new Set(["authorizationRevision", "grantExpiresAt"]),
  "search-request": new Set(["query", "limit", "sourceIds"]),
  "search-response": new Set(["authorizationRevision", "hits"]),
  citation: CITATION_KEYS,
  "open-request": new Set(["citation"]),
  "open-response": new Set(["authorizationRevision", "title", "textByteOffset", "text"]),
  problem: new Set(["type", "title", "status", "code", "requestId"]),
  discovery: new Set(["address", "port", "contracts", "processId", "startedAt"]),
};

function closedOk(schemaName: string, data: unknown): boolean {
  const allowed = topKeys[schemaName];
  if (allowed === undefined || !hasOnlyKeys(data, allowed)) return false;
  const record = data as Record<string, unknown>;
  if (schemaName === "citation") return closedCitation(data);
  if (schemaName === "open-request") return closedCitation(record.citation);
  if (schemaName === "search-response") {
    return (
      Array.isArray(record.hits) &&
      record.hits.every(
        (hit) =>
          hasOnlyKeys(hit, HIT_KEYS) && closedCitation((hit as { citation?: unknown }).citation),
      )
    );
  }
  return true;
}

describe("knowledge/1 fixture parity", () => {
  it.skipIf(!enabled)("accepts valid and rejects invalid Praxis fixtures", () => {
    const read = (name: string): Array<Fixture> =>
      JSON.parse(
        NodeFS.readFileSync(NodePath.join(fixturesDir ?? "", name), "utf8"),
      ) as Array<Fixture>;
    const valid = read("fixtures-valid.json");
    const invalid = read("fixtures-invalid.json");
    const acceptedInvalid: Array<string> = [];
    const rejectedValid: Array<string> = [];
    for (const fixture of valid) {
      const ok =
        closedOk(fixture.schema, fixture.data) &&
        decoders[fixture.schema as keyof typeof decoders](fixture.data)._tag === "Some";
      if (!ok) rejectedValid.push(`${fixture.schema}:${fixture.name}`);
    }
    for (const fixture of invalid) {
      const ok =
        closedOk(fixture.schema, fixture.data) &&
        decoders[fixture.schema as keyof typeof decoders](fixture.data)._tag === "Some";
      if (ok) acceptedInvalid.push(`${fixture.schema}:${fixture.name}`);
    }
    expect(rejectedValid).toEqual([]);
    expect(acceptedInvalid).toEqual([]);
  });
});
