import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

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
const CERT = "-----BEGIN CERTIFICATE-----\nU1lOVEhFVElD\n-----END CERTIFICATE-----\n";
const REVISION = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCA";
const NOW = Date.parse("2026-12-11T15:00:00Z");
const EXPIRES = "2026-12-11T16:00:00Z";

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

const makeFakeServer = (options: { readonly revokeOnSearch?: boolean } = {}): FakeServer => {
  const requests: Array<LogosTransportRequest> = [];
  let tokenCalls = 0;
  const transport: LogosTransport = (request) =>
    Effect.sync(() => {
      requests.push(request);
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
              status: 200,
              bodyText: JSON.stringify({ grantId: GRANT_ID, renewalSecret: SECRET_1 }),
            }
          : { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
      }
      if (request.url.endsWith("/v1/token")) {
        tokenCalls++;
        const body = JSON.parse(request.bodyText ?? "{}") as { renewalSecret?: string };
        return body.renewalSecret === SECRET_1
          ? {
              status: 200,
              bodyText: JSON.stringify({
                accessToken: "access-token-1",
                expiresAt: EXPIRES,
                renewalSecret: SECRET_2,
              }),
            }
          : { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
      }
      if (request.headers.Authorization !== "Bearer access-token-1") {
        return { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
      }
      if (request.url.endsWith("/v1/knowledge/search")) {
        if (options.revokeOnSearch === true) {
          return { status: 401, bodyText: problem(401, "unauthorized", "Unauthorized") };
        }
        return {
          status: 200,
          bodyText: JSON.stringify({
            authorizationRevision: REVISION,
            hits: [{ citation, title: "notes.txt", excerpt: "repeat me." }],
          }),
        };
      }
      if (request.url.endsWith("/v1/knowledge/open")) {
        return {
          status: 200,
          bodyText: JSON.stringify({
            authorizationRevision: REVISION,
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
            authorizationRevision: REVISION,
            grantExpiresAt: EXPIRES,
          }),
        };
      }
      return { status: 404, bodyText: problem(404, "not_found", "Not found") };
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
});
