import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { helperPathCandidates } from "./ComputerUse.ts";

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
      const candidates = helperPathCandidates(path, { configured: undefined, moduleDirectory });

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

      const configured = helperPathCandidates(path, {
        configured: "/custom/t3-computer-use",
        moduleDirectory,
      });
      expect(configured[0]).toBe("/custom/t3-computer-use");
    }).pipe(Effect.provide(NodeServices.layer)),
);
