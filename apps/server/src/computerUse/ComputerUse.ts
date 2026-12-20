import { COMPUTER_USE_LIMITS, ComputerUseError, ComputerUseErrorCode } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const NativeFailure = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  remediation: Schema.optional(Schema.String),
});
const NativeResponse = Schema.Struct({
  id: Schema.Int,
  ok: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(NativeFailure),
});
type NativeResponse = typeof NativeResponse.Type;

const NativeRequest = Schema.Struct({
  id: Schema.Int,
  op: Schema.String,
  params: Schema.Record(Schema.String, Schema.Unknown),
});

const parseNativeResponse = Schema.decodeUnknownOption(Schema.fromJsonString(NativeResponse));
const encodeNativeRequest = Schema.encodeSync(Schema.fromJsonString(NativeRequest));
const isComputerUseErrorCode = Schema.is(ComputerUseErrorCode);

const HELPER_NAME = "t3-computer-use";
const HELPER_TIMEOUT_MS = COMPUTER_USE_LIMITS.requestTimeoutMs;
const MAX_PENDING = 8;
const MAX_STDERR_LOG_LINES = 40;

/**
 * Where the helper may live: an explicit path, or the build output next to this
 * package. Never the working directory, which can be a project the user opened.
 */
export const helperPathCandidates = (
  path: Path.Path,
  options: { readonly configured: string | undefined; readonly moduleDirectory: string },
): ReadonlyArray<string> => {
  const configured = options.configured?.trim();
  return [
    ...(configured === undefined || configured.length === 0 ? [] : [configured]),
    path.resolve(
      options.moduleDirectory,
      "../../../../native/computer-use/.build/release",
      HELPER_NAME,
    ),
    path.resolve(
      options.moduleDirectory,
      "../../../../native/computer-use/.build/debug",
      HELPER_NAME,
    ),
  ];
};

export class ComputerUse extends Context.Service<
  ComputerUse,
  {
    readonly call: (
      operation: string,
      params: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<unknown, ComputerUseError>;
  }
>()("t3/computerUse/ComputerUse") {}

interface PendingState {
  readonly requests: ReadonlyMap<number, Deferred.Deferred<NativeResponse>>;
  readonly closedMessage: string | undefined;
}

interface RunningHelper {
  readonly scope: Scope.Closeable;
  readonly child: ChildProcessSpawner.ChildProcessHandle;
  readonly input: Queue.Queue<Uint8Array>;
  readonly pending: Ref.Ref<PendingState>;
}

const errorCode = (code: string): ComputerUseErrorCode =>
  isComputerUseErrorCode(code) ? code : "internal_error";

const nativeError = (failure: {
  readonly code: string;
  readonly message: string;
  readonly remediation?: string | undefined;
}) =>
  new ComputerUseError({
    code: errorCode(failure.code),
    message: failure.message,
    ...(failure.remediation === undefined ? {} : { remediation: failure.remediation }),
  });

const resolveHelperPath = Effect.fn("ComputerUse.resolveHelperPath")(function* () {
  const environment = yield* HostProcess.Environment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const candidate of helperPathCandidates(path, {
    configured: environment.T3_COMPUTER_USE_HELPER,
    moduleDirectory: import.meta.dirname,
  })) {
    if (yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
      return candidate;
    }
  }
  return undefined;
});

const failWith = (
  code: ComputerUseErrorCode,
  message: string,
  remediation?: string,
): ComputerUse["Service"] =>
  ComputerUse.of({
    call: Effect.fn("ComputerUse.call")(() =>
      Effect.fail(
        new ComputerUseError({
          code,
          message,
          ...(remediation === undefined ? {} : { remediation }),
        }),
      ),
    ),
  });

const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") {
    return failWith(
      "unsupported_platform",
      "Computer use is currently implemented for macOS only.",
    );
  }

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const environment = yield* HostProcess.Environment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const activeHelper = yield* Ref.make<RunningHelper | undefined>(undefined);
  const nextId = yield* Ref.make(0);
  const queuedCount = yield* Ref.make(0);
  const lock = Semaphore.makeUnsafe(1);

  const failPending = (helper: RunningHelper, message: string) =>
    Ref.modify(helper.pending, (state) => [
      state.requests,
      { requests: new Map(), closedMessage: state.closedMessage ?? message },
    ]).pipe(
      Effect.flatMap((requests) =>
        Effect.forEach(
          [...requests.entries()],
          ([id, deferred]) =>
            Deferred.succeed(deferred, {
              id,
              ok: false,
              error: { code: "helper_unavailable", message },
            }),
          { discard: true },
        ),
      ),
    );

  const stopHelper = Effect.fn("ComputerUse.stopHelper")(function* (
    helper: RunningHelper,
    reason: string,
  ) {
    yield* Ref.update(activeHelper, (current) => (current === helper ? undefined : current));
    yield* failPending(helper, reason);
    yield* Queue.shutdown(helper.input).pipe(Effect.ignore);
    yield* helper.child.kill().pipe(Effect.ignore);
    yield* Scope.close(helper.scope, Exit.void).pipe(Effect.ignore);
  });

  const spawnHelper = Effect.fn("ComputerUse.spawnHelper")(function* () {
    const helperPath = yield* resolveHelperPath().pipe(
      Effect.provideService(HostProcess.Environment, environment),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    if (helperPath === undefined) {
      return yield* new ComputerUseError({
        code: "helper_unavailable",
        message: "The computer-use helper is not built.",
        remediation:
          "Run `swift build --package-path native/computer-use -c release`, or set T3_COMPUTER_USE_HELPER to its path.",
      });
    }

    const childScope = yield* Scope.make();
    const input = yield* Queue.unbounded<Uint8Array>();
    const child = yield* spawner
      .spawn(
        ChildProcess.make(helperPath, [], {
          stdin: { stream: Stream.fromQueue(input), endOnDone: false },
          stdout: "pipe",
          stderr: "pipe",
          forceKillAfter: "1 second",
        }),
      )
      .pipe(
        Scope.provide(childScope),
        Effect.catch((cause) =>
          Queue.shutdown(input).pipe(
            Effect.andThen(Scope.close(childScope, Exit.void)),
            Effect.ignore,
            Effect.andThen(Effect.logWarning("computer-use helper could not start", { cause })),
            Effect.as(undefined),
          ),
        ),
      );
    if (child === undefined) {
      return yield* new ComputerUseError({
        code: "helper_unavailable",
        message: "The computer-use helper could not start.",
        remediation: "Check that the helper is executable and not quarantined.",
      });
    }

    const pending = yield* Ref.make<PendingState>({
      requests: new Map(),
      closedMessage: undefined,
    });
    const helper: RunningHelper = { scope: childScope, child, input, pending };

    const settle = (response: NativeResponse) =>
      Ref.get(pending).pipe(
        Effect.flatMap((state) => {
          const deferred = state.requests.get(response.id);
          return deferred === undefined ? Effect.void : Deferred.succeed(deferred, response);
        }),
      );

    yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) =>
        Effect.gen(function* () {
          if (line.trim().length === 0) return;
          const response = parseNativeResponse(line);
          if (Option.isNone(response)) {
            yield* Effect.logWarning("computer-use helper wrote an invalid response line");
            return;
          }
          yield* settle(response.value);
        }),
      ),
      Effect.forkIn(childScope),
    );

    // Keep draining stderr for the helper's lifetime so the OS pipe buffer never fills and stalls it.
    let loggedStderrLines = 0;
    yield* child.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => {
        if (line.trim().length === 0 || loggedStderrLines >= MAX_STDERR_LOG_LINES) {
          return Effect.void;
        }
        loggedStderrLines += 1;
        return Effect.logDebug("computer-use helper stderr", { line });
      }),
      Effect.forkIn(childScope),
    );

    yield* child.exitCode.pipe(
      Effect.flatMap((code) =>
        Effect.gen(function* () {
          yield* Ref.update(activeHelper, (current) => (current === helper ? undefined : current));
          yield* failPending(helper, `The computer-use helper exited with code ${code}.`);
          yield* Queue.shutdown(input).pipe(Effect.ignore);
        }),
      ),
      Effect.forkIn(childScope),
    );

    yield* Ref.set(activeHelper, helper);
    return helper;
  });

  const ensureHelper = Effect.fn("ComputerUse.ensureHelper")(function* () {
    const existing = yield* Ref.get(activeHelper);
    if (existing !== undefined) {
      const state = yield* Ref.get(existing.pending);
      if (state.closedMessage === undefined) return existing;
      yield* stopHelper(existing, state.closedMessage);
    }
    return yield* spawnHelper();
  });

  yield* Effect.addFinalizer(() =>
    Ref.get(activeHelper).pipe(
      Effect.flatMap((helper) =>
        helper === undefined
          ? Effect.void
          : stopHelper(helper, "The computer-use helper shut down."),
      ),
      Effect.ignore,
    ),
  );

  const sendRequest = Effect.fn("ComputerUse.sendRequest")(function* (
    operation: string,
    params: Readonly<Record<string, unknown>>,
  ) {
    const helper = yield* ensureHelper();
    const id = yield* Ref.updateAndGet(nextId, (value) => value + 1);
    const deferred = yield* Deferred.make<NativeResponse>();
    const closedMessage = yield* Ref.modify(helper.pending, (state) => {
      if (state.closedMessage !== undefined) {
        return [state.closedMessage, state] as const;
      }
      const requests = new Map(state.requests);
      requests.set(id, deferred);
      return [undefined, { ...state, requests }] as const;
    });
    if (closedMessage !== undefined) {
      return yield* new ComputerUseError({
        code: "helper_unavailable",
        message: closedMessage,
      });
    }
    const defined = Object.fromEntries(
      Object.entries(params).filter(([, value]) => value !== undefined),
    );
    const line = `${encodeNativeRequest({ id, op: operation, params: defined })}\n`;
    yield* Queue.offer(helper.input, new TextEncoder().encode(line)).pipe(Effect.ignore);
    const maybeResponse = yield* Deferred.await(deferred).pipe(
      Effect.timeoutOption(HELPER_TIMEOUT_MS),
      Effect.ensuring(
        Ref.update(helper.pending, (state) => {
          if (!state.requests.has(id)) return state;
          const requests = new Map(state.requests);
          requests.delete(id);
          return { ...state, requests };
        }),
      ),
    );
    if (Option.isNone(maybeResponse)) {
      const message = `The computer-use helper did not answer within ${HELPER_TIMEOUT_MS} ms.`;
      yield* stopHelper(helper, message);
      return yield* new ComputerUseError({ code: "timeout", message });
    }
    const response = maybeResponse.value;
    if (!response.ok) {
      return yield* nativeError(
        response.error ?? {
          code: "internal_error",
          message: "The computer-use helper failed without an error.",
        },
      );
    }
    return response.result;
  });

  const call = Effect.fn("ComputerUse.call")(function* (
    operation: string,
    params: Readonly<Record<string, unknown>>,
  ) {
    return yield* Effect.acquireUseRelease(
      Ref.modify(queuedCount, (count) =>
        count >= MAX_PENDING ? ([false, count] as const) : ([true, count + 1] as const),
      ).pipe(
        Effect.filterOrFail(
          (admitted) => admitted,
          () =>
            new ComputerUseError({
              code: "resource_limit",
              message: "Too many computer-use requests are already waiting.",
            }),
        ),
      ),
      () => lock.withPermits(1)(sendRequest(operation, params)),
      () => Ref.update(queuedCount, (count) => count - 1),
    );
  });

  return ComputerUse.of({ call });
});

export const layer = Layer.effect(ComputerUse, make);
