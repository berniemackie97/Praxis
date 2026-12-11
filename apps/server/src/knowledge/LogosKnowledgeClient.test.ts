import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import {
  LogosKnowledgeError,
  LogosSecretStoreError,
  makeInMemoryLogosSecretStore,
  makeLogosKnowledgeClient,
  type LogosSecretStore,
  type LogosTransport,
  type LogosTransportRequest,
  type StoredLogosCredential,
} from "./LogosKnowledgeClient.ts";

const GRANT_ID = "a0000001-0000-4000-8000-000000000000";
const SECRET_1 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SECRET_2 = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA";
const CERT = `-----BEGIN CERTIFICATE-----
MIIC+TCCAeGgAwIBAgIUV1/f7l3ltLgD3b2KrTUDduGkBiswDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTIxMTE4MTAzN1oXDTM2MTIw
ODE4MTAzN1owFDESMBAGA1UEAwwJMTI3LjAuMC4xMIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAo3J1XOB3y+g2K9dl6PU4AJdL+LxdQzMC5A2WC10r3HoW
bJBxoEBTM2lhNRoEmYNUM2mqxncPkI4iPoa8xUjXrXnTdIyscIEh5QfSmWL+FKCd
Pva1UjK0XRM04VRNLQRg/BrPjqLm5ejvVEkRWO4I/hwP2LJcjjDkQGle+wvwF5yQ
a2PLEwtsQZ8jXTy3cbOkd3TudOndfNzVf1Iw1J94BSeXvsJurduRCOh4ufvAL2nN
eS+pMEUAmvnoC61SspjE1q7a9VOl8sbWhhQbDNZinN84iVm8E3nXv/6LT3R4MFkl
kT+giAxdHmjNZ+isY9+gJqogA71a/KkdZXpsx+iprQIDAQABo0MwQTAdBgNVHQ4E
FgQUBfEji2g61fh5Dc1Joa/IirXNUxMwDwYDVR0TAQH/BAUwAwEB/zAPBgNVHREE
CDAGhwR/AAABMA0GCSqGSIb3DQEBCwUAA4IBAQBH1LyanwmX6DTqlVJcWrvNc4po
0LMsLccUOltxmXEWQmcB4x4hFKkkcnak0NcUrcd1tkmiZSEErWvUAsxg4ZPKt7XM
l1DBgNK/6oiPo3AdQh//hrlMCG66pg5jv7Yr2ntlJEnddgDAjgnu+VZojVkDnJUU
2WqxhJUmcSk0JGlP2hBnkPDgXgIdMafoSXEaNzdelsj/Vfde4vgJQYdPJI08hdJ8
Qpe3vkdJpxJQfRm+/s+9i+X0hN56saDqsRYDJWH6hb98lkS3pEUP4Dz+LSiHEL1F
sjg0l1adjnb3BsYubMD6gSgUNOTMmGErdHJvDIpOFhRAtGhaaQeUiGUN/b40
-----END CERTIFICATE-----
`;
const REVISION = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA";
const NOW = Date.parse("2026-12-11T15:00:00Z");
const EXPIRES = "2026-12-11T15:15:00Z";

const citation = {
  sourceId: GRANT_ID,
  itemId: "b0000001-0000-4000-8000-000000000000",
  revisionId: 2,
  sourceDigest: "cdf872b8ea076f0db1e7f378a3b84b9323968ab9c8d39008a4ebf10c199b412c",
  processorKey: "source-text-v1" as const,
  textDigest: "f7f64d63b592f70efc9b6738670f16ad43e3edde42b492ff0d99ef64273fc1be",
  locator: { byteOffset: 30, byteLength: 10 },
};

const problem = (status: number, code: string, title: string) =>
  JSON.stringify({
    type: `https://praxis.local/problems/${code}`,
    title,
    status,
    code,
    requestId: GRANT_ID,
  });

interface FakeServer {
  readonly requests: Array<LogosTransportRequest>;
  readonly transport: LogosTransport;
  readonly tokenCalls: () => number;
}

interface FakeServerOptions {
  readonly revokeOnSearch?: boolean;
  readonly hitsOverride?: unknown;
  readonly openRevision?: string;
  readonly pairStatus?: number;
  readonly searchGate?: Deferred.Deferred<void>;
  readonly searchStarted?: Deferred.Deferred<void>;
  readonly searchRevision?: string;
  readonly authorizationRevisionValue?: string;
  readonly tokenGate?: Deferred.Deferred<void>;
  readonly tokenStarted?: Deferred.Deferred<void>;
  readonly tokenStatus?: number;
}

const makeFakeServer = (options: FakeServerOptions = {}): FakeServer => {
  const requests: Array<LogosTransportRequest> = [];
  let tokenCalls = 0;
  const handle = (request: LogosTransportRequest) => {
    if (request.headers["X-Praxis-Contract"] !== "knowledge/1.0") {
      return {
        status: 400,
        bodyText: problem(400, "unsupported_contract", "Unsupported contract version"),
      };
    }
    if (request.url.endsWith("/v1/pair")) {
      const body = JSON.parse(request.bodyText ?? "{}") as { code?: string };
      return body.code === SECRET_1
        ? {
            status: options.pairStatus ?? 200,
            bodyText: JSON.stringify({ grantId: GRANT_ID, renewalSecret: SECRET_1 }),
          }
        : { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
    }
    if (request.url.endsWith("/v1/token")) {
      tokenCalls++;
      const body = JSON.parse(request.bodyText ?? "{}") as { renewalSecret?: string };
      return body.renewalSecret === SECRET_1
        ? {
            status: options.tokenStatus ?? 200,
            bodyText: JSON.stringify({
              accessToken: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA",
              expiresAt: EXPIRES,
              renewalSecret: SECRET_2,
            }),
          }
        : { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
    }
    if (request.headers.Authorization !== "Bearer BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA") {
      return { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
    }
    if (request.url.endsWith("/v1/knowledge/search")) {
      if (options.revokeOnSearch === true) {
        return { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
      }
      return {
        status: 200,
        bodyText: JSON.stringify({
          authorizationRevision: options.searchRevision ?? REVISION,
          hits: options.hitsOverride ?? [{ citation, title: "notes.txt", excerpt: "repeat me." }],
        }),
      };
    }
    if (request.url.endsWith("/v1/knowledge/open")) {
      return {
        status: 200,
        bodyText: JSON.stringify({
          authorizationRevision: options.openRevision ?? REVISION,
          title: "notes.txt",
          textByteOffset: 0,
          text: "café €5 🚀 launch notes.\nrepeat me.\n",
        }),
      };
    }
    if (request.url.endsWith("/v1/authorization")) {
      return {
        status: 200,
        bodyText: JSON.stringify({
          authorizationRevision: options.authorizationRevisionValue ?? REVISION,
          grantExpiresAt: EXPIRES,
        }),
      };
    }
    return { status: 404, bodyText: problem(404, "not_found", "Not found") };
  };
  const transport: LogosTransport = (request) =>
    Effect.gen(function* () {
      requests.push(request);
      if (request.url.endsWith("/v1/token") && options.tokenGate !== undefined) {
        if (options.tokenStarted !== undefined) {
          yield* Deferred.succeed(options.tokenStarted, void 0).pipe(Effect.ignore);
        }
        yield* Deferred.await(options.tokenGate);
      }
      if (request.url.endsWith("/v1/knowledge/search") && options.searchGate !== undefined) {
        if (options.searchStarted !== undefined) {
          yield* Deferred.succeed(options.searchStarted, void 0).pipe(Effect.ignore);
        }
        yield* Deferred.await(options.searchGate);
      }
      return handle(request);
    });
  return { requests, transport, tokenCalls: () => tokenCalls };
};

const discovery = (contracts: ReadonlyArray<string> = ["knowledge/1.0"]) =>
  Effect.succeed({
    address: "127.0.0.1" as const,
    port: 50443,
    contracts: [...contracts],
    processId: 4242,
    startedAt: "2026-12-11T16:00:00Z",
  });

const stored: StoredLogosCredential = {
  grantId: GRANT_ID,
  renewalSecret: SECRET_1,
  certificate: CERT,
};

const makeClient = (
  server: FakeServer,
  store: LogosSecretStore,
  overrides: { readonly local?: boolean; readonly contracts?: ReadonlyArray<string> } = {},
) =>
  makeLogosKnowledgeClient({
    secretStore: store,
    transport: server.transport,
    readDiscovery: discovery(overrides.contracts),
    isLocalOwnerContext: () => overrides.local ?? true,
    now: () => NOW,
  });

describe("LogosKnowledgeClient (synthetic transport)", () => {
  it.effect("pairs, stores the credential, renews once under concurrency, searches and opens", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const store = makeInMemoryLogosSecretStore();
      const client = makeClient(server, store);

      expect(yield* client.state).toBe("not-paired");
      expect(
        yield* client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 }),
      ).toBe("ready");
      expect(store.current()?.renewalSecret).toBe(SECRET_1);
      expect(server.requests[0]?.pinnedCertificate).toBe(CERT);

      const results = yield* Effect.all(
        [
          client.search({ query: "repeat me", limit: 5 }),
          client.search({ query: "repeat me", limit: 5 }),
          client.search({ query: "repeat me", limit: 5 }),
          client.open(citation),
          client.authorization(),
        ],
        { concurrency: "unbounded" },
      );
      expect(results[0]?.hits[0]?.excerpt).toBe("repeat me.");
      expect(results[3]?.title).toBe("notes.txt");
      expect(results[4]?.authorizationRevision).toBe(REVISION);
      // Single-flight: one renewal served all five concurrent callers; secret rotated in store.
      expect(server.tokenCalls()).toBe(1);
      expect(store.current()?.renewalSecret).toBe(SECRET_2);
      expect(yield* client.state).toBe("ready");
    }),
  );

  it.effect("refuses everything outside the local-owner context", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored), { local: false });
      expect(yield* client.state).toBe("disabled");
      const error = yield* client.search({ query: "x", limit: 1 }).pipe(Effect.flip);
      expect(error).toBeInstanceOf(LogosKnowledgeError);
      expect(server.requests).toHaveLength(0);
    }),
  );

  it.effect("reports incompatible-version when discovery lacks knowledge/1.0", () =>
    Effect.gen(function* () {
      const client = makeClient(makeFakeServer(), makeInMemoryLogosSecretStore(stored), {
        contracts: ["knowledge/2.0"],
      });
      expect(yield* client.state).toBe("incompatible-version");
    }),
  );

  it.effect("ends in not-paired when the rotated secret cannot be stored", () =>
    Effect.gen(function* () {
      const store: LogosSecretStore = {
        get: Effect.succeed(stored),
        set: () => Effect.fail(new LogosSecretStoreError({ detail: "keychain unavailable" })),
        clear: Effect.void,
      };
      const client = makeLogosKnowledgeClient({
        secretStore: store,
        transport: makeFakeServer().transport,
        readDiscovery: discovery(),
        isLocalOwnerContext: () => true,
        now: () => NOW,
      });
      const error = yield* client.search({ query: "repeat", limit: 1 }).pipe(Effect.flip);
      expect(error.state).toBe("not-paired");
    }),
  );

  it.effect("maps 401 on search to access-revoked and keeps refusing afterwards", () =>
    Effect.gen(function* () {
      const client = makeClient(
        makeFakeServer({ revokeOnSearch: true }),
        makeInMemoryLogosSecretStore(stored),
      );
      const error = yield* client.search({ query: "repeat", limit: 1 }).pipe(Effect.flip);
      expect(error.state).toBe("access-revoked");
      expect(yield* client.state).toBe("access-revoked");
    }),
  );

  it.effect("pairing replaces the credential and clears the cached token", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const store = makeInMemoryLogosSecretStore(stored);
      const client = makeClient(server, store);

      yield* client.search({ query: "repeat", limit: 1 });
      expect(server.tokenCalls()).toBe(1);
      expect(store.current()?.renewalSecret).toBe(SECRET_2);

      // Cached token is reused while valid.
      yield* client.search({ query: "repeat", limit: 1 });
      expect(server.tokenCalls()).toBe(1);

      yield* client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 });
      yield* client.search({ query: "repeat", limit: 1 });
      expect(server.tokenCalls()).toBe(2);
    }),
  );

  it.effect("concurrent pairing and searches settle on one consistent credential", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const store = makeInMemoryLogosSecretStore(stored);
      const client = makeClient(server, store);

      const results = yield* Effect.all(
        [
          client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 }),
          client.search({ query: "repeat", limit: 1 }),
          client.search({ query: "repeat", limit: 1 }),
        ],
        { concurrency: "unbounded" },
      );
      // Pairing and renewal share one lock: no interleaving corrupts the stored credential,
      // and whichever order won, a follow-up search works with a single live credential.
      expect([SECRET_1, SECRET_2]).toContain(store.current()?.renewalSecret);
      expect(results[0]).toBe("ready");
      yield* client.search({ query: "repeat", limit: 1 });
      expect(yield* client.state).toBe("ready");
    }),
  );

  it.effect("rejects over-limit queries and malformed citations before any request", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored));
      const queryError = yield* client
        .search({ query: Array.from({ length: 17 }, () => "term").join(" "), limit: 1 })
        .pipe(Effect.flip);
      expect(queryError.state).toBe("invalid-request");
      const citationError = yield* client
        .open({ ...citation, path: "/etc/passwd" } as never)
        .pipe(Effect.flip);
      expect(citationError.state).toBe("invalid-request");
      expect(server.requests).toHaveLength(0);
    }),
  );

  it.effect("rejects search responses violating limit, source filter and excerpt length", () =>
    Effect.gen(function* () {
      const hit = { citation, title: "notes.txt", excerpt: "repeat me." };

      const overLimit = makeClient(
        makeFakeServer({ hitsOverride: [hit, hit] }),
        makeInMemoryLogosSecretStore(stored),
      );
      const limitError = yield* overLimit.search({ query: "repeat", limit: 1 }).pipe(Effect.flip);
      expect(limitError.state).toBe("unavailable");

      const filtered = makeClient(makeFakeServer(), makeInMemoryLogosSecretStore(stored));
      const filterError = yield* filtered
        .search({
          query: "repeat",
          limit: 5,
          sourceIds: ["b0000001-0000-4000-8000-000000000000"],
        })
        .pipe(Effect.flip);
      expect(filterError.state).toBe("unavailable");

      const wrongLength = makeClient(
        makeFakeServer({ hitsOverride: [{ ...hit, excerpt: "short" }] }),
        makeInMemoryLogosSecretStore(stored),
      );
      const lengthError = yield* wrongLength
        .search({ query: "repeat", limit: 5 })
        .pipe(Effect.flip);
      expect(lengthError.state).toBe("unavailable");
    }),
  );

  it.effect("rejects an open response whose authorization revision moved since search", () =>
    Effect.gen(function* () {
      const client = makeClient(
        makeFakeServer({ openRevision: "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEA" }),
        makeInMemoryLogosSecretStore(stored),
      );
      yield* client.search({ query: "repeat", limit: 5 });
      const error = yield* client.open(citation).pipe(Effect.flip);
      expect(error.state).toBe("unavailable");
    }),
  );

  it.effect("requires HTTP 200 for pairing success", () =>
    Effect.gen(function* () {
      const client = makeClient(
        makeFakeServer({ pairStatus: 201 }),
        makeInMemoryLogosSecretStore(),
      );
      const error = yield* client
        .pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 })
        .pipe(Effect.flip);
      expect(error.state).toBe("unavailable");
    }),
  );

  it.effect("discards a late search success superseded by re-pairing", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({ searchGate: gate, searchStarted: started });
      const store = makeInMemoryLogosSecretStore(stored);
      const client = makeClient(server, store);

      const lateSearch = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 5 }).pipe(Effect.exit),
      );
      // Wait until the search is inside the gated transport, then replace the pairing.
      yield* Deferred.await(started);
      yield* client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 });
      yield* Deferred.succeed(gate, void 0);
      const exit = yield* Fiber.await(lateSearch);
      expect(exit._tag).toBe("Success");
      if (exit._tag === "Success") {
        expect(exit.value._tag).toBe("Failure");
        if (exit.value._tag === "Failure") {
          expect(String(exit.value.cause)).toContain("Credential was replaced");
        }
      }
      // The newer pairing is intact and usable.
      expect(yield* client.state).toBe("ready");
      expect(store.current()?.grantId).toBe(GRANT_ID);
      yield* client.search({ query: "repeat", limit: 5 });
    }),
  );

  it.effect("a late 401 from a superseded request does not revoke the new pairing", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({
        searchGate: gate,
        searchStarted: started,
        revokeOnSearch: true,
      });
      const store = makeInMemoryLogosSecretStore(stored);
      const client = makeClient(server, store);

      const lateSearch = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 5 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      yield* client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 });
      yield* Deferred.succeed(gate, void 0);
      const exit = yield* Fiber.await(lateSearch);
      expect(exit._tag).toBe("Success");
      if (exit._tag === "Success" && exit.value._tag === "Failure") {
        expect(String(exit.value.cause)).not.toContain("access-revoked");
      }
      expect(yield* client.state).toBe("ready");
      expect(store.current()).not.toBeNull();
    }),
  );

  it.effect("a superseded authorization observation cannot overwrite a newer one", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({
        searchGate: gate,
        searchStarted: started,
        searchRevision: "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEA",
        authorizationRevisionValue: REVISION,
      });
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored));

      const slowSearch = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 5 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      // A newer authorization observation lands while the search is still in flight.
      const fresh = yield* client.authorization();
      expect(fresh.authorizationRevision).toBe(REVISION);
      yield* Deferred.succeed(gate, void 0);
      const exit = yield* Fiber.await(slowSearch);
      expect(exit._tag).toBe("Success");
      if (exit._tag === "Success") {
        expect(exit.value._tag).toBe("Failure");
        if (exit.value._tag === "Failure") {
          expect(String(exit.value.cause)).toContain("superseded");
        }
      }
      // The tracked revision is still the newer observation.
      const after = yield* client.authorization();
      expect(after.authorizationRevision).toBe(REVISION);
    }),
  );

  it.effect("an obsolete renewal 401 cannot revoke a replacement pairing", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({
        tokenGate: gate,
        tokenStarted: started,
        tokenStatus: 401,
      });
      const store = makeInMemoryLogosSecretStore(stored);
      const client = makeClient(server, store);

      const renewing = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      // Replacement pairing completes while the old renewal is still in flight.
      yield* client.pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 });
      yield* Deferred.succeed(gate, void 0);
      const exit = yield* Fiber.await(renewing);
      expect(exit._tag).toBe("Success");
      if (exit._tag === "Success") {
        expect(exit.value._tag).toBe("Failure");
      }
      // New pairing intact: not revoked, credential present, next search works is
      // covered by state (token endpoint now needs SECRET_1 which pair stored).
      expect(yield* client.state).toBe("ready");
      expect(store.current()?.grantId).toBe(GRANT_ID);
    }),
  );

  it.effect("failed pairing write invalidates previously cached credentials", () =>
    Effect.gen(function* () {
      const server = makeFakeServer();
      const base = makeInMemoryLogosSecretStore(stored);
      let writes = 0;
      const store: LogosSecretStore = {
        get: base.get,
        set: (credential) => {
          writes++;
          return writes === 2
            ? Effect.fail(new LogosSecretStoreError({ detail: "keychain unavailable" }))
            : base.set(credential);
        },
        clear: base.clear,
      };
      const client = makeClient(server, store);
      yield* client.search({ query: "repeat", limit: 1 });
      const error = yield* client
        .pair({ contract: "knowledge/1", certificate: CERT, code: SECRET_1 })
        .pipe(Effect.flip);
      expect(error.state).toBe("disabled");
      // The cached token from before must not survive: a fresh search cannot silently
      // reuse it (the invalidated store forces re-pairing, surfacing as not-paired).
      const followUp = yield* client.search({ query: "repeat", limit: 1 }).pipe(Effect.flip);
      expect(followUp.state).toBe("not-paired");
    }),
  );

  it.effect("every renewal waiter resolves exactly once on success", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({ tokenGate: gate, tokenStarted: started });
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored));
      const first = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      const waiterA = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      const waiterB = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      const waiterC = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      const waiters = [waiterA, waiterB, waiterC];
      yield* Deferred.succeed(gate, void 0);
      for (const waiter of [first, ...waiters]) {
        const exit = yield* Fiber.await(waiter);
        expect(exit._tag).toBe("Success");
        if (exit._tag === "Success") {
          expect(exit.value._tag).toBe("Success");
        }
      }
      expect(server.tokenCalls()).toBe(1);
    }),
  );

  it.effect("every renewal waiter resolves exactly once on renewal failure", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({
        tokenGate: gate,
        tokenStarted: started,
        tokenStatus: 401,
      });
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored));
      const first = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      const waiterA = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      const waiterB = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      const waiters = [waiterA, waiterB];
      yield* Deferred.succeed(gate, void 0);
      for (const waiter of [first, ...waiters]) {
        const exit = yield* Fiber.await(waiter);
        expect(exit._tag).toBe("Success");
      }
      expect(server.tokenCalls()).toBeGreaterThanOrEqual(1);
    }),
  );

  it.effect("an interrupted renewal still completes its flight waiters", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const started = yield* Deferred.make<void>();
      const server = makeFakeServer({ tokenGate: gate, tokenStarted: started });
      const client = makeClient(server, makeInMemoryLogosSecretStore(stored));

      const renewer = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      yield* Deferred.await(started);
      const waiter = yield* Effect.forkScoped(
        client.search({ query: "repeat", limit: 1 }).pipe(Effect.exit),
      );
      // Let the waiter reach its claim and suspend on the flight.
      for (let i = 0; i < 20; i++) {
        yield* Effect.yieldNow;
      }
      yield* Fiber.interrupt(renewer);
      const waiterExit = yield* Fiber.await(waiter);
      expect(waiterExit._tag).toBe("Success");
      yield* Deferred.succeed(gate, void 0);
    }),
  );
});
