// @effect-diagnostics globalJsonInEffect:off - Request bodies are schema-validated plain objects; stringify cannot fail on them.
// @effect-diagnostics-next-line nodeBuiltinImport:off - Derives the per-data-root Keychain account name synchronously.
import * as NodeCrypto from "node:crypto";
import * as NodeModule from "node:module";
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
const makeKeychainLogosSecretStore = (stateDirectory: string): LogosSecretStore => {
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
 * Pinned-TLS transport: the pairing certificate is the only trust anchor and hostname
 * verification stays on. `undici` is external to the CLI bundle (see outboundHttp.ts).
 */
const makePinnedLogosTransport = (): LogosTransport => (request) =>
  Effect.tryPromise({
    try: async () => {
      const undici = requireUndici("undici") as typeof Undici;
      const dispatcher = new undici.Agent({
        connect: {
          ca: request.pinnedCertificate,
          rejectUnauthorized: true,
          servername: "127.0.0.1",
        },
      });
      try {
        const response = await undici.fetch(request.url, {
          method: request.method,
          headers: request.headers,
          ...(request.bodyText === undefined ? {} : { body: request.bodyText }),
          dispatcher,
          signal: AbortSignal.timeout(30_000),
        });
        return { status: response.status, bodyText: await response.text() };
      } finally {
        await dispatcher.close().catch(() => undefined);
      }
    },
    catch: (cause) => new LogosTransportError({ detail: String(cause) }),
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
  } | null>(null);
  const revokedRef = Ref.makeUnsafe(false);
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

  const problemOf = (response: LogosTransportResponse): Problem | null =>
    response.status >= 400
      ? decodeStrict(KnowledgeProblem, response.bodyText, (data) => hasOnlyKeys(data, PROBLEM_KEYS))
      : null;

  const renewToken = (discovery: { readonly baseUrl: string }, certificate: string) =>
    renewalLock.withPermits(1)(
      Effect.gen(function* () {
        const cached = yield* Ref.get(accessTokenRef);
        if (cached !== null && cached.expiresAtMs > deps.now() + 5_000) {
          return cached.token;
        }
        const stored = yield* deps.secretStore.get.pipe(
          Effect.mapError(() => denied("disabled", "Secure credential store unavailable.")),
        );
        if (stored === null) {
          return yield* denied("not-paired", "No Logos pairing exists.");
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
            pinnedCertificate: certificate,
          })
          .pipe(Effect.mapError(() => denied("unavailable", "Logos token renewal failed.")));
        if (response.status === 401) {
          yield* Ref.set(accessTokenRef, null);
          yield* deps.secretStore.clear.pipe(Effect.ignore);
          yield* Ref.set(revokedRef, true);
          return yield* denied("not-paired", "Pairing was revoked or its secret was consumed.");
        }
        const decoded = decodeStrict(KnowledgeTokenResponse, response.bodyText, (data) =>
          hasOnlyKeys(data, keys("accessToken", "expiresAt", "renewalSecret")),
        );
        if (decoded === null || !isRealKnowledgeTimestamp(decoded.expiresAt)) {
          return yield* denied("unavailable", "Logos token response was invalid.");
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
          yield* Ref.set(accessTokenRef, null);
          yield* deps.secretStore.clear.pipe(Effect.ignore);
          return yield* denied("not-paired", "Renewal secret could not be stored securely.");
        }
        yield* Ref.set(accessTokenRef, {
          token: decoded.accessToken,
          expiresAtMs: Date.parse(decoded.expiresAt),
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
    if (yield* Ref.get(revokedRef)) {
      return yield* denied("access-revoked", "Logos access was revoked.");
    }
    const token = yield* renewToken(discovery, stored.certificate);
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
        pinnedCertificate: stored.certificate,
      })
      .pipe(Effect.mapError(() => denied("unavailable", "Logos request failed.")));
    if (response.status === 401 || response.status === 403) {
      yield* Ref.set(accessTokenRef, null);
      yield* Ref.set(revokedRef, true);
      return yield* denied("access-revoked", "Logos denied the request.");
    }
    if (response.status === 404) {
      return yield* denied("not-found", "Unknown, unauthorized or revoked source.");
    }
    if (response.status >= 400) {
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
    const stored = yield* deps.secretStore.get.pipe(Effect.orElseSucceed(() => null));
    return stored === null ? "not-paired" : "ready";
  });

  const pair: LogosKnowledgeClient["Service"]["pair"] = Effect.fn("LogosKnowledgeClient.pair")(
    function* (bundle: PairingBundle) {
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
      const decoded =
        response.status < 400
          ? decodeStrict(KnowledgePairResponse, response.bodyText, (data) =>
              hasOnlyKeys(data, keys("grantId", "renewalSecret")),
            )
          : null;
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
      yield* Ref.set(revokedRef, false);
      yield* Ref.set(accessTokenRef, null);
      return "ready" as const;
    },
  );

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
    return yield* call({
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
        decoded.hits.every((hit) => fitsKnowledgeUtf8Limit(hit.excerpt, "excerpt")),
    });
  });

  const open: LogosKnowledgeClient["Service"]["open"] = Effect.fn("LogosKnowledgeClient.open")(
    function* (citation: Citation) {
      if (!closedCitation(citation) || decodeCitationOption(citation)._tag === "None") {
        return yield* denied("invalid-request", "Citation is invalid.");
      }
      return yield* call({
        path: "/v1/knowledge/open",
        method: "POST",
        bodyText: JSON.stringify({ citation }),
        schema: KnowledgeOpenResponse,
        closed: (data) =>
          hasOnlyKeys(data, keys("authorizationRevision", "title", "textByteOffset", "text")),
        validate: (decoded) => fitsKnowledgeUtf8Limit(decoded.text, "text"),
      });
    },
  );

  const authorization: LogosKnowledgeClient["Service"]["authorization"] = () =>
    call({
      path: "/v1/authorization",
      method: "GET",
      bodyText: undefined,
      schema: KnowledgeAuthorizationResponse,
      closed: (data) => hasOnlyKeys(data, keys("authorizationRevision", "grantExpiresAt")),
      validate: (decoded) => isRealKnowledgeTimestamp(decoded.grantExpiresAt),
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
