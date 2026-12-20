import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { ComputerUseAudit, layer } from "./ComputerUseAudit.ts";

const layerTest = layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "computer-use-audit-" })),
  Layer.provideMerge(NodeServices.layer),
);

describe("ComputerUseAudit", () => {
  it.effect("writes redacted audit lines and a bounded recent-app catalog", () =>
    Effect.gen(function* () {
      const audit = yield* ComputerUseAudit;
      yield* audit.record({
        tool: "type_text",
        outcome: "ok",
        threadId: "thread-1",
        app: "com.example.Editor",
      });
      yield* audit.record({
        tool: "get_app_state",
        outcome: "ok",
        threadId: "thread-1",
        usedApp: {
          name: "Fixture",
          bundleIdentifier: "com.example.Fixture",
          path: "/tmp/Fixture.app",
          pid: 7,
          running: true,
          active: true,
          lastUsedAt: null,
          useCount: 0,
        },
      });

      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const raw = yield* fileSystem.readFileString(
        path.join(config.logsDir, "computer-use/audit.ndjson"),
      );
      const lines = raw
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatchObject({ tool: "type_text", threadId: "thread-1", outcome: "ok" });
      expect(lines[1]).toMatchObject({ tool: "get_app_state", outcome: "ok" });
      expect(raw).not.toContain("secret text");

      const recent = yield* audit.recentApps;
      expect(recent).toEqual([
        expect.objectContaining({ bundleIdentifier: "com.example.Fixture", useCount: 1 }),
      ]);
    }).pipe(Effect.provide(layerTest)),
  );
});
