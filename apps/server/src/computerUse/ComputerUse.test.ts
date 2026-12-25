import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { COMPUTER_USE_LIMITS, type ComputerUseError } from "@t3tools/contracts/computerUse";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ComputerUse from "./ComputerUse.ts";

interface FakeHelperRequest {
  readonly id: number;
  readonly op: string;
  readonly params: Record<string, unknown>;
}

interface FakeHelperInstance {
  readonly sendStdout: (line: string) => Effect.Effect<void>;
  readonly sendStderr: (line: string) => Effect.Effect<void>;
  readonly finishStderr: Effect.Effect<void>;
  readonly exitWith: (code: number) => Effect.Effect<void>;
  readonly killed: Ref.Ref<boolean>;
  readonly stderrDrained: Deferred.Deferred<void>;
}

const encodeUtf8 = (text: string) => new TextEncoder().encode(text);

const makeFakeSpawner = (
  onRequest: (
    request: FakeHelperRequest,
    instance: FakeHelperInstance,
    spawnNumber: number,
  ) => Effect.Effect<void>,
  options?: {
    readonly onSpawn?: (instance: FakeHelperInstance, spawnNumber: number) => Effect.Effect<void>;
  },
) =>
  Effect.gen(function* () {
    const spawns = yield* Ref.make(0);
    const instances = yield* Ref.make<ReadonlyArray<FakeHelperInstance>>([]);

    const spawner = ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        const spawnNumber = yield* Ref.updateAndGet(spawns, (count) => count + 1);
        const stdout = yield* Queue.unbounded<Uint8Array, Cause.Done>();
        const stderr = yield* Queue.unbounded<Uint8Array, Cause.Done>();
        const exitDeferred = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
        const killed = yield* Ref.make(false);
        const stderrDrained = yield* Deferred.make<void>();

        const instance: FakeHelperInstance = {
          sendStdout: (line) => Queue.offer(stdout, encodeUtf8(`${line}\n`)).pipe(Effect.asVoid),
          sendStderr: (line) => Queue.offer(stderr, encodeUtf8(`${line}\n`)).pipe(Effect.asVoid),
          finishStderr: Queue.end(stderr).pipe(Effect.asVoid),
          exitWith: (code) =>
            Deferred.succeed(exitDeferred, ChildProcessSpawner.ExitCode(code)).pipe(
              Effect.andThen(Queue.end(stdout)),
              Effect.andThen(Queue.end(stderr)),
              Effect.asVoid,
            ),
          killed,
          stderrDrained,
        };
        yield* Ref.update(instances, (list) => [...list, instance]);

        if (ChildProcess.isStandardCommand(command)) {
          const stdinOption = command.options.stdin;
          if (
            typeof stdinOption === "object" &&
            stdinOption !== null &&
            "stream" in stdinOption &&
            Stream.isStream(stdinOption.stream)
          ) {
            yield* stdinOption.stream.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.runForEach((line) => {
                if (line.trim().length === 0) return Effect.void;
                const parsed = JSON.parse(line) as FakeHelperRequest;
                return onRequest(parsed, instance, spawnNumber);
              }),
              Effect.ignore,
              Effect.forkScoped,
            );
          }
        }

        if (options?.onSpawn !== undefined) {
          yield* options.onSpawn(instance, spawnNumber);
        }

        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1000 + spawnNumber),
          stdout: Stream.fromQueue(stdout),
          stderr: Stream.fromQueue(stderr).pipe(
            Stream.ensuring(Deferred.succeed(stderrDrained, undefined).pipe(Effect.asVoid)),
          ),
          all: Stream.empty,
          exitCode: Deferred.await(exitDeferred),
          exitStatus: Deferred.await(exitDeferred).pipe(
            Effect.map((code) => ({ _tag: "Exited" as const, code })),
          ),
          isRunning: Deferred.isDone(exitDeferred).pipe(Effect.map((done) => !done)),
          kill: () =>
            Ref.set(killed, true).pipe(Effect.andThen(instance.exitWith(143)), Effect.asVoid),
          stdin: Sink.drain,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        });
      }),
    );

    return { spawner, spawns, instances };
  });

const layerBridgeWithFakeHelper = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  options?: { readonly platform?: NodeJS.Platform; readonly helperExists?: boolean },
) =>
  ComputerUse.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        Layer.succeed(HostProcess.Platform, options?.platform ?? "darwin"),
        Layer.succeed(HostProcess.Environment, {
          T3_COMPUTER_USE_HELPER: "/fake/t3-computer-use",
        }),
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
        FileSystem.layerNoop({
          exists: (candidate) =>
            Effect.succeed(
              (options?.helperExists ?? true) && candidate === "/fake/t3-computer-use",
            ),
        }),
      ),
    ),
  );

describe("ComputerUse", () => {
  it.effect(
    "searches the configured path or the installation's build output, never the working directory",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const moduleDirectory = path.join(
          path.sep,
          "opt",
          "t3",
          "apps",
          "server",
          "src",
          "computerUse",
        );
        const installationRoot = path.resolve(moduleDirectory, "../../../..");
        const candidates = ComputerUse.helperPathCandidates(path, {
          configured: undefined,
          moduleDirectory,
        });

        expect(candidates).toEqual([
          path.resolve(
            moduleDirectory,
            "../../../../native/computer-use/.build/release/t3-computer-use",
          ),
          path.resolve(
            moduleDirectory,
            "../../../../native/computer-use/.build/debug/t3-computer-use",
          ),
        ]);
        expect(candidates.every((candidate) => candidate.startsWith(installationRoot))).toBe(true);

        const configured = ComputerUse.helperPathCandidates(path, {
          configured: "/custom/t3-computer-use",
          moduleDirectory,
        });
        expect(configured[0]).toBe("/custom/t3-computer-use");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("returns unsupported_platform on non-macOS hosts", () =>
    Effect.gen(function* () {
      const { spawner, spawns } = yield* makeFakeSpawner(() => Effect.void);
      const failure = yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        return yield* computer.call("list_apps", {}).pipe(Effect.asVoid);
      }).pipe(
        Effect.provide(layerBridgeWithFakeHelper(spawner, { platform: "linux" })),
        Effect.flip,
      );

      expect(failure).toMatchObject({
        _tag: "ComputerUseError",
        code: "unsupported_platform",
      });
      expect(yield* Ref.get(spawns)).toBe(0);
    }),
  );

  it.effect("returns helper_unavailable when the helper binary is missing", () =>
    Effect.gen(function* () {
      const { spawner, spawns } = yield* makeFakeSpawner(() => Effect.void);
      const failure = yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        return yield* computer.call("list_apps", {}).pipe(Effect.asVoid);
      }).pipe(
        Effect.provide(layerBridgeWithFakeHelper(spawner, { helperExists: false })),
        Effect.flip,
      );

      expect(failure).toMatchObject({
        _tag: "ComputerUseError",
        code: "helper_unavailable",
      });
      expect(failure.remediation).toContain("T3_COMPUTER_USE_HELPER");
      expect(yield* Ref.get(spawns)).toBe(0);
    }),
  );

  it.effect("correlates requests, ignores malformed stdout lines, and maps helper errors", () =>
    Effect.gen(function* () {
      const { spawner } = yield* makeFakeSpawner((request, instance) =>
        Effect.gen(function* () {
          if (request.op === "list_apps") {
            yield* instance.sendStdout("not-valid-json");
            yield* instance.sendStdout(
              JSON.stringify({ id: request.id, ok: true, result: { apps: [] } }),
            );
            return;
          }
          if (request.op === "click") {
            yield* instance.sendStdout(
              JSON.stringify({
                id: request.id,
                ok: false,
                error: {
                  code: "permission_denied",
                  message: "Accessibility permission is required.",
                  remediation: "Enable Accessibility.",
                },
              }),
            );
            return;
          }
          yield* instance.sendStdout(
            JSON.stringify({
              id: request.id,
              ok: false,
              error: { code: "unexpected_native_code", message: "boom" },
            }),
          );
        }),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        expect(yield* computer.listApps()).toEqual({ apps: [] });

        const denied = yield* computer.click({ app: "Finder" }).pipe(Effect.asVoid, Effect.flip);
        expect(denied).toMatchObject({
          _tag: "ComputerUseError",
          code: "permission_denied",
          message: "Accessibility permission is required.",
          remediation: "Enable Accessibility.",
        });

        const unknown = yield* computer.call("ping", {}).pipe(Effect.asVoid, Effect.flip);
        expect(unknown).toMatchObject({
          _tag: "ComputerUseError",
          code: "internal_error",
          message: "boom",
        });
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );

  it.effect("forwards the calling thread to the helper and omits it when absent", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Record<string, unknown>>>([]);
      const { spawner } = yield* makeFakeSpawner((request, instance) =>
        Ref.update(seen, (all) => [...all, request.params]).pipe(
          Effect.andThen(
            instance.sendStdout(JSON.stringify({ id: request.id, ok: true, result: { apps: [] } })),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        yield* computer.listApps({ threadId: "thread:one" });
        yield* computer.listApps();
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));

      const requests = yield* Ref.get(seen);
      expect(requests[0]?.threadId).toBe("thread:one");
      expect(requests[1]).not.toHaveProperty("threadId");
    }),
  );

  it.effect("fails with internal_error when a typed helper response breaks its schema", () =>
    Effect.gen(function* () {
      const { spawner } = yield* makeFakeSpawner((request, instance) =>
        instance.sendStdout(JSON.stringify({ id: request.id, ok: true, result: { apps: "bad" } })),
      );

      const failure = yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        return yield* computer.listApps();
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)), Effect.flip);

      expect(failure).toMatchObject({
        _tag: "ComputerUseError",
        code: "internal_error",
      });
      expect(failure.message).toContain("list_apps");
    }),
  );

  it.effect("stops the helper on request interruption so the next call restarts cleanly", () =>
    Effect.gen(function* () {
      const receivedFirst = yield* Deferred.make<void>();
      const { spawner, spawns, instances } = yield* makeFakeSpawner(
        (request, instance, spawnNumber) =>
          spawnNumber === 1
            ? Deferred.succeed(receivedFirst, undefined).pipe(Effect.asVoid)
            : instance.sendStdout(
                JSON.stringify({ id: request.id, ok: true, result: { apps: [] } }),
              ),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        const fiber = yield* computer.listApps().pipe(Effect.forkChild);
        yield* Deferred.await(receivedFirst);
        yield* Fiber.interrupt(fiber);

        const firstInstance = (yield* Ref.get(instances))[0]!;
        expect(yield* Ref.get(firstInstance.killed)).toBe(true);

        expect(yield* computer.listApps()).toEqual({ apps: [] });
        expect(yield* Ref.get(spawns)).toBe(2);
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );

  it.effect("fails in-flight calls on child exit and restarts the helper on the next call", () =>
    Effect.gen(function* () {
      const { spawner, spawns } = yield* makeFakeSpawner((request, instance, spawnNumber) =>
        spawnNumber === 1
          ? instance.exitWith(137)
          : instance.sendStdout(
              JSON.stringify({ id: request.id, ok: true, result: { restarted: true } }),
            ),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        const crashed = yield* computer.call("list_apps", {}).pipe(Effect.asVoid, Effect.flip);
        expect(crashed).toMatchObject({
          _tag: "ComputerUseError",
          code: "helper_unavailable",
        });
        expect(crashed.message).toContain("137");

        const recovered = yield* computer.call("list_apps", {});
        expect(recovered).toEqual({ restarted: true });
        expect(yield* Ref.get(spawns)).toBe(2);
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );

  it.effect("kills a timed-out helper and restarts cleanly on the next call", () =>
    Effect.gen(function* () {
      const receivedFirst = yield* Deferred.make<void>();
      const { spawner, spawns, instances } = yield* makeFakeSpawner(
        (request, instance, spawnNumber) =>
          spawnNumber === 1
            ? Deferred.succeed(receivedFirst, undefined).pipe(Effect.asVoid)
            : instance.sendStdout(
                JSON.stringify({ id: request.id, ok: true, result: { ok: spawnNumber } }),
              ),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        const firstFiber = yield* computer
          .getAppState({ app: "Hung" })
          .pipe(Effect.asVoid, Effect.flip, Effect.forkChild);
        yield* Deferred.await(receivedFirst);
        yield* TestClock.adjust(`${COMPUTER_USE_LIMITS.requestTimeoutMs} millis`);
        const timedOut = yield* Fiber.join(firstFiber);
        expect(timedOut).toMatchObject({
          _tag: "ComputerUseError",
          code: "timeout",
        });

        const firstInstance = (yield* Ref.get(instances))[0]!;
        expect(yield* Ref.get(firstInstance.killed)).toBe(true);

        const next = yield* computer.call("ping", {});
        expect(next).toEqual({ ok: 2 });
        expect(yield* Ref.get(spawns)).toBe(2);
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );

  it.effect("rejects concurrent calls beyond the pending limit with resource_limit", () =>
    Effect.gen(function* () {
      const firstArrived = yield* Deferred.make<void>();
      const releaseFirst = yield* Deferred.make<void>();
      const { spawner } = yield* makeFakeSpawner((request, instance) =>
        Effect.gen(function* () {
          if (request.id === 1) {
            yield* Deferred.succeed(firstArrived, undefined);
            yield* Deferred.await(releaseFirst);
          }
          yield* instance.sendStdout(
            JSON.stringify({ id: request.id, ok: true, result: { id: request.id } }),
          );
        }),
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        const inFlight: Array<Fiber.Fiber<unknown, ComputerUseError>> = [];
        for (let index = 0; index < 8; index += 1) {
          inFlight.push(yield* computer.call("ping", { index }).pipe(Effect.forkChild));
        }
        yield* Deferred.await(firstArrived);

        const overflow = yield* computer
          .call("ping", { index: 9 })
          .pipe(Effect.asVoid, Effect.flip);
        expect(overflow).toMatchObject({
          _tag: "ComputerUseError",
          code: "resource_limit",
        });

        yield* Deferred.succeed(releaseFirst, undefined);
        for (const fiber of inFlight) {
          yield* Fiber.join(fiber);
        }
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );

  it.effect("keeps draining stderr past the log cap so the pipe cannot stall the helper", () =>
    Effect.gen(function* () {
      const { spawner, instances } = yield* makeFakeSpawner(
        (request, instance) =>
          instance.sendStdout(JSON.stringify({ id: request.id, ok: true, result: { ok: true } })),
        {
          onSpawn: (instance) =>
            Effect.gen(function* () {
              for (let index = 0; index < 80; index += 1) {
                yield* instance.sendStderr(`diagnostic line ${index}`);
              }
              yield* instance.finishStderr;
            }),
        },
      );

      yield* Effect.gen(function* () {
        const computer = yield* ComputerUse.ComputerUse;
        expect(yield* computer.call("ping", {})).toEqual({ ok: true });
        const instance = (yield* Ref.get(instances))[0]!;
        yield* Deferred.await(instance.stderrDrained);
      }).pipe(Effect.provide(layerBridgeWithFakeHelper(spawner)));
    }),
  );
});
