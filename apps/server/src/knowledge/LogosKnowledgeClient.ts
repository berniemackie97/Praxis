// @effect-diagnostics globalJsonInEffect:off - Request bodies are schema-validated plain objects; stringify cannot fail on them.
// @effect-diagnostics-next-line nodeBuiltinImport:off - Derives the per-data-root Keychain account name synchronously.
import * as NodeCrypto from "node:crypto";
import * as NodeModule from "node:module";
import * as NodeTls from "node:tls";
import * as NodeOS from "node:os";

import {
  fitsKnowledgeUtf8Limit,
  hasDuplicateJsonMembers,
  hasOnlyKeys,
  isKnowledgeQueryWithinLimits,
  isRealKnowledgeTimestamp,
  KNOWLEDGE_CONTRACT_HEADER,
  KNOWLEDGE_UTF8_LIMITS,
  KnowledgeAuthorizationResponse,
  type KnowledgeAuthorizationResponse as AuthorizationResponse,
  KnowledgeCitation,
  KnowledgeDiscoveryRecord,
  type KnowledgeDiscoveryRecord as DiscoveryRecord,
  type KnowledgeCitation as Citation,
  KnowledgeOpenResponse,
  type KnowledgeOpenResponse as OpenResponse,
  KnowledgePairingBundle,
  KnowledgePairResponse,
  type KnowledgePairingBundle as PairingBundle,
  KnowledgeProblem,
  type KnowledgeProblem as Problem,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  type KnowledgeSearchResponse as SearchResponse,
  KnowledgeTokenRequest,
  KnowledgeTokenResponse,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type * as Undici from "undici";

import { isRemoteReachableHost } from "../auth/utils.ts";
import * as ServerConfig from "../config.ts";

export type LogosKnowledgeState =
  | "disabled"
  | "not-paired"
  | "unavailable"
  | "incompatible-version"
  | "access-revoked"
  | "ready";

export class LogosKnowledgeError extends Schema.TaggedError<LogosKnowledgeError>()(
  "LogosKnowledgeError",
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
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return this.detail ?? `Logos knowledge integration is ${this.state}.`;
  }
}

export class LogosSecretStoreError extends Schema.TaggedError<LogosSecretStoreError>()(
  "LogosSecretStoreError",
  { detail: Schema.String },
) {
  override get message(): string {
    return `Secure Logos credential store is unavailable: ${this.detail}`;
  }
}

export class LogosTransportError extends Schema.TaggedError<LogosTransportError>()(
  "LogosTransportError",
  { detail: Schema.String },
) {
  override get message(): string {
    return `Logos knowledge transport failed: ${this.detail}`;
  }
}

/** The one stored item per Techne data root. Written only to the OS secure store. */
export interface StoredLogosCredential {
  readonly grantId: string;
  readonly renewalSecret: string;
  readonly certificate: string;
}

export interface LogosSecretStore {
  readonly get: Effect.Effect<StoredLogosCredential | null, LogosSecretStoreError>;
  readonly set: (credential: StoredLogosCredential) => Effect.Effect<void, LogosSecretStoreError>;
  readonly clear: Effect.Effect<void, LogosSecretStoreError>;
}

export const makeInMemoryLogosSecretStore = (
  initial: StoredLogosCredential | null = null,
): LogosSecretStore & { readonly current: () => StoredLogosCredential | null } => {
  let current = initial;
  return {
    get: Effect.sync(() => current),
    set: (credential) =>
      Effect.sync(() => {
        current = credential;
      }),
    clear: Effect.sync(() => {
      current = null;
    }),
    current: () => current,
  };
};

const KEYCHAIN_SERVICE = "dev.praxis.techne.logos-knowledge";

interface KeyringEntryLike {
  readonly getPassword: () => Promise<string | null>;
  readonly setPassword: (password: string) => Promise<void>;
  readonly deletePassword: () => Promise<void>;
}

/**
 * macOS Keychain store via @napi-rs/keyring (loaded lazily, mirroring ChromiumKeys).
 * One item per Techne data root: the account is the SHA-256 of the state directory.
 * Without a working secure store every operation fails closed as `disabled`.
 */
export const makeKeychainLogosSecretStore = (stateDirectory: string): LogosSecretStore => {
  const account = `logos-knowledge:${NodeCrypto.createHash("sha256").update(stateDirectory).digest("hex")}`;
  const withEntry = <A>(f: (entry: KeyringEntryLike) => Promise<A>) =>
    Effect.tryPromise({
      try: async () => {
        const keyring = await import("@napi-rs/keyring");
        return f(new keyring.AsyncEntry(KEYCHAIN_SERVICE, account) as KeyringEntryLike);
      },
      catch: (cause) => new LogosSecretStoreError({ detail: String(cause) }),
    });
  return {
    get: withEntry((entry) =>
      entry.getPassword().then((password) => {
        if (!password) return null;
        const parsed = JSON.parse(password) as StoredLogosCredential;
        return parsed.grantId && parsed.renewalSecret && parsed.certificate ? parsed : null;
      }),
    ).pipe(
      Effect.catchIf(
        (error) => /not found|no matching entry/i.test(error.detail),
        () => Effect.succeed(null),
      ),
    ),
    set: (credential) => withEntry((entry) => entry.setPassword(JSON.stringify(credential))),
    clear: withEntry((entry) => entry.deletePassword()),
  };
};

export interface LogosTransportRequest {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly bodyText: string | undefined;
  readonly pinnedCertificate: string;
}

export interface LogosTransportResponse {
  readonly status: number;
  readonly bodyText: string;
}

export type LogosTransport = (
  request: LogosTransportRequest,
) => Effect.Effect<LogosTransportResponse, LogosTransportError>;

const requireUndici = NodeModule.createRequire(import.meta.url);

/**
 * Pinned-TLS transport: the pairing certificate is the only trust anchor (exact fingerprint
 * checked during the handshake), hostname/IP verification stays on, redirects are refused,
 * and the body is capped while streaming. `undici` is external to the CLI bundle.
 */
export const makePinnedLogosTransport = (): LogosTransport => (request) =>
  Effect.tryPromise({
    try: async () => {
      const undici = requireUndici("undici") as typeof Undici;
      const pinnedFingerprint = new NodeCrypto.X509Certificate(request.pinnedCertificate)
        .fingerprint256;
      const dispatcher = new undici.Agent({
        connect: {
          ca: request.pinnedCertificate,
          rejectUnauthorized: true,
          // No servername: Node TLS forbids IP literals there; IP SAN identity comes from the URL host.
          checkServerIdentity: (
            host: string,
            cert: { fingerprint256?: string } & Parameters<typeof NodeTls.checkServerIdentity>[1],
          ) => {
            const identityError = NodeTls.checkServerIdentity(host, cert);
            if (identityError !== undefined) return identityError;
            return cert.fingerprint256 === pinnedFingerprint
              ? undefined
              : new Error("Logos server certificate does not match the paired certificate");
          },
        },
      });
      try {
        const response = await undici.fetch(request.url, {
          method: request.method,
          headers: request.headers,
          ...(request.bodyText === undefined ? {} : { body: request.bodyText }),
          dispatcher,
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        });
        const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
        if (contentType !== "application/json") {
          throw new Error(`Unexpected Logos content type: ${contentType ?? "missing"}`);
        }
        if (response.body === null) {
          throw new Error("Missing Logos response body");
        }
        const reader = response.body.getReader();
        const chunks: Array<Uint8Array> = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > KNOWLEDGE_UTF8_LIMITS.requestBody) {
            await reader.cancel().catch(() => undefined);
            throw new Error("Logos response exceeds the knowledge/1 size limit");
          }
          chunks.push(value);
        }
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const bodyText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return { status: response.status, bodyText };
      } finally {
        await dispatcher.close().catch(() => undefined);
      }
    },
    catch: (cause) => {
      const nested =
        cause instanceof Error && cause.cause instanceof Error ? `: ${cause.cause.message}` : "";
      return new LogosTransportError({ detail: `${String(cause)}${nested}` });
    },
  });

export interface LogosKnowledgeClientDeps {
  readonly secretStore: LogosSecretStore;
  readonly transport: LogosTransport;
  /** Reads and schema-decodes the discovery record; null when absent or invalid. */
  readonly readDiscovery: Effect.Effect<DiscoveryRecord | null>;
  /** Local-owner gate: desktop-managed-local with no relay/tunnel/tailnet exposure. */
  readonly isLocalOwnerContext: () => boolean;
  readonly now: () => number;
}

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
const PROBLEM_KEYS = new Set(["type", "title", "status", "code", "requestId"]);
const keys = (...names: string[]) => new Set(names);

const closedCitation = (value: unknown): boolean =>
  hasOnlyKeys(value, CITATION_KEYS) &&
  hasOnlyKeys((value as { locator?: unknown }).locator, LOCATOR_KEYS);

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

const decodeTokenRequestOption = Schema.decodeUnknownOption(KnowledgeTokenRequest);
const decodePairingBundleOption = Schema.decodeUnknownOption(KnowledgePairingBundle);
const decodeCitationOption = Schema.decodeUnknownOption(KnowledgeCitation);
const decodeSearchRequestOption = Schema.decodeUnknownOption(KnowledgeSearchRequest);
const decoderCache = new WeakMap<object, (data: unknown) => unknown>();

function decodeStrict<A>(
  schema: Schema.ConstraintDecoder<A>,
  bodyText: string,
  closed: (data: Record<string, unknown>) => boolean,
): A | null {
  if (utf8ByteLength(bodyText) > KNOWLEDGE_UTF8_LIMITS.requestBody) return null;
  if (hasDuplicateJsonMembers(bodyText)) return null;
  let data: unknown;
  try {
    data = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (
    data === null ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !closed(data as Record<string, unknown>)
  ) {
    return null;
  }
  let decode = decoderCache.get(schema as object) as ((data: unknown) => A) | undefined;
  if (decode === undefined) {
    const sync = Schema.decodeUnknownSync(schema);
    decode = (input: unknown) => sync(input);
    decoderCache.set(schema as object, decode as never);
  }
  try {
    return decode(data);
  } catch {
    return null;
  }
}

export class LogosKnowledgeClient extends Context.Service<
  LogosKnowledgeClient,
  {
    readonly state: Effect.Effect<LogosKnowledgeState>;
    readonly pair: (
      bundle: PairingBundle,
    ) => Effect.Effect<LogosKnowledgeState, LogosKnowledgeError>;
    readonly search: (input: {
      readonly query: string;
      readonly limit: number;
      readonly sourceIds?: ReadonlyArray<string> | undefined;
    }) => Effect.Effect<SearchResponse, LogosKnowledgeError>;
    readonly open: (citation: Citation) => Effect.Effect<OpenResponse, LogosKnowledgeError>;
    readonly authorization: () => Effect.Effect<AuthorizationResponse, LogosKnowledgeError>;
  }
>()("t3/knowledge/LogosKnowledgeClient") {}

function isValidStoredCredential(stored: StoredLogosCredential): boolean {
  if (
    decodeTokenRequestOption({ grantId: stored.grantId, renewalSecret: stored.renewalSecret })
      ._tag === "None"
  ) {
    return false;
  }
  try {
    const parsed = new NodeCrypto.X509Certificate(stored.certificate);
    return parsed.fingerprint256.length > 0;
  } catch {
    return false;
  }
}

export function makeLogosKnowledgeClient(
  deps: LogosKnowledgeClientDeps,
): LogosKnowledgeClient["Service"] {
  const denied = (state: LogosKnowledgeError["state"], detail?: string) =>
    detail === undefined
      ? new LogosKnowledgeError({ state })
      : new LogosKnowledgeError({ state, detail });
  const accessTokenRef = Ref.makeUnsafe<{
    readonly token: string;
    readonly expiresAtMs: number;
    readonly grantId: string;
    readonly generation: number;
  } | null>(null);
  const revokedRef = Ref.makeUnsafe(false);
  const authorizationRevisionRef = Ref.makeUnsafe<string | null>(null);
  // Bumped whenever the pairing is replaced or revoked. Responses captured under an older
  // generation are discarded wholesale: no stale content, no revocation of the new pairing.
  const credentialGenerationRef = Ref.makeUnsafe(0);
  const invalidateCredentialState = Effect.gen(function* () {
    yield* Ref.update(credentialGenerationRef, (generation) => generation + 1);
    yield* Ref.set(accessTokenRef, null);
    yield* Ref.set(authorizationRevisionRef, null);
  });
  const renewalLock = Semaphore.makeUnsafe(1);

  const requireLocal = Effect.gen(function* () {
    if (!deps.isLocalOwnerContext()) {
      return yield* denied("disabled", "Knowledge access requires the local desktop session.");
    }
  });

  const requireDiscovery = Effect.gen(function* () {
    const record = yield* deps.readDiscovery;
    if (record === null) {
      return yield* denied("unavailable", "No Logos discovery record is available.");
    }
    if (!record.contracts.includes(KNOWLEDGE_CONTRACT_HEADER)) {
      return yield* denied("incompatible-version", "Logos does not offer knowledge/1.0.");
    }
    return { baseUrl: `https://${record.address}:${record.port}` };
  });

  const problemOf = (response: LogosTransportResponse): Problem | null => {
    if (response.status < 400) return null;
    const decoded = decodeStrict(KnowledgeProblem, response.bodyText, (data) =>
      hasOnlyKeys(data, PROBLEM_KEYS),
    );
    return decoded !== null && decoded.status === response.status ? decoded : null;
  };

  interface CredentialSnapshot {
    readonly grantId: string;
    readonly certificate: string;
    readonly generation: number;
  }

  const renewToken = (discovery: { readonly baseUrl: string }, snapshot: CredentialSnapshot) =>
    renewalLock.withPermits(1)(
      Effect.gen(function* () {
        const cached = yield* Ref.get(accessTokenRef);
        if (
          cached !== null &&
          cached.generation === snapshot.generation &&
          cached.grantId === snapshot.grantId &&
          cached.expiresAtMs > deps.now() + 5_000
        ) {
          return cached.token;
        }
        const stored = yield* deps.secretStore.get.pipe(
          Effect.mapError(() => denied("disabled", "Secure credential store unavailable.")),
        );
        if (stored === null) {
          return yield* denied("not-paired", "No Logos pairing exists.");
        }
        if (!isValidStoredCredential(stored)) {
          yield* deps.secretStore.clear.pipe(Effect.ignore);
          yield* invalidateCredentialState;
          return yield* denied("not-paired", "Stored pairing is malformed.");
        }
        if (stored.grantId !== snapshot.grantId) {
          return yield* denied("unavailable", "Credential was replaced during token renewal.");
        }
        const body = { grantId: stored.grantId, renewalSecret: stored.renewalSecret };
        if (decodeTokenRequestOption(body)._tag === "None") {
          return yield* denied("not-paired", "Stored pairing is malformed.");
        }
        const response = yield* deps
          .transport({
            url: `${discovery.baseUrl}/v1/token`,
            method: "POST",
            headers: {
              "X-Praxis-Contract": KNOWLEDGE_CONTRACT_HEADER,
              "Content-Type": "application/json",
            },
            bodyText: JSON.stringify(body),
            pinnedCertificate: snapshot.certificate,
          })
          .pipe(Effect.mapError(() => denied("unavailable", "Logos token renewal failed.")));
        if (response.status === 401) {
          yield* invalidateCredentialState;
          yield* deps.secretStore.clear.pipe(Effect.ignore);
          yield* Ref.set(revokedRef, true);
          return yield* denied("not-paired", "Pairing was revoked or its secret was consumed.");
        }
        if (response.status !== 200) {
          const problem = problemOf(response);
          return yield* denied(
            "unavailable",
            problem === null
              ? `Logos token renewal returned ${response.status}.`
              : `Logos token renewal returned ${problem.code}.`,
          );
        }
        const decoded = decodeStrict(KnowledgeTokenResponse, response.bodyText, (data) =>
          hasOnlyKeys(data, keys("accessToken", "expiresAt", "renewalSecret")),
        );
        const expiresAtMs = decoded === null ? Number.NaN : Date.parse(decoded.expiresAt);
        if (
          decoded === null ||
          !isRealKnowledgeTimestamp(decoded.expiresAt) ||
          !(expiresAtMs > deps.now() && expiresAtMs <= deps.now() + 900_000)
        ) {
          return yield* denied("unavailable", "Logos token response was invalid.");
        }
        // Compare-and-swap: if pairing replaced the credential mid-renewal, discard this
        // response entirely instead of overwriting the newer credential or caching its token.
        const current = yield* deps.secretStore.get.pipe(Effect.option);
        const currentValue = Option.isSome(current) ? current.value : null;
        if (
          currentValue === null ||
          currentValue.grantId !== stored.grantId ||
          currentValue.renewalSecret !== stored.renewalSecret ||
          (yield* Ref.get(credentialGenerationRef)) !== snapshot.generation
        ) {
          return yield* denied("unavailable", "Credential was replaced during token renewal.");
        }
        // Rotation: store the new secret before the new token is ever used.
        const storedNext = yield* deps.secretStore
          .set({
            grantId: stored.grantId,
            renewalSecret: decoded.renewalSecret,
            certificate: stored.certificate,
          })
          .pipe(Effect.exit);
        if (storedNext._tag === "Failure") {
          yield* invalidateCredentialState;
          yield* deps.secretStore.clear.pipe(Effect.ignore);
          return yield* denied("not-paired", "Renewal secret could not be stored securely.");
        }
        yield* Ref.set(accessTokenRef, {
          token: decoded.accessToken,
          expiresAtMs,
          grantId: stored.grantId,
          generation: snapshot.generation,
        });
        return decoded.accessToken;
      }),
    );

  const call = Effect.fn("LogosKnowledgeClient.call")(function* <A>(input: {
    readonly path: string;
    readonly method: "GET" | "POST";
    readonly bodyText: string | undefined;
    readonly schema: Schema.ConstraintDecoder<A>;
    readonly closed: (data: Record<string, unknown>) => boolean;
    readonly validate?: (decoded: A) => boolean;
  }) {
    yield* requireLocal;
    const discovery = yield* requireDiscovery;
    const stored = yield* deps.secretStore.get.pipe(
      Effect.mapError(() => denied("disabled", "Secure credential store unavailable.")),
    );
    if (stored === null) {
      return yield* denied("not-paired", "No Logos pairing exists.");
    }
    if (!isValidStoredCredential(stored)) {
      yield* deps.secretStore.clear.pipe(Effect.ignore);
      yield* invalidateCredentialState;
      return yield* denied("not-paired", "Stored pairing is malformed.");
    }
    if (yield* Ref.get(revokedRef)) {
      return yield* denied("access-revoked", "Logos access was revoked.");
    }
    const snapshot: CredentialSnapshot = {
      grantId: stored.grantId,
      certificate: stored.certificate,
      generation: yield* Ref.get(credentialGenerationRef),
    };
    const token = yield* renewToken(discovery, snapshot);
    const response = yield* deps
      .transport({
        url: `${discovery.baseUrl}${input.path}`,
        method: input.method,
        headers: {
          "X-Praxis-Contract": KNOWLEDGE_CONTRACT_HEADER,
          Authorization: `Bearer ${token}`,
          ...(input.bodyText === undefined ? {} : { "Content-Type": "application/json" }),
        },
        bodyText: input.bodyText,
        pinnedCertificate: snapshot.certificate,
      })
      .pipe(Effect.mapError(() => denied("unavailable", "Logos request failed.")));
    // Generation check before interpreting ANY response: a late success must not return
    // stale content, and a late 401 must not revoke or clear the newer pairing.
    const currentAfter = yield* deps.secretStore.get.pipe(Effect.option);
    const currentValue = Option.isSome(currentAfter) ? currentAfter.value : null;
    if (
      (yield* Ref.get(credentialGenerationRef)) !== snapshot.generation ||
      currentValue === null ||
      currentValue.grantId !== snapshot.grantId ||
      currentValue.certificate !== snapshot.certificate
    ) {
      return yield* denied("unavailable", "Credential was replaced during the request.");
    }
    if (response.status === 401 || response.status === 403) {
      yield* invalidateCredentialState;
      yield* Ref.set(revokedRef, true);
      return yield* denied("access-revoked", "Logos denied the request.");
    }
    if (response.status === 404) {
      return yield* denied("not-found", "Unknown, unauthorized or revoked source.");
    }
    if (response.status !== 200) {
      const problem = problemOf(response);
      return yield* denied(
        "unavailable",
        problem === null ? `Logos returned ${response.status}.` : `Logos returned ${problem.code}.`,
      );
    }
    const decoded = decodeStrict(input.schema, response.bodyText, input.closed);
    if (decoded === null || (input.validate !== undefined && !input.validate(decoded))) {
      return yield* denied("unavailable", "Logos response did not match knowledge/1.");
    }
    return decoded;
  });

  const state: LogosKnowledgeClient["Service"]["state"] = Effect.gen(function* () {
    if (!deps.isLocalOwnerContext()) return "disabled" as const;
    if (yield* Ref.get(revokedRef)) return "access-revoked" as const;
    const record = yield* deps.readDiscovery;
    if (record === null) return "unavailable" as const;
    if (!record.contracts.includes(KNOWLEDGE_CONTRACT_HEADER)) {
      return "incompatible-version" as const;
    }
    const stored = yield* deps.secretStore.get.pipe(Effect.exit);
    if (stored._tag === "Failure") return "disabled" as const;
    return stored.value === null ? "not-paired" : "ready";
  });

  const pairLocked = Effect.fn("LogosKnowledgeClient.pair")(function* (bundle: PairingBundle) {
    yield* requireLocal;
    if (decodePairingBundleOption(bundle)._tag === "None") {
      return yield* denied("invalid-request", "Pairing bundle is invalid.");
    }
    const discovery = yield* requireDiscovery;
    const response = yield* deps
      .transport({
        url: `${discovery.baseUrl}/v1/pair`,
        method: "POST",
        headers: {
          "X-Praxis-Contract": KNOWLEDGE_CONTRACT_HEADER,
          "Content-Type": "application/json",
        },
        bodyText: JSON.stringify({ code: bundle.code }),
        pinnedCertificate: bundle.certificate,
      })
      .pipe(Effect.mapError(() => denied("unavailable", "Logos pairing failed.")));
    if (response.status === 401) {
      return yield* denied("not-paired", "Pairing code was invalid, expired or already used.");
    }
    if (response.status !== 200) {
      const problem = problemOf(response);
      return yield* denied(
        "unavailable",
        problem === null
          ? `Logos pairing returned ${response.status}.`
          : `Logos pairing returned ${problem.code}.`,
      );
    }
    const decoded = decodeStrict(KnowledgePairResponse, response.bodyText, (data) =>
      hasOnlyKeys(data, keys("grantId", "renewalSecret")),
    );
    if (decoded === null) {
      return yield* denied("unavailable", "Logos pairing response was invalid.");
    }
    yield* deps.secretStore
      .set({
        grantId: decoded.grantId,
        renewalSecret: decoded.renewalSecret,
        certificate: bundle.certificate,
      })
      .pipe(Effect.mapError(() => denied("disabled", "Pairing cannot be stored securely.")));
    yield* invalidateCredentialState;
    yield* Ref.set(revokedRef, false);
    return "ready" as const;
  });

  // Pairing and renewal share one lock: they can never overwrite each other's credentials.
  const pair: LogosKnowledgeClient["Service"]["pair"] = (bundle) =>
    renewalLock.withPermits(1)(pairLocked(bundle));

  const search: LogosKnowledgeClient["Service"]["search"] = Effect.fn(
    "LogosKnowledgeClient.search",
  )(function* (input: {
    readonly query: string;
    readonly limit: number;
    readonly sourceIds?: ReadonlyArray<string> | undefined;
  }) {
    if (!isKnowledgeQueryWithinLimits(input.query)) {
      return yield* denied("invalid-request", "Query exceeds knowledge/1 term limits.");
    }
    const body: Record<string, unknown> = { query: input.query, limit: input.limit };
    if (input.sourceIds !== undefined) body.sourceIds = [...input.sourceIds];
    if (decodeSearchRequestOption(body)._tag === "None") {
      return yield* denied("invalid-request", "Search request is invalid.");
    }
    const generationAtStart = yield* Ref.get(credentialGenerationRef);
    const decoded = yield* call({
      path: "/v1/knowledge/search",
      method: "POST",
      bodyText: JSON.stringify(body),
      schema: KnowledgeSearchResponse,
      closed: (data) =>
        hasOnlyKeys(data, keys("authorizationRevision", "hits")) &&
        Array.isArray(data.hits) &&
        data.hits.every(
          (hit) =>
            hasOnlyKeys(hit, HIT_KEYS) && closedCitation((hit as { citation?: unknown }).citation),
        ),
      validate: (decoded) =>
        decoded.hits.length <= input.limit &&
        decoded.hits.every(
          (hit) =>
            fitsKnowledgeUtf8Limit(hit.excerpt, "excerpt") &&
            utf8ByteLength(hit.excerpt) === hit.citation.locator.byteLength &&
            hit.citation.locator.byteOffset + hit.citation.locator.byteLength <= 1048576 &&
            (input.sourceIds === undefined || input.sourceIds.includes(hit.citation.sourceId)),
        ),
    });
    if ((yield* Ref.get(credentialGenerationRef)) !== generationAtStart) {
      return yield* denied("unavailable", "Credential was replaced during the request.");
    }
    yield* Ref.set(authorizationRevisionRef, decoded.authorizationRevision);
    return decoded;
  });

  const open: LogosKnowledgeClient["Service"]["open"] = Effect.fn("LogosKnowledgeClient.open")(
    function* (citation: Citation) {
      if (!closedCitation(citation) || decodeCitationOption(citation)._tag === "None") {
        return yield* denied("invalid-request", "Citation is invalid.");
      }
      const generationAtStart = yield* Ref.get(credentialGenerationRef);
      const decoded = yield* call({
        path: "/v1/knowledge/open",
        method: "POST",
        bodyText: JSON.stringify({ citation }),
        schema: KnowledgeOpenResponse,
        closed: (data) =>
          hasOnlyKeys(data, keys("authorizationRevision", "title", "textByteOffset", "text")),
        validate: (decoded) => {
          if (!fitsKnowledgeUtf8Limit(decoded.text, "text")) return false;
          const bytes = new TextEncoder().encode(decoded.text);
          const start = citation.locator.byteOffset - decoded.textByteOffset;
          const end = start + citation.locator.byteLength;
          if (start < 0 || end > bytes.length) return false;
          const continuation = (byte: number) => (byte & 0xc0) === 0x80;
          return (
            !continuation(bytes[start] ?? 0) &&
            (end >= bytes.length || !continuation(bytes[end] ?? 0))
          );
        },
      });
      if ((yield* Ref.get(credentialGenerationRef)) !== generationAtStart) {
        return yield* denied("unavailable", "Credential was replaced during the request.");
      }
      const tracked = yield* Ref.get(authorizationRevisionRef);
      if (tracked !== null && tracked !== decoded.authorizationRevision) {
        return yield* denied("unavailable", "Authorization revision changed since search.");
      }
      yield* Ref.set(authorizationRevisionRef, decoded.authorizationRevision);
      return decoded;
    },
  );

  const authorization: LogosKnowledgeClient["Service"]["authorization"] = Effect.fn(
    "LogosKnowledgeClient.authorization",
  )(function* () {
    const generationAtStart = yield* Ref.get(credentialGenerationRef);
    const decoded = yield* call({
      path: "/v1/authorization",
      method: "GET",
      bodyText: undefined,
      schema: KnowledgeAuthorizationResponse,
      closed: (data) => hasOnlyKeys(data, keys("authorizationRevision", "grantExpiresAt")),
      validate: (decoded) => isRealKnowledgeTimestamp(decoded.grantExpiresAt),
    });
    if ((yield* Ref.get(credentialGenerationRef)) !== generationAtStart) {
      return yield* denied("unavailable", "Credential was replaced during the request.");
    }
    yield* Ref.set(authorizationRevisionRef, decoded.authorizationRevision);
    return decoded;
  });

  return LogosKnowledgeClient.of({ state, pair, search, open, authorization });
}

/**
 * Production layer. The gate is the desktop-managed-local policy (desktop mode, loopback
 * host); relay/tunnel exposure is re-checked where sessions are terminated when RPC lands.
 * Discovery is read on macOS only, matching the spec's record location.
 */
export const layer = Layer.effect(
  LogosKnowledgeClient,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // oxlint-disable-next-line t3code/no-global-process-runtime -- Layer construction runs before the Effect runtime wires HostProcess here.
    const isDarwin = process.platform === "darwin";
    const readDiscovery = Effect.gen(function* () {
      if (!isDarwin) return null;
      const home = NodeOS.homedir();
      const recordPath = path.join(
        home,
        "Library",
        "Application Support",
        "Praxis",
        "run",
        "logos.json",
      );
      const text = yield* fs.readFileString(recordPath).pipe(Effect.option);
      if (Option.isNone(text)) return null;
      return decodeStrict(KnowledgeDiscoveryRecord, text.value, (data) =>
        hasOnlyKeys(data, keys("address", "port", "contracts", "processId", "startedAt")),
      );
    });
    return makeLogosKnowledgeClient({
      secretStore: makeKeychainLogosSecretStore(config.stateDir),
      transport: makePinnedLogosTransport(),
      readDiscovery,
      isLocalOwnerContext: () => config.mode === "desktop" && !isRemoteReachableHost(config.host),
      // @effect-diagnostics-next-line globalDate:off - Client deps take a plain clock function; token expiry compares epoch millis only.
      now: () => Date.now(),
    });
  }),
);
