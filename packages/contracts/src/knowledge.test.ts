import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  fitsKnowledgeUtf8Limit,
  hasDuplicateJsonMembers,
  hasOnlyKeys,
  isKnowledgeQueryWithinLimits,
  isRealKnowledgeTimestamp,
  KnowledgeCitation,
  KnowledgeProblem,
  KnowledgeSearchResponse,
} from "./knowledge.ts";

const decodeCitation = Schema.decodeUnknownOption(KnowledgeCitation);
const decodeSearchResponse = Schema.decodeUnknownOption(KnowledgeSearchResponse);
const decodeProblem = Schema.decodeOption(KnowledgeProblem);

const citation = {
  sourceId: "a0000001-0000-4000-8000-000000000000",
  itemId: "b0000001-0000-4000-8000-000000000000",
  revisionId: 2,
  sourceDigest: "cdf872b8ea076f0db1e7f378a3b84b9323968ab9c8d39008a4ebf10c199b412c",
  processorKey: "source-text-v1",
  textDigest: "f7f64d63b592f70efc9b6738670f16ad43e3edde42b492ff0d99ef64273fc1be",
  locator: { byteOffset: 30, byteLength: 10 },
};

describe("knowledge/1 consumer contract", () => {
  it("decodes a citation and rejects tampered shapes", () => {
    expect(decodeCitation(citation)._tag).toBe("Some");
    expect(decodeCitation({ ...citation, processorKey: "other" })._tag).toBe("None");
    expect(
      decodeCitation({
        ...citation,
        locator: { byteOffset: 0, byteLength: 4097 },
      })._tag,
    ).toBe("None");
  });

  it("Effect Struct accepts excess keys, so closed-object checks are explicit", () => {
    const withExtra = { ...citation, path: "/secret/file" };
    // Decoding alone would accept this; the consumer must reject unknown keys first.
    expect(decodeCitation(withExtra)._tag).toBe("Some");
    expect(
      hasOnlyKeys(
        withExtra,
        new Set([
          "sourceId",
          "itemId",
          "revisionId",
          "sourceDigest",
          "processorKey",
          "textDigest",
          "locator",
        ]),
      ),
    ).toBe(false);
    expect(
      hasOnlyKeys(
        citation,
        new Set([
          "sourceId",
          "itemId",
          "revisionId",
          "sourceDigest",
          "processorKey",
          "textDigest",
          "locator",
        ]),
      ),
    ).toBe(true);
  });

  it("decodes every fixed problem tuple and rejects mixed tuples", () => {
    const requestId = "a0000001-0000-4000-8000-000000000000";
    const tuples = [
      ["https://praxis.local/problems/invalid_request", "Invalid request", 400, "invalid_request"],
      ["https://praxis.local/problems/unauthorized", "Unauthorized", 401, "unauthorized"],
      ["https://praxis.local/problems/not_found", "Not found", 404, "not_found"],
      ["https://praxis.local/problems/unavailable", "Service unavailable", 503, "unavailable"],
    ] as const;
    for (const [type, title, status, code] of tuples) {
      expect(decodeProblem({ type, title, status, code, requestId })._tag).toBe("Some");
    }
    expect(
      decodeProblem({
        type: "https://praxis.local/problems/not_found",
        title: "Unauthorized",
        status: 401,
        code: "not_found",
        requestId,
      })._tag,
    ).toBe("None");
  });

  it("detects duplicate JSON members in raw text", () => {
    expect(hasDuplicateJsonMembers('{"a":1,"a":2}')).toBe(true);
    expect(hasDuplicateJsonMembers('{"a":{"b":1},"c":[{"b":2}]}')).toBe(false);
    expect(hasDuplicateJsonMembers('{"a":1}')).toBe(false);
  });

  it("enforces UTF-8 byte limits, not UTF-16 code units", () => {
    const multibyte = "é".repeat(3000);
    expect(multibyte.length).toBe(3000);
    expect(fitsKnowledgeUtf8Limit(multibyte, "excerpt")).toBe(false);
    expect(fitsKnowledgeUtf8Limit("x".repeat(4096), "excerpt")).toBe(true);
    expect(fitsKnowledgeUtf8Limit("x".repeat(4097), "excerpt")).toBe(false);
  });

  it("requires real calendar timestamps", () => {
    expect(isRealKnowledgeTimestamp("2026-02-28T12:00:00Z")).toBe(true);
    expect(isRealKnowledgeTimestamp("2026-02-30T12:00:00Z")).toBe(false);
  });

  it("bounds query terms by count and code points", () => {
    expect(isKnowledgeQueryWithinLimits("repeat me")).toBe(true);
    expect(isKnowledgeQueryWithinLimits("!!!")).toBe(true);
    expect(isKnowledgeQueryWithinLimits(Array.from({ length: 17 }, () => "term").join(" "))).toBe(
      false,
    );
    expect(isKnowledgeQueryWithinLimits("é".repeat(65))).toBe(false);
    expect(isKnowledgeQueryWithinLimits("é".repeat(64))).toBe(true);
  });

  it("decodes a search response and rejects a path-carrying hit shape", () => {
    const revision = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const response = {
      authorizationRevision: revision,
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
    };
    expect(decodeSearchResponse(response)._tag).toBe("Some");
    const withPath = {
      authorizationRevision: revision,
      hits: [{ citation, title: "notes.txt", excerpt: "repeat me.", path: "/home/secret" }],
    };
    expect(hasOnlyKeys(withPath.hits[0], new Set(["citation", "title", "excerpt"]))).toBe(false);
  });
});
