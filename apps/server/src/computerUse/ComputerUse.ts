import { COMPUTER_USE_LIMITS, ComputerUseError, ComputerUseErrorCode } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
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

export interface ComputerUseShape {
  readonly call: (
    operation: string,
    params: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, ComputerUseError>;
}

export class ComputerUse extends Context.Service<ComputerUse, ComputerUseShape>()(
  "t3/computerUse/ComputerUse",
) {}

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

const unavailable = (message: string, remediation?: string): ComputerUseShape => ({
  call: () =>
    Effect.fail(
      new ComputerUseError({
        code: "helper_unavailable",
        message,
        ...(remediation === undefined ? {} : { remediation }),
      }),
    ),
});

export const layer = Layer.effect(
  ComputerUse,
  Effect.gen(function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin") {
      return unavailable("Computer use is currently implemented for macOS only.");
    }
    const helperPath = yield* resolveHelperPath();
    if (helperPath === undefined) {
      return unavailable(
        "The computer-use helper is not built.",
        "Run `swift build --package-path native/computer-use -c release`, or set T3_COMPUTER_USE_HELPER to its path.",
      );
    }
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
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
        Effect.catch((cause) =>
          Effect.logWarning("computer-use helper could not start", { cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      );
    if (child === undefined) {
      return unavailable(
        "The computer-use helper could not start.",
        "Check that the helper is executable and not quarantined.",
      );
    }

    const pending = yield* Ref.make(new Map<number, Deferred.Deferred<NativeResponse>>());
    const nextId = yield* Ref.make(0);
    const lock = Semaphore.makeUnsafe(1);

    const settle = (response: NativeResponse) =>
      Ref.get(pending).pipe(
        Effect.flatMap((map) => {
          const deferred = map.get(response.id);
          return deferred === undefined ? Effect.void : Deferred.succeed(deferred, response);
        }),
      );

    const failPending = (message: string) =>
      Ref.getAndSet(pending, new Map()).pipe(
        Effect.flatMap((map) =>
          Effect.forEach(
            [...map.entries()],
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
      Effect.forkScoped,
    );

    yield* child.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.take(40),
      Stream.runForEach((line) =>
        line.trim().length === 0
          ? Effect.void
          : Effect.logDebug("computer-use helper stderr", { line }),
      ),
      Effect.forkScoped,
    );

    yield* child.exitCode.pipe(
      Effect.flatMap((code) => failPending(`The computer-use helper exited with code ${code}.`)),
      Effect.forkScoped,
    );

    yield* Effect.addFinalizer(() =>
      Queue.shutdown(input).pipe(Effect.andThen(child.kill()), Effect.ignore),
    );

    const call = (operation: string, params: Readonly<Record<string, unknown>>) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* Ref.get(pending);
          if (current.size >= MAX_PENDING) {
            return yield* new ComputerUseError({
              code: "resource_limit",
              message: "Too many computer-use requests are already waiting.",
            });
          }
          const id = yield* Ref.updateAndGet(nextId, (value) => value + 1);
          const deferred = yield* Deferred.make<NativeResponse>();
          yield* Ref.update(pending, (map) => new Map(map).set(id, deferred));
          const defined = Object.fromEntries(
            Object.entries(params).filter(([, value]) => value !== undefined),
          );
          const line = `${encodeNativeRequest({ id, op: operation, params: defined })}\n`;
          yield* Queue.offer(input, new TextEncoder().encode(line));
          const response = yield* Deferred.await(deferred).pipe(
            Effect.timeoutOption(HELPER_TIMEOUT_MS),
            Effect.ensuring(
              Ref.update(pending, (map) => {
                const next = new Map(map);
                next.delete(id);
                return next;
              }),
            ),
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new ComputerUseError({
                      code: "timeout",
                      message: `The computer-use helper did not answer within ${HELPER_TIMEOUT_MS} ms.`,
                    }),
                  ),
                onSome: Effect.succeed,
              }),
            ),
          );
          if (!response.ok) {
            return yield* nativeError(
              response.error ?? {
                code: "internal_error",
                message: "The computer-use helper failed without an error.",
              },
            );
          }
          return response.result;
        }),
      );

    return ComputerUse.of({ call });
  }),
);
