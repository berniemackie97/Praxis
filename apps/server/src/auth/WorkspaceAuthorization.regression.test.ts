import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
} from "@t3tools/contracts/auth";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";

import { RPC_REQUIRED_SCOPES } from "./RpcAuthorization.ts";
import * as RpcAuthorization from "./RpcAuthorization.ts";

describe("workspace and execution RPC authorization regression baseline", () => {
  const guardedMethods = [
    WS_METHODS.terminalOpen,
    WS_METHODS.projectsWriteFile,
    WS_METHODS.previewOpen,
    WS_METHODS.projectsMutate,
    WS_METHODS.worktreeSetupCancel,
    ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
  ] as const;

  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof guardedMethods)[number]> =>
        !(guardedMethods as ReadonlyArray<string>).includes(tag),
    ),
  );

  it.effect(
    "denies terminal, filesystem write, preview/computer-use, and orchestration mutations to narrower read-only callers before handlers run",
    () =>
      Effect.gen(function* () {
        const invoked: Array<string> = [];
        const handlers = Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.terminalOpen, () =>
            Effect.sync(() => {
              invoked.push(WS_METHODS.terminalOpen);
            }).pipe(Effect.andThen(Effect.never)),
          ),
          group.toLayerHandler(WS_METHODS.projectsWriteFile, () =>
            Effect.sync(() => {
              invoked.push(WS_METHODS.projectsWriteFile);
              return { relativePath: "notes.md" };
            }),
          ),
          group.toLayerHandler(WS_METHODS.previewOpen, () =>
            Effect.sync(() => {
              invoked.push(WS_METHODS.previewOpen);
            }).pipe(Effect.andThen(Effect.never)),
          ),
          group.toLayerHandler(WS_METHODS.projectsMutate, () =>
            Effect.sync(() => {
              invoked.push(WS_METHODS.projectsMutate);
            }).pipe(Effect.andThen(Effect.never)),
          ),
          group.toLayerHandler(WS_METHODS.worktreeSetupCancel, () =>
            Effect.sync(() => {
              invoked.push(WS_METHODS.worktreeSetupCancel);
              return { cancelled: false };
            }),
          ),
          group.toLayerHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, () =>
            Effect.sync(() => {
              invoked.push(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
            }).pipe(Effect.andThen(Effect.never)),
          ),
        );

        const narrowCaller = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.merge(
              handlers,
              RpcAuthorization.layer([
                AuthOrchestrationReadScope,
                AuthFilesystemReadScope,
                AuthTerminalReadScope,
              ]),
            ),
          ),
        );

        expect(
          yield* narrowCaller[WS_METHODS.terminalOpen]({
            threadId: ThreadId.make("thread:auth:narrow"),
            terminalId: "default",
            cwd: "/tmp/workspace",
          }).pipe(Effect.flip),
        ).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthTerminalOperateScope,
        });

        expect(
          yield* narrowCaller[WS_METHODS.projectsWriteFile]({
            cwd: "/tmp/workspace",
            relativePath: "notes.md",
            contents: "blocked",
          }).pipe(Effect.flip),
        ).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthFilesystemWriteScope,
        });

        expect(
          yield* narrowCaller[WS_METHODS.previewOpen]({
            threadId: ThreadId.make("thread:auth:narrow"),
            url: "http://127.0.0.1:5173",
          }).pipe(Effect.flip),
        ).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthPreviewOperateScope,
        });

        expect(
          yield* narrowCaller[WS_METHODS.projectsMutate]({
            type: "project.delete",
            commandId: CommandId.make("cmd:auth:delete"),
            projectId: ProjectId.make("project:auth:narrow"),
          }).pipe(Effect.flip),
        ).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthOrchestrationOperateScope,
        });

        expect(
          yield* narrowCaller[WS_METHODS.worktreeSetupCancel]({
            threadId: ThreadId.make("thread:auth:narrow"),
          }).pipe(Effect.flip),
        ).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: AuthOrchestrationOperateScope,
        });

        expect(invoked).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("fails closed when a caller holds an empty scope set", () =>
    Effect.gen(function* () {
      const invoked: Array<string> = [];
      const handlers = Layer.mergeAll(
        group.toLayerHandler(WS_METHODS.terminalOpen, () => Effect.never),
        group.toLayerHandler(WS_METHODS.projectsWriteFile, () =>
          Effect.sync(() => {
            invoked.push(WS_METHODS.projectsWriteFile);
            return { relativePath: "notes.md" };
          }),
        ),
        group.toLayerHandler(WS_METHODS.previewOpen, () => Effect.never),
        group.toLayerHandler(WS_METHODS.projectsMutate, () => Effect.never),
        group.toLayerHandler(WS_METHODS.worktreeSetupCancel, () =>
          Effect.succeed({ cancelled: false }),
        ),
        group.toLayerHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, () => Effect.never),
      );

      const emptyCaller = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(Layer.merge(handlers, RpcAuthorization.layer([]))),
      );

      expect(
        yield* emptyCaller[WS_METHODS.projectsWriteFile]({
          cwd: "/tmp/workspace",
          relativePath: "notes.md",
          contents: "blocked",
        }).pipe(Effect.flip),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredPermission: AuthFilesystemWriteScope,
      });
      expect(invoked).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("allows authorized engineering callers holding exact required scopes", () =>
    Effect.gen(function* () {
      const handlers = Layer.mergeAll(
        group.toLayerHandler(WS_METHODS.terminalOpen, () => Effect.never),
        group.toLayerHandler(WS_METHODS.projectsWriteFile, ({ relativePath }) =>
          Effect.succeed({ relativePath }),
        ),
        group.toLayerHandler(WS_METHODS.previewOpen, () => Effect.never),
        group.toLayerHandler(WS_METHODS.projectsMutate, () => Effect.never),
        group.toLayerHandler(WS_METHODS.worktreeSetupCancel, () =>
          Effect.succeed({ cancelled: true }),
        ),
        group.toLayerHandler(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, () => Effect.never),
      );

      const engineer = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            handlers,
            RpcAuthorization.layer([AuthFilesystemWriteScope, AuthOrchestrationOperateScope]),
          ),
        ),
      );

      expect(
        yield* engineer[WS_METHODS.projectsWriteFile]({
          cwd: "/tmp/workspace",
          relativePath: "README.md",
          contents: "ok",
        }),
      ).toEqual({ relativePath: "README.md" });
      expect(
        yield* engineer[WS_METHODS.worktreeSetupCancel]({
          threadId: ThreadId.make("thread:auth:engineer"),
        }),
      ).toEqual({ cancelled: true });
    }).pipe(Effect.scoped),
  );
});
