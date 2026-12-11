import * as Schema from "effect/Schema";

/**
 * Wire schemas for `knowledge/1` (Praxis slice 1, docs/architecture/16 in the root Praxis
 * repository). Closed objects: Effect `Struct` accepts excess properties by default, so
 * consumers must also run {@link hasOnlyKeys} at every object level and
 * {@link hasDuplicateJsonMembers} on the raw text before decoding.
 */
const patternFilter = (pattern: RegExp) =>
  Schema.makeFilter((value: string) => pattern.test(value), {
    expected: `a string matching ${String(pattern)}`,
  });

export const KnowledgeId = Schema.String.check(
  patternFilter(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
);
export type KnowledgeId = typeof KnowledgeId.Type;

export const KnowledgeDigest = Schema.String.check(patternFilter(/^[0-9a-f]{64}$/));
export type KnowledgeDigest = typeof KnowledgeDigest.Type;

/** Canonical base64url shape of a 32-byte secret or an authorization revision. */
export const KnowledgeSecret = Schema.String.check(
  patternFilter(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
);
export type KnowledgeSecret = typeof KnowledgeSecret.Type;

export const KnowledgeTimestamp = Schema.String.check(
  patternFilter(
    /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,7})?Z$/,
  ),
);
export type KnowledgeTimestamp = typeof KnowledgeTimestamp.Type;

/** Timestamps must also be real calendar dates; the pattern only bounds the ranges. */
export function isRealKnowledgeTimestamp(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (match === null) return false;
  const [, yearRaw, monthRaw, dayRaw, hourRaw, minuteRaw, secondRaw] = match;
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  const second = Number(secondRaw);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
  return day >= 1 && day <= daysInMonth;
}

export const KnowledgeTitle = Schema.String.check(
  patternFilter(/^[^/\\\u0000-\u001f]+$/),
  Schema.isMinLength(1),
  Schema.isMaxLength(255),
);
export type KnowledgeTitle = typeof KnowledgeTitle.Type;

export const KnowledgeCitation = Schema.Struct({
  sourceId: KnowledgeId,
  itemId: KnowledgeId,
  revisionId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2147483647 })),
  sourceDigest: KnowledgeDigest,
  processorKey: Schema.Literal("source-text-v1"),
  textDigest: KnowledgeDigest,
  locator: Schema.Struct({
    byteOffset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1048575 })),
    byteLength: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4096 })),
  }),
});
export type KnowledgeCitation = typeof KnowledgeCitation.Type;

export const KnowledgeHit = Schema.Struct({
  citation: KnowledgeCitation,
  title: KnowledgeTitle,
  excerpt: Schema.String.check(Schema.isMaxLength(4096)),
});
export type KnowledgeHit = typeof KnowledgeHit.Type;

const problemTuple = (type: string, title: string, status: number, code: string) =>
  Schema.Struct({
    type: Schema.Literal(type),
    title: Schema.Literal(title),
    status: Schema.Literal(status),
    code: Schema.Literal(code),
    requestId: KnowledgeId,
  });

/** One fixed type/title/status/code tuple per code; only `requestId` varies. */
export const KnowledgeProblem = Schema.Union([
  problemTuple(
    "https://praxis.local/problems/invalid_request",
    "Invalid request",
    400,
    "invalid_request",
  ),
  problemTuple(
    "https://praxis.local/problems/unsupported_contract",
    "Unsupported contract version",
    400,
    "unsupported_contract",
  ),
  problemTuple("https://praxis.local/problems/unauthorized", "Unauthorized", 401, "unauthorized"),
  problemTuple("https://praxis.local/problems/forbidden", "Forbidden", 403, "forbidden"),
  problemTuple("https://praxis.local/problems/not_found", "Not found", 404, "not_found"),
  problemTuple("https://praxis.local/problems/too_large", "Request too large", 413, "too_large"),
  problemTuple(
    "https://praxis.local/problems/rate_limited",
    "Too many requests",
    429,
    "rate_limited",
  ),
  problemTuple(
    "https://praxis.local/problems/internal_error",
    "Internal error",
    500,
    "internal_error",
  ),
  problemTuple(
    "https://praxis.local/problems/unavailable",
    "Service unavailable",
    503,
    "unavailable",
  ),
]);
export type KnowledgeProblem = typeof KnowledgeProblem.Type;

const KNOWLEDGE_BUNDLE_CONTRACT = "knowledge/1" as const;

export const KnowledgePairingBundle = Schema.Struct({
  contract: Schema.Literal(KNOWLEDGE_BUNDLE_CONTRACT),
  certificate: Schema.String.check(
    patternFilter(
      /^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\r?\n?$/,
    ),
    Schema.isMaxLength(4096),
  ),
  code: KnowledgeSecret,
});
export type KnowledgePairingBundle = typeof KnowledgePairingBundle.Type;

export const KnowledgePairRequest = Schema.Struct({ code: KnowledgeSecret });
export type KnowledgePairRequest = typeof KnowledgePairRequest.Type;

export const KnowledgePairResponse = Schema.Struct({
  grantId: KnowledgeId,
  renewalSecret: KnowledgeSecret,
});
export type KnowledgePairResponse = typeof KnowledgePairResponse.Type;

export const KnowledgeTokenRequest = Schema.Struct({
  grantId: KnowledgeId,
  renewalSecret: KnowledgeSecret,
});
export type KnowledgeTokenRequest = typeof KnowledgeTokenRequest.Type;

export const KnowledgeTokenResponse = Schema.Struct({
  accessToken: KnowledgeSecret,
  expiresAt: KnowledgeTimestamp,
  renewalSecret: KnowledgeSecret,
});
export type KnowledgeTokenResponse = typeof KnowledgeTokenResponse.Type;

export const KnowledgeAuthorizationResponse = Schema.Struct({
  authorizationRevision: KnowledgeSecret,
  grantExpiresAt: KnowledgeTimestamp,
});
export type KnowledgeAuthorizationResponse = typeof KnowledgeAuthorizationResponse.Type;

const uniqueStringsFilter = Schema.makeFilter(
  (values: ReadonlyArray<string>) => new Set(values).size === values.length,
  { expected: "an array of unique strings" },
);

export const KnowledgeSearchRequest = Schema.Struct({
  query: Schema.String.check(
    patternFilter(
      /^[^\u0000-\u001f\u007f-\u009f]*[^\s\u0000-\u001f\u007f-\u009f][^\u0000-\u001f\u007f-\u009f]*$/,
    ),
    Schema.isMaxLength(256),
  ),
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  sourceIds: Schema.optionalKey(
    Schema.Array(KnowledgeId).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(100),
      uniqueStringsFilter,
    ),
  ),
});
export type KnowledgeSearchRequest = typeof KnowledgeSearchRequest.Type;

export const KnowledgeSearchResponse = Schema.Struct({
  authorizationRevision: KnowledgeSecret,
  hits: Schema.Array(KnowledgeHit).check(Schema.isMaxLength(20)),
});
export type KnowledgeSearchResponse = typeof KnowledgeSearchResponse.Type;

export const KnowledgeOpenRequest = Schema.Struct({ citation: KnowledgeCitation });
export type KnowledgeOpenRequest = typeof KnowledgeOpenRequest.Type;

export const KnowledgeOpenResponse = Schema.Struct({
  authorizationRevision: KnowledgeSecret,
  title: KnowledgeTitle,
  textByteOffset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1048575 })),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(65536)),
});
export type KnowledgeOpenResponse = typeof KnowledgeOpenResponse.Type;

export const KnowledgeDiscoveryRecord = Schema.Struct({
  address: Schema.Literal("127.0.0.1"),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1024, maximum: 65535 })),
  contracts: Schema.Array(
    Schema.String.check(patternFilter(/^knowledge\/[0-9]{1,3}\.[0-9]{1,3}$/)),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8), uniqueStringsFilter),
  processId: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  startedAt: KnowledgeTimestamp,
});
export type KnowledgeDiscoveryRecord = typeof KnowledgeDiscoveryRecord.Type;

export const KNOWLEDGE_CONTRACT_HEADER = "knowledge/1.0" as const;

/** ADR 0021 byte bounds. JS string length is UTF-16 units, never bytes. */
export const KNOWLEDGE_UTF8_LIMITS = {
  excerpt: 4096,
  text: 65536,
  // Wire bounds: requests 256 KiB, responses 512 KiB (escaped content included).
  requestBody: 262144,
  responseBody: 524288,
} as const;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function fitsKnowledgeUtf8Limit(
  value: string,
  limit: keyof typeof KNOWLEDGE_UTF8_LIMITS,
): boolean {
  return utf8ByteLength(value) <= KNOWLEDGE_UTF8_LIMITS[limit];
}

/** JSON.parse silently keeps the last duplicate member; scan the raw text first. */
export function hasDuplicateJsonMembers(json: string): boolean {
  try {
    JSON.parse(json);
  } catch {
    return false;
  }
  const open: Array<Set<string>> = [];
  for (const match of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
    const [token, string, colon] = match;
    if (token === "{" || token === "[") {
      open.push(new Set());
    } else if (token === "}" || token === "]") {
      open.pop();
    } else if (colon && string !== undefined) {
      const name = JSON.parse(string) as string;
      const current = open.at(-1);
      if (current?.has(name)) {
        return true;
      }
      current?.add(name);
    }
  }
  return false;
}

/** Closed-object check: every key present must be allowed. */
export function hasOnlyKeys(value: unknown, allowed: ReadonlySet<string>): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

/** A term is a maximal run of Unicode letters/digits, counted in code points. */
function knowledgeQueryTerms(query: string): ReadonlyArray<string> {
  return [...query.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => match[0]);
}

/** Terms over 16, or a term over 64 code points, are `400 invalid_request` from Logos. */
export function isKnowledgeQueryWithinLimits(query: string): boolean {
  const terms = knowledgeQueryTerms(query);
  return terms.length <= 16 && terms.every((term) => [...term].length <= 64);
}

/** Typed failure surface for knowledge operations (never message-text parsed by clients). */
export class KnowledgeOperationError extends Schema.TaggedError<KnowledgeOperationError>()(
  "KnowledgeOperationError",
  {
    state: Schema.Literals([
      "disabled",
      "not-paired",
      "unavailable",
      "incompatible-version",
      "access-revoked",
      "invalid-request",
      "not-found",
    ]),
  },
) {
  override get message(): string {
    return `Logos knowledge operation is ${this.state}.`;
  }
}
export type KnowledgeOperationState =
  (typeof KnowledgeOperationError.fields.state)["Type"] extends infer T ? T : never;
