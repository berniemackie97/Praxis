// The typed services a workflow's connector steps go through: HTTP, MCP, knowledge and memory.
// A step kind never talks to the world itself; it calls one of these, so the same access rules
// reach chat, bots and workflows, and a test can stand in for a service.
import type {
  KnowledgeCitation,
  KnowledgeOpenResponse,
  KnowledgeSearchResponse,
} from "@t3tools/contracts/knowledge";
import { SecretReference } from "@t3tools/contracts/secretReference";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/** A connector could not do its part. It names the connector, never a URL, secret or payload. */
export class ConnectorError extends Schema.TaggedError<ConnectorError>()("ConnectorError", {
  connector: Schema.Literals(["http", "mcp", "knowledge", "memory"]),
  problem: Schema.String,
}) {
  override get message(): string {
    return `The ${this.connector} connector: ${this.problem}`;
  }
}

const isConnectorError = Schema.is(ConnectorError);

const describe = (cause: unknown): string =>
  cause instanceof Error
    ? cause.message
    : typeof cause === "string"
      ? cause
      : "it failed without a reason";

export interface WorkflowCredentialsService {
  /** Headers for a named secret entry: a JSON object of headers, or a bearer token. */
  readonly resolve: (
    reference: SecretReference,
  ) => Effect.Effect<Readonly<Record<string, string>>, ConnectorError>;
}

export const HttpMethod = Schema.Literals(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
export type HttpMethod = typeof HttpMethod.Type;

export const HttpRequest = Schema.Struct({
  method: HttpMethod,
  url: Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/)),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** A JSON value sent as JSON, or a string sent as it is. */
  body: Schema.optional(Schema.Json),
  /** A secret-provider entry whose headers are added to the request, set or not. */
  credential: Schema.optional(SecretReference),
  /** How long the whole request may take, in seconds. 30 by default. */
  timeoutSeconds: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 600 }))),
  /** The most of the answer kept, in bytes. 1 MiB by default, 16 MiB at most. */
  maxBytes: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16 * 1024 * 1024 })),
  ),
  /** How many more times to try after a transport failure, 5 at most. */
  retries: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
});
export type HttpRequest = typeof HttpRequest.Type;

export const HttpResult = Schema.Struct({
  status: Schema.Int,
  headers: Schema.Record(Schema.String, Schema.String),
  /** The answer's text, cut at `maxBytes`. */
  body: Schema.String,
  truncated: Schema.Boolean,
});
export type HttpResult = typeof HttpResult.Type;

export interface HttpConnector {
  readonly request: (input: HttpRequest) => Effect.Effect<HttpResult, ConnectorError>;
}

const DEFAULT_TIMEOUT = 30;
const DEFAULT_MAX_BYTES = 1024 * 1024;

/** Text of chunks read so far, kept up to a byte budget. */
const readBody = Effect.fn("readBody")(function* (
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
) {
  const chunks: Array<Uint8Array> = [];
  let kept = 0;
  let truncated = false;
  yield* response.stream.pipe(
    Stream.runForEach((chunk) => {
      const room = maxBytes - kept;
      if (room <= 0) {
        truncated = true;
        return Effect.void;
      }
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      if (part.length < chunk.length) truncated = true;
      chunks.push(part);
      kept += part.length;
      return Effect.void;
    }),
  );
  const joined = new Uint8Array(kept);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.length;
  }
  return { body: new TextDecoder().decode(joined), truncated };
});

/** The HTTP step's service, over the server's HTTP client and whatever secret provider it has. */
export const makeHttpConnector = (options: {
  readonly http: HttpClient.HttpClient;
  readonly credentials?: WorkflowCredentialsService | undefined;
}): HttpConnector => {
  const { http } = options;
  const credentials = options.credentials;
  const resolve = (reference: SecretReference) =>
    credentials === undefined
      ? Effect.succeed<Readonly<Record<string, string>>>({})
      : credentials.resolve(reference);
  return {
    request: Effect.fn("HttpConnector.request")(function* (input: HttpRequest) {
      const extra = input.credential === undefined ? {} : yield* resolve(input.credential);
      const base = HttpClientRequest.make(input.method)(input.url).pipe(
        HttpClientRequest.setHeaders({ ...extra, ...input.headers }),
      );
      const sent =
        input.body === undefined
          ? base
          : typeof input.body === "string"
            ? base.pipe(HttpClientRequest.bodyText(input.body))
            : base.pipe(HttpClientRequest.bodyJsonUnsafe(input.body));
      const once = Effect.gen(function* () {
        const response = yield* http.execute(sent);
        const read = yield* readBody(response, input.maxBytes ?? DEFAULT_MAX_BYTES);
        return {
          status: response.status,
          headers: { ...response.headers },
          ...read,
        } satisfies HttpResult;
      });
      return yield* once.pipe(
        Effect.retry({
          times: input.retries ?? 0,
          // A transport failure is worth another try; an answer, even a bad one, is not.
          while: (cause) => !isConnectorError(cause),
        }),
        Effect.timeoutOption(Duration.seconds(input.timeoutSeconds ?? DEFAULT_TIMEOUT)),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(
                new ConnectorError({
                  connector: "http",
                  problem: `the request did not finish within ${input.timeoutSeconds ?? DEFAULT_TIMEOUT} seconds`,
                }),
              ),
            onSome: Effect.succeed,
          }),
        ),
        Effect.tap((result) =>
          result.status >= 500 || result.status === 429
            ? Effect.fail(
                new ConnectorError({
                  connector: "http",
                  problem: `the server answered ${result.status}`,
                }),
              )
            : Effect.void,
        ),
        Effect.catchIf(
          (cause) => !isConnectorError(cause),
          (cause) =>
            Effect.fail(
              new ConnectorError({
                connector: "http",
                problem: `the request failed: ${describe(cause)}`,
              }),
            ),
        ),
      );
    }),
  };
};

/** Anything an MCP tool answers, as the step returns it. */
export interface McpConnector {
  readonly call: (input: {
    readonly tool: string;
    readonly arguments: Schema.Json;
  }) => Effect.Effect<Schema.Json, ConnectorError>;
}

export interface KnowledgeConnector {
  readonly search: (input: {
    readonly query: string;
    readonly limit: number;
  }) => Effect.Effect<KnowledgeSearchResponse, ConnectorError>;
  readonly open: (
    citation: KnowledgeCitation,
  ) => Effect.Effect<KnowledgeOpenResponse, ConnectorError>;
}

export const MemoryRecord = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  content: Schema.String,
  score: Schema.optional(Schema.Number),
});
export type MemoryRecord = typeof MemoryRecord.Type;

export interface MemoryConnector {
  readonly search: (input: {
    readonly query: string;
    readonly limit: number;
  }) => Effect.Effect<ReadonlyArray<MemoryRecord>, ConnectorError>;
  readonly propose: (input: {
    readonly content: string;
    readonly kind: string;
    /** What it is learned from: a thread, a citation, a tool call. */
    readonly evidence: Schema.Json;
  }) => Effect.Effect<{ readonly proposalId: string }, ConnectorError>;
}

/** The four connectors a workflow's step kinds are built from. */
export interface WorkflowConnectors {
  readonly http: HttpConnector;
  readonly mcp: McpConnector;
  readonly knowledge: KnowledgeConnector;
  readonly memory: MemoryConnector;
}

const unavailable = (connector: "http" | "mcp" | "knowledge" | "memory", what: string) =>
  new ConnectorError({ connector, problem: `${what} is not set up on this server` });

/** Connectors for a server that has none: each step says which one is missing instead of hanging. */
export const unavailableConnectors: WorkflowConnectors = {
  http: { request: () => Effect.fail(unavailable("http", "HTTP requests")) },
  mcp: { call: () => Effect.fail(unavailable("mcp", "MCP tools")) },
  knowledge: {
    search: () => Effect.fail(unavailable("knowledge", "Knowledge search")),
    open: () => Effect.fail(unavailable("knowledge", "Knowledge open")),
  },
  memory: {
    search: () => Effect.fail(unavailable("memory", "Memory search")),
    propose: () => Effect.fail(unavailable("memory", "Memory proposals")),
  },
};

/**
 * Credentials from the server's secret provider: a value that is a JSON object of headers is
 * used as one, and any other value is a bearer token. The value is read when the step runs and
 * is never returned, logged or kept.
 */
export const credentialsFrom = (resolver: {
  readonly read: (
    references: ReadonlyArray<SecretReference>,
  ) => Effect.Effect<ReadonlyArray<string | undefined>>;
}): WorkflowCredentialsService => ({
  resolve: (reference) =>
    resolver.read([reference]).pipe(
      Effect.map((values) => {
        const value = values[0];
        if (value === undefined || value === "") return {};
        try {
          const parsed: unknown = JSON.parse(value);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            return Object.fromEntries(
              Object.entries(parsed).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            );
          }
        } catch {
          // Not JSON: it is the token itself.
        }
        return { Authorization: `Bearer ${value}` };
      }),
    ),
});

/** Knowledge steps over the server's Logos client. */
export const knowledgeConnectorFrom = (client: {
  readonly search: (input: {
    readonly query: string;
    readonly limit: number;
  }) => Effect.Effect<KnowledgeSearchResponse, { readonly message: string }>;
  readonly open: (
    citation: KnowledgeCitation,
  ) => Effect.Effect<KnowledgeOpenResponse, { readonly message: string }>;
}): KnowledgeConnector => ({
  search: (input) =>
    client
      .search(input)
      .pipe(
        Effect.mapError(
          (error) => new ConnectorError({ connector: "knowledge", problem: error.message }),
        ),
      ),
  open: (citation) =>
    client
      .open(citation)
      .pipe(
        Effect.mapError(
          (error) => new ConnectorError({ connector: "knowledge", problem: error.message }),
        ),
      ),
});
