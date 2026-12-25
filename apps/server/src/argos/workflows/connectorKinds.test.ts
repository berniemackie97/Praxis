import { assert, it } from "@effect/vitest";
import { SecretProviderId, SecretReferencePath } from "@t3tools/contracts/secretReference";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { connectorKinds } from "./connectorKinds.ts";
import {
  credentialsFrom,
  knowledgeConnectorFrom,
  makeHttpConnector,
  unavailableConnectors,
} from "./connectors.ts";

const credential = {
  provider: SecretProviderId.make("one"),
  reference: SecretReferencePath.make("api"),
};

/** An HTTP client that answers every request with `response`, and records what it was sent. */
const httpAnswering = (response: () => Response) => {
  const sent: Array<{ url: string; headers: Record<string, string>; body: string | undefined }> =
    [];
  const http = HttpClient.make((request) => {
    sent.push({
      url: request.url,
      headers: { ...request.headers },
      body:
        request.body._tag === "Uint8Array"
          ? new TextDecoder().decode(request.body.body)
          : undefined,
    });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response()));
  });
  return { http, sent };
};

it.effect("calls an HTTP endpoint and keeps its status, headers and body", () =>
  Effect.gen(function* () {
    const { http, sent } = httpAnswering(
      () => new Response("hello", { status: 201, headers: { "x-answer": "yes" } }),
    );
    const connector = makeHttpConnector({ http });
    const result = yield* connector.request({
      method: "POST",
      url: "https://example.test/a",
      body: { a: 1 },
    });
    assert.equal(result.status, 201);
    assert.equal(result.body, "hello");
    assert.equal(result.headers["x-answer"], "yes");
    assert.isFalse(result.truncated);
    assert.equal(sent[0]?.url, "https://example.test/a");
    assert.equal(sent[0]?.body, '{"a":1}');
  }),
);

it.effect("cuts a body at its byte cap and says it did", () =>
  Effect.gen(function* () {
    const { http } = httpAnswering(() => new Response("0123456789"));
    const connector = makeHttpConnector({ http });
    const result = yield* connector.request({
      method: "GET",
      url: "https://example.test/",
      maxBytes: 4,
    });
    assert.equal(result.body, "0123");
    assert.isTrue(result.truncated);
  }),
);

it.effect("adds a credential's headers without keeping its value", () =>
  Effect.gen(function* () {
    const { http, sent } = httpAnswering(() => new Response("ok"));
    const connector = makeHttpConnector({
      http,
      credentials: credentialsFrom({
        read: () => Effect.succeed(['{"Authorization":"Bearer token","x-extra":"1"}']),
      }),
    });
    yield* connector.request({ method: "GET", url: "https://example.test/", credential });
    assert.equal(sent[0]?.headers["authorization"], "Bearer token");
    assert.equal(sent[0]?.headers["x-extra"], "1");
  }),
);

it.effect("reads a plain credential as a bearer token", () =>
  Effect.gen(function* () {
    const { http, sent } = httpAnswering(() => new Response("ok"));
    const connector = makeHttpConnector({
      http,
      credentials: credentialsFrom({ read: () => Effect.succeed(["s3cret"]) }),
    });
    yield* connector.request({ method: "GET", url: "https://example.test/", credential });
    assert.equal(sent[0]?.headers["authorization"], "Bearer s3cret");
  }),
);

it.effect("fails a 5xx answer as a connector problem", () =>
  Effect.gen(function* () {
    const { http } = httpAnswering(() => new Response("down", { status: 503 }));
    const connector = makeHttpConnector({ http });
    const exit = yield* Effect.exit(
      connector.request({ method: "GET", url: "https://example.test/" }),
    );
    assert.isTrue(Exit.isFailure(exit));
    assert.include(Exit.isFailure(exit) ? String(exit.cause) : "", "the server answered 503");
  }),
);

it.effect("registers the connector kinds, each through its service", () =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const kinds = connectorKinds({
      ...unavailableConnectors,
      knowledge: knowledgeConnectorFrom({
        search: ({ query }) => {
          asked.push(`search:${query}`);
          return Effect.succeed({ authorizationRevision: "r", hits: [] } as never);
        },
        open: () => Effect.fail({ message: "no such citation" }),
      }),
    });
    assert.deepStrictEqual(
      kinds.map((kind) => kind.id),
      [
        "http.request",
        "mcp.call",
        "knowledge.search",
        "knowledge.open",
        "memory.search",
        "memory.propose",
      ],
    );
    const search = kinds.find((kind) => kind.id === "knowledge.search")!;
    yield* search.execute({ query: "deploys" });
    assert.deepStrictEqual(asked, ["search:deploys"]);
    const open = kinds.find((kind) => kind.id === "knowledge.open")!;
    const exit = yield* Effect.exit(
      open.execute({
        citation: {
          sourceId: "s",
          itemId: "i",
          revisionId: 1,
          sourceDigest: "d",
          processorKey: "source-text-v1",
          textDigest: "t",
          locator: { byteOffset: 0, byteLength: 1 },
        },
      }),
    );
    assert.isTrue(Exit.isFailure(exit));
  }),
);

it.effect("says which connector is missing when one is not set up", () =>
  Effect.gen(function* () {
    const kinds = connectorKinds(unavailableConnectors);
    const http = kinds.find((kind) => kind.id === "http.request")!;
    const exit = yield* Effect.exit(http.execute({ method: "GET", url: "https://example.test/" }));
    assert.isTrue(Exit.isFailure(exit));
    assert.include(Exit.isFailure(exit) ? String(exit.cause) : "", "HTTP requests is not set up");
    const memory = kinds.find((kind) => kind.id === "memory.propose")!;
    const memoryExit = yield* Effect.exit(
      memory.execute({ content: "fact", kind: "semantic.fact", evidence: {} }),
    );
    assert.isTrue(Exit.isFailure(memoryExit));
    assert.include(
      Exit.isFailure(memoryExit) ? String(memoryExit.cause) : "",
      "Memory proposals is not set up",
    );
  }),
);
